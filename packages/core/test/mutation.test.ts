// Tests added for surviving mutants (Stryker, debug pass 1D): behaviour that existed but no test
// pinned: warning texts, day counters, receipt fields, reasons, clause selection, validity boundaries,
// tie-breaks, and the epoch-day calendar far from today.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  calculate,
  countDays,
  dateOfEpochDay,
  epochDayOf,
  explain,
  instantFromLocal,
  inZone,
  parseInstant,
  resolveTerms,
  TermsSchema,
  weekdayOfEpochDay,
  type ContainerEvent,
  type Terms,
  type TermsInput,
} from '../src/index';

const PORT={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const C={ id: 'CSQU3054383', type: '40HC', shipmentId: 'S1' };
const ASOF='2027-01-31T00:00:00+05:30';
const TIERS={ '40HC': [{ fromDay: 1, toDay: 3, ratePerDayMinor: 0 }, { fromDay: 4, toDay: 6, ratePerDayMinor: 100000 }, { fromDay: 7, toDay: null, ratePerDayMinor: 200000 }] };
const dem={ scope: 'DEMURRAGE' as const, startEvent: 'DISCHARGED' as const, endEvent: 'GATE_OUT_FULL' as const, freeDays: 3, currency: 'INR', tiersByContainerType: TIERS };
function terms(over: Partial<TermsInput>={}, rules: unknown[]=[dem]): Terms {
  return TermsSchema.parse({ id: 'T', name: 'Line tariff', party: 'LINE', kind: 'DEFAULT', validFrom: '2026-01-01', rules, billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' }, ...over });
}
const ev=(id: string, kind: ContainerEvent['kind'], at: string, containerId=C.id): ContainerEvent=>({ id, containerId, kind, at, source: 'manual' });
const run=(t: Terms, events: ContainerEvent[], asOf=ASOF, port=PORT) => calculate({ container: C, terms: t, port, asOf, events });
const msg=(l: ReturnType<typeof calculate>, code: string) => l.warnings.find((w) => w.code===code)?.message ?? '';

describe('engine: warning texts say what happened and to which event', () => {
  it('event problems', () => {
    const l=run(terms(), [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('x', 'DISCHARGED', '2026-12-01T10:00:00+05:30', 'OTHER0000001'), ev('bad', 'GATE_OUT_FULL', 'yesterday'), ev('late', 'GATE_OUT_FULL', '2027-06-01T10:00:00+05:30'), ev('b', 'DISCHARGED', '2026-12-02T10:00:00+05:30')]);
    expect(msg(l, 'FOREIGN_EVENT')).toBe('Event x belongs to OTHER0000001 and was ignored.');
    expect(msg(l, 'INVALID_EVENT')).toBe('Event bad has an invalid timestamp "yesterday" and was ignored.');
    expect(msg(l, 'EVENT_AFTER_AS_OF')).toBe('Event late (GATE_OUT_FULL) is after the as-of time and was not used.');
    expect(msg(l, 'DUPLICATE_EVENT')).toBe('Duplicate DISCHARGED event b; the earliest one is used for demurrage.');
    expect(msg(l, 'RUNNING')).toBe(`No GATE_OUT_FULL yet; demurrage is counted up to ${ASOF}.`);
    expect(l.charges[0]!.days[0]!.ruleRef).toBe('T#DEMURRAGE');
  });

  it('clock problems', () => {
    expect(msg(run(terms(), []), 'NOT_STARTED')).toBe('The demurrage clock has not started (no DISCHARGED event).');
    expect(msg(run(terms(), [ev('g', 'GATE_OUT_FULL', '2026-12-04T10:00:00+05:30')]), 'MISSING_START_EVENT')).toBe('GATE_OUT_FULL is recorded but DISCHARGED is missing, so demurrage cannot be calculated.');
    const ooo=run(terms(), [ev('a', 'DISCHARGED', '2026-12-05T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-04T10:00:00+05:30')]);
    expect(msg(ooo, 'OUT_OF_ORDER_EVENTS')).toBe('GATE_OUT_FULL (2026-12-04T10:00:00+05:30) is before DISCHARGED (2026-12-05T10:00:00+05:30); no demurrage days are charged until the events are corrected.');
    // Equal instants are not out of order.
    expect(run(terms(), [ev('a', 'DISCHARGED', '2026-12-05T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-05T10:00:00+05:30')]).warnings.map((w) => w.code)).not.toContain('OUT_OF_ORDER_EVENTS');
  });

  it('terms problems', () => {
    const e=[ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-04T10:00:00+05:30')];
    expect(msg(run(terms({ portCodes: ['INMUN'] }), e), 'PORT_NOT_IN_TERMS')).toBe('Line tariff covers INMUN, not INNSA.');
    expect(msg(run(terms({ mode: 'AT_ACTUALS' }, []), e), 'AT_ACTUALS_TERMS')).toBe('Line tariff bills at actuals: the customer is charged exactly what the line charges.');
    expect(msg(run(terms({ validFrom: '2026-12-02' }), e), 'TERMS_NOT_VALID_ON_DATE')).toBe('Line tariff is valid 2026-12-02 to open, but the demurrage clock started on 2026-12-01.');
    expect(msg(run(terms({ validTo: '2026-11-30' }), e), 'TERMS_NOT_VALID_ON_DATE')).toBe('Line tariff is valid 2026-01-01 to 2026-11-30, but the demurrage clock started on 2026-12-01.');
    // Boundaries: starting exactly on validFrom or validTo is valid.
    expect(run(terms({ validFrom: '2026-12-01' }), e).warnings.map((w) => w.code)).not.toContain('TERMS_NOT_VALID_ON_DATE');
    expect(run(terms({ validTo: '2026-12-01' }), e).warnings.map((w) => w.code)).not.toContain('TERMS_NOT_VALID_ON_DATE');
    const noType=calculate({ container: { ...C, type: '45HC' }, terms: terms(), port: PORT, asOf: ASOF, events: e });
    expect(msg(noType, 'NO_TARIFF_FOR_CONTAINER_TYPE')).toBe('Line tariff has no demurrage tariff for 45HC; chargeable days are listed unpriced until one is added.');
    const gapTier=terms({}, [{ ...dem, tierNumbering: 'AFTER_FREE_TIME', tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: 1, ratePerDayMinor: 5 }, { fromDay: 2, toDay: null, ratePerDayMinor: 7 }] } }]);
    expect(run(gapTier, e).warnings.map((w) => w.code)).not.toContain('NO_TIER_FOR_DAY');
  });

  it('a gap in the tiers is reported once with the first uncovered day', () => {
    const raw={ ...terms(), rules: [{ ...terms().rules[0]!, tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: 4, ratePerDayMinor: 0 }, { fromDay: 7, toDay: null, ratePerDayMinor: 100 }] } }] } as Terms;
    const l=run(raw, [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-09T10:00:00+05:30')]);
    expect(l.warnings.filter((w) => w.code==='NO_TIER_FOR_DAY').map((w) => w.message)).toEqual(['Line tariff has no demurrage tier covering day 5 for 40HC.']);
  });

  it('a truncated period and invalid input say so', () => {
    const long=run(terms(), [ev('a', 'DISCHARGED', '2000-01-01T10:00:00+05:30')], '2026-12-01T00:00:00+05:30');
    expect(msg(long, 'TRUNCATED')).toBe('The demurrage period is implausibly long and was cut off at 3660 days.');
    expect(msg(run(terms(), [], 'never'), 'INVALID_AS_OF')).toBe('The as-of time must be an ISO instant with an offset (got "never"), so nothing was calculated.');
    expect(msg(run(terms(), [], ASOF, { ...PORT, timeZone: 'Moon/Base' }), 'INVALID_TIME_ZONE')).toBe('Port INNSA has an unknown time zone "Moon/Base", so days cannot be counted.');
    const bad=run({ ...terms(), rules: [{ ...terms().rules[0]!, dayCounting: 'SOMETIMES' }] } as unknown as Terms, []);
    expect(msg(bad, 'INVALID_RULE')).toBe('The demurrage rule in Line tariff cannot be calculated: dayCounting must be one of CALENDAR, WORKING (got "SOMETIMES").');
    const noRules=run({ ...terms(), rules: undefined } as unknown as Terms, []);
    expect([noRules.charges, noRules.currency]).toEqual([[], 'XXX']);
  });

  it('every bad-tier shape is named', () => {
    const one=(tiers: unknown) => msg(run({ ...terms(), rules: [{ ...terms().rules[0]!, tiersByContainerType: { '40HC': tiers } }] } as unknown as Terms, []), 'INVALID_RULE');
    expect(one('nope')).toMatch(/the 40HC tiers are not a list/);
    expect(one([{ fromDay: 0, toDay: null, ratePerDayMinor: 1 }])).toMatch(/tier starts on day 0/);
    expect(one([{ fromDay: 3, toDay: 2, ratePerDayMinor: 1 }])).toMatch(/tier ends on day 2, before it starts/);
    expect(one([{ fromDay: 1, toDay: 2.5, ratePerDayMinor: 1 }])).toMatch(/tier ends on day 2.5/);
    expect(one([{ fromDay: 1, toDay: 3, ratePerDayMinor: 1 }, { fromDay: 4, toDay: null, ratePerDayMinor: 1 }])).toBe('');
  });
});

