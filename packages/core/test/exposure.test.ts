import { describe, expect, it } from 'vitest';
import { agingBucket, earlyWarnings, exposure, financingCost, TermsSchema, type ChargeRuleInput, type ContainerCharge, type ContainerEvent, type Payment, type Port, type Terms, type TermsInput } from '../src/index';

const IST='+05:30';
const charge: ContainerCharge={
  id: 'C1',
  containerId: 'CSQU3054383',
  shipmentId: 'S1',
  customerId: 'CU-A',
  lineId: 'LN-A',
  currency: 'INR',
  lineAmountMinor: 10_000_000, // ₹1,00,000
  customerAmountMinor: 9_000_000, // ₹90,000
  closedAt: `2026-10-31T11:00:00${IST}`,
  invoicedToCustomerAt: `2026-11-03T16:00:00${IST}`,
  customerCreditDays: 30,
};
const pay=(id: string, party: 'LINE' | 'CUSTOMER', amountMinor: number, day: string): Payment=>({ id, chargeRef: 'C1', party, amountMinor, currency: 'INR', paidAt: `${day}T12:00:00${IST}` });
const payments=[pay('P1', 'LINE', 10_000_000, '2026-11-01'), pay('P2', 'CUSTOMER', 4_000_000, '2026-11-21')];
const disputes=[{ id: 'D1', chargeId: 'C1', dayDates: ['2026-10-30'], reason: 'r', status: 'OPEN' as const, amountMinor: 500_000 }];
const base={ charges: [charge], payments, disputes, customers: [{ id: 'CU-A', name: 'Alpha' }], asOf: `2026-12-01T09:00:00${IST}`, costOfCapitalAnnualBp: 1200 };

