// Teamwork Graph: publish shipment and container metadata (never amounts, rates or terms) as
// atlassian:document objects linked to the shipment's Jira issue, and read a shipment's record back.
// Everything here is best effort: the graph being unavailable never breaks the rest of Tidemark.
import { containerExternalId, GRAPH_OBJECT_TYPE, graphObjectsFor, graphPayloadProblems, shipmentExternalId, type Shipment } from '@tidemark/core';
import { WORKFLOW_LABEL, type GraphRecordResponse, type GraphStatusResponse, type GraphSyncResponse, type WorkflowState } from '@tidemark/contracts';
import { ServiceError } from './errors';
import { deriveWorkflowStates, type Ctx } from './services';

const CONNECTION_META='graphConnection';
const SYNC_META='graphSync';
const SITE_META='siteUrl';

export interface GraphConnection {
  connectionId: string;
  name?: string;
  connectedAt: string;
}

/** Called by the graph:connector module when an admin connects, edits or removes the connector. */
export async function graphConnectionChanged(ctx: Ctx, event: { action?: string; connectionId?: string; name?: string }): Promise<void> {
  if(event.action==='DELETED') {
    // Atlassian deletes the connection's objects itself; forget the connection and the sync record.
    await ctx.repo.setMeta(CONNECTION_META, null);
    await ctx.repo.setMeta(SYNC_META, null);
    return;
  }
  if(!event.connectionId) throw new ServiceError('VALIDATION', 'The connector event has no connection id.');
  await ctx.repo.setMeta<GraphConnection>(CONNECTION_META, { connectionId: event.connectionId, ...(event.name ? { name: event.name } : {}), connectedAt: ctx.now() });
}

async function connection(ctx: Ctx): Promise<GraphConnection | undefined> {
  return (await ctx.repo.getMeta<GraphConnection | null>(CONNECTION_META)) ?? undefined;
}

async function siteUrl(ctx: Ctx): Promise<string | undefined> {
  const known=await ctx.repo.getMeta<string>(SITE_META);
  if(known) return known;
  const jira=ctx.jiraApp ?? ctx.jira;
  if(!jira) return undefined;
  const url=await jira.siteUrl();
  await ctx.repo.setMeta(SITE_META, url);
  return url;
}

export async function graphStatus(ctx: Ctx): Promise<GraphStatusResponse> {
  const conn=await connection(ctx);
  const last=(await ctx.repo.getMeta<GraphSyncResponse | null>(SYNC_META)) ?? undefined;
  return { connected: conn!==undefined, available: ctx.graph!==undefined, ...(conn?.name ? { connectionName: conn.name } : {}), ...(conn ? { connectedAt: conn.connectedAt } : {}), ...(last ? { lastSync: last } : {}) };
}

/**
 * Upserts the documents for the given shipments (all when omitted), keyed by external id, so running it
 * twice changes nothing. Refuses to send a payload that fails the financial-data allowlist.
 */
export async function syncGraph(ctx: Ctx, input: { shipmentIds?: string[] }={}): Promise<GraphSyncResponse> {
  const conn=await connection(ctx);
  const at=ctx.now();
  if(!ctx.graph || !conn) return { at, connected: false, shipments: 0, objects: 0, accepted: 0, rejected: [], message: 'The Teamwork Graph connector is not connected yet.' };
  const all=input.shipmentIds ? await ctx.repo.shipments.getMany(input.shipmentIds) : await ctx.repo.shipments.list();
  if(all.length===0) return { at, connected: true, shipments: 0, objects: 0, accepted: 0, rejected: [], message: 'No shipments to publish.' };
  const base=await siteUrl(ctx);
  if(!base) throw new ServiceError('CONFLICT', 'The Jira site address is not known yet, so links cannot be built.');
  const [containers, customers, lines, ports, links, derived]=await Promise.all([
    ctx.repo.containers.listIn('shipment_id', all.map((s) => s.id)),
    ctx.repo.customers.list(),
    ctx.repo.lines.list(),
    ctx.repo.ports.list(),
    ctx.repo.issueLinks.getMany(all.map((s) => s.id)),
    deriveWorkflowStates(ctx),
  ]);
  const name=<T extends { id?: string; code?: string; name: string }>(xs: T[], id: string) => xs.find((x) => (x.id ?? x.code)===id)?.name ?? id;
  const linkBy=new Map(links.map((l) => [l.shipmentId, l]));
  const objects=all.flatMap((s: Shipment) => {
    const link=linkBy.get(s.id);
    const state: WorkflowState=link?.state ?? derived.get(s.id) ?? 'RUNNING';
    return graphObjectsFor({
      shipment: s,
      containers: containers.filter((c) => c.shipmentId===s.id),
      customerName: name(customers, s.customerId),
      lineName: name(lines, s.lineId),
      portName: name(ports, s.portCode),
      stateLabel: WORKFLOW_LABEL[state].replace(/^D&D: /, ''),
      ...(link ? { issueKey: link.issueKey } : {}),
      url: link ? `${base}/browse/${link.issueKey}` : `${base}/jira`,
      syncedAt: at,
    });
  });
  const problems=graphPayloadProblems(objects);
  if(problems.length) throw new ServiceError('CONFLICT', `Refusing to publish: ${problems.slice(0, 3).join('; ')}`);
  let res: GraphSyncResponse;
  try {
    const w=await ctx.graph.setObjects(objects, conn.connectionId);
    res={ at, connected: true, shipments: all.length, objects: objects.length, accepted: w.accepted, rejected: w.rejected.slice(0, 10), message: w.rejected.length ? `${w.rejected.length} objects were rejected by Teamwork Graph.` : `Published ${w.accepted} records to Teamwork Graph.` };
  } catch(e) {
    res={ at, connected: true, shipments: all.length, objects: objects.length, accepted: 0, rejected: [], error: e instanceof Error ? e.message : String(e), message: 'Teamwork Graph could not be reached; Tidemark works as usual and will publish on the next sync.' };
  }
  // A full sync is the record shown in Setup; a one-shipment sync only updates it when it fails.
  if(!input.shipmentIds || res.error) await ctx.repo.setMeta(SYNC_META, res);
  return res;
}

