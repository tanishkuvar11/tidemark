// Ops -> Billing: freezing a shipment's customer-side ledger into versioned, hashed snapshots, and
// correcting container events (which re-freezes and shows the difference).
import { customerView, diffSnapshots, IMPORT_EVENT_KINDS, nextSnapshot, snapshotContent, verifySnapshots, type BillingSnapshot, type ContainerEvent, type CustomerContainerView, type Shipment } from '@tidemark/core';
import type { FreezeResponse, RecordEventResponse, SnapshotsResponse } from '@tidemark/contracts';
import { notFound, ServiceError } from './errors';
import { asOfNow, compareContainer, snapshotsOf, worldFor, type Ctx } from './services';

export async function shipmentCustomerViews(ctx: Ctx, shipmentId: string, asOfOverride?: string): Promise<{ shipment: Shipment; asOf: string; views: CustomerContainerView[] }> {
  const shipment=await ctx.repo.shipments.get(shipmentId);
  if(!shipment) throw notFound(`Shipment ${shipmentId}`);
  const asOf=await asOfNow(ctx, asOfOverride);
  const world=await worldFor(ctx, shipment.portCode);
  const order=new Map(shipment.containerIds.map((id, i) => [id, i]));
  const containers=(await ctx.repo.containers.list({ shipment_id: shipment.id })).sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
  const views: CustomerContainerView[]=[];
  for(const c of containers) {
    const events=await ctx.repo.events.list({ container_id: c.id });
    views.push(customerView((await compareContainer(ctx, world, shipment, c, events, asOf, {}, false)).gap));
  }
  return { shipment, asOf, views };
}

export async function freezeSnapshot(ctx: Ctx, input: { shipmentId: string; reason?: string }): Promise<FreezeResponse> {
  const { shipment, asOf, views }=await shipmentCustomerViews(ctx, input.shipmentId);
  const versions=await snapshotsOf(ctx, shipment.id);
  const prev=versions.at(-1);
  const r=nextSnapshot(prev, snapshotContent(shipment, views), {
    id: `SNAP-${shipment.id}-v${(prev?.version ?? 0) + 1}`,
    createdAt: ctx.now(),
    ...(ctx.call?.accountId ? { createdBy: ctx.call.accountId } : {}),
    reason: input.reason ?? 'Frozen for billing',
    asOf,
  });
  if(!r.created) return { snapshot: r.snapshot, created: false };
  await ctx.repo.snapshots.upsert([r.snapshot]);
  return { snapshot: r.snapshot, created: true, ...(prev ? { diff: diffSnapshots(prev, r.snapshot) } : {}) };
}

export async function listSnapshots(ctx: Ctx, input: { shipmentId: string }): Promise<SnapshotsResponse> {
  const versions=await snapshotsOf(ctx, input.shipmentId);
  const diffs=versions.slice(1).map((v, i) => diffSnapshots(versions[i] as BillingSnapshot, v));
  const latest=versions.at(-1);
  let pending: SnapshotsResponse['pending'];
  if(latest) {
    const { shipment, asOf, views }=await shipmentCustomerViews(ctx, input.shipmentId);
    const probe=nextSnapshot(latest, snapshotContent(shipment, views), { id: 'pending', createdAt: ctx.now(), reason: 'Not frozen yet', asOf });
    if(probe.created) pending=diffSnapshots(latest, probe.snapshot);
  } else if(!(await ctx.repo.shipments.get(input.shipmentId))) throw notFound(`Shipment ${input.shipmentId}`);
  return { shipmentId: input.shipmentId, versions, diffs, verified: verifySnapshots(versions), ...(pending ? { pending } : {}) };
}

const KIND_LABEL: Record<string, string>={ DISCHARGED: 'Discharge', GATE_OUT_FULL: 'Gate-out full', GATE_IN_EMPTY: 'Gate-in empty' };

/**
 * Records or corrects a container event (one event per kind per container). If the shipment was
 * already frozen for billing, a new snapshot version is made and its diff returned.
 */
export async function recordEvent(ctx: Ctx, input: { containerId: string; kind: ContainerEvent['kind']; at: string; note?: string }): Promise<RecordEventResponse> {
  if(!(IMPORT_EVENT_KINDS as readonly string[]).includes(input.kind)) throw new ServiceError('VALIDATION', 'Only import events (discharge, gate-out full, gate-in empty) are supported.', { kind: ['Not an import event'] });
  const container=await ctx.repo.containers.get(input.containerId);
  if(!container) throw notFound(`Container ${input.containerId}`);
  const events=await ctx.repo.events.list({ container_id: container.id });
  const byKind=(k: string) => (k===input.kind ? { at: input.at } : events.find((e) => e.kind===k));
  const order=IMPORT_EVENT_KINDS.map((k) => ({ k, at: byKind(k)?.at })).filter((x): x is { k: (typeof IMPORT_EVENT_KINDS)[number]; at: string } => x.at!==undefined);
  for(let i=1; i<order.length; i++) {
    const a=order[i - 1] as { k: string; at: string };
    const b=order[i] as { k: string; at: string };
    if(Date.parse(b.at)<Date.parse(a.at)) throw new ServiceError('VALIDATION', `${KIND_LABEL[b.k]} cannot be before ${KIND_LABEL[a.k]?.toLowerCase()}.`, { at: [`Must be after ${a.at}`] });
  }
  const existing=events.find((e) => e.kind===input.kind);
  const event: ContainerEvent={ id: existing?.id ?? `EV-${ctx.newId()}`, containerId: container.id, kind: input.kind, at: input.at, source: 'manual', ...(input.note ? { sourceRef: input.note.trim().slice(0, 200) } : {}) };
  await ctx.repo.events.upsert([event]);
  const frozen=(await snapshotsOf(ctx, container.shipmentId)).length>0;
  if(!frozen) return { event, replaced: existing!==undefined };
  const verb=existing ? 'corrected' : 'recorded';
  const billing=await freezeSnapshot(ctx, { shipmentId: container.shipmentId, reason: `${KIND_LABEL[input.kind]} ${verb} for ${container.id}${input.note ? `: ${input.note.trim().slice(0, 120)}` : ''}` });
  return { event, replaced: existing!==undefined, billing };
}
