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

/** What the Setup UI does: bootstrap (data + project), then link issues in batches until done. */
async function loadAll(h: ReturnType<typeof setup>['h'], input: Record<string, unknown>={}) {
  const boot=ok(await h.bootstrapDemo(input, admin));
  if(!boot.jira?.ok) return { boot, calls: 0, created: 0, reused: 0, last: boot.jira };
  let calls=0;
  let created=0;
  let reused=0;
  let last=boot.jira;
  while((last.remaining ?? 0)>0 && calls<10) {
    last=ok(await h.linkDemoIssues({ projectKey: boot.jira.projectKey, batch: 20 }, admin));
    calls++;
    created+=last.issuesCreated;
    reused+=last.issuesExisting;
  }
  return { boot, calls, created, reused, last };
}

describe('linking the demo to Jira', () => {
  it('creates the TDM project and one issue per shipment with label, property and summary', async () => {
    const { h, jira, repo }=setup();
    const r=await loadAll(h);
    expect(r.boot.jira).toMatchObject({ ok: true, projectKey: 'TDM', projectCreated: true, remaining: demo.shipments.length });
    expect([r.calls, r.created, r.reused]).toEqual([2, demo.shipments.length, 0]); // 40 shipments in batches of 20
    expect(r.last).toMatchObject({ ok: true, remaining: 0, linked: demo.shipments.length });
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
    await loadAll(h);
    const again=await loadAll(h);
    expect(again.boot.jira).toMatchObject({ ok: true, projectCreated: false, remaining: 0 });
    expect([again.calls, again.created]).toEqual([0, 0]);
    expect(await repo.issueLinks.count()).toBe(demo.shipments.length);
  });

  it('recovers from an interrupted run: issues already in Jira are found and linked, never duplicated', async () => {
    const { h, repo, jira }=setup();
    await loadAll(h);
    const keys=(await repo.issueLinks.list()).map((l) => l.issueKey).sort();
    // Simulate a timeout after Jira created the issues but before Tidemark saved the links.
    await repo.issueLinks.remove((await repo.issueLinks.list()).map((l) => l.shipmentId));
    const r=await loadAll(h);
    expect([r.created, r.reused]).toEqual([0, demo.shipments.length]);
    expect((await repo.issueLinks.list()).map((l) => l.issueKey).sort()).toEqual(keys);
    expect((await jira.findTidemarkIssues('TDM')).length).toBe(demo.shipments.length);
  });

  it('uses an existing project when chosen, and falls back gracefully when projects cannot be created', async () => {
    const { h }=setup({ canCreateProjects: false, existingProjects: [{ id: '1', key: 'KAN', name: 'My Kanban Space' }] });
    const denied=await loadAll(h);
    expect(denied.boot.jira).toMatchObject({ ok: false, needsProjectChoice: true });
    expect(denied.boot.jira?.message).toMatch(/pick an existing project/);
    expect(denied.boot.counts.shipments).toBe(demo.shipments.length); // data still loaded
    expect(ok(await h.listJiraProjects({})).map((p) => p.key)).toEqual(['KAN']);
    const chosen=await loadAll(h, { projectKey: 'KAN' });
    expect(chosen.boot.jira).toMatchObject({ ok: true, projectKey: 'KAN', projectCreated: false });
    expect(chosen.created).toBe(demo.shipments.length);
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
    await loadAll(h);
    const hero=(await repo.issueLinks.get(demo.hero.shipmentId))!;
    const ledger=ok(await h.getContainerLedger({}, { issueKey: hero.issueKey }));
    expect(ledger.shipment.id).toBe(demo.hero.shipmentId);
    expect(ledger.state).toBe('BILLED');
    const none=await h.getContainerLedger({}, { issueKey: 'KAN-1' });
    expect(!none.ok && none.error.message).toMatch(/KAN-1 is not linked to a Tidemark shipment/);
    const noCtx=await h.getContainerLedger({});
    expect(!noCtx.ok && noCtx.error.message).toMatch(/Open this panel from a Jira issue/);
  });

  it('moving between states swaps the Jira label and records the previous state', async () => {
    // Changed with bug-001: this used to mark a RUNNING shipment (containers still out) ready to bill,
    // which is now refused. A closed, uninvoiced shipment is ready to bill; billing it swaps the label.
    const { h, repo, jira }=setup();
    await loadAll(h);
    const ready=(await repo.issueLinks.list()).find((l) => l.state==='READY_TO_BILL')!;
    ok(await h.setWorkflowState({ shipmentId: ready.shipmentId, state: 'READY_TO_BILL' }));
    expect(jira.labels.get(ready.issueKey)).toEqual(new Set(['tidemark', 'dd-ready-to-bill']));
    ok(await h.setWorkflowState({ shipmentId: ready.shipmentId, state: 'BILLED' }));
    expect(jira.labels.get(ready.issueKey)).toEqual(new Set(['tidemark', 'dd-billed']));
    expect(jira.props.get(`${ready.issueKey}:tidemark`)).toEqual({ shipmentId: ready.shipmentId, state: 'BILLED', previous: 'READY_TO_BILL' });
    expect(ok(await h.getContainerLedger({ shipmentId: ready.shipmentId })).state).toBe('BILLED');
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
    await loadAll(h);
    const states=new Set((await repo.issueLinks.list()).map((l) => l.state));
    for(const s of ['RUNNING', 'READY_TO_BILL', 'BILLED', 'DISPUTED']) expect(states).toContain(s);
  });
});

describe('adf', () => {
  it('builds paragraphs and hard breaks', () => {
    expect(adf('a\nb\n\nc')).toEqual({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'c' }] }] });
  });
});

describe('linkDemoIssues guards', () => {
  it('asks for a project when none is chosen, and reports a missing project', async () => {
    const { h }=setup();
    ok(await h.bootstrapDemo({ linkJira: false }, admin));
    expect(ok(await h.linkDemoIssues({}, admin))).toMatchObject({ ok: false, needsProjectChoice: true });
    expect(ok(await h.linkDemoIssues({ projectKey: 'NOPE' }, admin)).message).toMatch(/not found/);
  });
});

describe('resolver responses cross the Forge boundary', () => {
  it('every read response is plain JSON (no bigint, Map, Date) and round-trips unchanged', async () => {
    const { h, repo }=setup();
    await loadAll(h);
    const hero=(await repo.issueLinks.get(demo.hero.shipmentId))!;
    const calls: [string, Promise<Result<unknown>>][]=[
      ['setupStatus', h.setupStatus({})],
      ['getContainerLedger', h.getContainerLedger({}, { issueKey: hero.issueKey })],
      ['compare', h.compare({ containerId: demo.hero.containerId })],
      ['getHeatmapInputs', h.getHeatmapInputs({})],
      ['getExposure', h.getExposure({})],
      ['listEarlyWarnings', h.listEarlyWarnings({})],
      ['listJiraProjects', h.listJiraProjects({})],
    ];
    for(const [name, p] of calls) {
      const r=await p;
      expect(r.ok, name).toBe(true);
      expect(() => JSON.stringify(r), name).not.toThrow();
      expect(JSON.parse(JSON.stringify(r)), name).toEqual(r);
    }
  });
});
