import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  attributeGap,
  compareTerms,
  convertMinor,
  differingDimensions,
  heatmap,
  hybridTerms,
  KNOWN_CONTAINER_TYPES,
  scenarioEvents,
  shapley,
  TermsSchema,
  type ChargeRuleInput,
  type Dimension,
  type Port,
  type Terms,
  type TermsInput,
} from '../src/index';

const PORT: Port={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const HOLIDAYS={ id: 'H', dates: ['2026-12-25'], names: { '2026-12-25': 'Christmas' } };
const tiers=(free: number, a: number, b: number) => ({
  '40HC': [
    ...(free>0 ? [{ fromDay: 1, toDay: free, ratePerDayMinor: 0 }] : []),
    { fromDay: free + 1, toDay: free + 5, ratePerDayMinor: a },
    { fromDay: free + 6, toDay: null, ratePerDayMinor: b },
  ],
});
const dem=(free: number, a: number, b: number, extra: Partial<ChargeRuleInput>={}): ChargeRuleInput=>({ scope: 'DEMURRAGE', startEvent: 'DISCHARGED', endEvent: 'GATE_OUT_FULL', freeDays: free, currency: 'INR', tiersByContainerType: tiers(free, a, b), ...extra });
const det=(free: number, a: number, b: number, extra: Partial<ChargeRuleInput>={}): ChargeRuleInput=>({ scope: 'DETENTION', startEvent: 'GATE_OUT_FULL', endEvent: 'GATE_IN_EMPTY', freeDays: free, currency: 'INR', tiersByContainerType: tiers(free, a, b), ...extra });
const comb=(free: number, a: number, b: number, extra: Partial<ChargeRuleInput>={}): ChargeRuleInput=>({ scope: 'COMBINED', startEvent: 'DISCHARGED', endEvent: 'GATE_IN_EMPTY', freeDays: free, currency: 'INR', tiersByContainerType: tiers(free, a, b), ...extra });
const mk=(party: 'LINE' | 'CUSTOMER', rules: ChargeRuleInput[], over: Partial<TermsInput>={}): Terms=>
  TermsSchema.parse({ id: party==='LINE' ? 'L' : 'C', name: party==='LINE' ? 'Line terms' : 'Customer terms', party, kind: 'DEFAULT', validFrom: '2020-01-01', rules, billing: { creditDays: 30, invoiceTrigger: 'ON_EMPTY_RETURN' }, ...over });

const LINE=mk('LINE', [dem(4, 650000, 900000), det(7, 250000, 400000)]);
const CUST=mk('CUSTOMER', [dem(7, 500000, 700000, { dayCounting: 'WORKING' }), det(10, 200000, 300000, { dayCounting: 'WORKING' })]);
const BASE={ dischargeAt: '2026-12-07T09:30:00+05:30', containerType: '40HC', port: PORT, holidayCalendar: HOLIDAYS };

function cellGap(line: Terms, cust: Terms, x: number, y: number, base=BASE) {
  const s=scenarioEvents({ ...base, pickupOffsetDays: x, returnOffsetDays: y });
  return compareTerms({ container: s.container, events: s.events, port: base.port, holidayCalendar: base.holidayCalendar, asOf: s.asOf, lineTerms: line, customerTerms: cust });
}

describe('compareTerms', () => {
  it('identical terms give zero gap on every day', () => {
    const r=cellGap(LINE, { ...LINE, id: 'C', party: 'CUSTOMER' }, 9, 12);
    expect(r.gapMinor).toBe(0);
    expect(r.days.every((d) => d.gapMinor===0 && !d.divergent)).toBe(true);
  });

  it('per-day gaps sum exactly to the totals', () => {
    const r=cellGap(LINE, CUST, 12, 14);
    expect(r.days.reduce((s, d) => s + d.gapMinor, 0)).toBe(r.gapMinor);
    expect(r.gapMinor).toBe(r.lineTotalMinor - r.customerTotalMinor);
    expect(r.days.some((d) => d.divergent && d.why.length===2)).toBe(true);
  });

  it('at-actuals customers mirror the line: zero gap, relabelled receipts', () => {
    const r=cellGap(LINE, mk('CUSTOMER', [], { mode: 'AT_ACTUALS', name: 'At actuals' }), 10, 10);
    expect(r.gapMinor).toBe(0);
    expect(r.customerTotalMinor).toBe(r.lineTotalMinor);
    expect(r.customerLedger.charges[0]?.days[0]?.explanation).toMatch(/^At actuals \(At actuals\): /);
  });

  it('converts currencies with an explicit integer FX table (hand-calculated)', () => {
    // Line: $100/day from day 1, in USD. Customer: ₹8,000/day. 1 USD = 83.25 INR.
    // Dec 1 10:00 → Dec 2 10:00 touches 2 days. Line: 2 × $100 = $200 → 2 × ₹8,325 = ₹16,650 (1665000).
    // Customer: 2 × ₹8,000 = ₹16,000 (1600000). Gap ₹650 = 65000.
    const flat=(rate: number, currency: string): ChargeRuleInput=>({ scope: 'DEMURRAGE', startEvent: 'DISCHARGED', endEvent: 'GATE_OUT_FULL', freeDays: 0, currency, tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: rate }] } });
    const line=mk('LINE', [flat(10000, 'USD')]);
    const cust=mk('CUSTOMER', [flat(800000, 'INR')]);
    const fx={ rates: [{ from: 'USD', to: 'INR', date: '2026-01-01', num: 8325, den: 100 }] };
    const ev=(kind: 'DISCHARGED' | 'GATE_OUT_FULL', at: string)=>({ id: kind, containerId: 'CSQU3054383', kind, at, source: 'manual' as const });
    const base={ container: { id: 'CSQU3054383', type: '40HC', shipmentId: 's' }, events: [ev('DISCHARGED', '2026-12-01T10:00:00+05:30'), ev('GATE_OUT_FULL', '2026-12-02T10:00:00+05:30')], port: PORT, asOf: '2026-12-31T00:00:00+05:30', lineTerms: line, customerTerms: cust };
    const r=compareTerms({ ...base, fx, comparisonCurrency: 'INR' });
    expect([r.lineTotalMinor, r.customerTotalMinor, r.gapMinor]).toEqual([1665000, 1600000, 65000]);
    const missing=compareTerms({ ...base, comparisonCurrency: 'INR' });
    expect(missing.warnings.map((w) => w.code)).toEqual(['FX_RATE_MISSING']);
    expect(missing.confidence).toBe('PARTIAL');
  });
});

