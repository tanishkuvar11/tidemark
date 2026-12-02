import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DateTime } from 'luxon';
import { calculate, ChargeRuleSchema, TermsSchema, type ChargeRule, type ContainerEvent, type Port, type TariffTier, type Terms } from '../src/index';

const PORT: Port={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const CONTAINER={ id: 'CSQU3054383', type: '40HC', shipmentId: 'S1' };
const BASE=DateTime.fromISO('2026-06-01T00:00:00+05:30', { setZone: true });
// Mutation testing (Stryker) sets TM_FAST to cut random-case counts; normal runs use the full counts.
const RUNS=(n: number) => (process.env.TM_FAST ? Math.max(20, Math.floor(n / 10)) : n);
const OPTS={ numRuns: RUNS(300) };

/** Contiguous tiers with non-decreasing rates, starting at day 1 (valid for any freeDays). */
const tiersArb=(nonDecreasing: boolean) =>
  fc.array(fc.tuple(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 0, max: 900000 })), { minLength: 1, maxLength: 4 }).map((segs) => {
    const rates=segs.map((s) => s[1]);
    if(nonDecreasing) rates.sort((a, b) => a - b);
    const tiers: TariffTier[]=[];
    let from=1;
    segs.forEach((s, i) => {
      const last=i===segs.length - 1;
      tiers.push({ fromDay: from, toDay: last ? null : from + s[0] - 1, ratePerDayMinor: rates[i] as number });
      from+=s[0];
    });
    return tiers;
  });

const ruleArb=(over: Partial<Record<keyof ChargeRule, fc.Arbitrary<unknown>>>={}, nonDecreasing=true) =>
  fc
    .record({
      freeDays: fc.integer({ min: 0, max: 10 }),
      dayCounting: fc.constantFrom('CALENDAR', 'WORKING'),
      weeklyOffDays: fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { maxLength: 2 }),
      firstDayConvention: fc.constantFrom('START_DAY_COUNTS', 'NEXT_DAY_COUNTS'),
      partialDay: fc.constantFrom('FULL_DAY', 'PRORATE_HOURS'),
      tierNumbering: fc.constantFrom('ABSOLUTE', 'AFTER_FREE_TIME'),
      exclusionsApplyAfterFreeTime: fc.boolean(),
      tiers: tiersArb(nonDecreasing),
      ...over,
    })
    .map((r) =>
      ChargeRuleSchema.parse({
        scope: 'DEMURRAGE',
        startEvent: 'DISCHARGED',
        endEvent: 'GATE_OUT_FULL',
        currency: 'INR',
        freeDays: r.freeDays,
        dayCounting: r.dayCounting,
        weeklyOffDays: r.weeklyOffDays,
        firstDayConvention: r.firstDayConvention,
        partialDay: r.partialDay,
        tierNumbering: r.tierNumbering,
        exclusionsApplyAfterFreeTime: r.exclusionsApplyAfterFreeTime,
        tiersByContainerType: { '40HC': r.tiers },
      }),
    );

