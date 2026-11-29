// Application services: load data from the Repository, call the pure core, return contract shapes.
// No Forge imports: the same code runs in Forge, in tests and in the harness.
import {
  addDays,
  attributeGap,
  compareTerms,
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
import type {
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

export interface Ctx {
  repo: Repository;
  /** Wall clock, ISO with offset. The demo clock (meta 'demo'.asOf) takes precedence when set. */
  now: () => string;
  /** Unique id source (randomUUID in production, deterministic in tests). */
  newId: () => string;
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

export async function bootstrapDemo(ctx: Ctx, input: { seed?: number; asOf?: string }): Promise<BootstrapDemoResponse> {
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
  return {
    created: existing===undefined,
    asOf: d.asOf,
    counts: { shipments: d.shipments.length, containers: d.containers.length, events: d.events.length, charges: d.charges.length, payments: d.payments.length, disputes: d.disputes.length, terms: d.terms.length },
    heroShipmentId: d.hero.shipmentId,
    heroContainerId: d.hero.containerId,
    durationMs: Date.parse(ctx.now()) - t0,
  };
}

export async function resetDemo(ctx: Ctx): Promise<{ cleared: true }> {
  await ctx.repo.clearAll();
  return { cleared: true };
}

// ---------- shared loading ----------

interface World {
  terms: Terms[];
  port: Port;
  calendar?: HolidayCalendar;
}

async function worldFor(ctx: Ctx, portCode: string): Promise<World> {
  const [terms, port]=await Promise.all([ctx.repo.terms.list(), ctx.repo.ports.get(portCode)]);
  if(!port) throw notFound(`Port ${portCode}`);
  const calendar=port.holidayCalendarId ? await ctx.repo.holidayCalendars.get(port.holidayCalendarId) : undefined;
  return { terms, port, ...(calendar ? { calendar } : {}) };
}

function termsFor(world: World, shipment: Pick<Shipment, 'lineId' | 'customerId' | 'portCode'>, onDate: string) {
  const line=resolveTerms(world.terms, { party: 'LINE', counterpartyId: shipment.lineId, portCode: shipment.portCode, onDate });
  const cust=resolveTerms(world.terms, { party: 'CUSTOMER', counterpartyId: shipment.customerId, portCode: shipment.portCode, onDate });
  if(!line.terms) throw new ServiceError('NOT_FOUND', `No line terms apply: ${line.reason}`);
  if(!cust.terms) throw new ServiceError('NOT_FOUND', `No customer terms apply: ${cust.reason}`);
  return { line, cust, lineTerms: line.terms, customerTerms: cust.terms };
}

function dischargeDate(events: readonly ContainerEvent[], zone: string, fallback: string): string {
  const d=events.filter((e) => e.kind==='DISCHARGED').sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  return d ? localDate(d.at, zone) : localDate(fallback, zone);
}

async function compareContainer(ctx: Ctx, world: World, shipment: Shipment, container: Container, events: ContainerEvent[], asOf: string, overrides: { lineTermsId?: string; customerTermsId?: string }={}, withAttribution=true): Promise<ContainerComparison> {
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
  const attribution=withAttribution ? attributeGap(lineTerms, customerTerms, (v) => compareTerms({ ...base, lineTerms, customerTerms: v }).gapMinor, gap.currency) : undefined;
  const [charge, disputes]=await Promise.all([ctx.repo.charges.get(`CHG-${container.id}`), ctx.repo.disputes.list({ charge_id: `CHG-${container.id}` })]);
  return { container, lineTermsId: lineTerms.id, customerTermsId: customerTerms.id, gap, disputes, ...(attribution ? { attribution } : {}), ...(charge ? { charge } : {}) };
}

// ---------- ledger and compare ----------

export async function getContainerLedger(ctx: Ctx, input: { containerId?: string; issueKey?: string; shipmentId?: string }): Promise<LedgerResponse> {
  let shipmentId=input.shipmentId;
  if(input.containerId) {
    const c=await ctx.repo.containers.get(input.containerId);
    if(!c) throw notFound(`Container ${input.containerId}`);
    shipmentId=c.shipmentId;
  }
  if(input.issueKey) {
    const link=(await ctx.repo.issueLinks.list({ issue_key: input.issueKey }))[0];
    if(!link) throw notFound(`A shipment linked to ${input.issueKey}`);
    shipmentId=link.shipmentId;
  }
  const shipment=shipmentId ? await ctx.repo.shipments.get(shipmentId) : undefined;
  if(!shipment) throw notFound(`Shipment ${shipmentId ?? ''}`.trim());
  const asOf=await asOfNow(ctx);
  const world=await worldFor(ctx, shipment.portCode);
  const containers=await ctx.repo.containers.list({ shipment_id: shipment.id });
  const [customer, line, issue]=await Promise.all([ctx.repo.customers.get(shipment.customerId), ctx.repo.lines.get(shipment.lineId), ctx.repo.issueLinks.get(shipment.id)]);
  const comparisons: ContainerComparison[]=[];
  for(const c of containers) {
    const events=await ctx.repo.events.list({ container_id: c.id });
    comparisons.push(await compareContainer(ctx, world, shipment, c, events, asOf));
  }
  return { asOf, shipment, customer, line, port: world.port, containers: comparisons, ...(issue ? { issue } : {}) };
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
  return { exposure: exposure({ charges, payments, disputes, customers, asOf, costOfCapitalAnnualBp, window }), customers };
}

export async function listEarlyWarnings(ctx: Ctx, input: { horizonDays: number }): Promise<EarlyWarningsResponse> {
  const asOf=await asOfNow(ctx);
  const ids=await ctx.repo.openContainerIds();
  const containers=await ctx.repo.containers.getMany(ids);
  const shipments=new Map((await ctx.repo.shipments.getMany([...new Set(containers.map((c) => c.shipmentId))])).map((s) => [s.id, s]));
  const customers=new Map((await ctx.repo.customers.list()).map((c) => [c.id, c]));
  const links=new Map((await ctx.repo.issueLinks.list()).map((l) => [l.shipmentId, l]));
  const worlds=new Map<string, World>();
  const contexts: WarningContext[]=[];
  for(const c of containers) {
    const s=shipments.get(c.shipmentId);
    if(!s) continue;
    let w=worlds.get(s.portCode);
    if(!w) {
      w=await worldFor(ctx, s.portCode);
      worlds.set(s.portCode, w);
    }
    const events=await ctx.repo.events.list({ container_id: c.id });
    const { lineTerms, customerTerms }=termsFor(w, s, dischargeDate(events, w.port.timeZone, asOf));
    contexts.push({ container: c, events, port: w.port, lineTerms, customerTerms, ...(w.calendar ? { holidayCalendar: w.calendar } : {}) });
  }
  const warnings=earlyWarnings(contexts, asOf, input.horizonDays).map((wr) => {
    const c=containers.find((x) => x.id===wr.containerId) as Container;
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
  const existed=(await ctx.repo.terms.get(parsed.data.id))!==undefined;
  await ctx.repo.terms.upsert([parsed.data]);
  return { terms: parsed.data, created: !existed };
}

// ---------- disputes and payments ----------

const TRANSITIONS: Record<Dispute['status'], Dispute['status'][]>={
  OPEN: ['UNDER_REVIEW', 'ACCEPTED', 'REJECTED'],
  UNDER_REVIEW: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: [],
  REJECTED: [],
};

export async function raiseDispute(ctx: Ctx, input: { chargeId: string; days: string[]; reason: string }): Promise<DisputeResponse> {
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
  const now=ctx.now();
  const dispute: Dispute={
    id: `DSP-${ctx.newId()}`,
    chargeId: charge.id,
    dayDates: [...new Set(input.days)].sort(),
    reason: input.reason.trim(),
    status: 'OPEN',
    amountMinor,
    raisedAt: now,
    history: [{ status: 'OPEN', at: now }],
  };
  await ctx.repo.disputes.upsert([dispute]);
  return { dispute };
}

export async function resolveDispute(ctx: Ctx, input: { disputeId: string; status: 'UNDER_REVIEW' | 'ACCEPTED' | 'REJECTED'; note?: string }): Promise<DisputeResponse> {
  const d=await ctx.repo.disputes.get(input.disputeId);
  if(!d) throw notFound(`Dispute ${input.disputeId}`);
  if(!TRANSITIONS[d.status].includes(input.status)) throw new ServiceError('CONFLICT', `A dispute that is ${d.status.replace('_', ' ').toLowerCase()} cannot move to ${input.status.replace('_', ' ').toLowerCase()}.`);
  const now=ctx.now();
  const final=input.status==='ACCEPTED' || input.status==='REJECTED';
  const next: Dispute={
    ...d,
    status: input.status,
    history: [...(d.history ?? [{ status: d.status, at: d.raisedAt ?? now }]), { status: input.status, at: now, ...(input.note ? { note: input.note } : {}) }],
    ...(final ? { resolvedAt: now } : {}),
    ...(input.note ? { resolutionNote: input.note } : {}),
  };
  await ctx.repo.disputes.upsert([next]);
  return { dispute: next };
}

export async function recordPayment(ctx: Ctx, input: { chargeRef: string; party: 'LINE' | 'CUSTOMER'; amountMinor: number; paidAt: string }): Promise<PaymentResponse> {
  const charge=await ctx.repo.charges.get(input.chargeRef);
  if(!charge) throw notFound(`Charge ${input.chargeRef}`);
  const payment={ id: `PAY-${ctx.newId()}`, chargeRef: charge.id, party: input.party, amountMinor: input.amountMinor, currency: charge.currency, paidAt: input.paidAt };
  await ctx.repo.payments.upsert([payment]);
  return { payment };
}
