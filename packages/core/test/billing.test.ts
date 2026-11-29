import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  acceptanceReply,
  calendarFor,
  canonicalJson,
  canTransition,
  compareTerms,
  customerView,
  diffSnapshots,
  DISPUTE_TRANSITIONS,
  DisputeTransitionError,
  exposure,
  generateDemo,
  LINE_ONLY_FIELDS,
  nextSnapshot,
  rejectionReply,
  sha256Hex,
  snapshotContent,
  transitionDispute,
  verifySnapshots,
  warningDigests,
  warningId,
  type BillingSnapshot,
  type ContainerEvent,
  type Dispute,
  type ShipmentWarning,
  type Terms,
} from '../src/index';

const demo=generateDemo();
const hero=demo.containers.find((c) => c.id===demo.hero.containerId)!;
const heroShipment=demo.shipments.find((s) => s.id===demo.hero.shipmentId)!;
const port=demo.ports.find((p) => p.code===demo.hero.portCode)!;
const cal=calendarFor(demo, demo.hero.portCode)!;
const lineTerms=demo.terms.find((t) => t.id===demo.hero.lineTermsId)!;
const custTerms=demo.terms.find((t) => t.id===demo.hero.customerTermsId)!;

function gapFor(containerId: string, opts: { line?: Terms; events?: ContainerEvent[] }={}) {
  const c=demo.containers.find((x) => x.id===containerId)!;
  return compareTerms({ container: c, events: opts.events ?? demo.events.filter((e) => e.containerId===containerId), port, holidayCalendar: cal, asOf: demo.asOf, lineTerms: opts.line ?? lineTerms, customerTerms: custTerms });
}
const shipmentViews=(events?: Map<string, ContainerEvent[]>) => heroShipment.containerIds.map((id) => customerView(gapFor(id, events?.get(id) ? { events: events.get(id)! } : {})));

