import type { ChargeRule, TariffTier, Terms } from '../model/schemas';
import { currencyExponent, formatMoney } from '../model/money';
import { scopeLabel } from '../engine/explain';
import { compareTerms } from './compare';
import { heatmap, scenarioEvents, type ScenarioBase } from './scenario';
import { differingDimensions, hybridTerms } from './attribution';

// ---------- normalisation ----------

/**
 * With ABSOLUTE numbering, tiers that lie entirely inside the free days are never charged. Dropping
 * them (and starting the first remaining tier at day 1) prices identically, but makes "free days"
 * an independent knob: lowering free days then charges the newly exposed days at the real first rate.
 */
export function normalizeTiers(rule: ChargeRule): ChargeRule {
  if(rule.tierNumbering!=='ABSOLUTE') return rule;
  const out: Record<string, TariffTier[]>={};
  for(const [type, tiers] of Object.entries(rule.tiersByContainerType)) {
    const kept=tiers.filter((t) => t.toDay===null || t.toDay>rule.freeDays);
    out[type]=kept.length===0 ? tiers : kept.map((t, i) => (i===0 ? { ...t, fromDay: 1 } : t));
  }
  return { ...rule, tiersByContainerType: out };
}

export function normalizeTerms(t: Terms): Terms {
  return { ...t, rules: t.rules.map(normalizeTiers) };
}

// ---------- dwell percentiles ----------

/** Nearest-rank percentile of observed pickup and return offsets, clamped to [0, max]. */
export function dwellPercentile(dwell: readonly { pickupDays: number; returnDays: number }[], p: number, max=30): { x: number; y: number } {
  const rank=(vals: number[]) => {
    if(vals.length===0) return 0;
    const sorted=[...vals].sort((a, b) => a - b);
    const i=Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Math.min(max, Math.max(0, sorted[i] as number));
  };
  return { x: rank(dwell.map((d) => d.pickupDays)), y: rank(dwell.map((d) => d.returnDays)) };
}

// ---------- fix the quote ----------

export interface FixSuggestion {
  id: string;
  kind: 'freeDays' | 'rate' | 'rateScale' | 'matchLine' | 'dayCounting' | 'firstDay' | 'tierNumbering';
  /** True when the change brings the gap at the target to zero or below. */
  closesGap: boolean;
  /** Share of the target gap this change removes, in basis points (10000 = all of it). */
  closesBp: number;
  /** One sentence: what to change in the customer terms. */
  title: string;
  /** How big the change is, relative (0.25 = 25%); used for ranking. */
  magnitude: number;
  terms: Terms;
  gapAtTargetMinor: number;
  /** Share of the 31×31 scenario space still losing money after the change (bp). */
  lossShareBp: number;
}

export interface FixResult {
  target: { x: number; y: number };
  gapBeforeMinor: number;
  lossShareBeforeBp: number;
  currency: string;
  suggestions: FixSuggestion[];
}

/** Suggest rates people would quote: whole ₹50 steps in rupees, whole units ($1, €1) otherwise. */
const rateStep=(currency: string): number => (currency==='INR' ? 5000 : 10 ** currencyExponent(currency));

const MATCH_PHRASE: Record<string, string>={ freeDays: 'free days', tiers: 'rates and tiers', dayCounting: 'Sunday & holiday counting', dayBoundaries: 'first-day and part-day rules', tierNumbering: 'tier numbering' };

function withRule(t: Terms, scope: ChargeRule['scope'], f: (r: ChargeRule) => ChargeRule): Terms {
  return { ...t, rules: t.rules.map((r) => (r.scope===scope ? f(r) : r)) };
}

/**
 * Deterministic search for the smallest single change to the customer terms that brings the gap at
 * a realistic target cell (e.g. the 80th percentile of observed dwell) to zero or below.
 * Tries each rule's free days, each tier rate for the container type, and each counting convention.
 */
