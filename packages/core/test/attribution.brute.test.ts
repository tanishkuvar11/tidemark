// Shapley attribution checked by brute force: enumerate every ordering of the differing dimensions,
// average the marginal contributions exactly (bigint rationals), and compare with attributeGap.
// The coalition game itself (hybridTerms) is the product's definition; the averaging is independent.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { attributeGap, compareTerms, differingDimensions, hybridTerms, TermsSchema, type ChargeRuleInput, type Dimension, type Terms } from '../src/index';

// Mutation testing (Stryker) sets TM_FAST to cut random-case counts; normal runs use the full counts.
const RUNS=(n: number) => (process.env.TM_FAST ? Math.max(20, Math.floor(n / 10)) : n);

const PORT={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const CONTAINER={ id: 'MSKU0000001', type: '40HC', shipmentId: 'S' };
const EVENTS=[
  { id: 'e1', containerId: CONTAINER.id, kind: 'DISCHARGED' as const, at: '2026-12-01T10:00:00+05:30', source: 'manual' as const },
  { id: 'e2', containerId: CONTAINER.id, kind: 'GATE_OUT_FULL' as const, at: '2026-12-14T18:00:00+05:30', source: 'manual' as const },
  { id: 'e3', containerId: CONTAINER.id, kind: 'GATE_IN_EMPTY' as const, at: '2026-12-30T09:00:00+05:30', source: 'manual' as const },
];
const HOLIDAYS={ id: 'H', dates: ['2026-12-25'] };

const tiers=(a: number, b: number, r1: number, r2: number, r3: number) => [
  { fromDay: 1, toDay: a, ratePerDayMinor: r1 },
  { fromDay: a + 1, toDay: a + b, ratePerDayMinor: r2 },
  { fromDay: a + b + 1, toDay: null, ratePerDayMinor: r3 },
];

const sideArb=fc.record({
  free: fc.integer({ min: 0, max: 8 }),
  a: fc.integer({ min: 1, max: 6 }),
  b: fc.integer({ min: 1, max: 6 }),
  rates: fc.tuple(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 0, max: 80 }), fc.integer({ min: 0, max: 120 })).map((r) => r.map((x) => x * 50_000) as [number, number, number]),
  working: fc.boolean(),
  nextDay: fc.boolean(),
  afterFree: fc.boolean(),
  combined: fc.boolean(),
});

function termsOf(party: 'LINE' | 'CUSTOMER', s: fc.Arbitrary<unknown> extends never ? never : { free: number; a: number; b: number; rates: [number, number, number]; working: boolean; nextDay: boolean; afterFree: boolean; combined: boolean }): Terms {
  const common=(scope: 'DEMURRAGE' | 'DETENTION' | 'COMBINED', startEvent: 'DISCHARGED' | 'GATE_OUT_FULL', endEvent: 'GATE_OUT_FULL' | 'GATE_IN_EMPTY'): ChargeRuleInput => ({
    scope,
    startEvent,
    endEvent,
    freeDays: s.free,
    dayCounting: s.working ? 'WORKING' : 'CALENDAR',
    firstDayConvention: s.nextDay ? 'NEXT_DAY_COUNTS' : 'START_DAY_COUNTS',
    tierNumbering: s.afterFree ? 'AFTER_FREE_TIME' : 'ABSOLUTE',
    currency: 'INR',
    tiersByContainerType: { '40HC': tiers(s.a, s.b, ...s.rates) },
  });
  const rules=s.combined ? [common('COMBINED', 'DISCHARGED', 'GATE_IN_EMPTY')] : [common('DEMURRAGE', 'DISCHARGED', 'GATE_OUT_FULL'), common('DETENTION', 'GATE_OUT_FULL', 'GATE_IN_EMPTY')];
  return TermsSchema.parse({ id: party==='LINE' ? 'L' : 'C', name: party, party, kind: 'DEFAULT', validFrom: '2020-01-01', rules, billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' } });
}

const gapOf=(line: Terms) => (cust: Terms) => compareTerms({ container: CONTAINER, events: EVENTS, port: PORT, holidayCalendar: HOLIDAYS, asOf: '2027-06-01T00:00:00+05:30', lineTerms: line, customerTerms: cust }).gapMinor;

function permutations(n: number): number[][] {
  if(n===0) return [[]];
  return permutations(n - 1).flatMap((p) => Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]));
}

