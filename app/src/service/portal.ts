// Customer portal (Jira Service Management). Every function here answers a portal customer, so:
//  - the caller's customer comes from their JSM organization (never from the payload);
//  - every shipment is checked against that customer before anything is read;
//  - only customer-side views (core `customerView`) are returned: no line costs, gaps or margins.
import { formatMoney, warningDigests, type Customer, type Dispute, type Shipment } from '@tidemark/core';
import type { PortalContextResponse, PortalDispute, PortalDisputeResponse, PortalLedgerResponse, PortalSetupResponse, PortalShipmentsResponse } from '@tidemark/contracts';
import { JiraError } from '../jira/port';
import { customerViewsByShipment, shipmentCustomerViews } from './billing';
import { notFound, ServiceError } from './errors';
import { asOfNow, attachRequest, demoMeta, listEarlyWarnings, raiseDispute, snapshotsOf, type Ctx } from './services';

export interface PortalConfig {
  serviceDeskId: string;
  projectKey: string;
  requestTypeId: string;
  requestTypeName: string;
  /** JSM organization id -> Tidemark customer id. */
  orgs: Record<string, string>;
  previewAs?: string;
}

const PORTAL_META='portal';
const NOT_YOURS='This shipment is not on your account.';

export async function portalConfig(ctx: Ctx): Promise<PortalConfig | undefined> {
  return ctx.repo.getMeta<PortalConfig>(PORTAL_META);
}

/** The Tidemark customers the calling portal user belongs to (via JSM organizations). */
async function callerCustomers(ctx: Ctx, cfg: PortalConfig): Promise<Customer[]> {
  const accountId=ctx.call?.accountId;
  if(!accountId || accountId==='unidentified') throw new ServiceError('FORBIDDEN', 'Log in to the portal to see your shipments.');
  const jsm=ctx.jiraApp ?? ctx.jira;
  if(!jsm) return [];
  const orgs=await jsm.organizationsOf(accountId);
  const ids=[...new Set(orgs.map((o) => cfg.orgs[o.id]).filter((x): x is string => x!==undefined))];
  return ctx.repo.customers.getMany(ids);
}

async function authorizedShipment(ctx: Ctx, shipmentId: string): Promise<{ shipment: Shipment; customer: Customer }> {
  const cfg=await portalConfig(ctx);
  if(!cfg) throw new ServiceError('NOT_FOUND', 'The customer portal is not set up yet.');
  const customers=await callerCustomers(ctx, cfg);
  const shipment=await ctx.repo.shipments.get(shipmentId);
  const customer=shipment ? customers.find((c) => c.id===shipment.customerId) : undefined;
  // Same answer for "missing" and "someone else's", so ids cannot be probed.
  if(!shipment || !customer) throw new ServiceError('FORBIDDEN', NOT_YOURS);
  return { shipment, customer };
}

function portalDispute(d: Dispute, containerId: string): PortalDispute {
  return {
    id: d.id,
    containerId,
    dayDates: d.dayDates,
    reason: d.reason,
    status: d.status,
    amountMinor: d.amountMinor ?? 0,
    ...(d.raisedAt ? { raisedAt: d.raisedAt } : {}),
    ...(d.resolvedAt ? { resolvedAt: d.resolvedAt } : {}),
    ...(d.reply ? { reply: d.reply } : {}),
    ...(d.requestKey ? { requestKey: d.requestKey } : {}),
  };
}

async function disputesOf(ctx: Ctx, shipment: Shipment): Promise<PortalDispute[]> {
  const out: PortalDispute[]=[];
  for(const cid of shipment.containerIds) for(const d of await ctx.repo.disputes.list({ charge_id: `CHG-${cid}` })) out.push(portalDispute(d, cid));
  return out.sort((a, b) => (b.raisedAt ?? '').localeCompare(a.raisedAt ?? ''));
}

