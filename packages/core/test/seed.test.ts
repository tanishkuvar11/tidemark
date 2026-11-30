import { describe, expect, it } from 'vitest';
import {
  attributeGap,
  calendarFor,
  compareTerms,
  ContainerChargeSchema,
  ContainerEventSchema,
  ContainerSchema,
  CustomerSchema,
  DisputeSchema,
  earlyWarnings,
  exposure,
  generateDemo,
  HolidayCalendarSchema,
  LineSchema,
  PaymentSchema,
  PortSchema,
  ShipmentSchema,
  TermsSchema,
  type DemoDataset,
} from '../src/index';

function fnv1a(text: string): string {
  let h=0x811c9dc5;
  for(let i=0; i<text.length; i++) {
    h^=text.charCodeAt(i);
    h=Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const demo=generateDemo();
const terms=new Map(demo.terms.map((t) => [t.id, t]));

function heroCompare(d: DemoDataset) {
  const c=d.containers.find((x) => x.id===d.hero.containerId)!;
  const base={ container: c, events: d.events.filter((e) => e.containerId===c.id), port: d.ports.find((p) => p.code===d.hero.portCode)!, holidayCalendar: calendarFor(d, d.hero.portCode)!, asOf: d.asOf };
  const line=d.terms.find((t) => t.id===d.hero.lineTermsId)!;
  const cust=d.terms.find((t) => t.id===d.hero.customerTermsId)!;
  return { base, line, cust, cmp: compareTerms({ ...base, lineTerms: line, customerTerms: cust }) };
}

describe('generateDemo', () => {
  it('passes every schema', () => {
    const groups: [string, { safeParse(v: unknown): { success: boolean } }, readonly unknown[]][]=[
      ['ports', PortSchema, demo.ports],
      ['holidayCalendars', HolidayCalendarSchema, demo.holidayCalendars],
      ['lines', LineSchema, demo.lines],
      ['customers', CustomerSchema, demo.customers],
      ['terms', TermsSchema, demo.terms],
      ['shipments', ShipmentSchema, demo.shipments],
      ['containers', ContainerSchema, demo.containers],
      ['events', ContainerEventSchema, demo.events],
      ['charges', ContainerChargeSchema, demo.charges],
      ['payments', PaymentSchema, demo.payments],
      ['disputes', DisputeSchema, demo.disputes],
    ];
    for(const [name, schema, items] of groups) {
      expect(items.length, name).toBeGreaterThan(0);
      expect(items.filter((x) => !schema.safeParse(x).success), name).toEqual([]);
    }
  });

  it('is deterministic and changes with the seed', () => {
    expect(generateDemo()).toEqual(demo);
    expect(fnv1a(JSON.stringify(generateDemo({ seed: 7 })))).not.toBe(fnv1a(JSON.stringify(demo)));
  });

  it('has the promised shape: 3 lines, 4 customers, 3 ports, ~40 shipments, 80–120 containers', () => {
    expect([demo.lines.length, demo.customers.length, demo.ports.length, demo.shipments.length]).toEqual([3, 4, 3, 40]);
    expect(demo.containers.length).toBeGreaterThanOrEqual(80);
    expect(demo.containers.length).toBeLessThanOrEqual(120);
    expect(demo.holidayCalendars.every((h) => h.illustrative)).toBe(true);
    expect(demo.ports.every((p) => p.timeZone==='Asia/Kolkata')).toBe(true);
  });

  it('keeps every event at or before the demo clock, in order per container', () => {
    const asOf=Date.parse(demo.asOf);
    for(const c of demo.containers) {
      const evs=demo.events.filter((e) => e.containerId===c.id);
      expect(evs[0]?.kind).toBe('DISCHARGED');
      for(let i=1; i<evs.length; i++) expect(Date.parse(evs[i]!.at)).toBeGreaterThanOrEqual(Date.parse(evs[i - 1]!.at));
      for(const e of evs) expect(Date.parse(e.at)).toBeLessThanOrEqual(asOf);
    }
  });

  it('covers every container state', () => {
    const profiles=new Set(Object.values(demo.profiles));
    for(const p of ['HERO', 'IN_FREE_TIME', 'EXPIRING', 'DEM_TIER1', 'DEM_DEEP', 'DET_RUNNING', 'DET_EXPIRING', 'READY_TO_BILL', 'BILLED_UNPAID', 'COLLECTED']) expect(profiles).toContain(p);
    const deepTier3=demo.containers.some((c) => {
      const s=demo.shipments.find((x) => x.id===c.shipmentId)!;
      const a=demo.assignments.find((x) => x.shipmentId===s.id)!;
      const l=compareTerms({ container: c, events: demo.events.filter((e) => e.containerId===c.id), port: demo.ports.find((p) => p.code===s.portCode)!, asOf: demo.asOf, lineTerms: terms.get(a.lineTermsId)!, customerTerms: terms.get(a.customerTermsId)! }).lineLedger;
      return l.charges.some((ch) => ch.days.some((d) => (d.tierIndex ?? 0)>=3));
    });
    expect(deepTier3).toBe(true);
    expect(demo.disputes.length).toBeGreaterThan(0);
    expect(demo.charges.some((c) => c.invoicedToCustomerAt===undefined)).toBe(true); // ready to bill
  });

  it('gives each customer its story', () => {
    const custTerms=(id: string) => demo.assignments.filter((a) => demo.shipments.find((s) => s.id===a.shipmentId)?.customerId===id).map((a) => a.customerTermsId);
    expect(new Set(custTerms('CU-BRT'))).toEqual(new Set(['CT-BRT']));
    expect(terms.get('CT-KST')?.mode).toBe('AT_ACTUALS');
    expect(terms.get('CT-LTS')?.billing.creditDays).toBe(180);
    expect(demo.disputes.every((d) => demo.charges.find((c) => c.id===d.chargeId)?.customerId==='CU-HRV')).toBe(true);
    // Every assignment explains itself.
    expect(demo.assignments.every((a) => a.lineReason.startsWith('Chose') && a.customerReason.startsWith('Chose'))).toBe(true);
  });

  it('produces early warnings in the next 72 hours and a float in every aging story', () => {
    const ctx=demo.containers
      .filter((c) => !demo.events.some((e) => e.containerId===c.id && e.kind==='GATE_IN_EMPTY'))
      .map((c) => {
        const s=demo.shipments.find((x) => x.id===c.shipmentId)!;
        const a=demo.assignments.find((x) => x.shipmentId===s.id)!;
        return { container: c, events: demo.events.filter((e) => e.containerId===c.id), port: demo.ports.find((p) => p.code===s.portCode)!, holidayCalendar: calendarFor(demo, s.portCode)!, lineTerms: terms.get(a.lineTermsId)!, customerTerms: terms.get(a.customerTermsId)! };
      });
    const w=earlyWarnings(ctx, demo.asOf, 3);
    expect(w.filter((x) => x.state==='EXPIRING').length).toBeGreaterThanOrEqual(3);
    expect(w.some((x) => x.state==='CHARGING')).toBe(true);
    const ex=exposure({ charges: demo.charges, payments: demo.payments, disputes: demo.disputes, customers: demo.customers, asOf: demo.asOf, costOfCapitalAnnualBp: demo.costOfCapitalAnnualBp });
    expect(ex.totals.outstandingMinor).toBeGreaterThan(0);
    expect(ex.totals.disputedMinor).toBeGreaterThan(0);
    expect(ex.totals.aging['91-180']).toBeGreaterThan(0);
    expect(ex.byCustomer.find((c) => c.customerId==='CU-LTS')?.outstandingMinor).toBeGreaterThan(0);
  });

  it('hero story: Brightmart × Meridian at Nhava Sheva, a clear explainable loss', () => {
    const { base, line, cust, cmp }=heroCompare(demo);
    const s=demo.shipments.find((x) => x.id===demo.hero.shipmentId)!;
    expect(s.blNumber).toBe('MRDN-NSA-24117');
    expect(s.containerIds).toHaveLength(3);
    expect(cmp.confidence).toBe('COMPLETE');
    // Hand-check of the hero (discharge Mon 26 Oct 2026 09:30, gate-out Sat 7 Nov 14:00, empty return Sat 21 Nov 11:00):
    // Line demurrage: Oct 26 – Nov 7 = 13 days; 4 free; days 5–10 at ₹6,500 = ₹39,000; days 11–13 at ₹9,000 = ₹27,000 → ₹66,000.
    // Line detention: Nov 7 – Nov 21 = 15 days; 7 free; days 8–14 at ₹2,500 = ₹17,500; day 15 at ₹4,000 → ₹21,500.
    // Line total ₹87,500.
    expect(cmp.lineLedger.charges.map((c) => c.totalMinor)).toEqual([6_600_000, 2_150_000]);
    // Customer demurrage (working days; Sun Nov 1 excluded): 12 counted days, 7 free, days 8–12 at ₹5,000 = ₹25,000.
    // Customer detention (working days; Sun Nov 8, Diwali Mon Nov 9 and Sun Nov 15 excluded): 12 counted, 10 free, days 11–12 at ₹2,000 = ₹4,000.
    expect(cmp.customerLedger.charges.map((c) => c.totalMinor)).toEqual([2_500_000, 400_000]);
    expect(cmp.gapMinor).toBe(5_850_000); // ₹58,500
    const a=attributeGap(line, cust, (v) => compareTerms({ ...base, lineTerms: line, customerTerms: v }).gapMinor, 'INR');
    // Shapley split (engine output, pinned; tiers are normalised so free days are an independent knob).
    expect(a.contributions.map((c) => [c.dimension, c.contributionMinor])).toEqual([
      ['freeDays', 2_716_700],
      ['tiers', 2_066_700],
      ['dayCounting', 1_066_600],
    ]);
  });

  it('snapshot: the dataset fingerprint is stable', () => {
    const summary={
      hash: fnv1a(JSON.stringify(demo)),
      containers: demo.containers.length,
      events: demo.events.length,
      charges: demo.charges.length,
      payments: demo.payments.length,
      disputes: demo.disputes.length,
      hero: demo.hero.containerId,
    };
    expect(summary).toMatchSnapshot();
  });

  it('can be re-anchored to another demo clock; the hero keeps its weekday pattern', () => {
    const later=generateDemo({ asOf: '2027-01-20T10:00:00+05:30' });
    const a=heroCompare(demo).cmp;
    const b=heroCompare(later).cmp;
    const pattern=(r: typeof a) => r.lineLedger.charges.map((c) => c.days.map((d) => d.status[0]).join(''));
    expect(pattern(b)).toEqual(pattern(a));
    expect(b.lineTotalMinor).toBe(a.lineTotalMinor);
  });
});
