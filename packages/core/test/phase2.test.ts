// Debug pass, Phase 2: exposure invariants, early-warning boundaries, Fix the quote on every demo
// customer, and the demo dataset's hygiene (determinism, check digits, no real company names).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  calendarFor,
  compareTerms,
  dwellPercentile,
  earlyWarnings,
  exposure,
  fixTheQuote,
  generateDemo,
  isValidIso6346,
  resolveTerms,
  scenarioEvents,
  TermsSchema,
  type ContainerEvent,
  type Terms,
} from '../src/index';

const demo=generateDemo();

describe('exposure invariants on the demo data', () => {
  const ex=exposure({ charges: demo.charges, payments: demo.payments, disputes: demo.disputes, customers: demo.customers, asOf: demo.asOf, costOfCapitalAnnualBp: 1200 });

  it('aging buckets add up to the outstanding float, in total and per customer', () => {
    const sum=(a: Record<string, number>) => Object.values(a).reduce((s, x) => s + x, 0);
    // Charges with a float but no line payment have no age; everything else is in exactly one bucket.
    const unaged=ex.byCharge.filter((c) => c.agingBucket===null).reduce((s, c) => s + c.outstandingMinor, 0);
    expect(sum(ex.totals.aging) + unaged).toBe(ex.totals.outstandingMinor);
    for(const c of ex.byCustomer) {
      const un=ex.byCharge.filter((x) => x.customerId===c.customerId && x.agingBucket===null).reduce((s, x) => s + x.outstandingMinor, 0);
      expect(sum(c.aging) + un, c.customerName).toBe(c.outstandingMinor);
    }
    expect(ex.byCustomer.reduce((s, c) => s + c.outstandingMinor, 0)).toBe(ex.totals.outstandingMinor);
  });

  it('a dispute is counted once, by its own amount, in the charge it belongs to', () => {
    const open=demo.disputes.filter((d) => d.status==='OPEN' || d.status==='UNDER_REVIEW');
    expect(ex.totals.disputedMinor).toBe(open.reduce((s, d) => s + (d.amountMinor ?? 0), 0));
    for(const c of ex.byCharge) expect(c.disputedMinor).toBe(open.filter((d) => d.chargeId===c.chargeId).reduce((s, d) => s + (d.amountMinor ?? 0), 0));
  });

  it('financing cost by hand on three simple floats', () => {
    // One charge, one line payment, no customer payment: float x days x 12% / 365, rounded half up.
    const one=(amount: number, paidDay: string, asOfDay: string) =>
      exposure({
        charges: [{ id: 'C', containerId: 'K', shipmentId: 'S', customerId: 'A', lineId: 'L', currency: 'INR', lineAmountMinor: amount, customerAmountMinor: 0, closedAt: `${paidDay}T00:00:00+05:30`, customerCreditDays: 30 }],
        payments: [{ id: 'P', chargeRef: 'C', party: 'LINE', amountMinor: amount, currency: 'INR', paidAt: `${paidDay}T12:00:00+05:30` }],
        disputes: [],
        customers: [],
        asOf: `${asOfDay}T12:00:00+05:30`,
        costOfCapitalAnnualBp: 1200,
      }).totals.financingCostToDateMinor;
    // 1) ₹1,00,000 for 365 days at 12% = ₹12,000.00 exactly = 1,200,000 paise.
    expect(one(10_000_000, '2026-01-01', '2027-01-01')).toBe(1_200_000);
    // 2) ₹50,000 for 30 days: 5,000,000 x 30 x 1200 / 3,650,000 = 49,315.07 -> 49,315 paise.
    expect(one(5_000_000, '2026-11-01', '2026-12-01')).toBe(49_315);
    // 3) The half-up boundary, 1 day: 1,521 paise x 1 x 1200 / 3,650,000 = 0.50005 -> 1 paisa;
    //    1,520 paise -> 1,824,000 / 3,650,000 = 0.49973 -> 0.
    expect(one(1_521, '2026-11-01', '2026-11-02')).toBe(1);
    expect(one(1_520, '2026-11-01', '2026-11-02')).toBe(0);
  });
});

