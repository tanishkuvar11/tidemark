import type { ChargeRule, ChargeScope, Terms } from '../model/schemas';
import { currencyExponent, formatMoney } from '../model/money';
import { WEEKDAY_NAMES } from '../calendar/time';
import { scopeLabel } from '../engine/explain';
import { normalizeTerms } from './fix';

/**
 * The independent "knobs" in which two sets of terms can differ. Attribution switches subsets of
 * these from the customer's values to the line's values and measures how the gap changes.
 */
export const DIMENSIONS=['freeDays', 'tiers', 'dayCounting', 'dayBoundaries', 'tierNumbering', 'structure', 'fx'] as const;
export type Dimension=(typeof DIMENSIONS)[number];

export const DIMENSION_LABEL: Readonly<Record<Dimension, string>>={
  freeDays: 'Free days',
  tiers: 'Rates and tiers',
  dayCounting: 'Sunday & holiday counting',
  dayBoundaries: 'First day and part days',
  tierNumbering: 'Tier numbering',
  structure: 'Combined vs split free time',
  fx: 'Currency conversion',
};

type RuleField=keyof ChargeRule;
const FIELDS: Readonly<Record<Exclude<Dimension, 'structure' | 'fx'>, readonly RuleField[]>>={
  freeDays: ['freeDays'],
  tiers: ['tiersByContainerType', 'currency'],
  dayCounting: ['dayCounting', 'weeklyOffDays', 'exclusionsApplyAfterFreeTime'],
  dayBoundaries: ['firstDayConvention', 'partialDay'],
  tierNumbering: ['tierNumbering'],
};

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a)===JSON.stringify(b);
}

function structureOf(t: Terms): string {
  return t.mode==='AT_ACTUALS' ? 'AT_ACTUALS' : t.rules.map((r) => r.scope).sort().join('+');
}

/** Dimensions where the two terms actually differ (the rest are dummies with exactly zero contribution). */
export function differingDimensions(lineIn: Terms, customerIn: Terms): Dimension[] {
  const line=normalizeTerms(lineIn);
  const customer=normalizeTerms(customerIn);
  const out: Dimension[]=[];
  if(structureOf(line)!==structureOf(customer)) out.push('structure');
  for(const dim of Object.keys(FIELDS) as (keyof typeof FIELDS)[]) {
    const fields=FIELDS[dim];
    const differs=customer.rules.some((cr) => {
      const lr=line.rules.find((r) => r.scope===cr.scope);
      return lr!==undefined && fields.some((f) => !same(cr[f], lr[f]));
    });
    if(differs) out.push(dim);
  }
  if(!same(line.fx ?? null, customer.fx ?? null)) out.push('fx');
  return DIMENSIONS.filter((d) => out.includes(d));
}

/**
 * Customer terms with the given dimensions switched to the line's values. With every dimension
 * switched the result is pricing-identical to the line terms, so the gap is zero.
 */
export function hybridTerms(lineIn: Terms, customerIn: Terms, switched: ReadonlySet<Dimension>): Terms {
  // Price-identical normal form, so 'free days' and 'tiers' are independent knobs (see normalizeTiers).
  const line=normalizeTerms(lineIn);
  const customer=normalizeTerms(customerIn);
  const base=switched.has('structure') ? line : customer;
  if(base.mode==='AT_ACTUALS') return { ...base, id: `${customer.id}~hybrid` };
  const rules=base.rules.map((rule) => {
    const lr=line.rules.find((r) => r.scope===rule.scope);
    const cr=customer.rules.find((r) => r.scope===rule.scope);
    const out: Record<string, unknown>={ ...rule };
    for(const dim of Object.keys(FIELDS) as (keyof typeof FIELDS)[]) {
      const src=switched.has(dim) ? lr : cr;
      if(!src) continue; // no counterpart in that structure: keep the rule's own value
      for(const f of FIELDS[dim]) out[f]=src[f];
    }
    return out as ChargeRule;
  });
  const fxSrc=switched.has('fx') ? line : customer;
  const { fx: _drop, ...rest }=base;
  return { ...rest, id: `${customer.id}~hybrid`, name: customer.name, party: 'CUSTOMER', rules, ...(fxSrc.fx ? { fx: fxSrc.fx } : {}) };
}