describe('convertMinor', () => {
  const table={ rates: [
    { from: 'USD', to: 'INR', date: '2026-01-01', num: 8300, den: 100 },
    { from: 'USD', to: 'INR', date: '2026-06-01', num: 8400, den: 100 },
    { from: 'JPY', to: 'INR', date: '2026-01-01', num: 56, den: 100 },
  ] };
  it('picks the latest rate on or before the date', () => {
    expect(convertMinor(100, 'USD', 'INR', '2026-03-01', table)?.amountMinor).toBe(8300);
    expect(convertMinor(100, 'USD', 'INR', '2026-07-01', table)?.amountMinor).toBe(8400);
    expect(convertMinor(100, 'USD', 'INR', '2025-12-31', table)).toBeNull();
  });
  it('inverts and handles different minor-unit exponents', () => {
    expect(convertMinor(8400, 'INR', 'USD', '2026-07-01', table)).toMatchObject({ amountMinor: 100, inverted: true });
    // ¥1,000 (exp 0) × 0.56 = ₹560 = 56000 paise (exp 2)
    expect(convertMinor(1000, 'JPY', 'INR', '2026-07-01', table)?.amountMinor).toBe(56000);
    // ₹560 → ¥1,000
    expect(convertMinor(56000, 'INR', 'JPY', '2026-07-01', table)?.amountMinor).toBe(1000);
    expect(convertMinor(5, 'INR', 'INR', '2026-07-01')).toEqual({ amountMinor: 5 });
    expect(convertMinor(5, 'USD', 'INR', '2026-07-01')).toBeNull();
  });
});

// ---------- heatmap ----------