describe('early warnings at the boundaries', () => {
  const port=demo.ports.find((p) => p.code==='USLAX')!;
  const flat=(free: number): Terms =>
    TermsSchema.parse({ id: 'T', name: 'Line', party: 'LINE', kind: 'DEFAULT', validFrom: '2020-01-01', rules: [{ scope: 'DEMURRAGE', startEvent: 'DISCHARGED', endEvent: 'GATE_OUT_FULL', freeDays: free, currency: 'INR', tiersByContainerType: { '40HC': [{ fromDay: 1, toDay: free || 1, ratePerDayMinor: free ? 0 : 100000 }, { fromDay: (free || 1) + 1, toDay: null, ratePerDayMinor: 100000 }] } }], billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' } });
  const ctx=(dischargeDay: string, free: number, events=true) => ({
    container: { id: 'K', type: '40HC', shipmentId: 'S' },
    // 08:00: before the 09:00 asOf, so the discharge has happened (a later discharge today has not).
    events: events ? [{ id: 'e1', containerId: 'K', kind: 'DISCHARGED', at: `${dischargeDay}T08:00:00-08:00`, source: 'manual' } as ContainerEvent] : [],
    port,
    lineTerms: flat(free),
  });
  const asOf='2026-12-15T09:00:00-08:00'; // Tue 15 Dec; horizon 3 days covers 16, 17, 18 Dec

  it('first chargeable day exactly at the horizon is warned; one day later is not', () => {
    // 3 free days from Tue 15: 15, 16, 17 free; first chargeable Fri 18 = today + 3.
    const at=earlyWarnings([ctx('2026-12-15', 3)], asOf, 3);
    expect(at.map((w) => [w.state, w.chargeableFrom, w.freeTimeEndsOn])).toEqual([['EXPIRING', '2026-12-18', '2026-12-17']]);
    expect(at[0]!.hoursLeft).toBe(3 * 24 - 9); // from Tue 09:00 to Fri 00:00
    // 4 free days: first chargeable Sat 19 = today + 4, outside a 3-day horizon.
    expect(earlyWarnings([ctx('2026-12-15', 4)], asOf, 3)).toEqual([]);
  });

  it('a container already past free time is CHARGING with 0 hours left; no events means no warning', () => {
    const w=earlyWarnings([ctx('2026-12-01', 3)], asOf, 3);
    expect(w.map((x) => [x.state, x.hoursLeft, x.chargeableFrom])).toEqual([['CHARGING', 0, '2026-12-15']]);
    expect(earlyWarnings([ctx('2026-12-01', 3, false)], asOf, 3)).toEqual([]);
  });
});

describe('Fix the quote on every demo customer, line and port', () => {
  const triples=[...new Map(demo.shipments.map((s) => [`${s.customerId}|${s.lineId}|${s.portCode}`, s])).values()];

  it('every closing suggestion really closes the gap at the target; ranking is as documented', () => {
    let closing=0;
    for(const s of triples) {
      const port=demo.ports.find((p) => p.code===s.portCode)!;
      const line=resolveTerms(demo.terms, { party: 'LINE', counterpartyId: s.lineId, portCode: s.portCode, onDate: '2026-12-01' }).terms;
      const cust=resolveTerms(demo.terms, { party: 'CUSTOMER', counterpartyId: s.customerId, portCode: s.portCode, onDate: '2026-12-01' }).terms;
      if(!line || !cust) continue;
      const base={ dischargeAt: '2026-12-07T09:30:00+05:30', containerType: '40HC', port, ...(calendarFor(demo, s.portCode) ? { holidayCalendar: calendarFor(demo, s.portCode)! } : {}) };
      // P80 (nearest rank) of a small observed dwell sample: pickup 12 days, return 14 days.
      const target=dwellPercentile([12, 3, 9, 14, 6].map((p, i) => ({ pickupDays: p, returnDays: [14, 8, 20, 11, 5][i] as number })), 80);
      expect(target).toEqual({ x: 12, y: 14 });
      const r=fixTheQuote(line, cust, base, target);
      const ev=scenarioEvents({ ...base, pickupOffsetDays: target.x, returnOffsetDays: target.y });
      const gapWith=(t: Terms) => compareTerms({ container: ev.container, events: ev.events, port, asOf: ev.asOf, lineTerms: line, customerTerms: t, ...(base.holidayCalendar ? { holidayCalendar: base.holidayCalendar } : {}) }).gapMinor;
      for(const sug of r.suggestions) {
        const after=gapWith(sug.terms);
        expect(after, sug.title).toBe(sug.gapAtTargetMinor);
        if(sug.closesGap) {
          closing++;
          expect(after, sug.title).toBeLessThanOrEqual(0);
        } else expect(after, sug.title).toBeLessThan(r.gapBeforeMinor);
      }
      // Closing fixes first, smallest change first; then partial fixes by the share they close.
      const firstPartial=r.suggestions.findIndex((x) => !x.closesGap);
      if(firstPartial>=0) expect(r.suggestions.slice(firstPartial).every((x) => !x.closesGap)).toBe(true);
      const closers=r.suggestions.filter((x) => x.closesGap);
      for(let i=1; i<closers.length; i++) expect(closers[i]!.magnitude).toBeGreaterThanOrEqual(closers[i - 1]!.magnitude);
      const partials=r.suggestions.filter((x) => !x.closesGap);
      for(let i=1; i<partials.length; i++) expect(partials[i]!.closesBp).toBeLessThanOrEqual(partials[i - 1]!.closesBp);
    }
    expect(closing).toBeGreaterThan(0);
  }, 120_000);
});

describe('demo dataset hygiene', () => {
  it('is deterministic: two generations are deeply equal', () => {
    expect(generateDemo()).toEqual(generateDemo());
  });

  it('every container id has a valid ISO 6346 check digit', () => {
    expect(demo.containers.length).toBeGreaterThan(0);
    expect(demo.containers.filter((c) => !isValidIso6346(c.id)).map((c) => c.id)).toEqual([]);
  });

  it('bug-016 no build-plan wording (layer numbers) in user-facing text', () => {
    const root=join(__dirname, '..', '..', '..');
    const walk=(d: string): string[] => (statSync(d).isDirectory() ? readdirSync(d).flatMap((f) => walk(join(d, f))) : /\.(tsx?)$/.test(d) ? [d] : []);
    const hits=[...walk(join(root, 'app/static/src')), ...walk(join(root, 'app/src'))].flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && /\bLayer [0-9]\b|\(L[0-9]\)/.test(l))
        .map((l) => `${f.slice(root.length)}: ${l.trim().slice(0, 80)}`),
    );
    expect(hits).toEqual([]);
  });

  it('no real carrier, retailer or terminal operator name appears in the seed, the UI or the docs', () => {
    const REAL=/\b(Maersk|Mediterranean Shipping|MSC Cruises|CMA CGM|COSCO|Hapag|Ocean Network Express|Evergreen Marine|Yang Ming|ZIM Integrated|Wan Hai|HMM|Pacific International Lines|Walmart|Amazon|Flipkart|Reliance|Tata|IKEA|Costco|Target Corp|Adani|DP World|APM Terminals|PSA International|Kuehne|DHL|DB Schenker|Expeditors)\b/;
    const root=join(__dirname, '..', '..', '..');
    const roots=['packages/core/src', 'packages/contracts/src', 'app/src', 'app/static/src', 'app/manifest.yml', 'docs'];
    const files=roots.flatMap((r) => {
      const p=join(root, r);
      const walk=(d: string): string[] => (statSync(d).isDirectory() ? readdirSync(d).flatMap((f) => walk(join(d, f))) : /\.(ts|tsx|yml|md|html|css)$/.test(d) ? [d] : []);
      return walk(p);
    });
    expect(files.length).toBeGreaterThan(20);
    const hits=files.flatMap((f) => {
      const m=readFileSync(f, 'utf8').match(REAL);
      return m ? [`${f.slice(root.length)}: ${m[0]}`] : [];
    });
    expect(hits).toEqual([]);
  });
});