describe('exposure (hand-calculated)', () => {
  // Float: Nov 1 → Nov 21 = 20 days at ₹1,00,000; Nov 21 → Dec 1 = 10 days at ₹60,000.
  // Unit-days = 10,000,000×20 + 6,000,000×10 = 260,000,000.
  // Cost = 260,000,000 × 1200 / (365 × 10000) = 85,479.45 → 85,479 paise (₹854.79).
  const ex=exposure({ ...base, window: { from: '2026-11-15', to: '2026-11-30' } });
  const c=ex.byCharge[0]!;

  it('computes the float, billing and collection position', () => {
    expect(c).toMatchObject({ paidToLineMinor: 10_000_000, billedMinor: 9_000_000, collectedMinor: 4_000_000, outstandingMinor: 6_000_000, disputedMinor: 500_000, unrecoverableMinor: 1_000_000, agingDays: 30, agingBucket: '0-30', dueDate: '2026-12-03' });
  });

  it('computes the financing cost of the float to date', () => {
    expect(c.financingCostToDateMinor).toBe(85_479);
  });

  it('computes the financing cost inside a window', () => {
    // Window Nov 15 – Nov 30: 6 days × 10,000,000 + 10 days × 6,000,000 = 120,000,000 unit-days
    // × 1200 / 3,650,000 = 39,452.05 → 39,452.
    expect(c.financingCostInWindowMinor).toBe(39_452);
  });

  it('projects the float falling when the customer pays on the due date', () => {
    // Due Dec 3: expected payment = 9,000,000 − 4,000,000 − 500,000 (disputed) = 4,500,000 → float 1,500,000.
    expect(ex.projection[0]).toEqual({ date: '2026-12-01', outstandingMinor: 6_000_000, financingCostMinor: 0 });
    // Accrued Dec 1–7: 2 × 6,000,000 + 5 × 1,500,000 = 19,500,000 unit-days × 1200 / 3,650,000 = 6,410.96 → 6,411.
    expect(ex.projection[1]).toEqual({ date: '2026-12-08', outstandingMinor: 1_500_000, financingCostMinor: 6_411 });
    expect(ex.projection.at(-1)?.date).toBe('2027-03-01');
  });

  it('aggregates by customer and in totals', () => {
    expect(ex.byCustomer).toHaveLength(1);
    expect(ex.byCustomer[0]).toMatchObject({ customerName: 'Alpha', outstandingMinor: 6_000_000, aging: { '0-30': 6_000_000 } });
    expect(ex.totals.outstandingMinor).toBe(6_000_000);
    expect(ex.currency).toBe('INR');
  });

  it('ignores payments after asOf and non-open disputes; uninvoiced charges are not billed', () => {
    const ex2=exposure({
      ...base,
      charges: [{ ...charge, invoicedToCustomerAt: undefined } as ContainerCharge],
      payments: [...payments, pay('P3', 'CUSTOMER', 5_000_000, '2026-12-10')],
      disputes: [{ ...disputes[0]!, status: 'REJECTED' }],
    });
    expect(ex2.byCharge[0]).toMatchObject({ billedMinor: 0, collectedMinor: 4_000_000, disputedMinor: 0, dueDate: null });
  });

  // bug-007: mixed currencies used to be added together (INR paise + USD cents) with currency null,
  // which the UI then labelled as rupees. Totals are now in one reporting currency; the rest is listed.
  it('bug-007 keeps totals in one currency and lists charges in other currencies separately', () => {
    const usd={ ...charge, id: 'C2', currency: 'USD', lineAmountMinor: 50_000, customerAmountMinor: 40_000 };
    const usdPay: Payment={ id: 'P9', chargeRef: 'C2', party: 'LINE', amountMinor: 50_000, currency: 'USD', paidAt: `2026-11-01T12:00:00${IST}` };
    const inrOnly=exposure(base);
    const ex3=exposure({ ...base, customers: [], charges: [charge, usd], payments: [...payments, usdPay] });
    expect(ex3.currency).toBe('INR'); // the currency most charges use (tie: alphabetical)
    expect(ex3.totals).toEqual(inrOnly.totals);
    expect(ex3.byCharge.map((x) => x.chargeId)).toEqual(['C1']);
    expect(ex3.excluded).toEqual([{ currency: 'USD', charges: 1, outstandingMinor: 50_000 }]);
    expect(ex3.notes.join(' ')).toMatch(/1 charge in USD \(\$500 outstanding\) is not included/);
    expect(ex3.byCustomer[0]?.customerName).toBe('CU-A');
    // An explicit reporting currency wins.
    const inUsd=exposure({ ...base, charges: [charge, usd], payments: [...payments, usdPay], reportingCurrency: 'USD' });
    expect([inUsd.currency, inUsd.totals.outstandingMinor, inUsd.excluded[0]?.currency]).toEqual(['USD', 50_000, 'INR']);
  });

  it('buckets ages', () => {
    expect([0, 30, 31, 60, 61, 90, 91, 180, 181, 999].map(agingBucket)).toEqual(['0-30', '0-30', '31-60', '31-60', '61-90', '61-90', '91-180', '91-180', '180+', '180+']);
  });

  it('financing cost rounds half up exactly', () => {
    // 365 × 10000 / 1200 unit-days would be exactly 1 paisa; use 1,000 unit-days at 36.5% → 1 paisa.
    expect(financingCost([{ from: '2026-01-01', to: '2026-01-11', floatMinor: 100 }], 3650)).toBe(1);
    expect(financingCost([{ from: '2026-01-01', to: '2026-01-01', floatMinor: 100 }], 3650)).toBe(0);
  });
});

// ---------- early warnings ----------