const ruleSet=fc.record({
  structure: fc.constantFrom('split', 'combined', 'demOnly'),
  free1: fc.integer({ min: 0, max: 8 }),
  free2: fc.integer({ min: 0, max: 10 }),
  a: fc.integer({ min: 0, max: 900000 }),
  b: fc.integer({ min: 0, max: 900000 }),
  counting: fc.constantFrom('CALENDAR', 'WORKING'),
  first: fc.constantFrom('START_DAY_COUNTS', 'NEXT_DAY_COUNTS'),
  partial: fc.constantFrom('FULL_DAY', 'FULL_DAY', 'PRORATE_HOURS'),
  after: fc.boolean(),
});
type RS=typeof ruleSet extends fc.Arbitrary<infer T> ? T : never;
function termsFrom(party: 'LINE' | 'CUSTOMER', r: RS): Terms {
  const extra={ dayCounting: r.counting, firstDayConvention: r.first, partialDay: r.partial, exclusionsApplyAfterFreeTime: r.after } as Partial<ChargeRuleInput>;
  const rules=r.structure==='combined' ? [comb(r.free1 + r.free2, r.a, r.b, extra)] : r.structure==='demOnly' ? [dem(r.free1, r.a, r.b, extra)] : [dem(r.free1, r.a, r.b, extra), det(r.free2, r.b, r.a, extra)];
  return mk(party, rules);
}

describe('heatmap', () => {
  it('every cell equals compareTerms on the same synthetic container (fast path is exact)', () => {
    fc.assert(
      fc.property(ruleSet, ruleSet, fc.boolean(), fc.integer({ min: 0, max: 400 }), fc.integer({ min: 0, max: 23 }), fc.array(fc.tuple(fc.integer({ min: 0, max: 10 }), fc.integer({ min: 0, max: 10 })), { minLength: 4, maxLength: 4 }), (l, c, actuals, dayOff, hour, cells) => {
        const line=termsFrom('LINE', l);
        const cust=actuals ? mk('CUSTOMER', [], { mode: 'AT_ACTUALS' }) : termsFrom('CUSTOMER', c);
        const dischargeAt=`2026-${String(1 + Math.floor(dayOff / 31) % 12).padStart(2, '0')}-${String(1 + (dayOff % 28)).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00+05:30`;
        const base={ ...BASE, dischargeAt };
        const hm=heatmap(line, cust, base, { from: 0, to: 10 }, { from: 0, to: 10 });
        for(const [x, y] of cells) {
          const r=cellGap(line, cust, x, y, base);
          expect(hm.gap[y]?.[x]).toBe(r.gapMinor);
          expect(hm.line[y]?.[x]).toBe(r.lineTotalMinor);
        }
      }),
      { numRuns: 60 },
    );
  });

  it('50 random cells of the full 31x31 grid equal the engine, in Nhava Sheva and in Rotterdam (DST)', () => {
    const zones=[PORT, { code: 'NLRTM', name: 'Rotterdam', timeZone: 'Europe/Amsterdam' }];
    let checked=0;
    fc.assert(
      fc.property(ruleSet, ruleSet, fc.constantFrom(0, 1), fc.constantFrom('2026-03-20T22:30:00+01:00', '2026-10-20T09:30:00+02:00', '2026-12-07T09:30:00+05:30'), (l, c, zi, dischargeAt) => {
        const base={ ...BASE, port: zones[zi]!, dischargeAt };
        const line=termsFrom('LINE', l);
        const cust=termsFrom('CUSTOMER', c);
        const hm=heatmap(line, cust, base);
        for(const [x, y] of fc.sample(fc.tuple(fc.integer({ min: 0, max: 30 }), fc.integer({ min: 0, max: 30 })), { numRuns: 5, seed: checked })) {
          const r=cellGap(line, cust, x, y, base);
          expect(hm.gap[y]?.[x]).toBe(r.gapMinor);
          expect(hm.customer[y]?.[x]).toBe(r.customerTotalMinor);
          checked++;
        }
      }),
      { numRuns: 10, seed: 41 },
    );
    expect(checked).toBe(50);
  }, 60_000);

  it('reports the worst cell, loss share and break-even boundary', () => {
    const hm=heatmap(LINE, CUST, BASE);
    expect(hm.x).toHaveLength(31);
    expect(hm.y).toHaveLength(31);
    expect(hm.stats.totalCells).toBe(961);
    const flat=hm.gap.flat();
    expect(hm.stats.worst.gapMinor).toBe(Math.max(...flat));
    expect(hm.stats.best.gapMinor).toBe(Math.min(...flat));
    expect(hm.stats.lossCells).toBe(flat.filter((g) => g>0).length);
    expect(hm.stats.lossShareBp).toBe(Math.floor((hm.stats.lossCells * 10000) / 961));
    hm.stats.firstLossY.forEach((y, xi) => {
      const col=hm.gap.map((row) => row[xi] as number);
      expect(y).toBe(col.findIndex((g) => g>0)===-1 ? null : col.findIndex((g) => g>0));
    });
    // No loss when the container is picked up and returned the same day as discharge.
    expect(hm.gap[0]?.[0]).toBe(0);
  });
});

