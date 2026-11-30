import { describe, expect, it } from 'vitest';
import {
  calculate,
  countDays,
  explain,
  findTier,
  resolveTerms,
  TermsSchema,
  addDays,
  daysBetween,
  formatDate,
  localDate,
  parseInstant,
  inZone,
  instantFromLocal,
  localDateTime,
  type ContainerEvent,
  type CountingRule,
  type Port,
  type Terms,
  type TermsInput,
} from '../src/index';

const PORT: Port={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const CONTAINER={ id: 'CSQU3054383', type: '40HC', shipmentId: 'S1' };
const rule={
  scope: 'DEMURRAGE' as const,
  startEvent: 'DISCHARGED' as const,
  endEvent: 'GATE_OUT_FULL' as const,
  freeDays: 3,
  currency: 'INR',
  tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: 3, ratePerDayMinor: 0 }, { fromDay: 4, toDay: null, ratePerDayMinor: 100000 }] },
};
function mkTerms(over: Partial<TermsInput>={}): Terms {
  return TermsSchema.parse({ id: 'T', name: 'Line tariff', party: 'LINE', kind: 'DEFAULT', validFrom: '2026-01-01', rules: [rule], billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' }, ...over });
}
const ev=(id: string, kind: ContainerEvent['kind'], at: string, containerId=CONTAINER.id): ContainerEvent=>({ id, containerId, kind, at, source: 'manual' });
const ASOF='2027-01-01T00:00:00+05:30';

describe('time helpers', () => {
  it('works in explicit zones', () => {
    expect(localDate('2026-12-01T20:00:00Z', 'Asia/Kolkata')).toBe('2026-12-02');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-12-01', '2027-01-01')).toBe(31);
    expect(formatDate('2026-12-25')).toBe('Fri 25 Dec 2026');
  });
  it('rejects naive or invalid instants and zones', () => {
    expect(() => parseInstant('2026-12-01T10:00:00')).toThrow(RangeError);
    expect(() => parseInstant('2026-12-41T10:00:00Z')).toThrow(RangeError);
    expect(() => inZone('2026-12-01T10:00:00Z', 'Nowhere/City')).toThrow(RangeError);
  });
  it('converts wall-clock times at a port to instants and back (gate logs are local)', () => {
    expect(instantFromLocal('2026-11-21', '14:30', 'Asia/Kolkata')).toBe('2026-11-21T14:30:00+05:30');
    expect(localDateTime('2026-11-21T09:00:00Z', 'Asia/Kolkata')).toEqual({ date: '2026-11-21', time: '14:30' });
    // Rotterdam: winter +01:00, summer +02:00, and the spring-forward gap moves forward.
    expect(instantFromLocal('2026-01-15', '08:00', 'Europe/Amsterdam')).toBe('2026-01-15T08:00:00+01:00');
    expect(instantFromLocal('2026-07-15', '08:00', 'Europe/Amsterdam')).toBe('2026-07-15T08:00:00+02:00');
    expect(instantFromLocal('2026-03-29', '02:30', 'Europe/Amsterdam')).toBe('2026-03-29T03:30:00+02:00');
    expect(() => instantFromLocal('2026-02-30', '08:00', 'Asia/Kolkata')).toThrow(RangeError);
    expect(() => instantFromLocal('2026-02-10', '08:00', 'Mars/Base')).toThrow(RangeError);
  });
});

describe('countDays', () => {
  const r: CountingRule={ freeDays: 1, dayCounting: 'CALENDAR', weeklyOffDays: [0], firstDayConvention: 'START_DAY_COUNTS', partialDay: 'FULL_DAY', exclusionsApplyAfterFreeTime: false };
  it('returns an empty result when the end is not after the start', () => {
    const res=countDays({ rule: r, timeZone: 'Asia/Kolkata', startAt: '2026-12-05T10:00:00+05:30', endAt: '2026-12-01T10:00:00+05:30', asOf: ASOF });
    expect(res).toMatchObject({ empty: true, days: [], running: false });
  });
  it('runs to asOf and marks the last day', () => {
    const res=countDays({ rule: r, timeZone: 'Asia/Kolkata', startAt: '2026-12-01T10:00:00+05:30', asOf: '2026-12-02T09:00:00+05:30' });
    expect(res.running).toBe(true);
    expect(res.days.map((d) => d.status)).toEqual(['FREE', 'CHARGEABLE']);
    expect(res.days[1]?.reasons).toContain('RUNNING_TO_AS_OF');
  });
  it('clips the first and last records to the event instants', () => {
    const res=countDays({ rule: r, timeZone: 'Asia/Kolkata', startAt: '2026-12-01T10:00:00+05:30', endAt: '2026-12-02T09:00:00+05:30', asOf: ASOF });
    expect(res.days[0]?.from).toBe('2026-12-01T10:00:00.000+05:30');
    expect(res.days[1]?.to).toBe('2026-12-02T09:00:00.000+05:30');
  });
  it('truncates absurd periods in both modes', () => {
    for(const partialDay of ['FULL_DAY', 'PRORATE_HOURS'] as const) {
      const res=countDays({ rule: { ...r, partialDay }, timeZone: 'Asia/Kolkata', startAt: '2026-01-01T00:00:00Z', endAt: '2026-03-01T00:00:00Z', asOf: ASOF, maxDays: 10 });
      expect(res.truncated).toBe(true);
      expect(res.days).toHaveLength(10);
    }
  });
  it('PRORATE with NEXT_DAY_COUNTS and an end before the next midnight is empty', () => {
    const res=countDays({ rule: { ...r, partialDay: 'PRORATE_HOURS', firstDayConvention: 'NEXT_DAY_COUNTS' }, timeZone: 'Asia/Kolkata', startAt: '2026-12-01T10:00:00+05:30', endAt: '2026-12-01T20:00:00+05:30', asOf: ASOF });
    expect(res.empty).toBe(true);
  });
});

describe('calculate: data problems become warnings, not exceptions', () => {
  it('ignores events for other containers and invalid timestamps', () => {
    const l=calculate({
      container: CONTAINER,
      terms: mkTerms(),
      port: PORT,
      asOf: ASOF,
      events: [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('b', 'GATE_OUT_FULL', '2026-12-02T10:00:00+05:30', 'MSKU9070323'), ev('c', 'GATE_OUT_FULL', 'yesterday')],
    });
    expect(l.warnings.map((w) => w.code).sort()).toEqual(['FOREIGN_EVENT', 'INVALID_EVENT', 'RUNNING']);
    expect(l.confidence).toBe('PARTIAL');
  });

  it('flags terms that do not cover the port', () => {
    const l=calculate({ container: CONTAINER, terms: mkTerms({ portCodes: ['INMUN'] }), port: PORT, asOf: ASOF, events: [] });
    expect(l.warnings.map((w) => w.code)).toContain('PORT_NOT_IN_TERMS');
  });

  it('marks days beyond the last tier as unpriced (unvalidated terms)', () => {
    const t=mkTerms();
    const broken: Terms={ ...t, rules: [{ ...t.rules[0]!, tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: 4, ratePerDayMinor: 100 }] } }] };
    const l=calculate({ container: CONTAINER, terms: broken, port: PORT, asOf: ASOF, events: [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('b', 'GATE_OUT_FULL', '2026-12-06T10:00:00+05:30')] });
    expect(l.charges[0]?.days.map((d) => d.status)).toEqual(['FREE', 'FREE', 'FREE', 'CHARGEABLE', 'UNPRICED', 'UNPRICED']);
    expect(l.warnings.filter((w) => w.code==='NO_TIER_FOR_DAY')).toHaveLength(1);
    expect(l.charges[0]?.days[4]?.explanation).toMatch(/no rate/);
  });

  it('warns when a period is truncated', () => {
    const l=calculate({ container: CONTAINER, terms: mkTerms(), port: PORT, asOf: '2040-01-01T00:00:00Z', events: [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30')] });
    expect(l.warnings.map((w) => w.code)).toContain('TRUNCATED');
  });

  it('flags terms that expired before the clock started', () => {
    const l=calculate({ container: CONTAINER, terms: mkTerms({ validTo: '2026-06-30' }), port: PORT, asOf: ASOF, events: [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30')] });
    expect(l.warnings.map((w) => w.code)).toContain('TERMS_NOT_VALID_ON_DATE');
  });

  // bug-004: calculate used to throw RangeError for these ("programmer errors"). The spec requires the
  // engine to return warnings and never throw: a port's zone and the clock come from data and callers.
  it('bug-004 never throws: an invalid asOf or time zone gives an empty ledger with a warning', () => {
    const events=[ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30')];
    for(const [asOf, zone, code] of [['now', 'Asia/Kolkata', 'INVALID_AS_OF'], ['', 'Asia/Kolkata', 'INVALID_AS_OF'], ['2026-13-45T00:00:00Z', 'Asia/Kolkata', 'INVALID_AS_OF'], [ASOF, 'Bad/Zone', 'INVALID_TIME_ZONE'], [ASOF, '', 'INVALID_TIME_ZONE']] as const) {
      const l=calculate({ container: CONTAINER, terms: mkTerms(), port: { ...PORT, timeZone: zone }, asOf, events });
      expect(l.warnings.map((w) => w.code), `${asOf} ${zone}`).toContain(code);
      expect([l.totalMinor, l.charges.length, l.confidence]).toEqual([0, 0, 'PARTIAL']);
    }
  });

  it('bug-004 never returns NaN, undefined or a negative charge for unvalidated bad rules', () => {
    const events=[ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('b', 'GATE_OUT_FULL', '2026-12-20T10:00:00+05:30'), ev('c', 'GATE_IN_EMPTY', 'not-a-date')];
    const good=mkTerms().rules[0]!;
    const bad: Record<string, unknown>[]=[
      { freeDays: Number.NaN },
      { freeDays: -3 },
      { freeDays: Number.POSITIVE_INFINITY },
      { freeDays: 2.5 },
      { tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: Number.NaN }] } },
      { tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: -500 }] } },
      { tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: 1e300 }] } },
      { tiersByContainerType: { '40HC': [{ fromDay: Number.NaN, toDay: null, ratePerDayMinor: 100 }] } },
      { dayCounting: 'SOMETIMES' },
      { partialDay: '' },
      { firstDayConvention: 'YESTERDAY' },
      { tierNumbering: 'RANDOM' },
      { weeklyOffDays: [9] },
    ];
    for(const over of bad) {
      const terms={ ...mkTerms(), rules: [{ ...good, ...over }] } as unknown as Terms;
      let l: ReturnType<typeof calculate> | undefined;
      expect(() => {
        l=calculate({ container: CONTAINER, terms, port: PORT, asOf: ASOF, events });
      }, JSON.stringify(over)).not.toThrow();
      expect(l!.warnings.map((w) => w.code), JSON.stringify(over)).toContain('INVALID_RULE');
      expect(Number.isSafeInteger(l!.totalMinor) && l!.totalMinor>=0, JSON.stringify(over)).toBe(true);
      for(const c of l!.charges) {
        expect(Number.isSafeInteger(c.totalMinor) && c.totalMinor>=0).toBe(true);
        for(const d of c.days) expect(Number.isSafeInteger(d.amountMinor) && d.amountMinor>=0).toBe(true);
      }
    }
    // Largest allowed rate, longest counted stay, three rules: the total stays an exact integer.
    // 1e11 x 3660 days x 3 rules = 1.098e15 < Number.MAX_SAFE_INTEGER (9.007e15).
    const huge={ ...good, freeDays: 0, tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: 1e11 }] } };
    const maxTerms={ ...mkTerms(), rules: [huge, { ...huge, scope: 'DETENTION', startEvent: 'GATE_OUT_FULL', endEvent: 'GATE_IN_EMPTY' }, { ...huge, scope: 'COMBINED', startEvent: 'DISCHARGED', endEvent: 'GATE_IN_EMPTY' }] } as unknown as Terms;
    const long=[ev('a', 'DISCHARGED', '2020-01-01T10:00:00+05:30'), ev('b', 'GATE_OUT_FULL', '2025-01-01T10:00:00+05:30')];
    const max=calculate({ container: CONTAINER, terms: maxTerms, port: PORT, asOf: '2035-01-01T00:00:00+05:30', events: long });
    expect(Number.isSafeInteger(max.totalMinor)).toBe(true);
    expect(max.totalMinor).toBe(max.charges.reduce((s, c) => s + c.days.reduce((a, d) => a + d.amountMinor, 0), 0));
    expect(max.warnings.map((w) => w.code)).toContain('TRUNCATED');
    // The schema enforces the same cap, so the editor and imports reject it up front.
    expect(TermsSchema.safeParse({ ...mkTerms(), rules: [{ ...good, tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: 1e11 + 1 }] } }] }).success).toBe(false);
    // The valid rule alongside a bad one is still calculated.
    const mixed={ ...mkTerms(), rules: [{ ...good, freeDays: Number.NaN, scope: 'DETENTION' }, good] } as unknown as Terms;
    const l=calculate({ container: CONTAINER, terms: mixed, port: PORT, asOf: ASOF, events });
    expect(l.charges.find((c) => c.scope==='DEMURRAGE')?.totalMinor).toBeGreaterThan(0);
  });

  it('orders same-instant events by id deterministically', () => {
    const at='2026-12-01T10:00:00+05:30';
    const l=calculate({ container: CONTAINER, terms: mkTerms(), port: PORT, asOf: ASOF, events: [ev('z', 'DISCHARGED', at), ev('a', 'DISCHARGED', at), ev('m', 'DISCHARGED', at)] });
    expect(l.charges[0]?.startEventId).toBe('a');
  });

  it('cites the scope-level clause when no field-level clause exists', () => {
    const l=calculate({ container: CONTAINER, terms: mkTerms({ clauseRefs: { DEMURRAGE: 'Sch. B' } }), port: PORT, asOf: ASOF, events: [ev('a', 'DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('b', 'GATE_OUT_FULL', '2026-12-01T12:00:00+05:30')] });
    expect(l.charges[0]?.days[0]?.clauseRef).toBe('Sch. B');
    expect(l.charges[0]?.days[0]?.explanation).toContain('under Line tariff Sch. B');
  });
});

describe('findTier', () => {
  const tiers=[{ fromDay: 1, toDay: 2, ratePerDayMinor: 1 }, { fromDay: 3, toDay: null, ratePerDayMinor: 2 }];
  it('finds open-ended and bounded tiers', () => {
    expect(findTier(tiers, 2)?.index).toBe(1);
    expect(findTier(tiers, 99)?.index).toBe(2);
    expect(findTier(tiers, 0)).toBeUndefined();
  });
});

describe('explain', () => {
  const base={ scope: 'DETENTION' as const, date: '2026-12-06', dayIndex: 5, freeDays: 3, termsName: 'X', currency: 'INR', containerType: '40HC', tierNumbering: 'ABSOLUTE' as const, fraction: { num: 1, den: 1 }, amountMinor: 0, reasons: [] };
  it('describes single-day tiers and part days with minutes', () => {
    const s=explain({ ...base, status: 'CHARGEABLE', tierIndex: 2, tierFromDay: 5, tierToDay: 5, rateMinor: 100000, fraction: { num: 5_400_000, den: 86_400_000 }, amountMinor: 6250 });
    expect(s).toBe('Day 5 of detention (Sun 6 Dec 2026): tier 2 (day 5) at ₹1,000/day under X. Part day: 1h 30m of 24h (6%), charged ₹62.50.');
  });
  it('describes holidays without a name and excluded off-days', () => {
    expect(explain({ ...base, status: 'EXCLUDED_HOLIDAY', dayIndex: null, reasons: ['HOLIDAY', 'EXCLUDED_DURING_FREE_TIME'] })).toBe('Sun 6 Dec 2026 is not counted for detention: holiday, not counted during free time under X.');
    expect(explain({ ...base, status: 'EXCLUDED_OFFDAY', dayIndex: null, reasons: ['WEEKLY_OFF_DAY', 'EXCLUDED_AFTER_FREE_TIME'] })).toContain('weekly off-day (Sunday), excluded even after free time');
  });
  it('labels combined scopes', () => {
    expect(explain({ ...base, scope: 'COMBINED', status: 'FREE', dayIndex: 1 })).toContain('combined D&D');
  });
});

describe('resolveTerms', () => {
  const t=(over: Partial<TermsInput>) => mkTerms({ id: 'x', name: 'x', ...over });
  const candidates=[
    t({ id: 'default', name: 'Default', kind: 'DEFAULT' }),
    t({ id: 'tariff', name: 'Nhava Sheva tariff', kind: 'PORT_TARIFF', portCodes: ['INNSA'] }),
    t({ id: 'contract-all', name: 'Meridian contract (all ports)', kind: 'CONTRACT', counterpartyId: 'L1' }),
    t({ id: 'contract-nsa', name: 'Meridian contract INNSA', kind: 'CONTRACT', counterpartyId: 'L1', portCodes: ['INNSA'] }),
    t({ id: 'contract-old', name: 'Meridian contract INNSA 2025', kind: 'CONTRACT', counterpartyId: 'L1', portCodes: ['INNSA'], validFrom: '2025-01-01', validTo: '2025-12-31' }),
    t({ id: 'other', name: 'Other line', kind: 'CONTRACT', counterpartyId: 'L2', portCodes: ['INNSA'] }),
    t({ id: 'mundra', name: 'Mundra tariff', kind: 'PORT_TARIFF', portCodes: ['INMUN'] }),
    t({ id: 'future', name: 'Future', kind: 'CONTRACT', counterpartyId: 'L1', validFrom: '2030-01-01' }),
    t({ id: 'cust', name: 'Customer terms', party: 'CUSTOMER', kind: 'DEFAULT' }),
  ];
  const q={ party: 'LINE' as const, counterpartyId: 'L1', portCode: 'INNSA', onDate: '2026-12-01' };

  it('prefers a port-specific contract and explains why', () => {
    const r=resolveTerms(candidates, q);
    expect(r.terms?.id).toBe('contract-nsa');
    expect(r.level).toBe('CONTRACT_FOR_PORT');
    expect(r.reason).toMatch(/Meridian contract INNSA.*ranked above 3 other/);
    const why=Object.fromEntries(r.considered.map((c) => [c.termsId, c.why]));
    expect(why['contract-old']).toMatch(/expired/);
    expect(why['other']).toMatch(/counterparty L2/);
    expect(why['mundra']).toMatch(/not INNSA/);
    expect(why['future']).toMatch(/not valid until/);
    expect(why['cust']).toMatch(/party CUSTOMER/);
  });

  it('falls back through the precedence levels', () => {
    expect(resolveTerms(candidates.filter((c) => c.id!=='contract-nsa'), q).terms?.id).toBe('contract-all');
    expect(resolveTerms(candidates.filter((c) => !c.id.startsWith('contract')), q).terms?.id).toBe('tariff');
    expect(resolveTerms([candidates[0]!], q).terms?.id).toBe('default');
  });

  it('breaks ties by latest validFrom, then id', () => {
    const a=t({ id: 'b', kind: 'DEFAULT', validFrom: '2026-01-01' });
    const b=t({ id: 'a', kind: 'DEFAULT', validFrom: '2026-01-01' });
    const c=t({ id: 'c', kind: 'DEFAULT', validFrom: '2026-06-01' });
    expect(resolveTerms([a, b], q).terms?.id).toBe('a');
    expect(resolveTerms([a, b, c], q).terms?.id).toBe('c');
  });

  it('says when nothing applies', () => {
    const r=resolveTerms([candidates[6]!], q);
    expect(r.terms).toBeUndefined();
    expect(r.reason).toMatch(/No line terms apply at INNSA/);
  });
});