export async function portalContext(ctx: Ctx): Promise<PortalContextResponse> {
  const cfg=await portalConfig(ctx);
  if(!cfg) return { configured: false, customers: [], message: 'Your forwarder has not set up D&D statements on this portal yet.' };
  const customers=await callerCustomers(ctx, cfg);
  return { configured: true, customers: customers.map((c) => ({ id: c.id, name: c.name })), ...(customers.length===0 ? { message: 'Your account is not linked to a customer yet. Ask your forwarder to add you to your company’s organization.' } : {}) };
}

export async function portalShipments(ctx: Ctx): Promise<PortalShipmentsResponse> {
  const cfg=await portalConfig(ctx);
  const asOf=await asOfNow(ctx);
  if(!cfg) return { asOf, customers: [], shipments: [] };
  const customers=await callerCustomers(ctx, cfg);
  const mine=new Set(customers.map((c) => c.id));
  const shipments=(await ctx.repo.shipments.list()).filter((s) => mine.has(s.customerId));
  const ids=new Set(shipments.map((s) => s.id));
  // Only this customer's shipments are computed (L7: at 2,000+ containers the full list was most of the time).
  const warnings=(await listEarlyWarnings(ctx, { horizonDays: 3 }, { shipmentIds: ids })).warnings;
  const reminders=new Map(warningDigests(warnings).filter((d) => d.customerText).map((d) => [d.shipmentId, d.customerText.split('\n').slice(1).map((l) => l.replace(/^- /, ''))]));
  const ports=new Map((await ctx.repo.ports.list()).map((p) => [p.code, p.name]));
  const names=new Map(customers.map((c) => [c.id, c.name]));
  // Batched: views for all shipments and all their disputes in a fixed number of reads (bug-010).
  const viewsBy=await customerViewsByShipment(ctx, shipments, asOf);
  const disputesBy=new Map<string, PortalDispute[]>();
  for(const d of await ctx.repo.disputes.listIn('charge_id', shipments.flatMap((s) => s.containerIds.map((cid) => `CHG-${cid}`)))) {
    const cid=d.chargeId.replace(/^CHG-/, '');
    (disputesBy.get(cid) ?? disputesBy.set(cid, []).get(cid)!).push(portalDispute(d, cid));
  }
  const rows=[];
  for(const s of shipments) {
    const views=viewsBy.get(s.id) ?? [];
    const disputes=s.containerIds.flatMap((cid) => disputesBy.get(cid) ?? []);
    rows.push({
      shipmentId: s.id,
      blNumber: s.blNumber,
      customerName: names.get(s.customerId) ?? '',
      vesselVoyage: s.vesselVoyage,
      portName: ports.get(s.portCode) ?? s.portCode,
      containers: views.length,
      totalMinor: views.reduce((sum, v) => sum + v.totalMinor, 0),
      currency: views[0]?.currency ?? 'INR',
      openDisputes: disputes.filter((d) => d.status==='OPEN' || d.status==='UNDER_REVIEW').length,
      reminders: reminders.get(s.id) ?? [],
    });
  }
  rows.sort((a, b) => b.reminders.length - a.reminders.length || b.openDisputes - a.openDisputes || a.blNumber.localeCompare(b.blNumber));
  return { asOf, customers: customers.map((c) => ({ id: c.id, name: c.name })), shipments: rows };
}

export async function portalLedger(ctx: Ctx, input: { shipmentId?: string }): Promise<PortalLedgerResponse> {
  let shipmentId=input.shipmentId;
  let focusDisputeId: string | undefined;
  if(!shipmentId) {
    const requestKey=ctx.call?.requestKey;
    if(!requestKey) throw new ServiceError('NOT_FOUND', 'Pick a shipment to see its D&D days.');
    const d=(await ctx.repo.disputes.list()).find((x) => x.requestKey===requestKey);
    if(!d) throw new ServiceError('NOT_FOUND', 'This request is not about a D&D charge.');
    const charge=await ctx.repo.charges.get(d.chargeId);
    if(!charge) throw notFound('Charge');
    shipmentId=charge.shipmentId;
    focusDisputeId=d.id;
  }
  const { shipment, customer }=await authorizedShipment(ctx, shipmentId);
  const { asOf, views }=await shipmentCustomerViews(ctx, shipment.id);
  const port=await ctx.repo.ports.get(shipment.portCode);
  const latest=(await snapshotsOf(ctx, shipment.id)).at(-1);
  const charged=await ctx.repo.charges.getMany(shipment.containerIds.map((id) => `CHG-${id}`));
  return {
    asOf,
    shipment: { id: shipment.id, blNumber: shipment.blNumber, vesselVoyage: shipment.vesselVoyage, portName: port?.name ?? shipment.portCode, timeZone: port?.timeZone ?? 'UTC' },
    customerName: customer.name,
    containers: views,
    disputes: await disputesOf(ctx, shipment),
    disputableContainerIds: charged.map((c) => c.containerId),
    ...(latest ? { billed: { version: latest.version, hash: latest.hash, totalMinor: latest.content.totalMinor, createdAt: latest.createdAt } } : {}),
    ...(focusDisputeId ? { focusDisputeId } : {}),
  };
}