export function fixTheQuote(line: Terms, customerIn: Terms, base: ScenarioBase, target: { x: number; y: number }): FixResult {
  const customer=normalizeTerms(customerIn);
  const s=scenarioEvents({ ...base, pickupOffsetDays: target.x, returnOffsetDays: target.y });
  const gapAt=(c: Terms) =>
    compareTerms({ container: s.container, events: s.events, port: base.port, asOf: s.asOf, lineTerms: line, customerTerms: c, ...(base.holidayCalendar ? { holidayCalendar: base.holidayCalendar } : {}), ...(base.fx ? { fx: base.fx } : {}), ...(base.comparisonCurrency ? { comparisonCurrency: base.comparisonCurrency } : {}) }).gapMinor;
  const lossShare=(c: Terms) => heatmap(line, c, base).stats.lossShareBp;
  const gapBefore=gapAt(customer);
  const currency=base.comparisonCurrency ?? line.rules[0]?.currency ?? 'XXX';
  const RATE_STEP=rateStep(customer.rules[0]?.currency ?? currency);
  const result: FixResult={ target, gapBeforeMinor: gapBefore, lossShareBeforeBp: lossShare(customer), currency, suggestions: [] };
  if(gapBefore<=0 || customer.mode==='AT_ACTUALS') return result;

  type Candidate=Omit<FixSuggestion, 'lossShareBp' | 'closesGap' | 'closesBp'>;
  const candidates: Candidate[]=[];
  const maxFree=Math.max(0, ...customer.rules.map((r) => r.freeDays));
  const scopesText=customer.rules.map((r) => scopeLabel(r.scope)).join(' and ');

  // 1. Fewer free days on every clock (one knob, as a commercial manager would quote it).
  for(let d=1; d<=maxFree; d++) {
    const t={ ...customer, rules: customer.rules.map((r) => ({ ...r, freeDays: Math.max(0, r.freeDays - d) })) };
    const g=gapAt(t);
    if(g<=0 || d===maxFree) {
      const what=customer.rules.map((r) => `${scopeLabel(r.scope)} ${r.freeDays}→${Math.max(0, r.freeDays - d)}`).join(', ');
      candidates.push({ id: 'freeDays:all', kind: 'freeDays', title: `Give ${d} fewer free day${d===1 ? '' : 's'} (${what})`, magnitude: d / Math.max(1, maxFree), terms: t, gapAtTargetMinor: g });
      break;
    }
  }

  // 2. One percentage increase on every customer rate for this container type (rounded up to a quotable step).
  const scaled=(bp: number): Terms => ({
    ...customer,
    rules: customer.rules.map((r) => {
      const tiers=r.tiersByContainerType[base.containerType];
      if(!tiers) return r;
      return { ...r, tiersByContainerType: { ...r.tiersByContainerType, [base.containerType]: tiers.map((x) => ({ ...x, ratePerDayMinor: Math.ceil((x.ratePerDayMinor * (10000 + bp)) / 10000 / RATE_STEP) * RATE_STEP })) } };
    }),
  });
  for(let pct=5; pct<=300; pct+=5) {
    const t=scaled(pct * 100);
    const g=gapAt(t);
    if(g<=0) {
      candidates.push({ id: 'rateScale:all', kind: 'rateScale', title: `Raise every customer ${scopesText} rate for ${base.containerType} by ${pct}%`, magnitude: pct / 100, terms: t, gapAtTargetMinor: g });
      break;
    }
  }

  // 3. Match the line on one dimension (the same hybrid the "Why?" breakdown uses).
  for(const dim of differingDimensions(line, customer)) {
    if(dim==='fx' || dim==='structure') continue;
    const t=hybridTerms(line, customer, new Set([dim]));
    candidates.push({ id: `matchLine:${dim}`, kind: 'matchLine', title: `Match the line's ${MATCH_PHRASE[dim]}`, magnitude: 0.75, terms: { ...t, id: customer.id, name: customer.name }, gapAtTargetMinor: gapAt(t) });
  }

  for(const rule of customer.rules) {
    const label=scopeLabel(rule.scope);
    // 4. A higher rate in one tier (for this container type).
    const tiers=rule.tiersByContainerType[base.containerType];
    tiers?.forEach((tier, ti) => {
      const setRate=(rate: number) => withRule(customer, rule.scope, (r) => ({ ...r, tiersByContainerType: { ...r.tiersByContainerType, [base.containerType]: tiers.map((x, i) => (i===ti ? { ...x, ratePerDayMinor: rate } : x)) } }));
      let lo=tier.ratePerDayMinor;
      let hi=Math.max(lo * 4, 2_000_000);
      if(gapAt(setRate(hi))>0) return; // this tier alone cannot close the gap
      while(hi - lo>RATE_STEP) {
        const mid=Math.floor((lo + hi) / 2);
        if(gapAt(setRate(mid))<=0) hi=mid;
        else lo=mid;
      }
      const rate=Math.ceil(hi / RATE_STEP) * RATE_STEP;
      const t=setRate(rate);
      const range=tier.toDay===null ? `days ${tier.fromDay}+` : `days ${tier.fromDay}–${tier.toDay}`;
      candidates.push({ id: `rate:${rule.scope}:${ti}`, kind: 'rate', title: `Raise customer ${label} tier ${ti + 1} (${range}) for ${base.containerType} from ${formatMoney(tier.ratePerDayMinor, rule.currency)} to ${formatMoney(rate, rule.currency)}/day`, magnitude: tier.ratePerDayMinor===0 ? 1 : (rate - tier.ratePerDayMinor) / tier.ratePerDayMinor, terms: t, gapAtTargetMinor: gapAt(t) });
    });
    // 5. Conventions, matched to the line's.
    const lr=line.rules.find((r) => r.scope===rule.scope);
    if(rule.dayCounting==='WORKING') {
      const t=withRule(customer, rule.scope, (r) => ({ ...r, dayCounting: 'CALENDAR' }));
      candidates.push({ id: `dayCounting:${rule.scope}`, kind: 'dayCounting', title: `Count customer ${label} in calendar days (stop excluding Sundays and holidays)`, magnitude: 0.5, terms: t, gapAtTargetMinor: gapAt(t) });
    }
    if(lr && lr.firstDayConvention!==rule.firstDayConvention) {
      const t=withRule(customer, rule.scope, (r) => ({ ...r, firstDayConvention: lr.firstDayConvention }));
      candidates.push({ id: `firstDay:${rule.scope}`, kind: 'firstDay', title: `Start the customer ${label} clock ${lr.firstDayConvention==='START_DAY_COUNTS' ? 'on the event day' : 'the day after the event'}, like the line`, magnitude: 0.5, terms: t, gapAtTargetMinor: gapAt(t) });
    }
    if(lr && lr.tierNumbering!==rule.tierNumbering) {
      const t=withRule(customer, rule.scope, (r) => ({ ...r, tierNumbering: lr.tierNumbering }));
      candidates.push({ id: `tierNumbering:${rule.scope}`, kind: 'tierNumbering', title: `Number customer ${label} tiers ${lr.tierNumbering==='ABSOLUTE' ? 'from the event' : 'after free time'}, like the line`, magnitude: 0.5, terms: t, gapAtTargetMinor: gapAt(t) });
    }
  }

  // Closing fixes first (smallest change first); then the best partial fixes by how much they close.
  const scored=candidates
    .filter((c) => c.gapAtTargetMinor<gapBefore)
    .map((c) => ({ ...c, closesGap: c.gapAtTargetMinor<=0, closesBp: c.gapAtTargetMinor<=0 ? 10000 : Math.floor(((gapBefore - c.gapAtTargetMinor) * 10000) / gapBefore) }));
  const feasible=scored.filter((c) => c.closesGap).sort((a, b) => a.magnitude - b.magnitude || (a.id<b.id ? -1 : 1));
  const partial=scored.filter((c) => !c.closesGap).sort((a, b) => b.closesBp - a.closesBp || (a.id<b.id ? -1 : 1)).slice(0, 3);
  result.suggestions=[...feasible, ...partial].map((c) => ({ ...c, lossShareBp: lossShare(c.terms) }));
  return result;
}
