import { describe, expect, it } from 'vitest';
import type { CallContext, Result } from '@tidemark/contracts';
import { formatMoney, generateDemo, LINE_ONLY_FIELDS } from '@tidemark/core';
import { makeHandlers, PORTAL_HANDLER_NAMES } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';
import { createFakeJira } from '../src/jira/port';
import { WARNING_PROPERTY } from '../src/service/warnings';

const demo=generateDemo();
const DESK={ id: '7', projectKey: 'TDMS', projectName: 'Tidemark Customer Service' };
const admin: CallContext={ accountId: 'acc-admin', accountType: 'licensed' };
const brt: CallContext={ accountId: 'cust-brt', accountType: 'customer' };
const hrv: CallContext={ accountId: 'cust-hrv', accountType: 'customer' };

function ok<T>(r: Result<T>): T {
  if(!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

/** Handlers wired like production: `jira` acts as the caller, `jiraApp` as the app. */
async function world(opts: { desks?: boolean; link?: boolean }={}) {
  let n=0;
  const repo=createMemoryRepository('l5');
  const jira=createFakeJira({ serviceDesks: opts.desks===false ? [] : [DESK] });
  const base={ repo, jiraApp: jira, now: () => '2026-12-15T10:00:00.000Z', newId: () => `id${String(++n).padStart(8, '0')}` };
  const h=makeHandlers({ ...base, jira });
  // A customer's asUser calls go to Jira as that customer.
  const asCustomer=(c: CallContext) => makeHandlers({ ...base, jira: jira.asAccount(c.accountId!) });
  ok(await h.bootstrapDemo({ linkJira: opts.link!==false }, admin));
  if(opts.link!==false) for(let i=0; i<5; i++) if(ok(await h.linkDemoIssues({ projectKey: 'TDM', batch: 20 }, admin)).remaining===0) break;
  return { repo, jira, h, asCustomer };
}

async function withPortal() {
  const w=await world();
  const setup=ok(await w.h.portalSetup({}, admin));
  const orgOf=(cid: string) => setup.organizations.find((o) => o.customerId===cid)!.organizationId;
  await w.jira.addUsersToOrganization(orgOf('CU-BRT'), [brt.accountId!]);
  await w.jira.addUsersToOrganization(orgOf('CU-HRV'), [hrv.accountId!]);
  return { ...w, setup, orgOf };
}

const hero=demo.shipments.find((s) => s.id===demo.hero.shipmentId)!;

describe('billing snapshots (Ops -> Billing)', () => {
  it('"Mark ready to bill" freezes version 1; freezing again without changes adds nothing', async () => {
    const { h }=await world({ link: false });
    const r=ok(await h.setWorkflowState({ shipmentId: hero.id, state: 'READY_TO_BILL' }, admin));
    expect(r.billing).toMatchObject({ created: true, snapshot: { version: 1, reason: 'Marked ready to bill', content: { totalMinor: 87_000 } } });
    // D50: Tidemark stores no Atlassian account IDs (was createdBy: 'acc-admin').
    expect(r.billing?.snapshot).not.toHaveProperty('createdBy');
    expect(ok(await h.freezeSnapshot({ shipmentId: hero.id }, admin)).created).toBe(false);
    const ledger=ok(await h.getContainerLedger({ shipmentId: hero.id }, admin));
    expect(ledger.billing).toMatchObject({ version: 1, matchesLatest: true, totalMinor: 87_000 });
  });

  it('a corrected event makes version 2 with a visible diff, chained and verifiable', async () => {
    const { h }=await world({ link: false });
    ok(await h.setWorkflowState({ shipmentId: hero.id, state: 'READY_TO_BILL' }, admin));
    const gi=demo.events.find((e) => e.containerId===demo.hero.containerId && e.kind==='GATE_IN_EMPTY')!;
    const later=new Date(Date.parse(gi.at) + 2 * 86_400_000).toISOString();
    const r=ok(await h.recordEvent({ containerId: demo.hero.containerId, kind: 'GATE_IN_EMPTY', at: later, note: 'Depot receipt shows a later return' }, admin));
    expect(r.replaced).toBe(true);
    expect(r.event).toMatchObject({ id: gi.id, source: 'manual', at: later });
    expect(r.billing?.created).toBe(true);
    expect(r.billing?.snapshot).toMatchObject({ version: 2, reason: `Gate-in empty corrected for ${demo.hero.containerId}: Depot receipt shows a later return` });
    expect(r.billing?.diff?.totalDeltaMinor).toBeGreaterThan(0);
    expect(r.billing?.diff?.changes.every((c) => c.containerId===demo.hero.containerId)).toBe(true);
    const list=ok(await h.listSnapshots({ shipmentId: hero.id }, admin));
    expect(list.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(list.diffs).toHaveLength(1);
    expect(list.verified).toEqual({ ok: true });
    expect(list.pending).toBeUndefined();
  });

  it('shows a pending diff when the ledger moved after freezing, and validates event order', async () => {
    const { h, repo }=await world({ link: false });
    ok(await h.freezeSnapshot({ shipmentId: hero.id, reason: 'Invoice INV-1' }, admin));
    // An event edited outside Tidemark's flow (e.g. an import) leaves the snapshot behind.
    const gi=(await repo.events.list({ container_id: demo.hero.containerId })).find((e) => e.kind==='GATE_IN_EMPTY')!;
    await repo.events.upsert([{ ...gi, at: new Date(Date.parse(gi.at) + 86_400_000).toISOString() }]);
    expect(ok(await h.getContainerLedger({ shipmentId: hero.id }, admin)).billing?.matchesLatest).toBe(false);
    expect(ok(await h.listSnapshots({ shipmentId: hero.id }, admin)).pending?.totalDeltaMinor).toBeGreaterThan(0);
    const go=(await repo.events.list({ container_id: demo.hero.containerId })).find((e) => e.kind==='GATE_OUT_FULL')!;
    const bad=await h.recordEvent({ containerId: demo.hero.containerId, kind: 'GATE_IN_EMPTY', at: new Date(Date.parse(go.at) - 3_600_000).toISOString() }, admin);
    expect(!bad.ok && bad.error).toMatchObject({ code: 'VALIDATION', message: 'Gate-in empty cannot be before gate-out full.' });
    const exportKind=await h.recordEvent({ containerId: demo.hero.containerId, kind: 'LOADED', at: go.at }, admin);
    expect(!exportKind.ok && exportKind.error.code).toBe('VALIDATION');
  });

  it('recording an event on a shipment that was never frozen creates no snapshot', async () => {
    const { h }=await world({ link: false });
    const c=demo.containers.find((x) => !demo.events.some((e) => e.containerId===x.id && e.kind==='GATE_IN_EMPTY'))!;
    const go=demo.events.find((e) => e.containerId===c.id && e.kind==='GATE_OUT_FULL');
    const at=new Date(Date.parse(go?.at ?? demo.events.find((e) => e.containerId===c.id)!.at) + 86_400_000).toISOString();
    const r=ok(await h.recordEvent({ containerId: c.id, kind: go ? 'GATE_IN_EMPTY' : 'GATE_OUT_FULL', at }, admin));
    expect([r.replaced, r.billing]).toEqual([false, undefined]);
  });
});

describe('dispute lifecycle', () => {
  it('Open -> Under review -> Accepted moves exposure and the Jira label; illegal moves are refused', async () => {
    const { h, jira, repo }=await world();
    const charge=`CHG-${demo.hero.containerId}`;
    const days=ok(await h.compare({ containerId: demo.hero.containerId, withAttribution: false }, admin)).gap.customerLedger.charges.flatMap((c) => c.days).filter((d) => d.amountMinor>0).slice(0, 2).map((d) => d.date);
    const before=ok(await h.getExposure({}, admin)).exposure.totals;
    const { dispute }=ok(await h.raiseDispute({ chargeId: charge, days, reason: 'Port congestion at the depot' }, admin));
    expect(dispute).toMatchObject({ status: 'OPEN', origin: 'OPS' });
    const link=(await repo.issueLinks.get(hero.id))!;
    expect(jira.labels.get(link.issueKey)).toContain('dd-disputed');
    const open=ok(await h.getExposure({}, admin)).exposure.totals;
    expect(open.disputedMinor).toBe(before.disputedMinor + dispute.amountMinor!);
    ok(await h.resolveDispute({ disputeId: dispute.id, status: 'UNDER_REVIEW' }, admin));
    const acc=ok(await h.resolveDispute({ disputeId: dispute.id, status: 'ACCEPTED', note: 'Congestion confirmed by the terminal' }, admin));
    expect(acc.dispute).toMatchObject({ status: 'ACCEPTED', resolvedAt: '2026-12-15T10:00:00.000Z' });
    expect(acc.dispute.reply).toMatch(/^Your dispute is accepted\. We will credit \$[\d,]+ for/);
    expect(acc.notified).toBeUndefined(); // ops dispute: no customer request to answer
    const after=ok(await h.getExposure({}, admin)).exposure.totals;
    expect(after.disputedMinor).toBe(before.disputedMinor);
    expect(after.creditedMinor).toBe(before.creditedMinor + dispute.amountMinor!);
    expect(after.unrecoverableMinor).toBe(before.unrecoverableMinor + dispute.amountMinor!);
    const again=await h.resolveDispute({ disputeId: dispute.id, status: 'REJECTED' }, admin);
    expect(!again.ok && again.error).toMatchObject({ code: 'CONFLICT', message: 'A dispute that is accepted (credited) cannot move to rejected.' });
  });
});

describe('customer portal: permission rule', () => {
  it('ops handlers refuse every portal account type; the portal function exposes only portal handlers', async () => {
    const { h }=await world({ link: false });
    const opsNames=Object.keys(h).filter((n) => !(PORTAL_HANDLER_NAMES as readonly string[]).includes(n));
    expect(opsNames).toContain('getContainerLedger');
    for(const accountType of ['customer', 'unlicensed', 'anonymous']) {
      for(const name of opsNames) {
        const r=await (h as unknown as Record<string, (p: unknown, c: CallContext) => Promise<Result<unknown>>>)[name]!({}, { accountId: 'x', accountType });
        expect(!r.ok && r.error.code, `${name} as ${accountType}`).toBe('FORBIDDEN');
      }
    }
    expect([...PORTAL_HANDLER_NAMES].sort()).toEqual(['portalContext', 'portalLedger', 'portalRaiseDispute', 'portalShipments']);
  });

  it('a customer sees only their own shipments, and never a line cost, gap or margin', async () => {
    const { h, asCustomer }=await withPortal();
    const ch=asCustomer(brt);
    expect(ok(await ch.portalContext({}, brt))).toEqual({ configured: true, customers: [{ id: 'CU-BRT', name: 'Brightmart Retail' }] });
    const list=ok(await ch.portalShipments({}, brt));
    const mine=demo.shipments.filter((s) => s.customerId==='CU-BRT').map((s) => s.blNumber).sort();
    expect(list.shipments.map((s) => s.blNumber).sort()).toEqual(mine);
    const ledger=ok(await ch.portalLedger({ shipmentId: hero.id }, brt));
    expect(ledger.containers.map((c) => c.totalMinor).reduce((a, b) => a + b, 0)).toBe(87_000);

    // Deep check: no line-only field anywhere, and no line total of any container appears as a value.
    const keys=new Set<string>();
    const walk=(v: unknown) => {
      if(Array.isArray(v)) v.forEach(walk);
      else if(v && typeof v==='object') for(const [k, x] of Object.entries(v)) {
        keys.add(k);
        walk(x);
      }
    };
    walk([list, ledger]);
    for(const f of LINE_ONLY_FIELDS) expect(keys.has(f), f).toBe(false);
    const json=JSON.stringify([list, ledger]);
    for(const cid of hero.containerIds) {
      const g=ok(await h.compare({ containerId: cid, withAttribution: false }, admin)).gap;
      expect(g.lineTotalMinor).not.toBe(g.customerTotalMinor);
      expect(json).not.toMatch(new RegExp(`:${g.lineTotalMinor}[,}\\]]`));
      expect(json).not.toMatch(new RegExp(`:${g.gapMinor}[,}\\]]`));
    }
    expect(json).not.toMatch(/Meridian Line|LT-MRD/); // the line's name and terms stay internal
  });

  it("another customer's shipment is refused with the same answer as a missing one", async () => {
    const { asCustomer }=await withPortal();
    const ch=asCustomer(hrv);
    const theirs=await ch.portalLedger({ shipmentId: hero.id }, hrv);
    const missing=await ch.portalLedger({ shipmentId: 'NOPE' }, hrv);
    expect(!theirs.ok && theirs.error).toMatchObject({ code: 'FORBIDDEN', message: 'This shipment is not on your account.' });
    expect(!missing.ok && missing.error.message).toBe('This shipment is not on your account.');
    const steal=await ch.portalRaiseDispute({ containerId: demo.hero.containerId, days: ['2026-11-06'], reason: 'Not ours but trying' }, hrv);
    expect(!steal.ok && steal.error.code).toBe('FORBIDDEN');
    // Unknown accounts and anonymous users get nothing.
    const stranger=ok(await asCustomer({ accountId: 'nobody' }).portalShipments({}, { accountId: 'nobody', accountType: 'customer' }));
    expect(stranger.shipments).toEqual([]);
    const anon=await ch.portalShipments({}, { accountId: 'unidentified', accountType: 'anonymous' });
    expect(!anon.ok && anon.error.code).toBe('FORBIDDEN');
  });

  it('before setup, the portal says so', async () => {
    const { h }=await world({ link: false });
    expect(ok(await h.portalContext({}, brt))).toMatchObject({ configured: false, customers: [] });
    expect(ok(await h.portalSetupStatus({}, admin))).toMatchObject({ ok: false, serviceDesks: [DESK] });
    const none=await world({ desks: false, link: false });
    expect(ok(await none.h.portalSetup({}, admin))).toMatchObject({ ok: false, message: expect.stringMatching(/Create a Jira Service Management space/) });
  });
});

describe('customer portal: disputes end to end', () => {
  it('a customer raises a dispute: JSM request as the customer, ops note on the issue, state DISPUTED; the decision is posted back', async () => {
    const { h, jira, repo, asCustomer, setup }=await withPortal();
    expect(setup).toMatchObject({ ok: true, serviceDeskId: '7', projectKey: 'TDMS', requestTypeName: 'Raise a D&D dispute', previewAs: 'CU-BRT' });
    expect(setup.organizations).toHaveLength(demo.customers.length);
    expect([...jira.organizations.values()].find((o) => o.name==='Brightmart Retail')?.members.has('acc-admin')).toBe(true); // preview
    const ch=asCustomer(brt);
    const view=ok(await ch.portalLedger({ shipmentId: hero.id }, brt));
    const days=view.containers.find((c) => c.containerId===demo.hero.containerId)!.days.filter((d) => d.amountMinor>0).slice(-2).map((d) => d.date);
    const r=ok(await ch.portalRaiseDispute({ containerId: demo.hero.containerId, days, reason: 'Container was held by customs' }, brt));
    expect(r.requestKey).toBe('TDMS-1');
    expect(r.message).toBe('Dispute raised as request TDMS-1. We will reply there.');
    expect(r.dispute).toMatchObject({ status: 'OPEN', requestKey: 'TDMS-1', containerId: demo.hero.containerId });
    const req=jira.requests[0]!;
    expect(req).toMatchObject({ reporter: 'cust-brt', serviceDeskId: '7', requestTypeId: '11', summary: `D&D dispute · BL ${hero.blNumber} · ${demo.hero.containerId} · 2 days` });
    expect(req.description).toContain('Reason: Container was held by customs');
    const link=(await repo.issueLinks.get(hero.id))!;
    expect(jira.comments.get(link.issueKey)?.at(-1)).toMatch(/^Customer dispute DSP-\S+ raised in the portal \(TDMS-1\)/);
    expect(jira.labels.get(link.issueKey)).toContain('dd-disputed');
    // On the request page the module finds its shipment from the request key.
    const onRequest=ok(await ch.portalLedger({}, { ...brt, requestKey: 'TDMS-1' }));
    expect([onRequest.shipment.id, onRequest.focusDisputeId]).toEqual([hero.id, r.dispute.id]);

    // Ops decides: the customer gets a public, receipt-based reply on their request.
    ok(await h.resolveDispute({ disputeId: r.dispute.id, status: 'UNDER_REVIEW' }, admin));
    const rej=ok(await h.resolveDispute({ disputeId: r.dispute.id, status: 'REJECTED', note: 'Customs hold is the consignee’s responsibility (clause 7).' }, admin));
    expect(rej.notified).toBe(true);
    const comments=jira.requestComments.get('TDMS-1')!;
    expect(comments.map((c) => c.isPublic)).toEqual([true, true]);
    expect(comments[0]!.text).toMatch(/^We are reviewing your dispute of 2 days\./);
    expect(comments[1]!.text).toMatch(/^We reviewed your dispute of 2 days/);
    for(const d of view.containers.find((c) => c.containerId===demo.hero.containerId)!.days.filter((x) => days.includes(x.date) && x.amountMinor>0)) expect(comments[1]!.text).toContain(d.explanation);
    expect(ok(await ch.portalLedger({ shipmentId: hero.id }, brt)).disputes[0]).toMatchObject({ status: 'REJECTED', reply: comments[1]!.text });
    expect(jira.labels.get(link.issueKey)).toContain('dd-billed'); // no open disputes left
  });

  it('if the service desk refuses the request, the dispute is still recorded and the customer is told', async () => {
    const { jira, asCustomer }=await withPortal();
    jira.failRequests=true;
    const ch=asCustomer(brt);
    const view=ok(await ch.portalLedger({ shipmentId: hero.id }, brt));
    const day=view.containers[0]!.days.find((d) => d.amountMinor>0)!.date;
    expect(view.disputableContainerIds).toContain(view.containers[0]!.containerId);
    const r=ok(await ch.portalRaiseDispute({ containerId: view.containers[0]!.containerId, days: [day], reason: 'Truck strike that week' }, brt));
    expect(r.requestKey).toBeUndefined();
    expect(r.message).toMatch(/^Dispute DSP-\S+ is recorded\. The service desk did not accept the request/);
    const bad=await ch.portalRaiseDispute({ containerId: view.containers[0]!.containerId, days: [day], reason: 'Same day again please' }, brt);
    expect(!bad.ok && bad.error.code).toBe('CONFLICT');
  });

  it('days still accruing on an uninvoiced container cannot be disputed yet', async () => {
    const { repo, asCustomer }=await withPortal();
    const ch=asCustomer(brt);
    const invoiced=new Set((await repo.charges.list()).map((c) => c.containerId));
    const s=demo.shipments.find((x) => x.customerId==='CU-BRT' && x.containerIds.some((id) => !invoiced.has(id)))!;
    const cid=s.containerIds.find((id) => !invoiced.has(id))!;
    expect(ok(await ch.portalLedger({ shipmentId: s.id }, brt)).disputableContainerIds).not.toContain(cid);
    const r=await ch.portalRaiseDispute({ containerId: cid, days: ['2026-12-14'], reason: 'Too early to dispute' }, brt);
    expect(!r.ok && r.error).toMatchObject({ code: 'VALIDATION', message: `Charges on ${cid} are still running. You can dispute them once they are invoiced.` });
  });
});

describe('scheduled early warnings (trigger handler, fixed asOf)', () => {
  const asOf='2026-12-15T03:30:00.000Z'; // 09:00 IST, the demo clock

  it('posts one comment per shipment, records what was posted, and never repeats it', async () => {
    const { h, jira }=await world();
    const expected=ok(await h.listEarlyWarnings({ horizonDays: 3 }, admin)).warnings;
    const dry=ok(await h.runEarlyWarnings({ asOf, horizonDays: 3, dryRun: true }));
    expect(dry.dryRun).toBe(true);
    expect([...jira.comments.values()].flat()).toHaveLength(0);
    const first=ok(await h.runEarlyWarnings({ asOf, horizonDays: 3 }));
    expect(first.errors).toEqual([]);
    expect(first.warnings).toBe(expected.length);
    expect(first.alreadyPosted).toBe(0);
    expect(first.posted.flatMap((p) => p.warningIds)).toHaveLength(expected.length);
    expect(first.posted).toHaveLength(new Set(expected.map((w) => w.shipmentId)).size);
    const p0=first.posted[0]!;
    expect(jira.comments.get(p0.issueKey!)).toEqual([p0.text]);
    expect(p0.text).toMatch(/^Tidemark early warning: /);
    expect(jira.props.get(`${p0.issueKey}:${WARNING_PROPERTY}`)).toEqual({ posted: p0.warningIds, lastRunAt: asOf });
    const second=ok(await h.runEarlyWarnings({ asOf, horizonDays: 3 }));
    expect([second.posted.length, second.alreadyPosted]).toEqual([0, expected.length]);
    expect(jira.comments.get(p0.issueKey!)).toHaveLength(1);
  });

  it('sends the customer a reminder on their open portal request for that shipment', async () => {
    const { h, jira, repo, asCustomer }=await withPortal();
    const ch=asCustomer(brt);
    const warnings=ok(await h.listEarlyWarnings({ horizonDays: 3 }, admin)).warnings.filter((w) => w.customerId==='CU-BRT');
    // An interim invoice on a container that is about to cost more: the customer disputes a day of it.
    let t: { shipmentId: string; containerId: string; day: string } | undefined;
    for(const w of warnings) {
      const v=ok(await ch.portalLedger({ shipmentId: w.shipmentId }, brt));
      const d=v.containers.find((c) => c.containerId===w.containerId)?.days.find((x) => x.amountMinor>0);
      if(d && !t) t={ shipmentId: w.shipmentId, containerId: w.containerId, day: d.date };
    }
    expect(t, 'a Brightmart container with a warning and a charged customer day').toBeDefined();
    const template=(await repo.charges.list())[0]!;
    await repo.charges.upsert([{ ...template, id: `CHG-${t!.containerId}`, containerId: t!.containerId, shipmentId: t!.shipmentId, customerId: 'CU-BRT' }]);
    const view=ok(await ch.portalLedger({ shipmentId: t!.shipmentId }, brt));
    expect(view.disputableContainerIds).toContain(t!.containerId);
    const raised=ok(await ch.portalRaiseDispute({ containerId: t!.containerId, days: [t!.day], reason: 'Free time miscounted' }, brt));
    const run=ok(await h.runEarlyWarnings({ asOf, horizonDays: 3 }));
    expect(run.posted.find((p) => p.shipmentId===t!.shipmentId)?.customerNotified).toBe(true);
    expect(run.posted.filter((p) => p.shipmentId!==t!.shipmentId).every((p) => !p.customerNotified)).toBe(true);
    const last=jira.requestComments.get(raised.requestKey!)!.at(-1)!;
    const bl=demo.shipments.find((s) => s.id===t!.shipmentId)!.blNumber;
    expect(last).toMatchObject({ isPublic: true });
    expect(last.text.startsWith(`Reminder for BL ${bl}:`)).toBe(true);
    for(const w of warnings.filter((x) => x.shipmentId===t!.shipmentId && x.lineCostPerDayMinor!==x.customerRecoveryPerDayMinor)) expect(last.text).not.toContain(formatMoney(w.lineCostPerDayMinor, w.currency));
  });
});

describe('bug-001: "Mark ready to bill" on real (derived) states', () => {
  it('bug-001 refuses READY_TO_BILL while a container is still out, and freezes a closed shipment', async () => {
    const { h, repo }=await world({ link: false });
    const open=new Set(await repo.openContainerIds());
    const running=demo.shipments.find((s) => s.containerIds.some((id) => open.has(id)))!;
    const bad=await h.setWorkflowState({ shipmentId: running.id, state: 'READY_TO_BILL' }, admin);
    expect(!bad.ok && bad.error).toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/still out/) });
    expect(await repo.snapshots.count()).toBe(0);
    // A closed, uninvoiced shipment derives to READY_TO_BILL but has no snapshot until ops marks it.
    const closed=demo.shipments.find((s) => s.containerIds.every((id) => !open.has(id)) && demo.charges.some((c) => c.shipmentId===s.id && !c.invoicedToCustomerAt))!;
    const before=ok(await h.getContainerLedger({ shipmentId: closed.id }, admin));
    expect([before.state, before.billing]).toEqual(['READY_TO_BILL', undefined]);
    const r=ok(await h.setWorkflowState({ shipmentId: closed.id, state: 'READY_TO_BILL' }, admin));
    expect(r.billing?.snapshot.version).toBe(1);
  });
});

