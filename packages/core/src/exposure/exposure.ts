import { addDays, daysBetween, localDate } from '../calendar/time';
import { formatMoney } from '../model/money';
import type { ContainerCharge, Customer, Dispute, Payment } from '../model/schemas';

export const AGING_BUCKETS=[
  { key: '0-30', from: 0, to: 30 },
  { key: '31-60', from: 31, to: 60 },
  { key: '61-90', from: 61, to: 90 },
  { key: '91-180', from: 91, to: 180 },
  { key: '180+', from: 181, to: Infinity },
] as const;
export type AgingKey=(typeof AGING_BUCKETS)[number]['key'];

export interface ExposureInput {
  charges: readonly ContainerCharge[];
  payments: readonly Payment[];
  disputes: readonly Dispute[];
  customers: readonly Customer[];
  asOf: string;
  /** Annual cost of capital in basis points (1200 = 12%). Integers only. */
  costOfCapitalAnnualBp: number;
  /** Zone used to turn instants into dates for day counts. */
  timeZone?: string;
  /** Optional window for "financing cost this quarter". Dates inclusive, YYYY-MM-DD. */
  window?: { from: string; to: string };
  projectionDays?: number;
  /** Totals are in one currency: this one, or by default the currency most charges use. */
  reportingCurrency?: string;
}

export interface ChargeExposure {
  chargeId: string;
  containerId: string;
  customerId: string;
  paidToLineMinor: number;
  billedMinor: number;
  collectedMinor: number;
  /** Paid to the line but not yet recovered from the customer (the float). */
  outstandingMinor: number;
  disputedMinor: number;
  /** Disputed amounts the forwarder accepted: credited to the customer, so never collected. */
  creditedMinor: number;
  /** Line charge that will never come back: line − customer (if positive) plus accepted credits. */
  unrecoverableMinor: number;
  agingDays: number | null;
  agingBucket: AgingKey | null;
  financingCostToDateMinor: number;
  financingCostInWindowMinor: number;
  dueDate: string | null;
}

export interface Totals {
  paidToLineMinor: number;
  billedMinor: number;
  collectedMinor: number;
  outstandingMinor: number;
  disputedMinor: number;
  creditedMinor: number;
  unrecoverableMinor: number;
  financingCostToDateMinor: number;
  financingCostInWindowMinor: number;
  aging: Record<AgingKey, number>;
}

export interface CustomerExposure extends Totals {
  customerId: string;
  customerName: string;
  chargeIds: string[];
}

export interface ProjectionPoint {
  date: string;
  outstandingMinor: number;
  /** Financing cost accrued from asOf to this date on the projected float. */
  financingCostMinor: number;
}

export interface Exposure {
  asOf: string;
  /** The reporting currency of every total (null only when there are no charges). */
  currency: string | null;
  /** Charges in other currencies: left out of every total, never added to it (bug-007). */
  excluded: { currency: string; charges: number; outstandingMinor: number }[];
  byCustomer: CustomerExposure[];
  byCharge: ChargeExposure[];
  totals: Totals;
  projection: ProjectionPoint[];
  notes: string[];
}

const OPEN_DISPUTE=new Set<Dispute['status']>(['OPEN', 'UNDER_REVIEW']);

function emptyTotals(): Totals {
  return {
    paidToLineMinor: 0,
    billedMinor: 0,
    collectedMinor: 0,
    outstandingMinor: 0,
    disputedMinor: 0,
    creditedMinor: 0,
    unrecoverableMinor: 0,
    financingCostToDateMinor: 0,
    financingCostInWindowMinor: 0,
    aging: { '0-30': 0, '31-60': 0, '61-90': 0, '91-180': 0, '180+': 0 },
  };
}

function add(t: Totals, c: ChargeExposure) {
  t.paidToLineMinor+=c.paidToLineMinor;
  t.billedMinor+=c.billedMinor;
  t.collectedMinor+=c.collectedMinor;
  t.outstandingMinor+=c.outstandingMinor;
  t.disputedMinor+=c.disputedMinor;
  t.creditedMinor+=c.creditedMinor;
  t.unrecoverableMinor+=c.unrecoverableMinor;
  t.financingCostToDateMinor+=c.financingCostToDateMinor;
  t.financingCostInWindowMinor+=c.financingCostInWindowMinor;
  if(c.agingBucket) t.aging[c.agingBucket]+=c.outstandingMinor;
}

