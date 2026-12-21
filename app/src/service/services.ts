// Application services: load data from the Repository, call the pure core, return contract shapes.
// No Forge imports: the same code runs in Forge, in tests and in the harness.
import {
  addDays,
  acceptanceReply,
  attributeGap,
  compareTerms,
  customerView,
  DisputeTransitionError,
  nextSnapshot,
  rejectionReply,
  snapshotContent,
  transitionDispute,
  type BillingSnapshot,
  type CustomerContainerView,
  daysBetween,
  earlyWarnings,
  exposure,
  generateDemo,
  localDate,
  resolveTerms,
  TermsSchema,
  type Container,
  type ContainerEvent,
  type Dispute,
  type HolidayCalendar,
  type Port,
  type Shipment,
  type Terms,
  type WarningContext,
} from '@tidemark/core';
import { toWireAttribution, WORKFLOW_JIRA_LABEL, type CallContext, type IssueLink, type JiraLinkResult, type JiraProjectOption, type SetupStatus, type WorkflowState } from '@tidemark/contracts';
import type {
  BillingStatus,
  BootstrapDemoResponse,
  ContainerComparison,
  DisputeResponse,
  EarlyWarningsResponse,
  ExposureResponse,
  HeatmapInputsResponse,
  LedgerResponse,
  PaymentResponse,
  UpsertTermsResponse,
} from '@tidemark/contracts';
import type { Repository } from '../storage/repository';
import { fieldErrorsOf, notFound, ServiceError } from './errors';
import { JiraError, type JiraPort } from '../jira/port';
import type { GraphPort } from '../graph/port';

export interface Ctx {
  repo: Repository;
  /** Wall clock, ISO with offset. The demo clock (meta 'demo'.asOf) takes precedence when set. */
  now: () => string;
  /** Unique id source (randomUUID in production, deterministic in tests). */
  newId: () => string;
  /** Jira access as the calling user; absent in pure tests. */
  jira?: JiraPort;
  /** Jira access as the app (background work, and portal calls that need more than a customer may do). */
  jiraApp?: JiraPort;
  /** Who and where, from the Forge runtime. */
  call?: CallContext;
  /** Teamwork Graph connector; absent in pure tests. */
  graph?: GraphPort;
  /** Optional logger (the resolver layer passes its own). */
  log?: { error(msg: string, data?: Record<string, unknown>): void };
}

export interface DemoMeta {
  seed: number;
  asOf: string;
  heroShipmentId: string;
  heroContainerId: string;
  heroCustomerId: string;
  heroLineId: string;
  heroPortCode: string;
  loadedAt: string;
}

export async function demoMeta(ctx: Ctx) {
  return ctx.repo.getMeta<DemoMeta>('demo');
}

/** "Now" for business purposes: the demo clock if demo data is loaded, else the wall clock. */
export async function asOfNow(ctx: Ctx, requested?: string): Promise<string> {
  if(requested) return requested;
  return (await demoMeta(ctx))?.asOf ?? ctx.now();
}

// ---------- demo ----------

export async function bootstrapDemo(ctx: Ctx, input: { seed?: number; asOf?: string; projectKey?: string; linkJira?: boolean }): Promise<BootstrapDemoResponse> {
  const t0=Date.parse(ctx.now());
  const d=generateDemo({ ...(input.seed!==undefined ? { seed: input.seed } : {}), ...(input.asOf ? { asOf: input.asOf } : {}) });
  const existing=await demoMeta(ctx);
  const r=ctx.repo;
  // Upserts are idempotent, so running bootstrap twice never duplicates anything.
  await r.ports.upsert(d.ports);
  await r.holidayCalendars.upsert(d.holidayCalendars);
  await r.lines.upsert(d.lines);
  await r.customers.upsert(d.customers);
  await r.terms.upsert(d.terms);
  await r.shipments.upsert(d.shipments);
  await r.containers.upsert(d.containers);
  await r.events.upsert(d.events);
  await r.charges.upsert(d.charges);
  await r.payments.upsert(d.payments);
  await r.disputes.upsert(d.disputes);
  const meta: DemoMeta={
    seed: d.seed,
    asOf: d.asOf,
    heroShipmentId: d.hero.shipmentId,
    heroContainerId: d.hero.containerId,
    heroCustomerId: d.hero.customerId,
    heroLineId: d.hero.lineId,
    heroPortCode: d.hero.portCode,
    loadedAt: existing?.loadedAt ?? ctx.now(),
  };
  await r.setMeta('demo', meta);
  // Only the project here (fast). Issues are linked in batches by linkDemoIssues so no call nears the 25 s limit.
  const jira=ctx.jira && input.linkJira!==false ? await ensureDemoProject(ctx, input.projectKey) : undefined;
  return {
    created: existing===undefined,
    ...(jira ? { jira } : {}),
    asOf: d.asOf,
    counts: { shipments: d.shipments.length, containers: d.containers.length, events: d.events.length, charges: d.charges.length, payments: d.payments.length, disputes: d.disputes.length, terms: d.terms.length },
    heroShipmentId: d.hero.shipmentId,
    heroContainerId: d.hero.containerId,
    durationMs: Date.parse(ctx.now()) - t0,
  };
}

// ---------- Jira ----------

export const DEFAULT_PROJECT_KEY='TDM';