/** Exact Shapley values as bigint numerators over n!, by enumerating every ordering. */
function bruteShapley(line: Terms, cust: Terms, dims: Dimension[]): bigint[] {
  const g=gapOf(line);
  const memo=new Map<string, number>();
  const v=(set: number[]) => {
    const k=[...set].sort().join(',');
    if(!memo.has(k)) memo.set(k, g(hybridTerms(line, cust, new Set(set.map((i) => dims[i] as Dimension)))));
    return memo.get(k) as number;
  };
  const sums=dims.map(() => 0n);
  for(const order of permutations(dims.length)) {
    const seen: number[]=[];
    for(const i of order) {
      const before=v(seen);
      seen.push(i);
      // Switching a dimension from customer to line terms removes its part of the gap.
      sums[i]=(sums[i] as bigint) + BigInt(before - v(seen));
    }
  }
  return sums;
}

const factorial=(n: number) => Array.from({ length: n }, (_, i) => BigInt(i + 1)).reduce((a, b) => a * b, 1n);

describe('Shapley attribution vs brute-force enumeration of orderings', () => {
  it('matches exactly, sums to the gap after rounding, never throws (random term pairs)', () => {
    let nonTrivial=0;
    fc.assert(
      fc.property(sideArb, sideArb, (ls, cs) => {
        const line=termsOf('LINE', ls);
        const cust=termsOf('CUSTOMER', cs);
        const dims=differingDimensions(line, cust);
        const a=attributeGap(line, cust, gapOf(line), 'INR');
        expect(a.gapMinor).toBe(gapOf(line)(cust));
        const brute=bruteShapley(line, cust, dims);
        const nf=factorial(dims.length);
        for(const [i, d] of dims.entries()) {
          const e=a.exact.find((x) => x.dimension===d)!;
          // e.numerator / e.denominator === brute[i] / n!  (cross-multiplied, exact)
          expect(e.numerator * nf, d).toBe((brute[i] as bigint) * e.denominator);
          // Largest-remainder rounding stays within one rounding unit of the exact value.
          const rounded=BigInt(a.contributions.find((c) => c.dimension===d)!.contributionMinor);
          const diff=rounded * nf - (brute[i] as bigint);
          const unit=BigInt(a.gapMinor % 100===0 ? 100 : 1) * nf;
          expect(diff<unit && diff> -unit, `${d} rounding`).toBe(true);
        }
        expect(a.contributions.reduce((s, c) => s + c.contributionMinor, 0)).toBe(a.gapMinor);
        if(dims.length>=2 && a.gapMinor!==0) nonTrivial++;
      }),
      { numRuns: RUNS(150), seed: 31 },
    );
    expect(nonTrivial).toBeGreaterThan(0);
  }, 120_000);

  it('identical terms: no dimensions, zero gap, no contributions', () => {
    fc.assert(
      fc.property(sideArb, (s) => {
        const t=termsOf('LINE', s);
        const a=attributeGap(t, { ...t, id: 'C', party: 'CUSTOMER' }, gapOf(t), 'INR');
        expect([a.gapMinor, a.contributions]).toEqual([0, []]);
      }),
      { numRuns: RUNS(50), seed: 32 },
    );
  });

  it('is stable: the same input gives the same order and values', () => {
    const [ls, cs]=fc.sample(fc.tuple(sideArb, sideArb), { numRuns: 1, seed: 33 })[0]!;
    const line=termsOf('LINE', ls);
    const cust=termsOf('CUSTOMER', cs);
    expect(attributeGap(line, cust, gapOf(line), 'INR')).toEqual(attributeGap(line, cust, gapOf(line), 'INR'));
  });

  it('symmetry: dimensions with identical marginal effects get identical exact shares', () => {
    let pairs=0;
    fc.assert(
      fc.property(sideArb, sideArb, (ls, cs) => {
        const line=termsOf('LINE', ls);
        const cust=termsOf('CUSTOMER', cs);
        const dims=differingDimensions(line, cust);
        const brute=bruteShapley(line, cust, dims);
        const a=attributeGap(line, cust, gapOf(line), 'INR');
        expect(a.exact).toHaveLength(dims.length);
        for(let i=0; i<dims.length; i++) {
          for(let j=i + 1; j<dims.length; j++) {
            if(brute[i]===brute[j]) {
              pairs++;
              expect(a.exact.find((x) => x.dimension===dims[i])!.numerator).toBe(a.exact.find((x) => x.dimension===dims[j])!.numerator);
            }
          }
        }
      }),
      { numRuns: RUNS(60), seed: 34 },
    );
    // A full run must actually meet symmetric pairs, or this check proves nothing.
    if(!process.env.TM_FAST) expect(pairs).toBeGreaterThan(0);
  }, 60_000);
});