// ---------- attribution ----------

describe('shapley', () => {
  // Random cooperative games: v(mask) for n ≤ 6 players.
  const game=fc.integer({ min: 1, max: 6 }).chain((n) => fc.tuple(fc.constant(n), fc.array(fc.integer({ min: -1_000_000, max: 1_000_000 }), { minLength: 1<<n, maxLength: 1<<n })));

  it('efficiency: shares sum exactly to v(∅) − v(N), with any rounding unit', () => {
    fc.assert(
      fc.property(game, fc.constantFrom(1, 100), ([n, vals], unit) => {
        const full=(1<<n) - 1;
        const adj=vals.slice();
        adj[0]=(adj[0] as number) - (((adj[0] as number) - (adj[full] as number)) % unit); // make the total a multiple of unit
        const r=shapley(n, (m) => adj[m] as number, unit);
        expect(r.shares.reduce((a, b) => a + b, 0)).toBe((adj[0] as number) - (adj[full] as number));
        r.shares.forEach((s) => expect(Math.abs(s % unit)).toBe(0));
        // Rounded shares are within one unit of the exact value.
        r.shares.forEach((s, i) => expect(Math.abs(s - Number(r.numerators[i]) / Number(r.denominator))).toBeLessThan(unit));
      }),
    );
  });

  it('dummy: a player that never changes the value gets exactly 0', () => {
    fc.assert(
      fc.property(game, fc.nat(), ([n, vals], pick) => {
        const i=pick % n;
        const v=(m: number) => vals[m & ~(1<<i)] as number; // ignores player i
        expect(shapley(n, v).numerators[i]).toBe(0n);
      }),
    );
  });

  it('symmetry: interchangeable players get equal exact shares', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 6 }), fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 7, maxLength: 7 }), (n, byCount) => {
        // Value depends only on coalition size → all players symmetric.
        const v=(m: number) => {
          let c=0;
          for(let x=m; x; x&=x - 1) c++;
          return byCount[c] as number;
        };
        const r=shapley(n, v);
        expect(new Set(r.numerators.map(String)).size).toBe(1);
      }),
    );
  });

  it('rejects a total that is not a multiple of the unit', () => {
    expect(() => shapley(1, (m) => (m===0 ? 150 : 0), 100)).toThrow(RangeError);
  });

  it('handles the classic three-player glove game exactly', () => {
    // Players 0 (left glove), 1 and 2 (right gloves): a pair is worth 600. v here is "value still missing".
    const worth=(m: number) => ((m & 1) && (m & 6) ? 600 : 0);
    const r=shapley(3, (m) => 600 - worth(m));
    expect(r.shares).toEqual([400, 100, 100]);
  });
});