function termsOf(rule: ChargeRule): Terms {
  return TermsSchema.parse({ id: 'T', name: 'Prop tariff', party: 'LINE', kind: 'DEFAULT', validFrom: '2020-01-01', rules: [rule], billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' } });
}

function iso(d: DateTime): string {
  return d.toISO() as string;
}

function run(rule: ChargeRule, startMin: number, durMin: number, holidays: string[]=[]) {
  const start=BASE.plus({ minutes: startMin });
  const end=start.plus({ minutes: durMin });
  const events: ContainerEvent[]=[
    { id: 'd', containerId: CONTAINER.id, kind: 'DISCHARGED', at: iso(start), source: 'manual' },
    { id: 'g', containerId: CONTAINER.id, kind: 'GATE_OUT_FULL', at: iso(end), source: 'manual' },
  ];
  return calculate({ container: CONTAINER, events, terms: termsOf(rule), port: PORT, asOf: '2030-01-01T00:00:00Z', holidayCalendar: { id: 'H', dates: holidays } });
}

const startArb=fc.integer({ min: 0, max: 60 * 24 * 60 });
const durArb=fc.integer({ min: 1, max: 60 * 24 * 45 });

describe('engine properties', () => {
  it('holding a container longer never lowers the charge', () => {
    fc.assert(
      fc.property(ruleArb({}, false), startArb, durArb, durArb, (rule, s, a, b) => {
        const [short, long]=a<=b ? [a, b] : [b, a];
        expect(run(rule, s, short).totalMinor).toBeLessThanOrEqual(run(rule, s, long).totalMinor);
      }),
      OPTS,
    );
  });

  it('charges nothing while within free time (CALENDAR, FULL_DAY, START_DAY_COUNTS)', () => {
    fc.assert(
      fc.property(
        ruleArb({ dayCounting: fc.constant('CALENDAR'), partialDay: fc.constant('FULL_DAY'), firstDayConvention: fc.constant('START_DAY_COUNTS'), freeDays: fc.integer({ min: 1, max: 10 }) }, false),
        startArb,
        fc.integer({ min: 0, max: 9 }),
        fc.integer({ min: 0, max: 1439 }),
        (rule, s, k, minuteOfDay) => {
          const start=BASE.plus({ minutes: s });
          const days=k % rule.freeDays; // stays within the free days
          const endLocal=start.setZone('Asia/Kolkata').startOf('day').plus({ days, minutes: minuteOfDay });
          fc.pre(endLocal.toMillis()>start.toMillis());
          const durMin=Math.round((endLocal.toMillis() - start.toMillis()) / 60000);
          fc.pre(durMin>0);
          expect(run(rule, s, durMin).totalMinor).toBe(0);
        },
      ),
      OPTS,
    );
  });

  it('the total always equals the sum of the receipts', () => {
    fc.assert(
      fc.property(ruleArb({}, false), startArb, durArb, (rule, s, d) => {
        const l=run(rule, s, d);
        const sum=l.charges.flatMap((c) => c.days).reduce((acc, r) => acc + r.amountMinor, 0);
        expect(l.totalMinor).toBe(sum);
        expect(Number.isSafeInteger(l.totalMinor)).toBe(true);
        expect(l.totalMinor).toBeGreaterThanOrEqual(0);
      }),
      OPTS,
    );
  });

  it('adding a holiday never raises the charge under WORKING counting (non-decreasing tiers)', () => {
    fc.assert(
      fc.property(ruleArb({ dayCounting: fc.constant('WORKING') }, true), startArb, durArb, fc.integer({ min: 0, max: 50 }), (rule, s, d, offset) => {
        const holiday=BASE.plus({ minutes: s }).setZone('Asia/Kolkata').plus({ days: offset }).toISODate() as string;
        expect(run(rule, s, d, [holiday]).totalMinor).toBeLessThanOrEqual(run(rule, s, d).totalMinor);
      }),
      OPTS,
    );
  });

  it('shifting all events by whole days does not change a CALENDAR charge (no-DST zone)', () => {
    fc.assert(
      fc.property(ruleArb({ dayCounting: fc.constant('CALENDAR') }, false), startArb, durArb, fc.integer({ min: -400, max: 400 }), (rule, s, d, shiftDays) => {
        expect(run(rule, s + shiftDays * 1440, d).totalMinor).toBe(run(rule, s, d).totalMinor);
      }),
      OPTS,
    );
  });

  it('explanations are never empty and chargeable receipts always carry a rate and tier', () => {
    fc.assert(
      fc.property(ruleArb({}, false), startArb, durArb, (rule, s, d) => {
        for(const r of run(rule, s, d).charges.flatMap((c) => c.days)) {
          expect(r.explanation.trim().length).toBeGreaterThan(0);
          if(r.status==='CHARGEABLE') {
            expect(Number.isSafeInteger(r.rateMinor)).toBe(true);
            expect(r.tierIndex).toBeGreaterThanOrEqual(1);
          }
        }
      }),
      OPTS,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(ruleArb({}, false), startArb, durArb, (rule, s, d) => {
        expect(run(rule, s, d)).toEqual(run(rule, s, d));
      }),
      { numRuns: RUNS(100) },
    );
  });
});

// L7 performance: the cached zone and the integer weekday path must agree with plain Luxon everywhere.
describe('time fast paths agree with Luxon', () => {
  it('zoneOf offsets equal IANAZone offsets, including across DST changes, on repeat calls', async () => {
    const { IANAZone }=await import('luxon');
    const { zoneOf }=await import('../src/calendar/time');
    const zonesUnderTest=['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'Asia/Kathmandu', 'America/Sao_Paulo'];
    fc.assert(
      fc.property(fc.constantFrom(...zonesUnderTest), fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2040, 0, 1) }), (z, ts) => {
        const plain=IANAZone.create(z).offset(ts);
        expect(zoneOf(z).offset(ts)).toBe(plain);
        expect(zoneOf(z).offset(ts)).toBe(plain);
      }),
      { numRuns: 2000 },
    );
  });

  it('weekdayOf equals Luxon for valid and invalid dates', async () => {
    const { DateTime }=await import('luxon');
    const { weekdayOf }=await import('../src/calendar/time');
    const luxon=(d: string) => DateTime.fromISO(d, { zone: 'UTC' }).weekday % 7;
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9999 }), fc.integer({ min: 0, max: 13 }), fc.integer({ min: 0, max: 32 }), (y, m, d) => {
        const s=`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const a=weekdayOf(s);
        const b=luxon(s);
        if(Number.isNaN(b)) expect(a).toBeNaN();
        else expect(a).toBe(b);
      }),
      { numRuns: 3000 },
    );
    expect(weekdayOf('2026-12-06')).toBe(0);
  });
});
