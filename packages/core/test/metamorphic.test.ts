// Metamorphic tests: relations between two runs of the engine that must hold whatever the expected
// numbers are. Each relation catches a class of bug no single golden case would.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculate, TermsSchema, type ChargeRuleInput, type ContainerEvent, type Ledger, type Terms } from '../src/index';

// Mutation testing (Stryker) sets TM_FAST to cut random-case counts; normal runs use the full counts.
const RUNS=(n: number) => (process.env.TM_FAST ? Math.max(20, Math.floor(n / 10)) : n);

const PORT={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const HOLIDAYS={ id: 'H', dates: ['2026-12-25', '2027-01-26'] };
const HOUR=3_600_000;
const T0=Date.parse('2026-12-01T00:00:00+05:30');

const tiersArb=fc.tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 }), fc.array(fc.integer({ min: 0, max: 900_000 }), { minLength: 3, maxLength: 3 })).map(([a, b, r]) => [
  { fromDay: 1, toDay: a, ratePerDayMinor: r[0] as number },
  { fromDay: a + 1, toDay: a + b, ratePerDayMinor: r[1] as number },
  { fromDay: a + b + 1, toDay: null, ratePerDayMinor: r[2] as number },
]);

const ruleArb=(scope: 'DEMURRAGE' | 'DETENTION' | 'COMBINED', partialDay?: 'FULL_DAY' | 'PRORATE_HOURS') =>
  fc.record({
    freeDays: fc.integer({ min: 0, max: 8 }),
    dayCounting: fc.constantFrom('CALENDAR' as const, 'WORKING' as const),
    firstDayConvention: fc.constantFrom('START_DAY_COUNTS' as const, 'NEXT_DAY_COUNTS' as const),
    partialDay: partialDay ? fc.constant(partialDay) : fc.constantFrom('FULL_DAY' as const, 'PRORATE_HOURS' as const),
    tierNumbering: fc.constantFrom('ABSOLUTE' as const, 'AFTER_FREE_TIME' as const),
    exclusionsApplyAfterFreeTime: fc.boolean(),
    tiers: tiersArb,
  }).map((r): ChargeRuleInput => ({
    scope,
    ...({ DEMURRAGE: { startEvent: 'DISCHARGED', endEvent: 'GATE_OUT_FULL' }, DETENTION: { startEvent: 'GATE_OUT_FULL', endEvent: 'GATE_IN_EMPTY' }, COMBINED: { startEvent: 'DISCHARGED', endEvent: 'GATE_IN_EMPTY' } } as const)[scope],
    freeDays: r.freeDays,
    dayCounting: r.dayCounting,
    firstDayConvention: r.firstDayConvention,
    partialDay: r.partialDay,
    tierNumbering: r.tierNumbering,
    exclusionsApplyAfterFreeTime: r.exclusionsApplyAfterFreeTime,
    currency: 'INR',
    tiersByContainerType: { '40HC': r.tiers },
  }));

/** Events at whole hours (so pro-rated amounts are exact for rates divisible by 24). */
const eventsArb=fc.record({ d: fc.integer({ min: 0, max: 40 * 24 }), go: fc.integer({ min: 0, max: 30 * 24 }), gi: fc.integer({ min: 0, max: 30 * 24 }) }).map(({ d, go, gi }) => {
  const iso=(h: number) => new Date(T0 + h * HOUR).toISOString();
  return { D: iso(d), GO: iso(d + go), GI: iso(d + go + gi), end: T0 + (d + go + gi) * HOUR };
});