const PORT: Port={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const t=(free: number, rate: number)=>({ '40HC': [{ fromDay: 1, toDay: free, ratePerDayMinor: 0 }, { fromDay: free + 1, toDay: null, ratePerDayMinor: rate }] });
const r=(scope: 'DEMURRAGE' | 'DETENTION', free: number, rate: number): ChargeRuleInput=>({ scope, startEvent: scope==='DEMURRAGE' ? 'DISCHARGED' : 'GATE_OUT_FULL', endEvent: scope==='DEMURRAGE' ? 'GATE_OUT_FULL' : 'GATE_IN_EMPTY', freeDays: free, currency: 'INR', tiersByContainerType: t(free, rate) });
const terms=(party: 'LINE' | 'CUSTOMER', rules: ChargeRuleInput[], over: Partial<TermsInput>={}): Terms=>
  TermsSchema.parse({ id: party, name: party, party, kind: 'DEFAULT', validFrom: '2020-01-01', rules, billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' }, ...over });
const LINE=terms('LINE', [r('DEMURRAGE', 4, 650000), r('DETENTION', 7, 250000)]);
const CUST=terms('CUSTOMER', [r('DEMURRAGE', 7, 500000), r('DETENTION', 10, 200000)]);
const ev=(id: string, containerId: string, kind: ContainerEvent['kind'], at: string): ContainerEvent=>({ id, containerId, kind, at, source: 'manual' });
const ASOF=`2026-12-15T09:00:00${IST}`;

describe('earlyWarnings', () => {
  // A: discharged Dec 12 → Dec 12–15 are line free days 1–4; Dec 16 is the first chargeable day.
  //    Customer: Dec 16 is day 5 of 7 free → recovers ₹0. Gap ₹6,500/day. 15 hours from 09:00 to midnight.
  const A={ container: { id: 'AAAU0000001', type: '40HC', shipmentId: 's' }, events: [ev('a1', 'AAAU0000001', 'DISCHARGED', `2026-12-12T10:00:00${IST}`)], port: PORT, lineTerms: LINE, customerTerms: CUST };
  // B: discharged Dec 1, still at the terminal → already charging (day 15).
  const B={ container: { id: 'BBBU0000001', type: '40HC', shipmentId: 's' }, events: [ev('b1', 'BBBU0000001', 'DISCHARGED', `2026-12-01T10:00:00${IST}`)], port: PORT, lineTerms: LINE, customerTerms: CUST };
  // C: closed, never warned. D: free time ends far beyond the horizon.
  const C={ ...A, container: { id: 'CCCU0000001', type: '40HC', shipmentId: 's' }, events: [ev('c1', 'CCCU0000001', 'DISCHARGED', `2026-12-01T10:00:00${IST}`), ev('c2', 'CCCU0000001', 'GATE_OUT_FULL', `2026-12-02T10:00:00${IST}`), ev('c3', 'CCCU0000001', 'GATE_IN_EMPTY', `2026-12-03T10:00:00${IST}`)] };
  const D={ ...A, container: { id: 'DDDU0000001', type: '40HC', shipmentId: 's' }, events: [ev('d1', 'DDDU0000001', 'DISCHARGED', `2026-12-15T08:00:00${IST}`)], lineTerms: terms('LINE', [r('DEMURRAGE', 20, 100)]) };

  it('flags containers whose free time ends inside the horizon, with the per-day gap', () => {
    const w=earlyWarnings([A, B, C, D], ASOF, 3);
    expect(w[0]).toEqual({
      containerId: 'AAAU0000001',
      scope: 'DEMURRAGE',
      state: 'EXPIRING',
      freeTimeEndsOn: '2026-12-15',
      chargeableFrom: '2026-12-16',
      hoursLeft: 15,
      currency: 'INR',
      lineCostPerDayMinor: 650000,
      customerRecoveryPerDayMinor: 0,
      gapPerDayMinor: 650000,
    });
    expect(w[1]).toMatchObject({ containerId: 'BBBU0000001', state: 'CHARGING', hoursLeft: 0, chargeableFrom: '2026-12-15', lineCostPerDayMinor: 650000, customerRecoveryPerDayMinor: 500000, gapPerDayMinor: 150000 });
    expect(w.map((x) => x.containerId)).not.toContain('CCCU0000001');
    expect(w.map((x) => x.containerId)).not.toContain('DDDU0000001');
  });

  it('respects the horizon: with 0 days ahead, tomorrow is out of range', () => {
    expect(earlyWarnings([A], ASOF, 0)).toEqual([]);
  });

  it('works for at-actuals customers (gap per day is zero)', () => {
    const w=earlyWarnings([{ ...A, customerTerms: terms('CUSTOMER', [], { mode: 'AT_ACTUALS' }) }], ASOF, 3);
    expect(w[0]).toMatchObject({ lineCostPerDayMinor: 650000, customerRecoveryPerDayMinor: 650000, gapPerDayMinor: 0 });
  });

  it('works without customer terms', () => {
    const { customerTerms: _c, ...noCust }=A;
    expect(earlyWarnings([noCust], ASOF, 3)[0]?.customerRecoveryPerDayMinor).toBe(0);
  });
});
