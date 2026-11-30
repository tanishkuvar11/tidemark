// Differential testing: the production engine against the naive oracle on thousands of random inputs.
// Any disagreement is a bug in one of the two; shrunk counterexamples become golden tests.
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { calculate, formatMoney, TermsSchema, type ChargeRuleInput, type ContainerEvent, type Ledger, type Terms } from '../../src/index';
import { oracle, type OracleCharge } from './oracle';

// Mutation testing (Stryker) sets TM_FAST to cut random-case counts; normal runs use the full counts.
const RUNS=(n: number) => (process.env.TM_FAST ? Math.max(20, Math.floor(n / 10)) : n);

const CONTAINER='MSKU0000001';
const ZONES=['Asia/Kolkata', 'Europe/Amsterdam', 'America/New_York', 'UTC', 'Asia/Singapore'] as const;

const tierArb=fc
  .record({
    first: fc.constant(1),
    lengths: fc.array(fc.integer({ min: 1, max: 6 }), { minLength: 0, maxLength: 3 }),
    rates: fc.array(fc.integer({ min: 0, max: 2_000_000 }), { minLength: 4, maxLength: 4 }),
  })
  .map(({ first, lengths, rates }) => {
    const tiers: { fromDay: number; toDay: number | null; ratePerDayMinor: number }[]=[];
    let from=first;
    lengths.forEach((len, i) => {
      tiers.push({ fromDay: from, toDay: from + len - 1, ratePerDayMinor: rates[i] as number });
      from+=len;
    });
    tiers.push({ fromDay: from, toDay: null, ratePerDayMinor: rates[3] as number });
    return tiers;
  });

const ruleArb=(scope: 'DEMURRAGE' | 'DETENTION' | 'COMBINED') =>
  fc.record({
    freeDays: fc.integer({ min: 0, max: 12 }),
    dayCounting: fc.constantFrom('CALENDAR' as const, 'WORKING' as const),
    weeklyOffDays: fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { maxLength: 3 }),
    firstDayConvention: fc.constantFrom('START_DAY_COUNTS' as const, 'NEXT_DAY_COUNTS' as const),
    partialDay: fc.constantFrom('FULL_DAY' as const, 'PRORATE_HOURS' as const),
    tierNumbering: fc.constantFrom('ABSOLUTE' as const, 'AFTER_FREE_TIME' as const),
    exclusionsApplyAfterFreeTime: fc.boolean(),
    tiers: tierArb,
    alsoTwentyFoot: fc.boolean(),
  }).map((r): ChargeRuleInput => {
    const events={ DEMURRAGE: ['DISCHARGED', 'GATE_OUT_FULL'], DETENTION: ['GATE_OUT_FULL', 'GATE_IN_EMPTY'], COMBINED: ['DISCHARGED', 'GATE_IN_EMPTY'] }[scope] as ['DISCHARGED' | 'GATE_OUT_FULL', 'GATE_OUT_FULL' | 'GATE_IN_EMPTY'];
    return {
      scope,
      startEvent: events[0],
      endEvent: events[1],
      freeDays: r.freeDays,
      dayCounting: r.dayCounting,
      weeklyOffDays: r.weeklyOffDays,
      firstDayConvention: r.firstDayConvention,
      partialDay: r.partialDay,
      tierNumbering: r.tierNumbering,
      exclusionsApplyAfterFreeTime: r.exclusionsApplyAfterFreeTime,
      currency: 'INR',
      tiersByContainerType: { '40HC': r.tiers, ...(r.alsoTwentyFoot ? { '20GP': r.tiers } : {}) },
    };
  });

const rulesArb=fc.oneof(
  fc.tuple(ruleArb('DEMURRAGE'), ruleArb('DETENTION')).map((x) => [...x]),
  ruleArb('COMBINED').map((x) => [x]),
  ruleArb('DETENTION').map((x) => [x]),
  ruleArb('DEMURRAGE').map((x) => [x]),
);