function terms(rules: ChargeRuleInput[]): Terms {
  return TermsSchema.parse({ id: 'T', name: 'Terms', party: 'LINE', kind: 'DEFAULT', validFrom: '2020-01-01', rules, billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' } });
}

function events(e: { D: string; GO: string; GI: string }, id='MSKU0000001'): ContainerEvent[] {
  return [
    { id: 'e1', containerId: id, kind: 'DISCHARGED', at: e.D, source: 'manual' },
    { id: 'e2', containerId: id, kind: 'GATE_OUT_FULL', at: e.GO, source: 'manual' },
    { id: 'e3', containerId: id, kind: 'GATE_IN_EMPTY', at: e.GI, source: 'manual' },
  ];
}

function run(t: Terms, e: ContainerEvent[], asOf='2028-12-31T00:00:00+05:30', id='MSKU0000001'): Ledger {
  return calculate({ container: { id, type: '40HC', shipmentId: 'S' }, events: e, terms: t, port: PORT, holidayCalendar: HOLIDAYS, asOf });
}

/** What a split tier must not change: each day's date, status, count, tier position, rate and amount. */
const money=(l: Ledger) => ({ total: l.totalMinor, charges: l.charges.map((c) => ({ scope: c.scope, total: c.totalMinor, days: c.days.map((r) => [r.date, r.status, r.dayIndex, r.tierIndex ?? null, r.rateMinor ?? null, r.amountMinor]) })) });

describe('metamorphic relations', () => {
  it('COMBINED equals DEMURRAGE + DETENTION where the maths says so (flat rate, no free time, pro rata, whole hours)', () => {
    // With no free time, one flat rate divisible by 24 and pro-rating, each clock charges rate x hours/24
    // exactly, so splitting the stay at gate-out cannot change the total.
    fc.assert(
      fc.property(eventsArb, fc.integer({ min: 0, max: 40_000 }).map((n) => n * 24), (e, rate) => {
        const flat={ '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: rate }] };
        const base={ freeDays: 0, partialDay: 'PRORATE_HOURS' as const, currency: 'INR', tiersByContainerType: flat };
        const combined=run(terms([{ scope: 'COMBINED', startEvent: 'DISCHARGED', endEvent: 'GATE_IN_EMPTY', ...base }]), events(e));
        const split=run(terms([{ scope: 'DEMURRAGE', startEvent: 'DISCHARGED', endEvent: 'GATE_OUT_FULL', ...base }, { scope: 'DETENTION', startEvent: 'GATE_OUT_FULL', endEvent: 'GATE_IN_EMPTY', ...base }]), events(e));
        const hours=(Date.parse(e.GI) - Date.parse(e.D)) / HOUR;
        expect(combined.totalMinor).toBe((rate / 24) * hours);
        expect(split.totalMinor).toBe(combined.totalMinor);
      }),
      { numRuns: RUNS(300), seed: 11 },
    );
  }, 60_000);

  it('doubling every rate exactly doubles every full-day charge', () => {
    fc.assert(
      fc.property(fc.tuple(ruleArb('DEMURRAGE', 'FULL_DAY'), ruleArb('DETENTION', 'FULL_DAY')), eventsArb, ([dm, dt], e) => {
        const dbl=(r: ChargeRuleInput): ChargeRuleInput => ({ ...r, tiersByContainerType: { '40HC': (r.tiersByContainerType['40HC'] ?? []).map((t) => ({ ...t, ratePerDayMinor: t.ratePerDayMinor * 2 })) } });
        const a=run(terms([dm, dt]), events(e));
        const b=run(terms([dbl(dm), dbl(dt)]), events(e));
        expect(b.charges.map((c) => c.days.map((d) => d.amountMinor))).toEqual(a.charges.map((c) => c.days.map((d) => d.amountMinor * 2)));
        expect(b.totalMinor).toBe(2 * a.totalMinor);
      }),
      { numRuns: RUNS(300), seed: 12 },
    );
  }, 60_000);

  it('a tier that starts after the stay ends changes nothing', () => {
    fc.assert(
      fc.property(fc.tuple(ruleArb('DEMURRAGE'), ruleArb('DETENTION')), eventsArb, fc.integer({ min: 0, max: 5_000_000 }), ([dm, dt], e, rate) => {
        // The stay is at most 101 days (+1 for NEXT_DAY counting), so day 200 is never reached.
        const split=(r: ChargeRuleInput): ChargeRuleInput => {
          const tiers=[...(r.tiersByContainerType['40HC'] ?? [])];
          const last=tiers.pop()!;
          return { ...r, tiersByContainerType: { '40HC': [...tiers, { ...last, toDay: Math.max(last.fromDay, 199) }, { fromDay: Math.max(last.fromDay, 199) + 1, toDay: null, ratePerDayMinor: rate }] } };
        };
        // tierToDay on a receipt legitimately changes (open-ended -> 199); money and classification do not.
        expect(money(run(terms([split(dm), split(dt)]), events(e)))).toEqual(money(run(terms([dm, dt]), events(e))));
      }),
      { numRuns: RUNS(300), seed: 13 },
    );
  }, 60_000);

  it('relabelling the container changes nothing but the id', () => {
    fc.assert(
      fc.property(fc.tuple(ruleArb('DEMURRAGE'), ruleArb('DETENTION')), eventsArb, ([dm, dt], e) => {
        const a=run(terms([dm, dt]), events(e, 'MSKU0000001'), undefined, 'MSKU0000001');
        const b=run(terms([dm, dt]), events(e, 'TGHU7604308'), undefined, 'TGHU7604308');
        expect(b.containerId).toBe('TGHU7604308');
        expect({ ...b, containerId: a.containerId }).toEqual(a);
      }),
      { numRuns: RUNS(200), seed: 14 },
    );
  }, 60_000);

  it('once the container is returned, asOf at the return and a year later give the same charges', () => {
    fc.assert(
      fc.property(fc.tuple(ruleArb('DEMURRAGE'), ruleArb('DETENTION')), ruleArb('COMBINED'), eventsArb, (pair, comb, e) => {
        for(const rules of [pair, [comb]]) {
          const atReturn=run(terms(rules), events(e), e.GI);
          const later=run(terms(rules), events(e), new Date(e.end + 365 * 24 * HOUR).toISOString());
          expect(later.charges).toEqual(atReturn.charges);
          expect(later.totalMinor).toBe(atReturn.totalMinor);
        }
      }),
      { numRuns: RUNS(300), seed: 15 },
    );
  }, 120_000);
});