describe('engine: counters, receipt fields and clause choice', () => {
  it('counts counted, excluded and chargeable days (including unpriced)', () => {
    // 3 free working days; tiers: days 1-4 at 0, day 5+ at 100. Fri 4 Dec to Thu 10 Dec:
    // Fri d1 F, Sat d2 F, Sun excluded, Mon d3 F, Tue d4 C (rate 0), Wed d5 C 100, Thu d6 C 100.
    const working=terms({}, [{ ...dem, dayCounting: 'WORKING', tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: 4, ratePerDayMinor: 0 }, { fromDay: 5, toDay: null, ratePerDayMinor: 100 }] } }]);
    const e=[ev('a', 'DISCHARGED', '2026-12-04T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-10T10:00:00+05:30')];
    const c=run(working, e).charges[0]!;
    expect(c.days.map((d) => d.status)).toEqual(['FREE', 'FREE', 'EXCLUDED_OFFDAY', 'FREE', 'CHARGEABLE', 'CHARGEABLE', 'CHARGEABLE']);
    expect([c.countedDays, c.excludedDays, c.chargeableDays, c.freeDays, c.totalMinor]).toEqual([6, 1, 3, 3, 200]);
    // No tariff for 20GP: the same days are chargeable but unpriced, and still counted as chargeable.
    const u=calculate({ container: { ...C, type: '20GP' }, terms: working, port: PORT, asOf: ASOF, events: e }).charges[0]!;
    expect(u.days.map((d) => d.status)).toEqual(['FREE', 'FREE', 'EXCLUDED_OFFDAY', 'FREE', 'UNPRICED', 'UNPRICED', 'UNPRICED']);
    expect([u.countedDays, u.excludedDays, u.chargeableDays, u.totalMinor]).toEqual([6, 1, 3, 0]);
  });

  it('receipts carry only the fields that apply (no undefined keys)', () => {
    const l=run(terms({ clauseRefs: { DEMURRAGE: 'Sch. 1' } }), [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-05T10:00:00+05:30')]);
    const [free, , , charged]=l.charges[0]!.days;
    expect(Object.keys(free!).sort()).toEqual(['amountMinor', 'clauseRef', 'date', 'dayIndex', 'endEventId', 'explanation', 'fraction', 'from', 'reasons', 'ruleRef', 'startEventId', 'status', 'to']);
    expect(charged).toMatchObject({ endEventId: 'g', startEventId: 'a', tierIndex: 2, tierFromDay: 4, tierToDay: 6, rateMinor: 100000, clauseRef: 'Sch. 1' });
    const running=run(terms(), [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30')]);
    expect(Object.keys(running.charges[0]!.days[0]!)).not.toContain('endEventId');
    expect(Object.keys(running.charges[0]!.days[0]!)).not.toContain('clauseRef');
  });

  it('cites the clause for the field that decided the day', () => {
    const refs={ 'DEMURRAGE.freeDays': 'cl. 2.1', 'DEMURRAGE.tiers': 'cl. 2.2', 'DEMURRAGE.dayCounting': 'cl. 2.3' };
    const t=terms({ clauseRefs: refs }, [{ ...dem, dayCounting: 'WORKING' }]);
    // Fri 4 Dec (day 1), Sat 5 (2), Sun 6 excluded, Mon 7 (3), Tue 8 (4, tier 2).
    const days=run(t, [ev('a', 'DISCHARGED', '2026-12-04T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-08T10:00:00+05:30')]).charges[0]!.days;
    expect(days.map((d) => [d.status, d.clauseRef])).toEqual([['FREE', 'cl. 2.1'], ['FREE', 'cl. 2.1'], ['EXCLUDED_OFFDAY', 'cl. 2.3'], ['FREE', 'cl. 2.1'], ['CHARGEABLE', 'cl. 2.2']]);
    const unpriced=calculate({ container: { ...C, type: '20RF' }, terms: t, port: PORT, asOf: ASOF, events: [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('g', 'GATE_OUT_FULL', '2026-12-05T10:00:00+05:30')] });
    expect(unpriced.charges[0]!.days.at(-1)).toMatchObject({ status: 'UNPRICED', clauseRef: 'cl. 2.2' });
  });

  it('same-instant events: the lowest id is used, the other is the duplicate', () => {
    const at='2026-12-01T10:00:00+05:30';
    for(const order of [['b', 'a'], ['a', 'b']]) {
      const l=run(terms(), order.map((id) => ev(id, 'DISCHARGED', at)));
      expect(l.charges[0]!.startEventId).toBe('a');
      expect(l.warnings.find((w) => w.code==='DUPLICATE_EVENT')?.eventId).toBe('b');
    }
  });
});

describe('countDays: reasons, flags and the instants each day covers', () => {
  const rule=(over: Record<string, unknown>={}) => ({ freeDays: 2, dayCounting: 'WORKING' as const, weeklyOffDays: [0], firstDayConvention: 'START_DAY_COUNTS' as const, partialDay: 'FULL_DAY' as const, exclusionsApplyAfterFreeTime: false, ...over });
  it('full days: reasons for each kind of day, first day clipped to the start, last to the end', () => {
    // Sat 5 Dec 10:00 to Tue 8 Dec 15:00: Sat day 1, Sun excluded, Mon day 2, Tue day 3 (chargeable).
    const r=countDays({ rule: rule(), timeZone: 'Asia/Kolkata', holidays: [], startAt: '2026-12-05T10:00:00+05:30', endAt: '2026-12-08T15:00:00+05:30', asOf: ASOF });
    expect(r.days.map((d) => d.reasons)).toEqual([
      ['START_DAY', 'WITHIN_FREE_TIME'],
      ['WEEKLY_OFF_DAY', 'EXCLUDED_DURING_FREE_TIME'],
      ['WITHIN_FREE_TIME'],
      ['FREE_TIME_EXHAUSTED'],
    ]);
    expect(r.days.map((d) => [d.from, d.to])).toEqual([
      ['2026-12-05T10:00:00.000+05:30', '2026-12-06T00:00:00.000+05:30'],
      ['2026-12-06T00:00:00.000+05:30', '2026-12-07T00:00:00.000+05:30'],
      ['2026-12-07T00:00:00.000+05:30', '2026-12-08T00:00:00.000+05:30'],
      ['2026-12-08T00:00:00.000+05:30', '2026-12-08T15:00:00.000+05:30'],
    ]);
    expect(r.days.every((d) => d.fraction.num===1 && d.fraction.den===1)).toBe(true);
    expect([r.empty, r.truncated, r.running]).toEqual([false, false, false]);
  });

  it('after free time: excluded with the flag, charged despite exclusion without it', () => {
    const go=(after: boolean) => countDays({ rule: rule({ freeDays: 1, exclusionsApplyAfterFreeTime: after }), timeZone: 'Asia/Kolkata', startAt: '2026-12-05T10:00:00+05:30', endAt: '2026-12-06T15:00:00+05:30', asOf: ASOF }).days[1]!.reasons;
    expect(go(true)).toEqual(['WEEKLY_OFF_DAY', 'EXCLUDED_AFTER_FREE_TIME']);
    expect(go(false)).toEqual(['WEEKLY_OFF_DAY', 'FREE_TIME_EXHAUSTED', 'CHARGED_DESPITE_EXCLUSION']);
  });

  it('next-day, part-day and running reasons; the running flag only on the last day', () => {
    const r=countDays({ rule: rule({ dayCounting: 'CALENDAR', firstDayConvention: 'NEXT_DAY_COUNTS', partialDay: 'PRORATE_HOURS', freeDays: 0 }), timeZone: 'Asia/Kolkata', startAt: '2026-12-01T10:00:00+05:30', asOf: '2026-12-03T06:00:00+05:30' });
    expect(r.days.map((d) => d.reasons)).toEqual([['NEXT_DAY_CONVENTION', 'FREE_TIME_EXHAUSTED'], ['PARTIAL_DAY', 'RUNNING_TO_AS_OF', 'FREE_TIME_EXHAUSTED']]);
    expect(r.days[1]!.fraction).toEqual({ num: 6 * 3_600_000, den: 24 * 3_600_000 });
    expect(r.running).toBe(true);
  });

  it('empty when nothing is counted, in both modes', () => {
    for(const partialDay of ['FULL_DAY', 'PRORATE_HOURS'] as const) {
      const same=countDays({ rule: rule({ firstDayConvention: 'NEXT_DAY_COUNTS', partialDay }), timeZone: 'Asia/Kolkata', startAt: '2026-12-01T10:00:00+05:30', endAt: '2026-12-01T20:00:00+05:30', asOf: ASOF });
      expect([same.days.length, same.empty], partialDay).toEqual([0, true]);
    }
  });
});

describe('terms resolution: texts, validity boundaries and tie-breaks', () => {
  const mk=(id: string, over: Partial<TermsInput>) => terms({ id, name: id, ...over });
  it('explains each level and the boundaries of validity', () => {
    const q={ party: 'LINE' as const, counterpartyId: 'L1', portCode: 'INNSA', onDate: '2026-06-30' };
    const r=resolveTerms([mk('A', { kind: 'PORT_TARIFF' }), mk('B', { kind: 'DEFAULT' }), mk('C', { kind: 'CONTRACT', counterpartyId: 'L1', portCodes: ['INNSA'] }), mk('D', { kind: 'CONTRACT', counterpartyId: 'L1' }), mk('E', { kind: 'DEFAULT', portCodes: ['INMUN'] })], q);
    expect(r.considered.map((c) => c.why)).toEqual(['eligible as the port tariff', 'eligible as the default terms', 'eligible as a contract with this counterparty for this port', 'eligible as a contract with this counterparty covering all ports', 'covers INMUN, not INNSA']);
    expect(r.terms?.id).toBe('C');
    // Valid on validFrom and on validTo, not a day outside.
    expect(resolveTerms([mk('V', { validFrom: '2026-06-30' })], q).terms?.id).toBe('V');
    expect(resolveTerms([mk('V', { validTo: '2026-06-30' })], q).terms?.id).toBe('V');
    expect(resolveTerms([mk('V', { validFrom: '2026-07-01' })], q).considered[0]?.why).toBe('not valid until 2026-07-01');
    expect(resolveTerms([mk('V', { validTo: '2026-06-29' })], q).considered[0]?.why).toBe('expired on 2026-06-29');
  });

  it('ties: latest validFrom first, then the lowest id', () => {
    const q={ party: 'LINE' as const, portCode: 'INNSA', onDate: '2026-06-30' };
    expect(resolveTerms([mk('Z', { validFrom: '2026-01-01' }), mk('Y', { validFrom: '2026-03-01' })], q).terms?.id).toBe('Y');
    expect(resolveTerms([mk('Y', { validFrom: '2026-03-01' }), mk('Z', { validFrom: '2026-01-01' })], q).terms?.id).toBe('Y');
    expect(resolveTerms([mk('N', {}), mk('M', {}), mk('O', {})], q).terms?.id).toBe('M');
    expect(resolveTerms([mk('M', {}), mk('N', {})], q).reason).toBe('Chose "M": the default terms (valid 2026-01-01 → open), ranked above 1 other eligible terms.');
  });
});

describe('calendar arithmetic far from today', () => {
  it('epoch days agree with Date.UTC from 1600 to 2500, both ways, with weekdays', () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(1600, 0, 1) / 86_400_000, max: Date.UTC(2500, 11, 31) / 86_400_000 }), (n) => {
        const iso=new Date(n * 86_400_000).toISOString().slice(0, 10);
        expect(epochDayOf(iso)).toBe(n);
        expect(dateOfEpochDay(n)).toBe(iso);
        expect(weekdayOfEpochDay(n)).toBe(new Date(n * 86_400_000).getUTCDay());
      }),
      { numRuns: process.env.TM_FAST ? 300 : 3000, seed: 51 },
    );
    for(const iso of ['2100-02-28', '2100-03-01', '2000-02-29', '1900-03-01', '1969-12-31', '0999-12-31']) expect(dateOfEpochDay(epochDayOf(iso))).toBe(iso);
  });

  it('time helpers report bad input in words', () => {
    expect(() => parseInstant('2026-12-01T10:00:00')).toThrow('Invalid ISO instant (an explicit offset is required): 2026-12-01T10:00:00');
    expect(() => inZone('2026-12-01T10:00:00Z', 'Moon/Base')).toThrow('Unknown IANA time zone: Moon/Base');
    expect(() => instantFromLocal('2026-12-01', '10:00', 'Moon/Base')).toThrow('Unknown IANA time zone: Moon/Base');
    expect(() => instantFromLocal('2026-13-01', '10:00', 'Asia/Kolkata')).toThrow('Invalid local date/time: 2026-13-01 10:00');
  });

  it('an open-ended tier reads "N+", a closed one "N–M"', () => {
    const base={ scope: 'DEMURRAGE' as const, status: 'CHARGEABLE' as const, date: '2026-12-08', dayIndex: 8, freeDays: 3, termsName: 'T', currency: 'INR', containerType: '40HC', tierNumbering: 'ABSOLUTE' as const, fraction: { num: 1, den: 1 }, amountMinor: 200000, reasons: [], tierIndex: 3, tierFromDay: 7, rateMinor: 200000 };
    expect(explain({ ...base, tierToDay: null })).toContain('days 7+');
    expect(explain({ ...base, tierToDay: undefined })).toContain('days 7+');
    expect(explain({ ...base, tierToDay: 9 })).toContain('days 7–9');
  });
});
