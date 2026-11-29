import { calculate, type CalculateInput } from '../engine/calculate';
import type { Ledger, Receipt } from '../engine/types';
import { scopeLabel } from '../engine/explain';
import { localDate } from '../calendar/time';
import { convertMinor, type FxTable } from '../model/fx';
import { formatMoney } from '../model/money';
import type { ChargeScope, Terms } from '../model/schemas';

export interface CompareInput extends Omit<CalculateInput, 'terms'> {
  lineTerms: Terms;
  customerTerms: Terms;
  fx?: FxTable;
  /** Defaults to the line ledger's currency. */
  comparisonCurrency?: string;
}

export interface DaySideItem {
  scope: ChargeScope;
  status: Receipt['status'];
  tierIndex?: number;
  rateMinor?: number;
  currency: string;
  amountMinor: number;
}

export interface DaySide {
  /** Sum for the day in the comparison currency. */
  amountMinor: number;
  items: DaySideItem[];
}

export interface DayDiff {
  date: string;
  line: DaySide;
  customer: DaySide;
  /** line − customer, comparison currency. Positive = forwarder pays more than it recovers. */
  gapMinor: number;
  divergent: boolean;
  why: string[];
}

export interface GapWarning {
  code: 'FX_RATE_MISSING';
  message: string;
}

export interface GapResult {
  lineLedger: Ledger;
  customerLedger: Ledger;
  currency: string;
  lineTotalMinor: number;
  customerTotalMinor: number;
  gapMinor: number;
  days: DayDiff[];
  warnings: GapWarning[];
  confidence: 'COMPLETE' | 'PARTIAL';
}

/** An at-actuals customer is billed exactly the line's receipts, relabelled. */
export function mirrorAtActuals(line: Ledger, customerTerms: Terms): Ledger {
  return {
    ...line,
    termsId: customerTerms.id,
    termsName: customerTerms.name,
    party: 'CUSTOMER',
    warnings: [...line.warnings, { code: 'AT_ACTUALS_TERMS', severity: 'info', message: `${customerTerms.name} bills at actuals: the customer is charged exactly what the line charges.` }],
    charges: line.charges.map((c) => ({
      ...c,
      ruleRef: `${customerTerms.id}#${c.scope}`,
      days: c.days.map((d) => ({ ...d, ruleRef: `${customerTerms.id}#${c.scope}`, explanation: `At actuals (${customerTerms.name}): ${d.explanation}` })),
    })),
  };
}

const STATUS_TEXT: Readonly<Record<Receipt['status'], string>>={
  FREE: 'free',
  CHARGEABLE: 'chargeable',
  EXCLUDED_OFFDAY: 'not counted (off-day)',
  EXCLUDED_HOLIDAY: 'not counted (holiday)',
  UNPRICED: 'unpriced',
};

function describe(side: DaySide): string {
  if(side.items.length===0) return 'no clock running';
  return side.items
    .map((i) => {
      const base=`${scopeLabel(i.scope)} ${STATUS_TEXT[i.status]}`;
      return i.status==='CHARGEABLE' ? `${base}, tier ${i.tierIndex} at ${formatMoney(i.rateMinor ?? 0, i.currency)}/day` : base;
    })
    .join('; ');
}

interface Converter {
  (amountMinor: number, currency: string, date: string): number;
}

/**
 * Runs the same container through the line's and the customer's terms and lines the two ledgers up
 * day by day. Each receipt is converted to the comparison currency individually, so the totals are
 * exactly the sum of the per-day amounts and gapMinor is exactly the sum of the per-day gaps.
 */
export function compareTerms(input: CompareInput): GapResult {
  const { lineTerms, customerTerms, fx }=input;
  const lineLedger=calculate({ ...input, terms: lineTerms });
  const customerLedger=customerTerms.mode==='AT_ACTUALS' ? mirrorAtActuals(lineLedger, customerTerms) : calculate({ ...input, terms: customerTerms });
  const currency=input.comparisonCurrency ?? lineLedger.currency;
  const warnings: GapWarning[]=[];
  const asOfDate=localDate(input.asOf, input.port.timeZone);
  const missing=new Set<string>();

  const converterFor=(terms: Terms): Converter => (amountMinor, from, date) => {
    if(amountMinor===0 || from===currency) return amountMinor;
    const onDate=terms.fx?.rateDateRule==='EVENT_DATE' ? date : asOfDate;
    const res=convertMinor(amountMinor, from, currency, onDate, fx);
    if(!res) {
      const key=`${from}->${currency}@${onDate}`;
      if(!missing.has(key)) {
        missing.add(key);
        warnings.push({ code: 'FX_RATE_MISSING', message: `No ${from}→${currency} rate on or before ${onDate}; those amounts are left out of the comparison.` });
      }
      return 0;
    }
    return res.amountMinor;
  };

  const byDate=new Map<string, DayDiff>();
  const slot=(date: string): DayDiff => {
    let d=byDate.get(date);
    if(!d) {
      d={ date, line: { amountMinor: 0, items: [] }, customer: { amountMinor: 0, items: [] }, gapMinor: 0, divergent: false, why: [] };
      byDate.set(date, d);
    }
    return d;
  };
  const fill=(ledger: Ledger, side: 'line' | 'customer', conv: Converter) => {
    for(const c of ledger.charges) {
      for(const r of c.days) {
        const s=slot(r.date)[side];
        s.items.push({ scope: c.scope, status: r.status, currency: c.currency, amountMinor: r.amountMinor, ...(r.tierIndex!==undefined ? { tierIndex: r.tierIndex, rateMinor: r.rateMinor as number } : {}) });
        s.amountMinor+=conv(r.amountMinor, c.currency, r.date);
      }
    }
  };
  fill(lineLedger, 'line', converterFor(lineTerms));
  fill(customerLedger, 'customer', converterFor(customerTerms));

  const days=[...byDate.values()].sort((a, b) => (a.date<b.date ? -1 : 1));
  let lineTotalMinor=0;
  let customerTotalMinor=0;
  for(const d of days) {
    d.gapMinor=d.line.amountMinor - d.customer.amountMinor;
    const sig=(s: DaySide) => s.items.map((i) => `${i.status}:${i.tierIndex ?? ''}`).sort().join('|');
    d.divergent=d.gapMinor!==0 || sig(d.line)!==sig(d.customer);
    if(d.divergent) d.why=[`Line: ${describe(d.line)}`, `Customer: ${describe(d.customer)}`];
    lineTotalMinor+=d.line.amountMinor;
    customerTotalMinor+=d.customer.amountMinor;
  }

  const partial=warnings.length>0 || lineLedger.confidence==='PARTIAL' || customerLedger.confidence==='PARTIAL';
  return {
    lineLedger,
    customerLedger,
    currency,
    lineTotalMinor,
    customerTotalMinor,
    gapMinor: lineTotalMinor - customerTotalMinor,
    days,
    warnings,
    confidence: partial ? 'PARTIAL' : 'COMPLETE',
  };
}
