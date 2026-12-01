// Scale (bug-009, bug-010): at about 2,200 containers, reads must stay inside Forge's 25 s resolver limit.
// Query counts are deterministic and guard against N+1 regressions; time is estimated as
// 2 x local compute + 15 ms per storage query; that timing check runs alone in perf/ (machine load
// would skew it here). This file checks the deterministic part: query counts.
import { describe, expect, it } from 'vitest';
import { generateDemo } from '@tidemark/core';
import type { CallContext } from '@tidemark/contracts';
import { makeHandlers } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';
import type { Repository } from '../src/storage/repository';
import { createFakeJira } from '../src/jira/port';

function counting(repo: Repository) {
  const stats={ q: 0 };
  const wrap=(o: object): object =>
    new Proxy(o, {
      get(t, p, r) {
        const v=Reflect.get(t, p, r);
        if(typeof v==='function')
          return (...a: unknown[]) => {
            stats.q++;
            return (v as (...x: unknown[]) => unknown).apply(t, a);
          };
        if(v && typeof v==='object') return wrap(v);
        return v;
      },
    });
  return { repo: wrap(repo) as Repository, stats };
}

type H=Record<string, (p: unknown, c?: CallContext) => Promise<{ ok: boolean; data?: unknown; error?: unknown }>>;

describe('scale: about 2,200 containers', () => {
  it('bug-009 bug-010 reads stay within query budgets', async () => {
    const big=generateDemo({ shipments: 900 });
    const { repo, stats }=counting(createMemoryRepository('stress'));
    const jira=createFakeJira({ serviceDesks: [{ id: '1', projectKey: 'TCS', projectName: 'Tidemark Customer Service' }] });
    let n=0;
    const deps={ repo, jiraApp: jira, now: () => '2026-12-15T10:00:00Z', newId: () => `i${++n}` };
    const h=makeHandlers({ ...deps, jira }) as unknown as H;
    const admin: CallContext={ accountId: 'a', accountType: 'licensed' };
    expect((await h.bootstrapDemo!({ linkJira: false }, admin)).ok).toBe(true);
    // bootstrapDemo loads the default dataset; load the big one over it.
    await repo.shipments.upsert(big.shipments);
    await repo.containers.upsert(big.containers);
    await repo.events.upsert(big.events);
    await repo.charges.upsert(big.charges);
    await repo.payments.upsert(big.payments);
    await repo.disputes.upsert(big.disputes);
    expect(await repo.containers.count()).toBeGreaterThan(2000);
    expect((await repo.openContainerIds()).length).toBeGreaterThan(1000);
    expect((await h.portalSetup!({}, admin)).ok).toBe(true);
    [...jira.organizations.values()].find((o) => o.name==='Brightmart Retail')!.members.add('cust');
    const hp=makeHandlers({ ...deps, jira: jira.asAccount('cust') }) as unknown as H;
    const cust: CallContext={ accountId: 'cust', accountType: 'customer' };

    const budgets: [string, H, unknown, CallContext, number][]=[
      ['getExposure', h, {}, admin, 15],
      ['getContainerLedger', h, { shipmentId: big.hero.shipmentId }, admin, 40],
      ['listEarlyWarnings', h, { horizonDays: 3 }, admin, 40],
      ['runEarlyWarnings', h, { horizonDays: 3, dryRun: true }, admin, 60],
      ['portalShipments', hp, {}, cust, 60],
      ['getHeatmapInputs', h, {}, admin, 20],
    ];
    const report: string[]=[];
    for(const [name, handlers, payload, ctx, maxQueries] of budgets) {
      stats.q=0;
      const t0=performance.now();
      const r=await handlers[name]!(payload, ctx);
      const ms=performance.now() - t0;
      const est=2 * ms + 15 * stats.q;
      report.push(`${name}: ${stats.q} queries, ${Math.round(ms)} ms local, est ${Math.round(est)} ms on Forge`);
      expect(r.ok, `${name} ${JSON.stringify(r.error)}`).toBe(true);
      expect(stats.q, `${name} queries`).toBeLessThanOrEqual(maxQueries);
    }
    console.log(`[stress] ${big.containers.length} containers:\n  ${report.join('\n  ')}`);
  }, 300_000);
});

describe('bug-010 batched customer views equal the per-container path', () => {
  it('for every demo shipment', async () => {
    const { customerViewsByShipment }=await import('../src/service/billing');
    const { customerView }=await import('@tidemark/core');
    const repo=createMemoryRepository('eq');
    let n=0;
    const ctx={ repo, now: () => '2026-12-15T10:00:00Z', newId: () => `i${++n}` };
    const h=makeHandlers(ctx) as unknown as H;
    expect((await h.bootstrapDemo!({ linkJira: false }, { accountId: 'a' })).ok).toBe(true);
    const demo=generateDemo();
    const batched=await customerViewsByShipment(ctx, demo.shipments, demo.asOf);
    let containers=0;
    for(const s of demo.shipments) {
      const old=[];
      for(const cid of s.containerIds) {
        const r=(await h.compare!({ containerId: cid, withAttribution: false }, { accountId: 'a' })) as { ok: boolean; data: { gap: Parameters<typeof customerView>[0] } };
        old.push(customerView(r.data.gap));
        containers++;
      }
      expect(batched.get(s.id), s.blNumber).toEqual(old);
    }
    expect(containers).toBe(demo.containers.length);
  }, 120_000);
});