function containerMix(containers: readonly Container[]): string {
  const counts=new Map<string, number>();
  for(const c of containers) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0]<b[0] ? -1 : 1)).map(([t, n]) => `${n}×${t}`).join(' + ');
}

export function issueSummary(shipment: Shipment, containers: readonly Container[], customerName: string): string {
  return `BL ${shipment.blNumber} · ${containerMix(containers)} · ${customerName}`;
}

/** Ops → billing state for every shipment, derived from one load of the data (bootstrap; later changed by users). */
export async function deriveWorkflowStates(ctx: Ctx): Promise<Map<string, WorkflowState>> {
  const [containers, open, charges, disputes, payments]=await Promise.all([ctx.repo.containers.list(), ctx.repo.openContainerIds(), ctx.repo.charges.list(), ctx.repo.disputes.list(), ctx.repo.payments.list()]);
  const openSet=new Set(open);
  const out=new Map<string, WorkflowState>();
  const byShipment=new Map<string, Container[]>();
  for(const c of containers) (byShipment.get(c.shipmentId) ?? byShipment.set(c.shipmentId, []).get(c.shipmentId)!).push(c);
  const chargeByContainer=new Map(charges.map((c) => [c.containerId, c]));
  const openDisputes=new Set(disputes.filter((d) => d.status==='OPEN' || d.status==='UNDER_REVIEW').map((d) => d.chargeId));
  const collected=new Map<string, number>();
  for(const p of payments) if(p.party==='CUSTOMER') collected.set(p.chargeRef, (collected.get(p.chargeRef) ?? 0) + p.amountMinor);
  for(const [shipmentId, cs] of byShipment) {
    const ch=cs.map((c) => chargeByContainer.get(c.id)).filter((c): c is NonNullable<typeof c> => c!==undefined);
    let state: WorkflowState;
    if(cs.some((c) => openSet.has(c.id))) state='RUNNING';
    else if(ch.some((c) => openDisputes.has(c.id))) state='DISPUTED';
    else if(ch.length===0) state='SETTLED';
    else if(ch.some((c) => !c.invoicedToCustomerAt)) state='READY_TO_BILL';
    else state=ch.every((c) => (collected.get(c.id) ?? 0)>=c.customerAmountMinor) ? 'SETTLED' : 'BILLED';
    out.set(shipmentId, state);
  }
  return out;
}

export async function deriveWorkflowState(ctx: Ctx, shipmentId: string): Promise<WorkflowState> {
  return (await deriveWorkflowStates(ctx)).get(shipmentId) ?? 'SETTLED';
}