describe('sha256', () => {
  it('matches the FIPS 180-4 test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
  it('agrees with node:crypto on arbitrary Unicode strings (including block boundaries)', () => {
    fc.assert(fc.property(fc.fullUnicodeString({ maxLength: 300 }), (s) => sha256Hex(s)===createHash('sha256').update(s, 'utf8').digest('hex')), { numRuns: 300 });
    for(const n of [55, 56, 63, 64, 65, 119, 120, 128]) expect(sha256Hex('x'.repeat(n))).toBe(createHash('sha256').update('x'.repeat(n)).digest('hex'));
    expect(sha256Hex('₹58,500')).toBe(createHash('sha256').update('₹58,500', 'utf8').digest('hex'));
  });
});

describe('canonicalJson', () => {
  it('is independent of key order and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe('{"a":{"d":[1,{"x":1,"y":2}]},"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
  it('rejects values JSON cannot carry exactly', () => {
    expect(() => canonicalJson({ a: 1n })).toThrow(/bigint/);
    expect(() => canonicalJson(Number.NaN)).toThrow(/non-finite/);
  });
});

/** Every key anywhere in a value. */
function allKeys(v: unknown, out=new Set<string>()): Set<string> {
  if(Array.isArray(v)) v.forEach((x) => allKeys(x, out));
  else if(v && typeof v==='object') for(const [k, x] of Object.entries(v)) {
    out.add(k);
    allKeys(x, out);
  }
  return out;
}

describe('customer view (permission rule: never line costs or margin)', () => {
  it('contains no line-only field anywhere', () => {
    const keys=allKeys(shipmentViews());
    for(const f of LINE_ONLY_FIELDS) expect(keys.has(f), f).toBe(false);
  });

  it('is identical whatever the line charges: the line ledger is never read', () => {
    const wild: Terms={
      ...lineTerms,
      id: 'LT-WILD',
      rules: lineTerms.rules.map((r) => ({ ...r, freeDays: 0, tiersByContainerType: Object.fromEntries(Object.entries(r.tiersByContainerType).map(([k, tiers]) => [k, tiers!.map((t, i) => ({ ...t, ratePerDayMinor: t.ratePerDayMinor * 7 + 1300 + i }))])) })),
    };
    for(const id of heroShipment.containerIds) {
      const a=gapFor(id);
      const b=gapFor(id, { line: wild });
      expect(b.lineTotalMinor).not.toBe(a.lineTotalMinor); // the line side really changed
      expect(customerView(b)).toEqual(customerView(a));
    }
  });

  it('carries the customer receipts and totals exactly', () => {
    const g=gapFor(hero.id);
    const v=customerView(g);
    expect(v.totalMinor).toBe(g.customerTotalMinor);
    expect(v.days.reduce((s, d) => s + d.amountMinor, 0)).toBe(g.customerTotalMinor);
    expect(v.termsId).toBe(custTerms.id);
    // No line amount that differs from every customer amount appears in the serialized view.
    const custAmounts=new Set(v.days.map((d) => d.amountMinor));
    const lineOnly=[...new Set(g.lineLedger.charges.flatMap((c) => c.days.map((d) => d.amountMinor)))].filter((a) => a>0 && !custAmounts.has(a));
    expect(lineOnly.length).toBeGreaterThan(0);
    const json=JSON.stringify(v);
    for(const a of lineOnly) expect(json).not.toMatch(new RegExp(`"amountMinor":${a}[,}]`));
    expect(json).not.toContain(String(g.lineTotalMinor));
  });
});

describe('billing snapshots', () => {
  const meta=(id: string, reason='Marked ready to bill') => ({ id, createdAt: '2026-12-15T10:00:00.000Z', createdBy: 'acc-ops', reason, asOf: demo.asOf });
  const v1=nextSnapshot(undefined, snapshotContent(heroShipment, shipmentViews()), meta('SNAP-1')).snapshot;

  it('freezes the customer-side totals of the shipment', () => {
    expect(v1).toMatchObject({ version: 1, prevHash: null, shipmentId: heroShipment.id, reason: 'Marked ready to bill' });
    expect(v1.content.totalMinor).toBe(8_700_000); // ₹87,000 billed to Brightmart (ledger screenshot)
    expect(v1.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySnapshots([v1])).toEqual({ ok: true });
  });

  it('is deterministic: the same ledger in any order gives the same hash', () => {
    const again=nextSnapshot(undefined, snapshotContent(heroShipment, [...shipmentViews()].reverse()), meta('SNAP-other')).snapshot;
    expect([again.contentHash, again.hash]).toEqual([v1.contentHash, v1.hash]);
  });

  it('does not create a new version when nothing changed', () => {
    const r=nextSnapshot(v1, snapshotContent(heroShipment, shipmentViews()), meta('SNAP-2'));
    expect(r.created).toBe(false);
    expect(r.snapshot).toBe(v1);
  });

  it('a later event change creates version 2 with a day-level diff, chained to version 1', () => {
    // The hero's empty return turns out to be 3 days later than recorded.
    const evs=demo.events.filter((e) => e.containerId===hero.id).map((e) => (e.kind==='GATE_IN_EMPTY' ? { ...e, at: new Date(Date.parse(e.at) + 3 * 86_400_000).toISOString() } : e));
    const r=nextSnapshot(v1, snapshotContent(heroShipment, shipmentViews(new Map([[hero.id, evs]]))), meta('SNAP-2', 'Gate-in empty corrected'));
    expect(r.created).toBe(true);
    const v2=r.snapshot;
    expect([v2.version, v2.prevHash]).toEqual([2, v1.hash]);
    expect(verifySnapshots([v1, v2])).toEqual({ ok: true });
    const d=diffSnapshots(v1, v2);
    expect(d.totalDeltaMinor).toBeGreaterThan(0);
    expect(d.changes.every((c) => c.containerId===hero.id && c.scope==='DETENTION')).toBe(true);
    expect(d.changes.reduce((s, c) => s + c.deltaMinor, 0)).toBe(d.totalDeltaMinor);
    expect(d.changes.some((c) => !c.before && c.after)).toBe(true); // new days appear
    expect(diffSnapshots(v1, v1).changes).toEqual([]);
  });

  it('detects tampering: edited content, broken links, wrong versions', () => {
    const v2=nextSnapshot(v1, { ...v1.content, totalMinor: v1.content.totalMinor + 1 }, meta('SNAP-2')).snapshot;
    const edited: BillingSnapshot={ ...v1, content: { ...v1.content, totalMinor: 1 } };
    expect(verifySnapshots([edited, v2])).toMatchObject({ ok: false, version: 1, problem: expect.stringMatching(/content/) });
    expect(verifySnapshots([v1, { ...v2, prevHash: 'f'.repeat(64) }])).toMatchObject({ ok: false, version: 2, problem: expect.stringMatching(/link/) });
    expect(verifySnapshots([v1, { ...v2, hash: '0'.repeat(64) }])).toMatchObject({ ok: false, version: 2, problem: expect.stringMatching(/chain/) });
    expect(verifySnapshots([v2])).toMatchObject({ ok: false, version: 2 });
  });

  it('refuses mixed currencies and cross-shipment chains', () => {
    const [a, b]=shipmentViews();
    expect(() => snapshotContent(heroShipment, [a!, { ...b!, currency: 'USD' }])).toThrow(/one currency/);
    expect(() => nextSnapshot(v1, { ...v1.content, shipmentId: 'OTHER', totalMinor: 5 }, meta('X'))).toThrow(/another shipment/);
  });
});

describe('dispute state machine', () => {
  const base: Dispute={ id: 'DSP-1', chargeId: 'CHG-1', dayDates: ['2026-11-06', '2026-11-07'], reason: 'Truck strike', status: 'OPEN', amountMinor: 1_000_000, raisedAt: '2026-12-01T00:00:00.000Z', history: [{ status: 'OPEN', at: '2026-12-01T00:00:00.000Z' }] };
  const all=Object.keys(DISPUTE_TRANSITIONS) as Dispute['status'][];

  it('allows exactly Open -> Under review -> Accepted/Rejected (and Open straight to a decision)', () => {
    const allowed=all.flatMap((f) => all.filter((t) => canTransition(f, t)).map((t) => `${f}>${t}`));
    expect(allowed).toEqual(['OPEN>UNDER_REVIEW', 'OPEN>ACCEPTED', 'OPEN>REJECTED', 'UNDER_REVIEW>ACCEPTED', 'UNDER_REVIEW>REJECTED']);
  });

  it('appends history, stamps resolution, and refuses moves out of a final state', () => {
    const r=transitionDispute(base, 'UNDER_REVIEW', '2026-12-02T00:00:00.000Z');
    expect(r.resolvedAt).toBeUndefined();
    const a=transitionDispute(r, 'ACCEPTED', '2026-12-03T00:00:00.000Z', '  Strike confirmed  ');
    expect(a).toMatchObject({ status: 'ACCEPTED', resolvedAt: '2026-12-03T00:00:00.000Z', resolutionNote: 'Strike confirmed' });
    expect(a.history?.map((h) => h.status)).toEqual(['OPEN', 'UNDER_REVIEW', 'ACCEPTED']);
    expect(() => transitionDispute(a, 'REJECTED', '2026-12-04T00:00:00.000Z')).toThrow(DisputeTransitionError);
    expect(() => transitionDispute(a, 'REJECTED', 'x')).toThrow('A dispute that is accepted (credited) cannot move to rejected.');
    expect(() => transitionDispute(base, 'OPEN', 'x')).toThrow(DisputeTransitionError);
    expect(base.status).toBe('OPEN'); // input untouched
  });

  it('rejection replies quote the customer receipt of every disputed day; acceptance states the credit', () => {
    const v=customerView(gapFor(hero.id));
    const charged=v.days.filter((d) => d.amountMinor>0).slice(0, 2);
    const d={ ...base, dayDates: [...charged.map((c) => c.date), '2026-01-01'], amountMinor: charged.reduce((s, c) => s + c.amountMinor, 0) };
    const text=rejectionReply(d, v.days, 'INR', 'See clause 4.');
    for(const c of charged) expect(text).toContain(c.explanation);
    // The explanation already cites the clause; it is not repeated.
    for(const c of charged.filter((x) => x.clauseRef && x.explanation.includes(x.clauseRef))) expect(text).not.toContain(`[${c.clauseRef}]`);
    expect(text).toContain('no charge on this day any more');
    expect(text.endsWith('See clause 4.')).toBe(true);
    expect(acceptanceReply(base, 'INR')).toBe('Your dispute is accepted. We will credit ₹10,000 for Fri 6 Nov, Sat 7 Nov.');
  });
});

describe('exposure follows the dispute lifecycle', () => {
  const open=demo.disputes.find((d) => d.status==='OPEN' && (d.amountMinor ?? 0)>0)!;
  const run=(status: Dispute['status']) => exposure({ charges: demo.charges, payments: demo.payments, customers: demo.customers, asOf: demo.asOf, costOfCapitalAnnualBp: 1200, disputes: demo.disputes.map((d) => (d.id===open.id ? { ...d, status } : d)) }).totals;

  it('open/under review count as disputed; accepted becomes a credit (unrecoverable); rejected is owed again', () => {
    const o=run('OPEN');
    const u=run('UNDER_REVIEW');
    const a=run('ACCEPTED');
    const r=run('REJECTED');
    const amt=open.amountMinor!;
    expect(u.disputedMinor).toBe(o.disputedMinor);
    expect(a.disputedMinor).toBe(o.disputedMinor - amt);
    expect(a.creditedMinor).toBe(o.creditedMinor + amt);
    expect(a.unrecoverableMinor).toBe(o.unrecoverableMinor + amt);
    expect(r.disputedMinor).toBe(o.disputedMinor - amt);
    expect([r.creditedMinor, r.unrecoverableMinor]).toEqual([o.creditedMinor, o.unrecoverableMinor]);
  });
});

describe('warning digests', () => {
  const w=(containerId: string, over: Partial<ShipmentWarning>={}): ShipmentWarning => ({
    containerId,
    scope: 'DETENTION',
    state: 'EXPIRING',
    freeTimeEndsOn: '2026-12-16',
    chargeableFrom: '2026-12-17',
    hoursLeft: 39,
    currency: 'INR',
    lineCostPerDayMinor: 650_000,
    customerRecoveryPerDayMinor: 500_000,
    gapPerDayMinor: 150_000,
    shipmentId: 'S1',
    blNumber: 'MRDN-NSA-1',
    customerName: 'Brightmart Retail',
    ...over,
  });

  it('groups by shipment with totals per day, soonest first', () => {
    const [d]=warningDigests([w('B'), w('A', { hoursLeft: 15 })]);
    expect(d!.warningIds).toEqual(['A:DETENTION:2026-12-17', 'B:DETENTION:2026-12-17']);
    expect(d!.lineCostPerDayMinor).toBe(1_300_000);
    expect(d!.internalText.split('\n')[0]).toBe("Tidemark early warning: 2 containers enter detention within 72h. Projected line cost ₹13,000/day; Brightmart Retail's terms recover ₹10,000/day, so you lose ₹3,000/day.");
  });

  it('never repeats a posted warning, and skips shipments with nothing new', () => {
    const ws=[w('A'), w('B'), w('C', { shipmentId: 'S2', blNumber: 'MRDN-NSA-2' })];
    const posted=new Set([warningId(ws[0]!), warningId(ws[2]!)]);
    const ds=warningDigests(ws, posted);
    expect(ds.map((d) => d.warningIds)).toEqual([['B:DETENTION:2026-12-17']]);
    expect(warningDigests(ws, new Set(ws.map(warningId)))).toEqual([]);
  });

  it('the customer text gives the return-by date and only what the customer pays', () => {
    const [d]=warningDigests([w('A'), w('M', { scope: 'DEMURRAGE', state: 'CHARGING', hoursLeft: 0 })]);
    expect(d!.customerText).toBe('Reminder for BL MRDN-NSA-1:\n- M is accruing demurrage of ₹5,000/day. Pick it up to stop the charges.\n- Return A by Wed 16 Dec to avoid detention of ₹5,000/day.');
    expect(d!.customerText).not.toContain('6,500');
    expect(d!.internalText).toContain('1 container enters detention within 72h; 1 container is already charging');
  });

  it('tells the customer nothing about days they do not pay (still inside their own free time)', () => {
    const [d]=warningDigests([w('A', { customerRecoveryPerDayMinor: 0, gapPerDayMinor: 650_000 }), w('B')]);
    expect(d!.customerText).toBe('Reminder for BL MRDN-NSA-1:\n- Return B by Wed 16 Dec to avoid detention of ₹5,000/day.');
    expect(d!.internalText).toContain('- A · detention');
    const [only]=warningDigests([w('A', { customerRecoveryPerDayMinor: 0 })]);
    expect(only!.customerText).toBe('');
  });
});