describe('attributeGap', () => {
  const gapFor=(x: number, y: number) => (variant: Terms) => cellGap(LINE, variant, x, y).gapMinor;

  it('splits the gap across differing dimensions and sums exactly', () => {
    const a=attributeGap(LINE, CUST, gapFor(12, 14), 'INR');
    expect(a.gapMinor).toBe(cellGap(LINE, CUST, 12, 14).gapMinor);
    expect(a.contributions.reduce((s, c) => s + c.contributionMinor, 0)).toBe(a.gapMinor);
    expect(a.contributions.map((c) => c.dimension).sort()).toEqual(['dayCounting', 'freeDays', 'tiers']);
    expect(a.evaluations).toBe(8);
    for(const c of a.contributions) expect(c.humanReason).toMatch(/costs the forwarder|saves the forwarder|makes no difference/);
  });

  it('a dimension identical in both terms contributes nothing (it is not even evaluated)', () => {
    const cust=mk('CUSTOMER', [{ ...dem(4, 650000, 900000), freeDays: 7 }, det(7, 250000, 400000)]);
    expect(differingDimensions(LINE, cust)).toEqual(['freeDays']);
    const a=attributeGap(LINE, cust, gapFor(10, 10), 'INR');
    expect(a.contributions).toHaveLength(1);
    expect(a.contributions[0]?.contributionMinor).toBe(a.gapMinor);
  });

  it('identical terms: no dimensions, zero gap', () => {
    const a=attributeGap(LINE, { ...LINE, id: 'C', party: 'CUSTOMER' }, gapFor(10, 10), 'INR');
    expect(a).toMatchObject({ gapMinor: 0, contributions: [] });
  });

  it('fully switched hybrid prices exactly like the line (v(N)=0), across structures and conventions', () => {
    fc.assert(
      fc.property(ruleSet, ruleSet, fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 12 }), (l, c, x, y) => {
        const line=termsFrom('LINE', l);
        const cust=termsFrom('CUSTOMER', c);
        const all=new Set<Dimension>(differingDimensions(line, cust));
        expect(cellGap(line, hybridTerms(line, cust, all), x, y).gapMinor).toBe(0);
        const a=attributeGap(line, cust, (v) => cellGap(line, v, x, y).gapMinor, 'INR');
        expect(a.contributions.reduce((s, k) => s + k.contributionMinor, 0)).toBe(a.gapMinor);
      }),
      { numRuns: 40 },
    );
  });

  it('describes structure and boundary differences in words', () => {
    const line=mk('LINE', [comb(10, 500000, 800000)]);
    const cust=mk('CUSTOMER', [dem(4, 700000, 1000000, { firstDayConvention: 'NEXT_DAY_COUNTS' }), det(7, 300000, 450000)]);
    const a=attributeGap(line, cust, (v) => cellGap(line, v, 6, 9).gapMinor, 'INR');
    expect(a.contributions.map((k) => k.dimension)).toContain('structure');
    expect(a.contributions.find((k) => k.dimension==='structure')?.humanReason).toMatch(/demurrage \+ detention, the line's are combined/);
    const b=attributeGap(mk('LINE', [dem(4, 1, 2)]), mk('CUSTOMER', [dem(4, 1, 2, { firstDayConvention: 'NEXT_DAY_COUNTS', tierNumbering: 'ABSOLUTE' })]), () => 0, 'INR');
    expect(b.contributions[0]?.humanReason).toMatch(/next-day start\/full days, the line uses same-day start\/full days/);
  });
});

describe('bug-005: heatmap with bad (unvalidated) terms', () => {
  it('bug-005 never returns NaN; skips an invalid rule exactly like calculate, and reports it', () => {
    const badRate={ ...CUST, rules: CUST.rules.map((r, i) => (i===0 ? { ...r, tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: Number.NaN }] } } : r)) } as Terms;
    const hm=heatmap(LINE, badRate, BASE);
    expect(hm.gap.flat().filter((g) => !Number.isSafeInteger(g))).toEqual([]);
    expect(hm.invalidRules).toEqual([{ party: 'CUSTOMER', scope: 'DEMURRAGE', message: expect.stringMatching(/rate must be a whole, non-negative amount/) }]);
    // Equal to compareTerms on the same terms (which skips the same rule).
    for(const [x, y] of [[0, 0], [10, 12], [30, 30]] as const) expect(hm.gap[y]?.[x]).toBe(cellGap(LINE, badRate, x, y).gapMinor);
    expect(heatmap(LINE, CUST, BASE).invalidRules).toEqual([]);
  });
});