/** Best-effort sync used after linking and on status changes: never throws. */
export async function syncGraphQuietly(ctx: Ctx, shipmentIds?: string[]): Promise<void> {
  try {
    const r=await syncGraph(ctx, shipmentIds ? { shipmentIds } : {});
    if(r.error) ctx.log?.error('[tidemark] graph sync failed', { error: r.error });
  } catch(e) {
    ctx.log?.error('[tidemark] graph sync failed', { error: e instanceof Error ? e.message : String(e) });
  }
}

/** Read back a shipment's record from Teamwork Graph (for the issue panel). */
export async function graphRecord(ctx: Ctx, input: { shipmentId?: string }): Promise<GraphRecordResponse> {
  let shipmentId=input.shipmentId;
  if(!shipmentId && ctx.call?.issueKey) shipmentId=(await ctx.repo.issueLinks.list({ issue_key: ctx.call.issueKey }))[0]?.shipmentId;
  if(!shipmentId) throw new ServiceError('NOT_FOUND', 'Open this from a shipment issue.');
  const conn=await connection(ctx);
  if(!ctx.graph || !conn) return { connected: false, found: false };
  try {
    const obj=await ctx.graph.getObject(GRAPH_OBJECT_TYPE, shipmentExternalId(shipmentId), conn.connectionId);
    if(!obj) return { connected: true, found: false };
    const shipment=await ctx.repo.shipments.get(shipmentId);
    const idx=await ctx.graph.indexStatus(GRAPH_OBJECT_TYPE, shipmentExternalId(shipmentId), conn.connectionId).catch(() => null);
    const containersFound=shipment ? (await Promise.all(shipment.containerIds.map((c) => ctx.graph!.getObject(GRAPH_OBJECT_TYPE, containerExternalId(c), conn.connectionId).catch(() => null)))).filter(Boolean).length : 0;
    return {
      connected: true,
      found: true,
      displayName: String(obj.displayName ?? ''),
      lastUpdatedAt: String(obj.lastUpdatedAt ?? ''),
      url: String(obj.url ?? ''),
      containersFound,
      containersTotal: shipment?.containerIds.length ?? 0,
      ...(idx ? { indexStatus: idx.status } : {}),
    };
  } catch(e) {
    return { connected: true, found: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Removes Tidemark's objects (used by "Remove demo data"). Best effort. */
export async function unpublishGraph(ctx: Ctx): Promise<void> {
  const conn=await connection(ctx);
  if(!ctx.graph || !conn) return;
  const [shipments, containers]=await Promise.all([ctx.repo.shipments.list(), ctx.repo.containers.list()]);
  const ids=[...shipments.map((s) => shipmentExternalId(s.id)), ...containers.map((c) => containerExternalId(c.id))];
  if(ids.length===0) return;
  try {
    await ctx.graph.deleteObjects(GRAPH_OBJECT_TYPE, ids, conn.connectionId);
  } catch(e) {
    ctx.log?.error('[tidemark] graph unpublish failed', { error: e instanceof Error ? e.message : String(e) });
  }
}