function dayLabel(date: string): string {
  const [y, m, d]=date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/**
 * A customer disputes days on one container: the dispute is recorded, then raised as a JSM request
 * as the customer (so it appears under "My requests" and replies reach them), and ops is told on the
 * shipment's Jira issue.
 */
export async function portalRaiseDispute(ctx: Ctx, input: { containerId: string; days: string[]; reason: string }): Promise<PortalDisputeResponse> {
  const container=await ctx.repo.containers.get(input.containerId);
  if(!container) throw new ServiceError('FORBIDDEN', NOT_YOURS);
  const { shipment }=await authorizedShipment(ctx, container.shipmentId);
  const cfg=(await portalConfig(ctx)) as PortalConfig;
  if(!(await ctx.repo.charges.get(`CHG-${container.id}`))) throw new ServiceError('VALIDATION', `Charges on ${container.id} are still running. You can dispute them once they are invoiced.`, { containerId: ['Not invoiced yet'] });
  const { dispute }=await raiseDispute(ctx, { chargeId: `CHG-${container.id}`, days: input.days, reason: input.reason, origin: 'PORTAL' });
  const currency=(await ctx.repo.charges.get(dispute.chargeId))?.currency ?? 'INR';
  const description=[
    `BL ${shipment.blNumber}, container ${container.id}.`,
    `Days disputed: ${dispute.dayDates.map(dayLabel).join(', ')} (${formatMoney(dispute.amountMinor ?? 0, currency)}).`,
    '',
    `Reason: ${dispute.reason}`,
    '',
    `Tidemark reference: ${dispute.id}`,
  ].join('\n');
  let requestKey: string | undefined;
  let requestError: string | undefined;
  if(ctx.jira) {
    try {
      const req=await ctx.jira.createRequest({ serviceDeskId: cfg.serviceDeskId, requestTypeId: cfg.requestTypeId, summary: `D&D dispute · BL ${shipment.blNumber} · ${container.id} · ${dispute.dayDates.length} day${dispute.dayDates.length===1 ? '' : 's'}`, description });
      requestKey=req.key;
      await attachRequest(ctx, dispute.id, req.key);
    } catch(e) {
      requestError=e instanceof JiraError ? e.message : String(e);
    }
  }
  const link=await ctx.repo.issueLinks.get(shipment.id);
  const ops=ctx.jiraApp ?? ctx.jira;
  if(link && ops) {
    try {
      await ops.addComment(link.issueKey, `Customer dispute ${dispute.id} raised in the portal${requestKey ? ` (${requestKey})` : ''}: ${container.id}, ${dispute.dayDates.length} day(s), ${formatMoney(dispute.amountMinor ?? 0, currency)}.\nReason: ${dispute.reason}`);
    } catch {
      // The dispute and request exist; the ops note is a convenience.
    }
  }
  const saved=(await ctx.repo.disputes.get(dispute.id)) ?? dispute;
  return {
    dispute: portalDispute(saved, container.id),
    ...(requestKey ? { requestKey } : {}),
    message: requestKey ? `Dispute raised as request ${requestKey}. We will reply there.` : `Dispute ${dispute.id} is recorded. ${requestError ? 'The service desk did not accept the request, so your forwarder will contact you.' : ''}`.trim(),
  };
}

// ---------- ops: set up the portal (Setup tab) ----------

export async function portalSetupStatus(ctx: Ctx): Promise<PortalSetupResponse> {
  const cfg=await portalConfig(ctx);
  const customers=new Map((await ctx.repo.customers.list()).map((c) => [c.id, c.name]));
  let serviceDesks: PortalSetupResponse['serviceDesks']=[];
  let deskError: string | undefined;
  try {
    serviceDesks=ctx.jira ? await ctx.jira.listServiceDesks() : [];
  } catch(e) {
    deskError=e instanceof Error ? e.message : String(e);
  }
  const organizations=cfg ? Object.entries(cfg.orgs).map(([organizationId, customerId]) => ({ organizationId, customerId, customerName: customers.get(customerId) ?? customerId })) : [];
  return {
    ok: cfg!==undefined,
    message: cfg ? `Customers see their D&D statements on the ${cfg.projectKey} portal.` : deskError ? `Could not read service spaces: ${deskError}` : serviceDesks.length ? 'Ready to connect the customer portal.' : 'Create a Jira Service Management space first, then connect it here.',
    serviceDesks,
    organizations,
    ...(cfg ? { serviceDeskId: cfg.serviceDeskId, projectKey: cfg.projectKey, requestTypeId: cfg.requestTypeId, requestTypeName: cfg.requestTypeName } : {}),
    ...(cfg?.previewAs ? { previewAs: cfg.previewAs } : {}),
  };
}

/**
 * Connects a service space: one JSM organization per Tidemark customer (created if missing, reused by
 * name), each added to the space, and the setting-up user added to one customer's organization so
 * they can preview the portal as that customer.
 */
export async function portalSetup(ctx: Ctx, input: { serviceDeskId?: string; requestTypeId?: string; previewAs?: string }): Promise<PortalSetupResponse> {
  const jsm=ctx.jira;
  if(!jsm) throw new ServiceError('FORBIDDEN', 'Jira is not available here.');
  const desks=await jsm.listServiceDesks();
  const desk=input.serviceDeskId ? desks.find((d) => d.id===input.serviceDeskId) : desks[0];
  if(!desk) return { ...(await portalSetupStatus(ctx)), ok: false, message: desks.length ? 'That service space was not found.' : 'Create a Jira Service Management space first, then connect it here.' };
  const types=await jsm.listRequestTypes(desk.id);
  const type=(input.requestTypeId ? types.find((t) => t.id===input.requestTypeId) : undefined) ?? types.find((t) => /dispute/i.test(t.name)) ?? types.find((t) => /general|question|request|support|billing|help/i.test(t.name)) ?? types[0];
  if(!type) return { ...(await portalSetupStatus(ctx)), ok: false, message: `${desk.projectName} has no request types customers can use.` };

  const customers=await ctx.repo.customers.list();
  if(customers.length===0) throw new ServiceError('NOT_FOUND', 'Load the demo data (or add customers) before connecting the portal.');
  const existing=new Map((await jsm.listOrganizations()).map((o) => [o.name, o.id]));
  const orgs: Record<string, string>={};
  for(const c of customers) {
    let id=existing.get(c.name);
    if(!id) id=(await jsm.createOrganization(c.name)).id;
    await jsm.addOrganizationToServiceDesk(desk.id, id);
    orgs[id]=c.id;
  }
  const meta=await demoMeta(ctx);
  const previewAs=input.previewAs ?? meta?.heroCustomerId ?? customers[0]?.id;
  const previewOrg=Object.entries(orgs).find(([, cid]) => cid===previewAs)?.[0];
  if(previewOrg && ctx.call?.accountId) await jsm.addUsersToOrganization(previewOrg, [ctx.call.accountId]);
  await ctx.repo.setMeta<PortalConfig>(PORTAL_META, { serviceDeskId: desk.id, projectKey: desk.projectKey, requestTypeId: type.id, requestTypeName: type.name, orgs, ...(previewAs ? { previewAs } : {}) });
  return portalSetupStatus(ctx);
}