describe('D50: no Atlassian account IDs in app storage', () => {
  it('after a portal dispute, its decision and a billing snapshot, no stored row holds a caller account ID', async () => {
    const w=await withPortal();
    ok(await w.h.setWorkflowState({ shipmentId: hero.id, state: 'READY_TO_BILL' }, admin));
    const hp=w.asCustomer(brt);
    const view=ok(await hp.portalLedger({ shipmentId: hero.id }, brt));
    const c=view.containers.find((x) => view.disputableContainerIds.includes(x.containerId))!;
    const days=c.days.filter((d) => d.amountMinor>0).slice(-1).map((d) => d.date);
    const r=ok(await hp.portalRaiseDispute({ containerId: c.containerId, days, reason: 'Depot closed.' }, brt));
    ok(await w.h.resolveDispute({ disputeId: r.dispute.id, status: 'REJECTED', note: 'Depot was open.' }, admin));
    const tables=['ports', 'holidayCalendars', 'lines', 'customers', 'terms', 'shipments', 'containers', 'events', 'charges', 'payments', 'disputes', 'issueLinks', 'snapshots'] as const;
    const rows=await Promise.all(tables.map((t) => w.repo[t].list()));
    const metas=await Promise.all(['demo', 'portal', 'graphConnection', 'graphSync', 'warnings:posted'].map((k) => w.repo.getMeta(k)));
    const dump=JSON.stringify([rows, metas]);
    expect(dump).toContain(r.dispute.id);
    for(const id of [admin.accountId!, brt.accountId!]) expect(dump).not.toContain(id);
  });
});

describe('bug-018: resetting the demo keeps the site setup', () => {
  it('bug-018 the portal and Teamwork Graph connections survive a demo reset; the data does not', async () => {
    const w=await withPortal();
    await w.repo.setMeta('graphConnection', { connectionId: 'conn-1', name: 'Tidemark D&D records' });
    const portal=await w.repo.getMeta('portal');
    expect(portal).toBeDefined();
    ok(await w.h.resetDemo({ confirm: true }, admin));
    expect(await w.repo.shipments.count()).toBe(0);
    expect(await w.repo.disputes.count()).toBe(0);
    expect(await w.repo.getMeta('demo')).toBeUndefined();
    expect(await w.repo.getMeta('portal')).toEqual(portal);
    expect(await w.repo.getMeta('graphConnection')).toMatchObject({ connectionId: 'conn-1' });
  });
});
