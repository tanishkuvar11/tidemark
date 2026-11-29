import { describe, expect, it } from 'vitest';
import type { Result } from '@tidemark/contracts';
import { generateDemo } from '@tidemark/core';
import { makeHandlers } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';
import { adf, createFakeJira } from '../src/jira/port';
import { issueSummary } from '../src/service/services';

const demo=generateDemo();
function setup(jiraOpts: Parameters<typeof createFakeJira>[0]={}) {
  let n=0;
  const repo=createMemoryRepository('t');
  const jira=createFakeJira(jiraOpts);
  const h=makeHandlers({ repo, jira, now: () => '2026-12-15T10:00:00Z', newId: () => `id${String(++n).padStart(8, '0')}` });
  return { repo, jira, h };
}
function ok<T>(r: Result<T>): T {
  if(!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}
const admin={ accountId: 'acc-admin' };

describe('linking the demo to Jira', () => {
  it('creates the TDM project and one issue per shipment with label, property and summary', async () => {
    const { h, jira, repo }=setup();
    const r=ok(await h.bootstrapDemo({}, admin));
    expect(r.jira).toMatchObject({ ok: true, projectKey: 'TDM', projectCreated: true, issuesCreated: demo.shipments.length, issuesExisting: 0 });
    const links=await repo.issueLinks.list();
    expect(links).toHaveLength(demo.shipments.length);
    const hero=links.find((l) => l.shipmentId===demo.hero.shipmentId)!;
    expect(hero.issueKey).toMatch(/^TDM-\d+$/);
    expect(jira.labels.get(hero.issueKey)).toEqual(new Set(['tidemark', 'dd-billed']));
    expect(jira.props.get(`${hero.issueKey}:tidemark`)).toEqual({ shipmentId: demo.hero.shipmentId, state: 'BILLED' });
    const s=ok(await h.setupStatus({}));
    expect(s).toMatchObject({ demoLoaded: true, projectKey: 'TDM', linkedIssues: demo.shipments.length, heroIssueKey: hero.issueKey });
  });

  it('is idempotent: a second bootstrap creates no new issues', async () => {
    const { h, repo }=setup();
    ok(await h.bootstrapDemo({}, admin));
    const again=ok(await h.bootstrapDemo({}, admin));
    expect(again.jira).toMatchObject({ ok: true, projectCreated: false, issuesCreated: 0, issuesExisting: demo.shipments.length });
    expect(await repo.issueLinks.count()).toBe(demo.shipments.length);
  });

  it('uses an existing project when chosen, and falls back gracefully when projects cannot be created', async () => {
    const { h }=setup({ canCreateProjects: false, existingProjects: [{ id: '1', key: 'KAN', name: 'My Kanban Space' }] });
    const denied=ok(await h.bootstrapDemo({}, admin));
    expect(denied.jira).toMatchObject({ ok: false, needsProjectChoice: true });
    expect(denied.jira?.message).toMatch(/pick an existing project/);
    expect(denied.counts.shipments).toBe(demo.shipments.length); // data still loaded
    expect(ok(await h.listJiraProjects({})).map((p) => p.key)).toEqual(['KAN']);
    const chosen=ok(await h.bootstrapDemo({ projectKey: 'KAN' }, admin));
    expect(chosen.jira).toMatchObject({ ok: true, projectKey: 'KAN', projectCreated: false, issuesCreated: demo.shipments.length });
  });

  it('can skip Jira entirely and validates project keys', async () => {
    const { h }=setup();
    expect(ok(await h.bootstrapDemo({ linkJira: false }, admin)).jira).toBeUndefined();
    const bad=await h.bootstrapDemo({ projectKey: 'tdm' }, admin);
    expect(!bad.ok && bad.error.fieldErrors?.projectKey?.[0]).toMatch(/capital letters/);
  });

  it('formats issue summaries like the brief', () => {
    const s=demo.shipments.find((x) => x.id===demo.hero.shipmentId)!;
    expect(issueSummary(s, demo.containers.filter((c) => c.shipmentId===s.id), 'Brightmart Retail')).toBe('BL MRDN-NSA-24117 · 3×40HC · Brightmart Retail');
    const mixed=[{ id: 'a', type: '20GP', shipmentId: 'x' }, { id: 'b', type: '40HC', shipmentId: 'x' }, { id: 'c', type: '40HC', shipmentId: 'x' }];
    expect(issueSummary(s, mixed, 'X')).toBe('BL MRDN-NSA-24117 · 2×40HC + 1×20GP · X');
  });
});

describe('issue panel context and workflow', () => {
  it('the panel finds its shipment from the Forge context issue key', async () => {
    const { h, repo }=setup();
    ok(await h.bootstrapDemo({}, admin));
    const hero=(await repo.issueLinks.get(demo.hero.shipmentId))!;
    const ledger=ok(await h.getContainerLedger({}, { issueKey: hero.issueKey }));
    expect(ledger.shipment.id).toBe(demo.hero.shipmentId);
    expect(ledger.state).toBe('BILLED');
    const none=await h.getContainerLedger({}, { issueKey: 'KAN-1' });
    expect(!none.ok && none.error.message).toMatch(/KAN-1 is not linked to a Tidemark shipment/);
    const noCtx=await h.getContainerLedger({});
    expect(!noCtx.ok && noCtx.error.message).toMatch(/Open this panel from a Jira issue/);
  });

  it('moving to "ready to bill" swaps the Jira label and records the previous state', async () => {
    const { h, repo, jira }=setup();
    ok(await h.bootstrapDemo({}, admin));
    const running=(await repo.issueLinks.list()).find((l) => l.state==='RUNNING')!;
    ok(await h.setWorkflowState({ shipmentId: running.shipmentId, state: 'READY_TO_BILL' }));
    expect(jira.labels.get(running.issueKey)).toEqual(new Set(['tidemark', 'dd-ready-to-bill']));
    expect(jira.props.get(`${running.issueKey}:tidemark`)).toEqual({ shipmentId: running.shipmentId, state: 'READY_TO_BILL', previous: 'RUNNING' });
    expect(ok(await h.getContainerLedger({ shipmentId: running.shipmentId })).state).toBe('READY_TO_BILL');
  });

  it('works without Jira links too (state kept in app storage)', async () => {
    const { h }=setup();
    ok(await h.bootstrapDemo({ linkJira: false }, admin));
    ok(await h.setWorkflowState({ shipmentId: demo.hero.shipmentId, state: 'SETTLED' }));
    expect(ok(await h.getContainerLedger({ shipmentId: demo.hero.shipmentId })).state).toBe('SETTLED');
    expect((await h.setWorkflowState({ shipmentId: 'nope', state: 'SETTLED' })).ok).toBe(false);
  });

  it('derives initial states across the demo', async () => {
    const { h, repo }=setup();
    ok(await h.bootstrapDemo({}, admin));
    const states=new Set((await repo.issueLinks.list()).map((l) => l.state));
    for(const s of ['RUNNING', 'READY_TO_BILL', 'BILLED', 'DISPUTED']) expect(states).toContain(s);
  });
});

describe('adf', () => {
  it('builds paragraphs and hard breaks', () => {
    expect(adf('a\nb\n\nc')).toEqual({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'c' }] }] });
  });
});