export function agingBucket(days: number): AgingKey {
  return AGING_BUCKETS.find((b) => days>=b.from && days<=b.to)?.key ?? '180+';
}

/**
 * Financing cost = Σ float × days × annualBp / (365 × 10000), with the float piecewise constant
 * between payment dates. The minor-unit-days are summed exactly in bigint; one rounding (half up) per charge.
 */
export function financingCost(segments: readonly { from: string; to: string; floatMinor: number }[], annualBp: number): number {
  let unitDays=0n;
  for(const s of segments) {
    const days=daysBetween(s.from, s.to);
    if(days>0 && s.floatMinor>0) unitDays+=BigInt(s.floatMinor) * BigInt(days);
  }
  const num=unitDays * BigInt(annualBp);
  const den=365n * 10000n;
  return Number((num * 2n + den) / (2n * den));
}

function clipSegments(segs: { from: string; to: string; floatMinor: number }[], from: string, to: string) {
  return segs
    .map((s) => ({ from: s.from<from ? from : s.from, to: s.to>to ? to : s.to, floatMinor: s.floatMinor }))
    .filter((s) => s.from<s.to);
}

/** Money paid to lines but not yet recovered, by customer and age, with its financing cost. */
export function exposure(input: ExposureInput): Exposure {
  const zone=input.timeZone ?? 'Asia/Kolkata';
  const asOfDate=localDate(input.asOf, zone);
  const asOfMs=Date.parse(input.asOf);
  const notes: string[]=[];
  const customersById=new Map(input.customers.map((c) => [c.id, c]));
  const paymentsByCharge=new Map<string, Payment[]>();
  for(const p of input.payments) {
    if(Date.parse(p.paidAt)>asOfMs) continue;
    const list=paymentsByCharge.get(p.chargeRef) ?? [];
    list.push(p);
    paymentsByCharge.set(p.chargeRef, list);
  }

  // One reporting currency: amounts in different currencies are never added together (bug-007).
  const counts=new Map<string, number>();
  for(const c of input.charges) counts.set(c.currency, (counts.get(c.currency) ?? 0) + 1);
  const reporting=input.reportingCurrency ?? [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0]<b[0] ? -1 : 1))[0]?.[0] ?? null;
  const charges=input.charges.filter((c) => c.currency===reporting);
  const excludedBy=new Map<string, { currency: string; charges: number; outstandingMinor: number }>();
  for(const c of input.charges) {
    if(c.currency===reporting) continue;
    const pays=paymentsByCharge.get(c.id) ?? [];
    const out=Math.max(0, pays.filter((p) => p.party==='LINE').reduce((s, p) => s + p.amountMinor, 0) - pays.filter((p) => p.party==='CUSTOMER').reduce((s, p) => s + p.amountMinor, 0));
    const e=excludedBy.get(c.currency) ?? { currency: c.currency, charges: 0, outstandingMinor: 0 };
    e.charges+=1;
    e.outstandingMinor+=out;
    excludedBy.set(c.currency, e);
  }
  const excluded=[...excludedBy.values()].sort((a, b) => (a.currency<b.currency ? -1 : 1));
  for(const e of excluded) notes.push(`${e.charges} charge${e.charges===1 ? '' : 's'} in ${e.currency} (${formatMoney(e.outstandingMinor, e.currency)} outstanding) ${e.charges===1 ? 'is' : 'are'} not included: totals are in ${reporting}. Convert ${e.charges===1 ? 'it' : 'them'} to include ${e.charges===1 ? 'it' : 'them'}.`);

  const byCharge: ChargeExposure[]=[];
  const floatSegments=new Map<string, { from: string; to: string; floatMinor: number }[]>();
  for(const c of charges) {
    const pays=(paymentsByCharge.get(c.id) ?? []).slice().sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt));
    const paidToLine=pays.filter((p) => p.party==='LINE').reduce((s, p) => s + p.amountMinor, 0);
    const collected=pays.filter((p) => p.party==='CUSTOMER').reduce((s, p) => s + p.amountMinor, 0);
    const invoiced=c.invoicedToCustomerAt!==undefined && Date.parse(c.invoicedToCustomerAt)<=asOfMs;
    const disputed=input.disputes.filter((d) => d.chargeId===c.id && OPEN_DISPUTE.has(d.status)).reduce((s, d) => s + (d.amountMinor ?? 0), 0);
    // Accepted disputes are credits: the customer will not pay them. Rejected ones are owed again.
    const credited=input.disputes.filter((d) => d.chargeId===c.id && d.status==='ACCEPTED').reduce((s, d) => s + (d.amountMinor ?? 0), 0);
    const outstanding=Math.max(0, paidToLine - collected);

    // Float over time: line payments add, customer payments subtract.
    const segs: { from: string; to: string; floatMinor: number }[]=[];
    let running=0;
    let prev=null as string | null;
    for(const p of pays) {
      const d=localDate(p.paidAt, zone);
      if(prev!==null && d>prev) segs.push({ from: prev, to: d, floatMinor: Math.max(0, running) });
      running+=p.party==='LINE' ? p.amountMinor : -p.amountMinor;
      prev=prev===null || d>prev ? d : prev;
    }
    if(prev!==null && asOfDate>prev) segs.push({ from: prev, to: asOfDate, floatMinor: Math.max(0, running) });
    floatSegments.set(c.id, segs);

    const firstLinePay=pays.find((p) => p.party==='LINE');
    const agingDays=outstanding>0 && firstLinePay ? daysBetween(localDate(firstLinePay.paidAt, zone), asOfDate) : null;
    const dueDate=c.invoicedToCustomerAt ? addDays(localDate(c.invoicedToCustomerAt, zone), c.customerCreditDays) : null;
    byCharge.push({
      chargeId: c.id,
      containerId: c.containerId,
      customerId: c.customerId,
      paidToLineMinor: paidToLine,
      billedMinor: invoiced ? c.customerAmountMinor : 0,
      collectedMinor: collected,
      outstandingMinor: outstanding,
      disputedMinor: disputed,
      creditedMinor: credited,
      unrecoverableMinor: Math.max(0, c.lineAmountMinor - c.customerAmountMinor) + credited,
      agingDays,
      agingBucket: agingDays===null ? null : agingBucket(agingDays),
      financingCostToDateMinor: financingCost(segs, input.costOfCapitalAnnualBp),
      financingCostInWindowMinor: input.window ? financingCost(clipSegments(segs, input.window.from, addDays(input.window.to, 1)), input.costOfCapitalAnnualBp) : 0,
      dueDate,
    });
  }

  const totals=emptyTotals();
  const groups=new Map<string, CustomerExposure>();
  for(const ce of byCharge) {
    add(totals, ce);
    let g=groups.get(ce.customerId);
    if(!g) {
      g={ customerId: ce.customerId, customerName: customersById.get(ce.customerId)?.name ?? ce.customerId, chargeIds: [], ...emptyTotals() };
      groups.set(ce.customerId, g);
    }
    g.chargeIds.push(ce.chargeId);
    add(g, ce);
  }
  const byCustomer=[...groups.values()].sort((a, b) => b.outstandingMinor - a.outstandingMinor || (a.customerId<b.customerId ? -1 : 1));

  // Projection: customers pay the undisputed billed balance on the due date; disputed amounts stay out.
  const horizon=input.projectionDays ?? 90;
  const projection: ProjectionPoint[]=[];
  const chargeById=new Map(charges.map((c) => [c.id, c]));
  const floatOn=(date: string) =>
    byCharge.reduce((sum, ce) => {
      const c=chargeById.get(ce.chargeId) as ContainerCharge;
      const expected=ce.dueDate!==null && ce.dueDate<=date ? Math.max(0, c.customerAmountMinor - ce.collectedMinor - ce.disputedMinor - ce.creditedMinor) : 0;
      return sum + Math.max(0, ce.outstandingMinor - expected);
    }, 0);
  let unitDays=0n;
  for(let d=0; d<=horizon; d++) {
    const date=addDays(asOfDate, d);
    const f=floatOn(date);
    if(d % 7===0 || d===horizon) {
      const num=unitDays * BigInt(input.costOfCapitalAnnualBp);
      projection.push({ date, outstandingMinor: f, financingCostMinor: Number((num * 2n + 3650000n) / 7300000n) });
    }
    unitDays+=BigInt(f);
  }

  return { asOf: input.asOf, currency: reporting, excluded, byCustomer, byCharge, totals, projection, notes };
}
