import { describe, expect, it } from 'vitest';
import { calendarFor, compareTerms, dwellPercentile, fixTheQuote, generateDemo, normalizeTerms, normalizeTiers, scenarioEvents, type ChargeRule } from '../src/index';

const demo=generateDemo();
const line=demo.terms.find((t) => t.id==='LT-MRD')!;
const cust=demo.terms.find((t) => t.id==='CT-BRT')!;
const port=demo.ports.find((p) => p.code==='INNSA')!;
const base={ dischargeAt: '2026-12-07T09:30:00+05:30', containerType: '40HC', port, holidayCalendar: calendarFor(demo, 'INNSA')! };

describe('normalizeTiers', () => {
  it('drops tiers inside free time and prices identically', () => {
    const r=cust.rules[0] as ChargeRule;
    const n=normalizeTiers(r);
    expect(n.tiersByContainerType['40HC']?.[0]).toEqual({ fromDay: 1, toDay: 14, ratePerDayMinor: 500000 });
    for(const [x, y] of [[0, 0], [5, 5], [12, 14], [30, 30]] as const) {
      const s=scenarioEvents({ ...base, pickupOffsetDays: x, returnOffsetDays: y });
      const g=(c: typeof cust) => compareTerms({ container: s.container, events: s.events, port, asOf: s.asOf, lineTerms: line, customerTerms: c }).gapMinor;
      expect(g(normalizeTerms(cust))).toBe(g(cust));
    }
  });
  it('leaves AFTER_FREE_TIME rules and all-free tables alone', () => {
    const r={ ...(cust.rules[0] as ChargeRule), tierNumbering: 'AFTER_FREE_TIME' as const };
    expect(normalizeTiers(r)).toBe(r);
    // Free days beyond every bounded tier: only the open-ended tier remains, starting at day 1.
    const allFree={ ...(cust.rules[0] as ChargeRule), freeDays: 400 };
    expect(normalizeTiers(allFree).tiersByContainerType['40HC']).toEqual([{ fromDay: 1, toDay: null, ratePerDayMinor: 700000 }]);
  });
});

describe('dwellPercentile', () => {
  it('uses nearest rank and clamps', () => {
    const d=[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ pickupDays: n, returnDays: n * 5 }));
    expect(dwellPercentile(d, 80)).toEqual({ x: 8, y: 30 });
    expect(dwellPercentile(d, 50)).toEqual({ x: 5, y: 25 });
    expect(dwellPercentile([], 80)).toEqual({ x: 0, y: 0 });
  });
});

describe('fixTheQuote', () => {
  const target={ x: 12, y: 14 };
  const r=fixTheQuote(line, cust, base, target);

  it('starts from a loss at the target cell', () => {
    expect(r.gapBeforeMinor).toBeGreaterThan(0);
    expect(r.lossShareBeforeBp).toBeGreaterThan(0);
  });

  it('offers several fixes that close the gap, each verified against the engine', () => {
    expect(r.suggestions.filter((s) => s.closesGap).length).toBeGreaterThanOrEqual(2);
    for(const s of r.suggestions) {
      expect(s.closesGap).toBe(s.gapAtTargetMinor<=0);
      expect(s.closesBp).toBe(s.closesGap ? 10000 : Math.floor(((r.gapBeforeMinor - s.gapAtTargetMinor) * 10000) / r.gapBeforeMinor));
      const sc=scenarioEvents({ ...base, pickupOffsetDays: target.x, returnOffsetDays: target.y });
      expect(compareTerms({ container: sc.container, events: sc.events, port, holidayCalendar: base.holidayCalendar, asOf: sc.asOf, lineTerms: line, customerTerms: s.terms }).gapMinor).toBe(s.gapAtTargetMinor);
      expect(s.title.length).toBeGreaterThan(10);
    }
  });

  it('ranks closing fixes by size of change, then partial fixes by how much they close; deterministic', () => {
    const closing=r.suggestions.filter((s) => s.closesGap);
    const partial=r.suggestions.filter((s) => !s.closesGap);
    expect(r.suggestions.slice(0, closing.length)).toEqual(closing);
    expect(partial.map((s) => s.closesBp)).toEqual([...partial.map((s) => s.closesBp)].sort((a, b) => b - a));
    const m=closing.map((s) => s.magnitude);
    expect(m).toEqual([...m].sort((a, b) => a - b));
    expect(fixTheQuote(line, cust, base, target).suggestions.map((s) => s.id)).toEqual(r.suggestions.map((s) => s.id));
  });

  it('speaks a commercial manager\'s language', () => {
    expect(r.suggestions.some((s) => /^Raise every customer demurrage and detention rate for 40HC by \d+%$/.test(s.title))).toBe(true);
    expect(r.suggestions.some((s) => /^Raise customer (demurrage|detention) tier \d .* to ₹[\d,]+\/day$/.test(s.title))).toBe(true);
    expect(r.suggestions.some((s) => s.kind==='matchLine' && s.title==="Match the line's free days")).toBe(true);
    // At a shorter dwell, fewer free days on both clocks is enough.
    const short=fixTheQuote(line, cust, base, { x: 6, y: 8 });
    expect(short.suggestions.find((s) => s.kind==='freeDays')?.title).toMatch(/^Give \d fewer free days? \(demurrage 7→\d, detention 10→\d\)$/);
  });

  it('a rate suggestion is minimal to within one ₹50 step', () => {
    const s=r.suggestions.find((x) => x.kind==='rate' && x.closesGap)!;
    const [scope, ti]=s.id.split(':').slice(1) as [string, string];
    const tiers=s.terms.rules.find((x) => x.scope===scope)!.tiersByContainerType['40HC']!;
    const lower=s.terms.rules.map((x) => (x.scope===scope ? { ...x, tiersByContainerType: { ...x.tiersByContainerType, '40HC': tiers.map((t, i) => (i===Number(ti) ? { ...t, ratePerDayMinor: t.ratePerDayMinor - 10000 } : t)) } } : x));
    const sc=scenarioEvents({ ...base, pickupOffsetDays: target.x, returnOffsetDays: target.y });
    expect(compareTerms({ container: sc.container, events: sc.events, port, holidayCalendar: base.holidayCalendar, asOf: sc.asOf, lineTerms: line, customerTerms: { ...s.terms, rules: lower } }).gapMinor).toBeGreaterThan(0);
  });

  it('returns no suggestions when there is no loss, or for at-actuals terms', () => {
    expect(fixTheQuote(line, cust, base, { x: 0, y: 0 }).suggestions).toEqual([]);
    expect(fixTheQuote(line, demo.terms.find((t) => t.id==='CT-KST')!, base, target).suggestions).toEqual([]);
  });

  it('matches the line conventions when they differ', () => {
    const c={ ...cust, rules: cust.rules.map((x) => ({ ...x, firstDayConvention: 'NEXT_DAY_COUNTS' as const, tierNumbering: 'AFTER_FREE_TIME' as const, tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: null, ratePerDayMinor: 100 }] } })) };
    const res=fixTheQuote(line, c, base, target);
    const kinds=new Set(res.suggestions.map((s) => s.kind));
    expect(res.gapBeforeMinor).toBeGreaterThan(0);
    expect([...kinds].every((k) => ['freeDays', 'rate', 'rateScale', 'matchLine', 'dayCounting', 'firstDay', 'tierNumbering'].includes(k))).toBe(true);
  });
});
