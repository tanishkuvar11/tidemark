// Layer 6: Teamwork Graph sync and read-back, with the in-memory graph.
import { describe, expect, it } from 'vitest';
import type { CallContext, GraphRecordResponse, GraphStatusResponse, GraphSyncResponse, Result } from '@tidemark/contracts';
import { generateDemo, graphPayloadProblems, shipmentExternalId } from '@tidemark/core';
import { makeHandlers } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';
import { createFakeJira } from '../src/jira/port';
import { createFakeGraph } from '../src/graph/port';
import { graphConnectionChanged } from '../src/service/graph';

const demo=generateDemo();
const admin: CallContext={ accountId: 'admin', accountType: 'licensed' };
type H=Record<string, (p: unknown, c?: CallContext) => Promise<Result<unknown>>>;
function ok<T>(r: Result<unknown>): T {
  if(!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data as T;
}

async function world(connect=true) {
  const repo=createMemoryRepository('g');
  const jira=createFakeJira();
  const graph=createFakeGraph();
  let n=0;
  const ctx={ repo, jira, jiraApp: jira, graph, now: () => '2026-12-15T10:00:00.000Z', newId: () => `i${++n}` };
  const h=makeHandlers(ctx) as unknown as H;
  if(connect) await graphConnectionChanged(ctx, { action: 'CREATED', connectionId: 'conn-1', name: 'Tidemark D&D records' });
  ok(await h.bootstrapDemo!({}, admin));
  for(let i=0; i<5; i++) if(ok<{ remaining?: number }>(await h.linkDemoIssues!({ projectKey: 'TDM', batch: 20 }, admin)).remaining===0) break;
  return { repo, jira, graph, h, ctx };
}

const total=demo.shipments.length + demo.containers.length;

describe('Teamwork Graph sync', () => {
  it('publishes every shipment and container once linking completes, linked to its issue, metadata only', async () => {
    const { graph, repo }=await world();
    expect(graph.count('conn-1')).toBe(total);
    const sent=[...graph.objects.values()];
    expect(graphPayloadProblems(sent)).toEqual([]);
    const heroIssue=(await repo.issueLinks.get(demo.hero.shipmentId))!.issueKey;
    const hero=sent.find((o) => o.id===shipmentExternalId(demo.hero.shipmentId))!;
    expect(hero).toMatchObject({ url: `https://tidemark-demo.example.net/browse/${heroIssue}`, associations: { set: [{ associationType: 'issueIdOrKeys', values: [heroIssue] }] } });
    expect(JSON.stringify(sent)).not.toMatch(/₹|amountMinor|ratePerDay|"terms"/);
  });

  it('is idempotent: syncing again keeps the object count; the status record says what happened', async () => {
    const { graph, h }=await world();
    const r=ok<GraphSyncResponse>(await h.graphSync!({}, admin));
    expect([r.connected, r.shipments, r.objects, r.accepted, r.rejected]).toEqual([true, demo.shipments.length, total, total, []]);
    ok(await h.graphSync!({}, admin));
    expect(graph.count('conn-1')).toBe(total);
    const s=ok<GraphStatusResponse>(await h.graphStatus!({}, admin));
    expect(s).toMatchObject({ connected: true, available: true, connectionName: 'Tidemark D&D records', lastSync: { objects: total, accepted: total } });
  });

  it('a status change updates that shipment record', async () => {
    const { graph, h, repo }=await world();
    const ready=(await repo.issueLinks.list()).find((l) => l.state==='READY_TO_BILL')!;
    ok(await h.setWorkflowState!({ shipmentId: ready.shipmentId, state: 'BILLED' }, admin));
    const doc=[...graph.objects.values()].find((o) => o.id===shipmentExternalId(ready.shipmentId)) as { 'atlassian:document': { content: { text: string } } };
    expect(doc['atlassian:document'].content.text).toContain('D&D status: Billed');
  });

  it('reads a shipment record back for the issue panel', async () => {
    const { h, repo }=await world();
    const issueKey=(await repo.issueLinks.get(demo.hero.shipmentId))!.issueKey;
    const r=ok<GraphRecordResponse>(await h.graphRecord!({}, { ...admin, issueKey }));
    expect(r).toMatchObject({ connected: true, found: true, indexStatus: 'INDEXED', containersFound: 3, containersTotal: 3 });
    expect(r.displayName).toMatch(/^D&D record · BL MRDN-LAX-24117/);
  });

  it('degrades gracefully: not connected, an outage, rejected objects', async () => {
    const off=await world(false);
    expect(off.graph.count('conn-1')).toBe(0);
    expect(ok<GraphSyncResponse>(await off.h.graphSync!({}, admin))).toMatchObject({ connected: false, objects: 0 });
    expect(ok<GraphRecordResponse>(await off.h.graphRecord!({ shipmentId: demo.hero.shipmentId }, admin))).toEqual({ connected: false, found: false });

    const { graph, h, repo }=await world();
    graph.state.fail=true;
    const down=ok<GraphSyncResponse>(await h.graphSync!({}, admin));
    expect(down).toMatchObject({ connected: true, accepted: 0, error: 'Teamwork Graph is unavailable' });
    expect(down.message).toMatch(/could not be reached/);
    // The rest of Tidemark carries on.
    const ready=(await repo.issueLinks.list()).find((l) => l.state==='READY_TO_BILL')!;
    expect((await h.setWorkflowState!({ shipmentId: ready.shipmentId, state: 'BILLED' }, admin)).ok).toBe(true);
    expect(ok<GraphRecordResponse>(await h.graphRecord!({ shipmentId: demo.hero.shipmentId }, admin))).toMatchObject({ connected: true, found: false, error: 'Teamwork Graph is unavailable' });
    graph.state.fail=false;
    graph.state.reject=(id) => id.startsWith('tidemark-container-');
    const partial=ok<GraphSyncResponse>(await h.graphSync!({}, admin));
    expect(partial.rejected.length).toBe(10); // first 10 listed
    expect(partial.message).toBe(`${demo.containers.length} objects were rejected by Teamwork Graph.`);
  });

  it('disconnecting forgets the connection; removing the demo removes its records', async () => {
    const { graph, h, ctx }=await world();
    ok(await h.resetDemo!({ confirm: true }, admin));
    expect(graph.count('conn-1')).toBe(0);
    await graphConnectionChanged(ctx, { action: 'DELETED', connectionId: 'conn-1' });
    expect(ok<GraphStatusResponse>(await h.graphStatus!({}, admin))).toMatchObject({ connected: false });
    await expect(graphConnectionChanged(ctx, { action: 'CREATED' })).rejects.toThrow(/no connection id/);
  });

  it('portal accounts cannot reach the graph resolvers', async () => {
    const { h }=await world();
    for(const name of ['graphStatus', 'graphSync', 'graphRecord']) {
      const r=await h[name]!({}, { accountId: 'c', accountType: 'customer' });
      expect(!r.ok && r.error.code, name).toBe('FORBIDDEN');
    }
  });
});