export interface Contribution {
  dimension: Dimension;
  label: string;
  contributionMinor: number;
  humanReason: string;
}

export interface Attribution {
  gapMinor: number;
  currency: string;
  contributions: Contribution[];
  /** Exact Shapley values as fractions (numerator / n!) before largest-remainder rounding. */
  exact: { dimension: Dimension; numerator: bigint; denominator: bigint }[];
  evaluations: number;
}

function factorial(n: number): bigint {
  let f=1n;
  for(let i=2; i<=n; i++) f*=BigInt(i);
  return f;
}

function floorDiv(a: bigint, b: bigint): bigint {
  const q=a / b;
  return a % b!==0n && (a<0n)!==(b<0n) ? q - 1n : q;
}

export interface ShapleyResult {
  /** Rounded shares in minor units; they sum exactly to v(∅) − v(N). */
  shares: number[];
  /** Exact shares are numerators[i] / denominator. */
  numerators: bigint[];
  denominator: bigint;
}

/**
 * Exact Shapley values for an n-player game given as v(mask), where the "value" being split is
 * v(∅) − v(N) and player i's marginal contribution to coalition S is v(S) − v(S∪{i}).
 * Shares are rounded to multiples of `unit` (minor units) with the largest-remainder method;
 * the total must itself be a multiple of `unit`.
 */
export function shapley(n: number, v: (mask: number) => number, unit=1): ShapleyResult {
  const full=(1<<n) - 1;
  const total=v(0) - v(full);
  if(total % unit!==0) throw new RangeError(`Total ${total} is not a multiple of the rounding unit ${unit}`);
  const nFact=factorial(n);
  const numerators: bigint[]=[];
  for(let i=0; i<n; i++) {
    let num=0n;
    for(let mask=0; mask<=full; mask++) {
      if((mask>>i) & 1) continue;
      let size=0;
      for(let m=mask; m; m&=m - 1) size++;
      num+=factorial(size) * factorial(n - size - 1) * BigInt(v(mask) - v(mask | (1<<i)));
    }
    numerators.push(num);
  }
  const den=nFact * BigInt(unit);
  const floors=numerators.map((num) => floorDiv(num, den));
  const rema=numerators.map((num, i) => num - (floors[i] as bigint) * den);
  let deficit=BigInt(total / unit) - floors.reduce((a, b) => a + b, 0n);
  const order=numerators.map((_x, i) => i).sort((a, b) => {
    const ra=rema[a] as bigint;
    const rb=rema[b] as bigint;
    return ra===rb ? a - b : ra>rb ? -1 : 1;
  });
  const units=floors.slice();
  for(const i of order) {
    if(deficit<=0n) break;
    units[i]=(units[i] as bigint) + 1n;
    deficit-=1n;
  }
  return { shares: units.map((u) => Number(u) * unit), numerators, denominator: nFact };
}

/**
 * Exact Shapley attribution of the gap across the dimensions in which the terms differ.
 * v(S) = gap with dimensions S switched from customer to line values; v(∅)=gap and v(all)=0, so
 * the contributions sum exactly to the gap. Rounded to whole major units (e.g. rupees) when the gap
 * allows, otherwise to minor units; always by largest remainder.
 */
export function attributeGap(line: Terms, customer: Terms, gapOf: (customerVariant: Terms) => number, currency: string): Attribution {
  const dims=differingDimensions(line, customer);
  const n=dims.length;
  const values=new Map<number, number>();
  let evaluations=0;
  const v=(mask: number): number => {
    let r=values.get(mask);
    if(r===undefined) {
      r=gapOf(hybridTerms(line, customer, new Set(dims.filter((_d, i) => (mask>>i) & 1))));
      evaluations++;
      values.set(mask, r);
    }
    return r;
  };
  const gapMinor=v(0);
  const full=(1<<n) - 1;
  if(n>0 && v(full)!==0) throw new Error(`Attribution invariant broken: fully switched gap is ${v(full)}, expected 0`);
  const major=10 ** currencyExponent(currency);
  const unit=gapMinor % major===0 ? major : 1;
  const res=shapley(n, v, unit);

  const contributions=dims.map((dimension, i) => ({
    dimension,
    label: DIMENSION_LABEL[dimension],
    contributionMinor: res.shares[i] as number,
    humanReason: reasonFor(dimension, line, customer, res.shares[i] as number, currency),
  }));
  contributions.sort((a, b) => Math.abs(b.contributionMinor) - Math.abs(a.contributionMinor) || DIMENSIONS.indexOf(a.dimension) - DIMENSIONS.indexOf(b.dimension));
  return {
    gapMinor,
    currency,
    contributions,
    exact: dims.map((dimension, i) => ({ dimension, numerator: res.numerators[i] as bigint, denominator: res.denominator })),
    evaluations,
  };
}