function friendlyJira(e: unknown): string {
  if(e instanceof JiraError) {
    if(e.status===401 || e.status===403) return 'Tidemark does not have permission to do this in Jira. A Jira administrator can create the project, or pick an existing project below.';
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Finds or creates the demo project (as the user who asked). Fast: at most two Jira calls. */
export async function ensureDemoProject(ctx: Ctx, requestedKey?: string): Promise<JiraLinkResult & { projectId?: string }> {
  const jira=ctx.jira as JiraPort;
  const projectKey=requestedKey ?? (await ctx.repo.getMeta<string>('jiraProjectKey')) ?? DEFAULT_PROJECT_KEY;
  try {
    let project=await jira.getProject(projectKey);
    let projectCreated=false;
    if(!project) {
      if(!ctx.call?.accountId) return { ok: false, projectKey, issuesCreated: 0, issuesExisting: 0, needsProjectChoice: true, message: `Project ${projectKey} does not exist and no user is available to create it.` };
      project=await jira.createProject({ key: projectKey, name: 'Tidemark Demo', leadAccountId: ctx.call.accountId, description: 'Demo shipments for Tidemark: D&D gaps between line and customer terms, with a receipt for every day.' });
      projectCreated=true;
    }
    await ctx.repo.setMeta('jiraProjectKey', project.key);
    const total=await ctx.repo.shipments.count();
    const linked=await ctx.repo.issueLinks.count();
    return { ok: true, projectKey: project.key, projectId: project.id, projectCreated, issuesCreated: 0, issuesExisting: 0, total, linked, remaining: Math.max(0, total - linked) };
  } catch(e) {
    return { ok: false, projectKey, issuesCreated: 0, issuesExisting: 0, needsProjectChoice: true, message: friendlyJira(e) };
  }
}

/**
 * Links up to `batch` unlinked shipments to Jira issues, creating issues only where none exist.
 * Existing Tidemark issues are found by label + issue property, so re-running never duplicates.
 * Small batches keep each call far inside Forge's 25-second resolver limit; the UI loops until done.
 */
export async function linkDemoIssues(ctx: Ctx, input: { projectKey?: string; batch: number }): Promise<JiraLinkResult> {
  const jira=ctx.jira;
  if(!jira) return { ok: false, issuesCreated: 0, issuesExisting: 0, message: 'Jira is not available here.' };
  const projectKey=input.projectKey ?? (await ctx.repo.getMeta<string>('jiraProjectKey'));
  if(!projectKey) return { ok: false, issuesCreated: 0, issuesExisting: 0, needsProjectChoice: true, message: 'Choose a Jira project first.' };
  try {
    const project=await jira.getProject(projectKey);
    if(!project) return { ok: false, projectKey, issuesCreated: 0, issuesExisting: 0, needsProjectChoice: true, message: `Project ${projectKey} was not found.` };
    const [shipments, links]=await Promise.all([ctx.repo.shipments.list(), ctx.repo.issueLinks.list()]);
    const linked=new Set(links.filter((l) => l.projectKey===project.key).map((l) => l.shipmentId));
    const todo=shipments.filter((s) => !linked.has(s.id));
    if(todo.length===0) return { ok: true, projectKey: project.key, issuesCreated: 0, issuesExisting: 0, total: shipments.length, linked: linked.size, remaining: 0 };

    const existing=await jira.findTidemarkIssues(project.key);
    const byShipment=new Map(existing.filter((i) => i.shipmentId).map((i) => [i.shipmentId as string, i]));
    const states=await deriveWorkflowStates(ctx);
    const batch=todo.slice(0, input.batch);
    const newLinks: IssueLink[]=[];
    const toCreate: { shipment: Shipment; state: WorkflowState; summary: string }[]=[];
    const customers=new Map((await ctx.repo.customers.list()).map((c) => [c.id, c.name]));
    const containers=await ctx.repo.containers.list();
    let reused=0;
    for(const s of batch) {
      const state=states.get(s.id) ?? 'SETTLED';
      const found=byShipment.get(s.id);
      if(found) {
        newLinks.push({ shipmentId: s.id, issueKey: found.key, issueId: found.id, projectKey: project.key, state });
        reused++;
      } else {
        toCreate.push({ shipment: s, state, summary: issueSummary(s, containers.filter((c) => c.shipmentId===s.id), customers.get(s.customerId) ?? s.customerId) });
      }
    }
    if(toCreate.length) {
      const types=await jira.issueTypes(project.key);
      const type=types.find((t) => !t.subtask && t.name.toLowerCase()==='task') ?? types.find((t) => !t.subtask);
      if(!type) return { ok: false, projectKey: project.key, issuesCreated: 0, issuesExisting: reused, message: `Project ${project.key} has no issue type Tidemark can use.` };
      const refs=await jira.createIssues(
        toCreate.map((c) => ({
          projectId: project.id,
          issueTypeId: type.id,
          summary: c.summary,
          labels: ['tidemark', WORKFLOW_JIRA_LABEL[c.state]],
          description: `Shipment ${c.shipment.blNumber} on ${c.shipment.vesselVoyage}, port ${c.shipment.portCode}.\n\nOpen the Tidemark panel on this issue for the day-by-day D&D ledger: line terms vs customer terms, with a receipt for every charged day.`,
          properties: [{ key: 'tidemark', value: { shipmentId: c.shipment.id, state: c.state } }],
        })),
      );
      refs.forEach((ref, i) => {
        const c=toCreate[i] as (typeof toCreate)[number];
        newLinks.push({ shipmentId: c.shipment.id, issueKey: ref.key, issueId: ref.id, projectKey: project.key, state: c.state });
      });
    }
    await ctx.repo.issueLinks.upsert(newLinks);
    const done=linked.size + newLinks.length;
    return { ok: true, projectKey: project.key, issuesCreated: toCreate.length, issuesExisting: reused, total: shipments.length, linked: done, remaining: Math.max(0, shipments.length - done) };
  } catch(e) {
    return { ok: false, projectKey, issuesCreated: 0, issuesExisting: 0, needsProjectChoice: true, message: friendlyJira(e) };
  }
}

/** Convenience for tests and scripts: project + all batches in one go (not used by the UI). */
export async function linkDemoToJira(ctx: Ctx, requestedKey?: string): Promise<JiraLinkResult> {
  const first=await ensureDemoProject(ctx, requestedKey);
  if(!first.ok) return first;
  let created=0;
  let reused=0;
  let last: JiraLinkResult=first;
  for(let i=0; i<10; i++) {
    last=await linkDemoIssues(ctx, { projectKey: first.projectKey as string, batch: 20 });
    if(!last.ok) return last;
    created+=last.issuesCreated;
    reused+=last.issuesExisting;
    if((last.remaining ?? 0)===0) break;
  }
  return { ...last, projectCreated: first.projectCreated ?? false, issuesCreated: created, issuesExisting: reused };
}

export async function listJiraProjects(ctx: Ctx): Promise<JiraProjectOption[]> {
  if(!ctx.jira) return [];
  return ctx.jira.listProjects();
}

export async function setWorkflowState(ctx: Ctx, input: { shipmentId: string; state: WorkflowState }): Promise<IssueLink | { shipmentId: string; state: WorkflowState }> {
  const shipment=await ctx.repo.shipments.get(input.shipmentId);
  if(!shipment) throw notFound(`Shipment ${input.shipmentId}`);
  if(input.state==='READY_TO_BILL') {
    // Billing freezes the ledger: never while a clock is still running.
    const open=new Set(await ctx.repo.openContainerIds());
    const out=shipment.containerIds.filter((id) => open.has(id));
    if(out.length) throw new ServiceError('CONFLICT', `${out.length===1 ? `Container ${out[0]} is` : `${out.length} containers are`} still out, so the charges are still running. Mark ready to bill once every container is returned.`);
  }
  const link=await ctx.repo.issueLinks.get(input.shipmentId);
  if(!link) {
    await ctx.repo.setMeta(`state:${input.shipmentId}`, input.state);
    return { shipmentId: input.shipmentId, state: input.state };
  }
  const prev=link.state;
  const next: IssueLink={ ...link, state: input.state };
  if(ctx.jira) {
    const remove=Object.values(WORKFLOW_JIRA_LABEL).filter((l) => l!==WORKFLOW_JIRA_LABEL[input.state]);
    await ctx.jira.setLabels(link.issueKey, [WORKFLOW_JIRA_LABEL[input.state]], remove);
    await ctx.jira.setProperty(link.issueKey, 'tidemark', { shipmentId: link.shipmentId, state: input.state, previous: prev ?? null });
  }
  await ctx.repo.issueLinks.upsert([next]);
  return next;
}

export async function setupStatus(ctx: Ctx): Promise<SetupStatus> {
  const meta=await demoMeta(ctx);
  const projectKey=await ctx.repo.getMeta<string>('jiraProjectKey');
  const links=await ctx.repo.issueLinks.list();
  const counts={ shipments: await ctx.repo.shipments.count(), containers: await ctx.repo.containers.count(), terms: await ctx.repo.terms.count() };
  const heroLink=meta ? links.find((l) => l.shipmentId===meta.heroShipmentId) : undefined;
  return {
    demoLoaded: meta!==undefined,
    linkedIssues: links.length,
    counts,
    ...(meta ? { asOf: meta.asOf, heroShipmentId: meta.heroShipmentId } : {}),
    ...(projectKey ? { projectKey } : {}),
    ...(heroLink ? { heroIssueKey: heroLink.issueKey } : {}),
  };
}

const SITE_SETUP_META=['portal', 'graphConnection', 'siteUrl'] as const;

export async function resetDemo(ctx: Ctx): Promise<{ cleared: true }> {
  // Removes Tidemark's data only; Jira issues are left alone (a user may have edited them).
  // The customer portal and Teamwork Graph connections are the site's setup, not demo data: an admin made
  // them once, and Atlassian does not announce them again, so they survive a reset (bug-018).
  const kept=await Promise.all(SITE_SETUP_META.map(async (k) => [k, await ctx.repo.getMeta(k)] as const));
  await ctx.repo.clearAll();
  for(const [k, v] of kept) if(v!==undefined) await ctx.repo.setMeta(k, v);
  return { cleared: true };
}

// ---------- shared loading ----------

export interface World {
  terms: Terms[];
  port: Port;
  calendar?: HolidayCalendar;
}

export async function worldFor(ctx: Ctx, portCode: string): Promise<World> {
  const [terms, port]=await Promise.all([ctx.repo.terms.list(), ctx.repo.ports.get(portCode)]);
  if(!port) throw notFound(`Port ${portCode}`);
  const calendar=port.holidayCalendarId ? await ctx.repo.holidayCalendars.get(port.holidayCalendarId) : undefined;
  return { terms, port, ...(calendar ? { calendar } : {}) };
}

export function termsFor(world: World, shipment: Pick<Shipment, 'lineId' | 'customerId' | 'portCode'>, onDate: string) {
  const line=resolveTerms(world.terms, { party: 'LINE', counterpartyId: shipment.lineId, portCode: shipment.portCode, onDate });
  const cust=resolveTerms(world.terms, { party: 'CUSTOMER', counterpartyId: shipment.customerId, portCode: shipment.portCode, onDate });
  if(!line.terms) throw new ServiceError('NOT_FOUND', `No line terms apply: ${line.reason}`);
  if(!cust.terms) throw new ServiceError('NOT_FOUND', `No customer terms apply: ${cust.reason}`);
  return { line, cust, lineTerms: line.terms, customerTerms: cust.terms };
}

export function dischargeDate(events: readonly ContainerEvent[], zone: string, fallback: string): string {
  const d=events.filter((e) => e.kind==='DISCHARGED').sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  return d ? localDate(d.at, zone) : localDate(fallback, zone);
}

export async function compareContainer(ctx: Ctx, world: World, shipment: Shipment, container: Container, events: ContainerEvent[], asOf: string, overrides: { lineTermsId?: string; customerTermsId?: string }={}, withAttribution=true): Promise<ContainerComparison> {
  const resolved=termsFor(world, shipment, dischargeDate(events, world.port.timeZone, asOf));
  const pick=(id: string | undefined, fallback: Terms) => {
    if(!id) return fallback;
    const t=world.terms.find((x) => x.id===id);
    if(!t) throw notFound(`Terms ${id}`);
    return t;
  };
  const lineTerms=pick(overrides.lineTermsId, resolved.lineTerms);
  const customerTerms=pick(overrides.customerTermsId, resolved.customerTerms);
  const base={ container, events, port: world.port, asOf, ...(world.calendar ? { holidayCalendar: world.calendar } : {}) };
  const gap=compareTerms({ ...base, lineTerms, customerTerms });
  // The "Why?" breakdown is an extra: if it fails, the ledger still loads without it (bug-008).
  let attribution: ReturnType<typeof attributeGap> | undefined;
  if(withAttribution) {
    try {
      attribution=attributeGap(lineTerms, customerTerms, (v) => compareTerms({ ...base, lineTerms, customerTerms: v }).gapMinor, gap.currency);
    } catch(e) {
      ctx.log?.error('[tidemark] attribution failed', { containerId: container.id, lineTermsId: lineTerms.id, customerTermsId: customerTerms.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const [charge, disputes]=await Promise.all([ctx.repo.charges.get(`CHG-${container.id}`), ctx.repo.disputes.list({ charge_id: `CHG-${container.id}` })]);
  return { container, events, lineTermsId: lineTerms.id, customerTermsId: customerTerms.id, gap, disputes, ...(attribution ? { attribution: toWireAttribution(attribution) } : {}), ...(charge ? { charge } : {}) };
}

// ---------- billing snapshots (shared with billing.ts) ----------

export async function snapshotsOf(ctx: Ctx, shipmentId: string): Promise<BillingSnapshot[]> {
  return (await ctx.repo.snapshots.list({ shipment_id: shipmentId })).sort((a, b) => a.version - b.version);
}

/** Latest snapshot and whether `views` (today's customer ledger) still matches it. */
export function billingStatus(latest: BillingSnapshot | undefined, shipment: Shipment, views: readonly CustomerContainerView[]): BillingStatus | undefined {
  if(!latest) return undefined;
  const probe=nextSnapshot(latest, snapshotContent(shipment, views), { id: 'probe', createdAt: latest.createdAt, reason: 'probe', asOf: latest.asOf });
  return { version: latest.version, hash: latest.hash, createdAt: latest.createdAt, reason: latest.reason, totalMinor: latest.content.totalMinor, currency: latest.content.currency, matchesLatest: !probe.created };
}

// ---------- ledger and compare ----------

export async function getContainerLedger(ctx: Ctx, input: { containerId?: string; issueKey?: string; shipmentId?: string }): Promise<LedgerResponse> {
  let shipmentId=input.shipmentId;
  // With no explicit target, use the issue the panel is open on (from the Forge runtime, not the client).
  if(!input.containerId && !input.issueKey && !input.shipmentId) {
    if(!ctx.call?.issueKey) throw new ServiceError('NOT_FOUND', 'Open this panel from a Jira issue to see its ledger.');
    input={ issueKey: ctx.call.issueKey };
  }
  if(input.containerId) {
    const c=await ctx.repo.containers.get(input.containerId);
    if(!c) throw notFound(`Container ${input.containerId}`);
    shipmentId=c.shipmentId;
  }
  if(input.issueKey) {
    const link=(await ctx.repo.issueLinks.list({ issue_key: input.issueKey }))[0];
    if(!link) throw new ServiceError('NOT_FOUND', `${input.issueKey} is not linked to a Tidemark shipment. Shipments are linked when the demo data is loaded, or when an import creates them.`);
    shipmentId=link.shipmentId;
  }
  const shipment=shipmentId ? await ctx.repo.shipments.get(shipmentId) : undefined;
  if(!shipment) throw notFound(`Shipment ${shipmentId ?? ''}`.trim());
  const asOf=await asOfNow(ctx);
  const world=await worldFor(ctx, shipment.portCode);
  const listed=await ctx.repo.containers.list({ shipment_id: shipment.id });
  const order=new Map(shipment.containerIds.map((id, i) => [id, i]));
  const containers=listed.sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
  const [customer, line, issue]=await Promise.all([ctx.repo.customers.get(shipment.customerId), ctx.repo.lines.get(shipment.lineId), ctx.repo.issueLinks.get(shipment.id)]);
  const comparisons: ContainerComparison[]=[];
  for(const c of containers) {
    const events=await ctx.repo.events.list({ container_id: c.id });
    comparisons.push(await compareContainer(ctx, world, shipment, c, events, asOf));
  }
  const state=issue?.state ?? (await ctx.repo.getMeta<WorkflowState>(`state:${shipment.id}`)) ?? (await deriveWorkflowState(ctx, shipment.id));
  const billing=billingStatus((await snapshotsOf(ctx, shipment.id)).at(-1), shipment, comparisons.map((c) => customerView(c.gap)));
  return { asOf, state, shipment, customer, line, port: world.port, containers: comparisons, ...(issue ? { issue } : {}), ...(billing ? { billing } : {}) };
}

export async function compare(ctx: Ctx, input: { containerId: string; lineTermsId?: string; customerTermsId?: string; withAttribution?: boolean }): Promise<ContainerComparison> {
  const container=await ctx.repo.containers.get(input.containerId);
  if(!container) throw notFound(`Container ${input.containerId}`);
  const shipment=await ctx.repo.shipments.get(container.shipmentId);
  if(!shipment) throw notFound(`Shipment ${container.shipmentId}`);
  const world=await worldFor(ctx, shipment.portCode);
  const events=await ctx.repo.events.list({ container_id: container.id });
  return compareContainer(ctx, world, shipment, container, events, await asOfNow(ctx), input, input.withAttribution ?? true);
}

// ---------- simulator ----------

export async function getHeatmapInputs(ctx: Ctx, input: { customerId?: string; lineId?: string; portCode?: string }): Promise<HeatmapInputsResponse> {
  const meta=await demoMeta(ctx);
  const [customers, lines, ports]=await Promise.all([ctx.repo.customers.list(), ctx.repo.lines.list(), ctx.repo.ports.list()]);
  const customerId=input.customerId ?? meta?.heroCustomerId ?? customers[0]?.id;
  const lineId=input.lineId ?? meta?.heroLineId ?? lines[0]?.id;
  const portCode=input.portCode ?? meta?.heroPortCode ?? ports[0]?.code;
  if(!customerId || !lineId || !portCode) throw new ServiceError('NOT_FOUND', 'No customers, lines or ports yet. Load the demo data or add your own terms first.');
  const asOf=await asOfNow(ctx);
  const world=await worldFor(ctx, portCode);
  const { line, cust, lineTerms, customerTerms }=termsFor(world, { lineId, customerId, portCode }, localDate(asOf, world.port.timeZone));

  // Observed dwell from this customer's closed containers (fall back to everyone's).
  const shipments=await ctx.repo.shipments.list();
  const closedEvents=await ctx.repo.events.list();
  const byContainer=new Map<string, ContainerEvent[]>();
  for(const e of closedEvents) (byContainer.get(e.containerId) ?? byContainer.set(e.containerId, []).get(e.containerId)!).push(e);
  const containers=await ctx.repo.containers.list();
  const dwellFor=(filter: (s: Shipment) => boolean) =>
    containers.flatMap((c) => {
      const s=shipments.find((x) => x.id===c.shipmentId);
      if(!s || !filter(s)) return [];
      const evs=byContainer.get(c.id) ?? [];
      const at=(k: ContainerEvent['kind']) => evs.find((e) => e.kind===k)?.at;
      const d=at('DISCHARGED');
      const go=at('GATE_OUT_FULL');
      const gi=at('GATE_IN_EMPTY');
      if(!d || !go || !gi) return [];
      const z=world.port.timeZone;
      return [{ pickupDays: daysBetween(localDate(d, z), localDate(go, z)), returnDays: daysBetween(localDate(go, z), localDate(gi, z)) }];
    });
  const own=dwellFor((s) => s.customerId===customerId);
  const dwell=own.length>=5 ? own : dwellFor(() => true);

  return {
    asOf,
    lineTerms,
    customerTerms,
    port: world.port,
    lineReason: line.reason,
    customerReason: cust.reason,
    dwell,
    options: { customers, lines, ports },
    ...(world.calendar ? { holidayCalendar: world.calendar } : {}),
  };
}

// ---------- exposure and warnings ----------

function quarterOf(date: string): { from: string; to: string } {
  const y=Number(date.slice(0, 4));
  const q=Math.floor((Number(date.slice(5, 7)) - 1) / 3);
  const from=`${y}-${String(q * 3 + 1).padStart(2, '0')}-01`;
  const nextQ=q===3 ? `${y + 1}-01-01` : `${y}-${String(q * 3 + 4).padStart(2, '0')}-01`;
  return { from, to: addDays(nextQ, -1) };
}

export async function getExposure(ctx: Ctx, input: { asOf?: string; window?: { from: string; to: string } }): Promise<ExposureResponse> {
  const asOf=await asOfNow(ctx, input.asOf);
  const [charges, payments, disputes, customers]=await Promise.all([ctx.repo.charges.list(), ctx.repo.payments.list(), ctx.repo.disputes.list(), ctx.repo.customers.list()]);
  const costOfCapitalAnnualBp=(await ctx.repo.getMeta<number>('costOfCapitalAnnualBp')) ?? 1200;
  const window=input.window ?? quarterOf(localDate(asOf, 'Asia/Kolkata'));
  const shipments=new Map((await ctx.repo.shipments.list()).map((s) => [s.id, s]));
  const issueLinks=new Map((await ctx.repo.issueLinks.list()).map((l) => [l.shipmentId, l.issueKey]));
  const links: ExposureResponse['links']={};
  for(const c of charges) {
    const s=shipments.get(c.shipmentId);
    const key=issueLinks.get(c.shipmentId);
    links[c.id]={ shipmentId: c.shipmentId, blNumber: s?.blNumber ?? c.shipmentId, ...(key ? { issueKey: key } : {}) };
  }
  return { exposure: exposure({ charges, payments, disputes, customers, asOf, costOfCapitalAnnualBp, window }), customers, links, window };
}

export async function listEarlyWarnings(ctx: Ctx, input: { horizonDays: number; asOf?: string }, only?: { shipmentIds: ReadonlySet<string> }): Promise<EarlyWarningsResponse> {
  const asOf=await asOfNow(ctx, input.asOf);
  const ids=await ctx.repo.openContainerIds();
  // Internal callers (the customer portal) can restrict the work to some shipments.
  const containers=(await ctx.repo.containers.getMany(ids)).filter((c) => !only || only.shipmentIds.has(c.shipmentId));
  const shipments=new Map((await ctx.repo.shipments.getMany([...new Set(containers.map((c) => c.shipmentId))])).map((s) => [s.id, s]));
  const customers=new Map((await ctx.repo.customers.list()).map((c) => [c.id, c]));
  const links=new Map((await ctx.repo.issueLinks.list()).map((l) => [l.shipmentId, l]));
  const worlds=new Map<string, World>();
  const contexts: WarningContext[]=[];
  // One batched read for every open container's events (was one query per container: bug-009).
  const eventsByContainer=new Map<string, ContainerEvent[]>();
  for(const e of await ctx.repo.events.listIn('container_id', containers.map((c) => c.id))) (eventsByContainer.get(e.containerId) ?? eventsByContainer.set(e.containerId, []).get(e.containerId)!).push(e);
  const containerById=new Map(containers.map((c) => [c.id, c]));
  for(const c of containers) {
    const s=shipments.get(c.shipmentId);
    if(!s) continue;
    let w=worlds.get(s.portCode);
    if(!w) {
      w=await worldFor(ctx, s.portCode);
      worlds.set(s.portCode, w);
    }
    const events=eventsByContainer.get(c.id) ?? [];
    const { lineTerms, customerTerms }=termsFor(w, s, dischargeDate(events, w.port.timeZone, asOf));
    contexts.push({ container: c, events, port: w.port, lineTerms, customerTerms, ...(w.calendar ? { holidayCalendar: w.calendar } : {}) });
  }
  const warnings=earlyWarnings(contexts, asOf, input.horizonDays).map((wr) => {
    const c=containerById.get(wr.containerId) as Container;
    const s=shipments.get(c.shipmentId) as Shipment;
    const link=links.get(s.id);
    return { ...wr, shipmentId: s.id, blNumber: s.blNumber, customerId: s.customerId, customerName: customers.get(s.customerId)?.name ?? s.customerId, ...(link ? { issueKey: link.issueKey } : {}) };
  });
  return { asOf, horizonDays: input.horizonDays, warnings };
}

// ---------- terms ----------

export async function upsertTerms(ctx: Ctx, input: { terms?: unknown }): Promise<UpsertTermsResponse> {
  const parsed=TermsSchema.safeParse(input.terms);
  if(!parsed.success) throw new ServiceError('VALIDATION', 'Some fields in these terms need fixing before they can be saved.', fieldErrorsOf(parsed.error));
  const existing=await ctx.repo.terms.get(parsed.data.id);
  const current=existing?.revision ?? 0;
  // A save that names the revision it started from must start from the stored one (bug-013).
  if(parsed.data.revision!==undefined && parsed.data.revision!==current) throw new ServiceError('CONFLICT', `These terms were changed by someone else since you opened them (now revision ${current}). Reload them and apply your change again.`);
  // Only one save can move the terms on from a given revision, even when two race.
  const owner=ctx.newId();
  if(!(await ctx.repo.claim([`terms-rev:${parsed.data.id}:${current}`], owner))) throw new ServiceError('CONFLICT', 'These terms were changed by someone else just now. Reload them and apply your change again.');
  const saved={ ...parsed.data, revision: current + 1 };
  try {
    await ctx.repo.terms.upsert([saved]);
  } catch(e) {
    await ctx.repo.release([`terms-rev:${parsed.data.id}:${current}`], owner);
    throw e;
  }
  return { terms: saved, created: existing===undefined };
}

// ---------- disputes and payments ----------

/** Moves a shipment's Jira state when disputes open or all close (best effort; never blocks the dispute). */
async function syncDisputeState(ctx: Ctx, chargeId: string): Promise<void> {
  const charge=await ctx.repo.charges.get(chargeId);
  if(!charge) return;
  const link=await ctx.repo.issueLinks.get(charge.shipmentId);
  const shipment=await ctx.repo.shipments.get(charge.shipmentId);
  if(!shipment) return;
  const charges=await ctx.repo.charges.list({ customer_id: charge.customerId });
  const ids=new Set(charges.filter((c) => c.shipmentId===shipment.id).map((c) => c.id));
  const open=(await ctx.repo.disputes.list()).some((d) => ids.has(d.chargeId) && (d.status==='OPEN' || d.status==='UNDER_REVIEW'));
  const current=link?.state ?? (await ctx.repo.getMeta<WorkflowState>(`state:${shipment.id}`));
  const next: WorkflowState | undefined=open && current!=='DISPUTED' ? 'DISPUTED' : !open && current==='DISPUTED' ? 'BILLED' : undefined;
  if(!next) return;
  try {
    await setWorkflowState(ctx, { shipmentId: shipment.id, state: next });
  } catch {
    // Jira unavailable: the dispute itself is saved; the label catches up on the next change.
  }
}

export async function raiseDispute(ctx: Ctx, input: { chargeId: string; days: string[]; reason: string; origin?: 'OPS' | 'PORTAL'; requestKey?: string }): Promise<DisputeResponse> {
  const charge=await ctx.repo.charges.get(input.chargeId);
  if(!charge) throw notFound(`Charge ${input.chargeId}`);
  const cmp=await compare(ctx, { containerId: charge.containerId, withAttribution: false });
  const receipts=cmp.gap.customerLedger.charges.flatMap((c) => c.days);
  const fieldErrors: Record<string, string[]>={};
  let amountMinor=0;
  for(const [i, day] of [...new Set(input.days)].sort().entries()) {
    const onDay=receipts.filter((r) => r.date===day && r.amountMinor>0);
    if(onDay.length===0) (fieldErrors[`days.${i}`] ??= []).push(`${day} has no customer charge to dispute.`);
    amountMinor+=onDay.reduce((s, r) => s + r.amountMinor, 0);
  }
  if(Object.keys(fieldErrors).length) throw new ServiceError('VALIDATION', 'Only charged days can be disputed.', fieldErrors);
  const open=(await ctx.repo.disputes.list({ charge_id: charge.id })).filter((d) => d.status==='OPEN' || d.status==='UNDER_REVIEW');
  const overlap=input.days.filter((d) => open.some((o) => o.dayDates.includes(d)));
  if(overlap.length) throw new ServiceError('CONFLICT', `These days are already under dispute: ${overlap.join(', ')}.`);
  const id=`DSP-${ctx.newId()}`;
  // The read above misses a request racing this one; claiming each day settles the race in storage (bug-011).
  if(!(await ctx.repo.claim(disputeDayKeys(charge.id, input.days), id))) throw new ServiceError('CONFLICT', 'Someone is raising a dispute on these days right now. Reload to see it.');
  const now=ctx.now();
  const dispute: Dispute={
    id,
    chargeId: charge.id,
    dayDates: [...new Set(input.days)].sort(),
    reason: input.reason.trim(),
    status: 'OPEN',
    amountMinor,
    raisedAt: now,
    history: [{ status: 'OPEN', at: now }],
    origin: input.origin ?? 'OPS',
    ...(input.requestKey ? { requestKey: input.requestKey } : {}),
  };
  try {
    await ctx.repo.disputes.upsert([dispute]);
  } catch(e) {
    await ctx.repo.release(disputeDayKeys(charge.id, input.days), id);
    throw e;
  }
  await syncDisputeState(ctx, charge.id);
  return { dispute };
}

function disputeDayKeys(chargeId: string, days: readonly string[]): string[] {
  return [...new Set(days)].sort().map((d) => `dispute-day:${chargeId}:${d}`);
}

/** Attaches the customer request that carries a dispute (set after the request is created). */
export async function attachRequest(ctx: Ctx, disputeId: string, requestKey: string): Promise<Dispute> {
  const d=await ctx.repo.disputes.get(disputeId);
  if(!d) throw notFound(`Dispute ${disputeId}`);
  const next={ ...d, requestKey };
  await ctx.repo.disputes.upsert([next]);
  return next;
}

/**
 * Open -> Under review -> Accepted (credit) / Rejected. A decision builds the customer reply (rejections
 * quote the customer-side receipt of every disputed day) and, when the dispute came from the portal,
 * posts it as a public comment on the customer's request.
 */
export async function resolveDispute(ctx: Ctx, input: { disputeId: string; status: 'UNDER_REVIEW' | 'ACCEPTED' | 'REJECTED'; note?: string }): Promise<DisputeResponse> {
  const d=await ctx.repo.disputes.get(input.disputeId);
  if(!d) throw notFound(`Dispute ${input.disputeId}`);
  let next: Dispute;
  try {
    next=transitionDispute(d, input.status, ctx.now(), input.note);
  } catch(e) {
    if(e instanceof DisputeTransitionError) throw new ServiceError('CONFLICT', e.message);
    throw e;
  }

  const charge=await ctx.repo.charges.get(d.chargeId);
  const currency=charge?.currency ?? 'INR';
  let customerText: string;
  if(input.status==='REJECTED') {
    const days=charge ? customerView((await compare(ctx, { containerId: charge.containerId, withAttribution: false })).gap).days : [];
    customerText=rejectionReply(d, days, currency, input.note);
  } else if(input.status==='ACCEPTED') customerText=acceptanceReply(d, currency, input.note);
  else customerText=`We are reviewing your dispute of ${d.dayDates.length} day${d.dayDates.length===1 ? '' : 's'}. We will reply here with the outcome.${input.note?.trim() ? `\n\n${input.note.trim()}` : ''}`;
  if(input.status!=='UNDER_REVIEW') next={ ...next, reply: customerText };
  // Each status is left once: claiming the move out of it lets exactly one racing decision through
  // (bug-012). Taken just before the write and given back if the write fails, so a dispute never sticks.
  const moveKey=[`dispute-move:${d.id}:${d.status}`];
  const mover=`${input.status}:${ctx.newId()}`;
  if(!(await ctx.repo.claim(moveKey, mover))) throw new ServiceError('CONFLICT', 'This dispute was just updated by someone else. Reload to see its current status.');
  try {
    await ctx.repo.disputes.upsert([next]);
  } catch(e) {
    await ctx.repo.release(moveKey, mover);
    throw e;
  }
  if(input.status==='ACCEPTED' || input.status==='REJECTED') await ctx.repo.release(disputeDayKeys(d.chargeId, d.dayDates), d.id);
  await syncDisputeState(ctx, d.chargeId);

  let notified: boolean | undefined;
  let notifyError: string | undefined;
  const jsm=ctx.jiraApp ?? ctx.jira;
  if(d.requestKey && jsm) {
    try {
      await jsm.addRequestComment(d.requestKey, customerText, true);
      notified=true;
    } catch(e) {
      notified=false;
      notifyError=e instanceof Error ? e.message : String(e);
    }
  }
  return { dispute: next, ...(notified!==undefined ? { notified } : {}), ...(notifyError ? { notifyError } : {}) };
}

export async function recordPayment(ctx: Ctx, input: { chargeRef: string; party: 'LINE' | 'CUSTOMER'; amountMinor: number; paidAt: string }): Promise<PaymentResponse> {
  const charge=await ctx.repo.charges.get(input.chargeRef);
  if(!charge) throw notFound(`Charge ${input.chargeRef}`);
  const payment={ id: `PAY-${ctx.newId()}`, chargeRef: charge.id, party: input.party, amountMinor: input.amountMinor, currency: charge.currency, paidAt: input.paidAt };
  await ctx.repo.payments.upsert([payment]);
  return { payment };
}