/** A local wall time, biased towards the awkward ones (midnight, a second either side). */
// Days after 2026-01-01 of the hard calendar spots: DST changes in Europe (Mar 29, Oct 25 2026; Mar 28,
// Oct 31 2027) and the US (Mar 8, Nov 1 2026; Mar 14, Nov 7 2027), month and year ends, 29 Feb 2028.
const HARD_DAYS=[87, 297, 451, 668, 66, 304, 437, 675, 30, 58, 364, 729, 789, 790];
const wallArb=fc.record({
  day: fc.oneof(fc.integer({ min: 0, max: 3 * 366 }), fc.tuple(fc.constantFrom(...HARD_DAYS), fc.integer({ min: -12, max: 1 })).map(([d, back]) => d + back)),
  time: fc.oneof(fc.constantFrom('00:00:00', '23:59:59', '00:00:01', '12:00:00'), fc.integer({ min: 0, max: 1439 }).map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`)),
});

const scenarioArb=fc.record({
  zone: fc.constantFrom(...ZONES, 'Europe/Amsterdam', 'America/New_York'),
  mode: fc.constantFrom('NEGOTIATED' as const, 'NEGOTIATED' as const, 'NEGOTIATED' as const, 'NEGOTIATED' as const, 'NEGOTIATED' as const, 'NEGOTIATED' as const, 'NEGOTIATED' as const, 'AT_ACTUALS' as const),
  rules: rulesArb,
  containerType: fc.constantFrom('40HC', '40HC', '40HC', '20GP'),
  discharge: wallArb,
  pickupMinutes: fc.oneof(fc.integer({ min: 0, max: 40 * 1440 }), fc.constantFrom(0, 1, 1440, 1439)),
  returnMinutes: fc.oneof(fc.integer({ min: 0, max: 40 * 1440 }), fc.constantFrom(0, 1, 1440)),
  drop: fc.constantFrom('none', 'none', 'none', 'discharge', 'gateOut', 'gateIn'),
  outOfOrder: fc.boolean().map((b) => b && Math.random()<0.15),
  duplicate: fc.boolean(),
  asOfMode: fc.constantFrom('after', 'after', 'between', 'before', 'yearLater'),
  asOfOffsetMinutes: fc.integer({ min: 0, max: 30 * 1440 }),
  holidayOffsets: fc.uniqueArray(fc.integer({ min: -2, max: 70 }), { maxLength: 6 }),
});

type Scenario=fc.Arbitrary<unknown> extends never ? never : Parameters<typeof build>[0];

function local(zone: string, day: number, time: string): DateTime {
  const [h, m, s]=time.split(':').map(Number) as [number, number, number];
  return DateTime.fromObject({ year: 2026, month: 1, day: 1, hour: h, minute: m, second: s }, { zone }).plus({ days: day });
}

function build(sc: {
  zone: (typeof ZONES)[number];
  mode: 'NEGOTIATED' | 'AT_ACTUALS';
  rules: ChargeRuleInput[];
  containerType: string;
  discharge: { day: number; time: string };
  pickupMinutes: number;
  returnMinutes: number;
  drop: string;
  outOfOrder: boolean;
  duplicate: boolean;
  asOfMode: string;
  asOfOffsetMinutes: number;
  holidayOffsets: number[];
}) {
  const d=local(sc.zone, sc.discharge.day, sc.discharge.time);
  const go=d.plus({ minutes: sc.pickupMinutes });
  const gi=go.plus({ minutes: sc.returnMinutes });
  const iso=(x: DateTime) => x.toISO({ suppressMilliseconds: true }) as string;
  const evs: ContainerEvent[]=[];
  if(sc.drop!=='discharge') evs.push({ id: 'e1', containerId: CONTAINER, kind: 'DISCHARGED', at: iso(d), source: 'manual' });
  if(sc.drop!=='gateOut') evs.push({ id: 'e2', containerId: CONTAINER, kind: 'GATE_OUT_FULL', at: iso(sc.outOfOrder ? d.minus({ hours: 5 }) : go), source: 'manual' });
  if(sc.drop!=='gateIn') evs.push({ id: 'e3', containerId: CONTAINER, kind: 'GATE_IN_EMPTY', at: iso(gi), source: 'manual' });
  if(sc.duplicate && evs.length) evs.push({ ...evs[evs.length - 1]!, id: 'e9', at: iso(DateTime.fromISO(evs[evs.length - 1]!.at).plus({ hours: 7 })) });
  evs.push({ id: 'x1', containerId: 'OTHER0000001', kind: 'DISCHARGED', at: iso(d), source: 'manual' }); // foreign, ignored
  const asOf=
    sc.asOfMode==='before' ? d.minus({ minutes: 1 + sc.asOfOffsetMinutes }) : sc.asOfMode==='between' ? d.plus({ minutes: Math.floor((sc.pickupMinutes + sc.returnMinutes) / 2) }) : sc.asOfMode==='yearLater' ? gi.plus({ days: 400 }) : gi.plus({ minutes: sc.asOfOffsetMinutes });
  const terms: Terms=TermsSchema.parse({ id: 'T', name: 'Random terms', party: 'LINE', kind: 'DEFAULT', validFrom: '2020-01-01', mode: sc.mode, rules: sc.rules, billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' } });
  const holidays=sc.holidayOffsets.map((o) => d.plus({ days: o }).toISODate() as string);
  return { terms, events: evs, asOf: iso(asOf), holidays, zone: sc.zone, containerType: sc.containerType };
}

function engineView(l: Ledger): { charges: OracleCharge[]; total: number } {
  return {
    total: l.totalMinor,
    charges: l.charges.map((c) => ({
      scope: c.scope,
      status: c.status,
      total: c.totalMinor,
      days: c.days.map((r) => ({
        date: r.date,
        status: r.status,
        index: r.dayIndex,
        ...(r.tierIndex!==undefined ? { tierIndex: r.tierIndex } : {}),
        ...(r.status==='CHARGEABLE' ? { rate: r.rateMinor } : {}),
        amount: r.amountMinor,
      })),
    })),
  };
}

function both(sc: Parameters<typeof build>[0]) {
  const b=build(sc);
  const port={ code: 'XXPRT', name: 'Port', timeZone: b.zone };
  const ledger=calculate({ container: { id: CONTAINER, type: b.containerType, shipmentId: 'S' }, events: b.events, terms: b.terms, port, holidayCalendar: { id: 'H', dates: b.holidays }, asOf: b.asOf });
  const o=oracle({ containerId: CONTAINER, containerType: b.containerType, events: b.events, terms: b.terms, timeZone: b.zone, holidays: b.holidays, asOf: b.asOf });
  return { b, ledger, engine: engineView(ledger), oracle: o };
}

describe('differential: engine vs naive oracle', () => {
  it('the oracle shares no code with the engine or calendar', () => {
    const src=readFileSync(join(__dirname, 'oracle.ts'), 'utf8');
    const imports=[...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for(const i of imports) expect(i, i).not.toMatch(/src\/(engine|calendar)|src\/index|luxon/);
  });

  it('agrees on every receipt and total (3,000 random cases)', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const r=both(sc as Parameters<typeof build>[0]);
        expect(r.engine).toEqual(r.oracle);
      }),
      { numRuns: RUNS(3000), seed: 20261222 },
    );
  }, 180_000);

  it('agrees on very long stays (400+ days)', () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer({ min: 400, max: 700 }), (sc, days) => {
        const r=both({ ...(sc as Parameters<typeof build>[0]), drop: 'none', outOfOrder: false, returnMinutes: days * 1440, asOfMode: 'after' });
        expect(r.engine).toEqual(r.oracle);
      }),
      { numRuns: RUNS(60), seed: 7 },
    );
  }, 60_000);
});

export type { Scenario };

describe('differential: the random inputs exercise what matters', () => {
  it('covers chargeable, free, excluded, unpriced and partial days, DST zones and running clocks', () => {
    const stats={ chargeable: 0, free: 0, excluded: 0, unpriced: 0, partial: 0, dstStay: 0, running: 0, warnings: 0, cases: 0 };
    for(const sc of fc.sample(scenarioArb, { numRuns: RUNS(1500), seed: 20261222 })) {
      const r=both(sc as Parameters<typeof build>[0]);
      stats.cases++;
      const days=r.ledger.charges.flatMap((c) => c.days);
      if(days.some((d) => d.status==='CHARGEABLE')) stats.chargeable++;
      if(days.some((d) => d.status==='FREE')) stats.free++;
      if(days.some((d) => d.status.startsWith('EXCLUDED'))) stats.excluded++;
      if(days.some((d) => d.status==='UNPRICED')) stats.unpriced++;
      if(days.some((d) => d.fraction.num!==d.fraction.den)) stats.partial++;
      if(r.ledger.charges.some((c) => c.status==='RUNNING')) stats.running++;
      if(r.ledger.warnings.some((w) => w.severity==='warn')) stats.warnings++;
      // A prorated day across a DST change is 23 h or 25 h long (full-day receipts have den 1).
      if(days.some((d) => d.fraction.den!==1 && d.fraction.den!==86_400_000)) stats.dstStay++;
    }
    console.log(`[oracle] input mix over ${stats.cases} cases:`, JSON.stringify(stats));
    // Each class must appear in a meaningful share of cases, or the 3,000-case check proves little.
    expect(stats.chargeable / stats.cases).toBeGreaterThan(0.2); // about 420 of 1,500 in a full run
    expect(stats.free / stats.cases).toBeGreaterThan(0.3);
    expect(stats.excluded / stats.cases).toBeGreaterThan(0.05);
    expect(stats.unpriced / stats.cases).toBeGreaterThan(0.02);
    expect(stats.partial / stats.cases).toBeGreaterThan(0.1);
    expect(stats.running / stats.cases).toBeGreaterThan(0.05);
    expect(stats.warnings / stats.cases).toBeGreaterThan(0.05);
    expect(stats.dstStay / stats.cases).toBeGreaterThan(0.015); // prorated days 23 h or 25 h long (46 of 1,500)
  }, 120_000);
});

describe('receipts and explanations (1,000 random cases)', () => {
  it('every receipt is internally consistent, explained, and adds up', () => {
    let receipts=0;
    for(const sc of fc.sample(scenarioArb, { numRuns: RUNS(1000), seed: 99 })) {
      const s=sc as Parameters<typeof build>[0];
      const b=build(s);
      // Half the cases carry clause references, which every receipt of that scope must cite.
      const withRefs=receipts % 2===0;
      const terms=withRefs ? { ...b.terms, clauseRefs: { DEMURRAGE: 'Annex A §2', DETENTION: 'Annex A §3', COMBINED: 'Annex A §4' } } : b.terms;
      const l=calculate({ container: { id: CONTAINER, type: b.containerType, shipmentId: 'S' }, events: b.events, terms, port: { code: 'XXPRT', name: 'Port', timeZone: b.zone }, holidayCalendar: { id: 'H', dates: b.holidays }, asOf: b.asOf });
      let ledgerSum=0;
      for(const c of l.charges) {
        let sum=0;
        for(const r of c.days) {
          receipts++;
          sum+=r.amountMinor;
          expect(Number.isSafeInteger(r.amountMinor) && r.amountMinor>=0).toBe(true);
          expect(r.explanation.length).toBeGreaterThan(20);
          if(r.status==='CHARGEABLE') {
            expect(r.tierIndex).toBeTypeOf('number');
            expect(r.rateMinor).toBeTypeOf('number');
            const full=r.fraction.num===r.fraction.den;
            // Full day: the rate. Part day: rate x num/den, rounded half up (checked independently here).
            const expected=full ? r.rateMinor! : Number((BigInt(r.rateMinor!) * BigInt(r.fraction.num) * 2n + BigInt(r.fraction.den)) / (2n * BigInt(r.fraction.den)));
            expect(r.amountMinor).toBe(expected);
            expect(r.explanation).toContain(`Day ${r.dayIndex} of`);
            expect(r.explanation).toContain(`${formatMoney(r.rateMinor!, c.currency)}/day`);
          } else {
            expect(r.amountMinor).toBe(0);
            if(r.status==='FREE' || r.status==='UNPRICED') expect(r.explanation).toContain(`Day ${r.dayIndex} of`);
          }
          if(withRefs) expect(r.clauseRef).toBe(terms.clauseRefs?.[c.scope]);
          else expect(r.clauseRef).toBeUndefined();
        }
        expect(c.totalMinor).toBe(sum);
        ledgerSum+=c.totalMinor;
      }
      expect(l.totalMinor).toBe(ledgerSum);
    }
    expect(receipts / 1000).toBeGreaterThan(process.env.TM_FAST ? 0 : 10); // over 10,000 receipts in a full run
  }, 120_000);
});