// ---------- human reasons ----------

function pairs(line: Terms, customer: Terms): { scope: ChargeScope; l: ChargeRule; c: ChargeRule }[] {
  return customer.rules.flatMap((c) => {
    const l=line.rules.find((r) => r.scope===c.scope);
    return l ? [{ scope: c.scope, l, c }] : [];
  });
}

function countingText(r: ChargeRule): string {
  if(r.dayCounting==='CALENDAR') return 'calendar days';
  const off=r.weeklyOffDays.map((d) => WEEKDAY_NAMES[d]).join('/') || 'no weekly off-day';
  return `working days (excl. ${off}${r.exclusionsApplyAfterFreeTime ? ', also after free time' : ''})`;
}

function reasonFor(dim: Dimension, line: Terms, customer: Terms, amount: number, currency: string): string {
  const effect=amount>0 ? `costs the forwarder ${formatMoney(amount, currency)}` : amount<0 ? `saves the forwarder ${formatMoney(-amount, currency)}` : 'makes no difference here';
  const ps=pairs(line, customer);
  const diffs=(f: (p: (typeof ps)[number]) => string | null) => ps.map(f).filter((s): s is string => s!==null).join('; ');
  let what: string;
  switch(dim) {
    case 'freeDays':
      what=diffs((p) => (p.l.freeDays===p.c.freeDays ? null : `${scopeLabel(p.scope)}: customer gets ${p.c.freeDays} free days, the line gives ${p.l.freeDays}`));
      break;
    case 'tiers':
      what=diffs((p) => (same(p.l.tiersByContainerType, p.c.tiersByContainerType) ? null : `${scopeLabel(p.scope)}: customer rates/tiers differ from the line's`));
      break;
    case 'dayCounting':
      what=diffs((p) => (countingText(p.l)===countingText(p.c) ? null : `${scopeLabel(p.scope)}: customer counts ${countingText(p.c)}, the line counts ${countingText(p.l)}`));
      break;
    case 'dayBoundaries':
      what=diffs((p) =>
        p.l.firstDayConvention===p.c.firstDayConvention && p.l.partialDay===p.c.partialDay
          ? null
          : `${scopeLabel(p.scope)}: customer uses ${p.c.firstDayConvention==='NEXT_DAY_COUNTS' ? 'next-day start' : 'same-day start'}/${p.c.partialDay==='FULL_DAY' ? 'full days' : 'hourly pro-rating'}, the line uses ${p.l.firstDayConvention==='NEXT_DAY_COUNTS' ? 'next-day start' : 'same-day start'}/${p.l.partialDay==='FULL_DAY' ? 'full days' : 'hourly pro-rating'}`,
      );
      break;
    case 'tierNumbering':
      what=diffs((p) => (p.l.tierNumbering===p.c.tierNumbering ? null : `${scopeLabel(p.scope)}: customer numbers tiers ${p.c.tierNumbering==='ABSOLUTE' ? 'from discharge' : 'after free time'}, the line ${p.l.tierNumbering==='ABSOLUTE' ? 'from discharge' : 'after free time'}`));
      break;
    case 'structure':
      what=`customer terms are ${structureOf(customer).toLowerCase().replace('+', ' + ')}, the line's are ${structureOf(line).toLowerCase().replace('+', ' + ')}`;
      break;
    case 'fx':
      what='customer and line convert currency differently';
      break;
  }
  return `${what || DIMENSION_LABEL[dim]}: ${effect}.`;
}
