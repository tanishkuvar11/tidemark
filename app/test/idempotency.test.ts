// Debug pass, Phase 3: loading the demo is idempotent, and a load interrupted part-way recovers.
import { describe, expect, it } from 'vitest';
import type { CallContext, Result } from '@tidemark/contracts';
import { makeHandlers } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';
import { createFakeJira } from '../src/jira/port';
import { ENTITY_KEYS, type Repository } from '../src/storage/repository';

const admin: CallContext={ accountId: 'admin', accountType: 'licensed' };
type H=Record<string, (p: unknown, c?: CallContext) => Promise<Result<unknown>>>;

async function counts(repo: Repository) {
  const out: Record<string, number>={};
  for(const k of ENTITY_KEYS) out[k]=await repo[k].count();
  return out;
}

async function load(h: H): Promise<void> {
  const b=(await h.bootstrapDemo!({}, admin)) as Result<{ jira?: { ok: boolean; projectKey?: string; remaining?: number } }>;
  expect(b.ok).toBe(true);
  let remaining=b.ok ? b.data.jira?.remaining ?? 0 : 0;
  for(let i=0; i<10 && remaining>0; i++) {
    const r=(await h.linkDemoIssues!({ projectKey: 'TDM', batch: 20 }, admin)) as Result<{ remaining?: number }>;
    expect(r.ok).toBe(true);
    remaining=r.ok ? r.data.remaining ?? 0 : 0;
  }
}

describe('demo loading is idempotent', () => {
  it('three loads, then reset and load: identical entity counts and Jira issue counts', async () => {
    const repo=createMemoryRepository('idem');
    const jira=createFakeJira();
    let n=0;
    const h=makeHandlers({ repo, jira, now: () => '2026-12-15T10:00:00Z', newId: () => `i${++n}` }) as unknown as H;
    await load(h);
    const first=await counts(repo);
    const issues=(await jira.findTidemarkIssues('TDM')).length;
    expect(issues).toBe(first.shipments);
    for(let i=0; i<2; i++) {
      await load(h);
      expect(await counts(repo)).toEqual(first);
      expect((await jira.findTidemarkIssues('TDM')).length).toBe(issues);
    }
    expect((await h.resetDemo!({ confirm: true }, admin)).ok).toBe(true);
    expect(Object.values(await counts(repo)).every((c) => c===0)).toBe(true);
    await load(h);
    expect(await counts(repo)).toEqual(first);
    // Jira issues are left alone by reset and reused, never duplicated.
    expect((await jira.findTidemarkIssues('TDM')).length).toBe(issues);
  });

  it('a load that fails after some writes is completed by the next load', async () => {
    for(const failAfter of [1, 3, 6, 9]) {
      const real=createMemoryRepository(`int${failAfter}`);
      let writes=0;
      let armed=true;
      // Every upsert counts as one write; the n-th one throws once, mid-load.
      const repo=new Proxy(real, {
        get(t, p, r) {
          const v=Reflect.get(t, p, r);
          if(v && typeof v==='object' && 'upsert' in v) {
            return new Proxy(v, {
              get(ct, cp, cr) {
                const f=Reflect.get(ct, cp, cr);
                if(cp==='upsert')
                  return async (items: unknown[]) => {
                    if(armed && ++writes===failAfter) {
                      armed=false;
                      throw new Error('storage unavailable');
                    }
                    return (f as (x: unknown[]) => Promise<void>).call(ct, items);
                  };
                return typeof f==='function' ? f.bind(ct) : f;
              },
            });
          }
          return typeof v==='function' ? v.bind(t) : v;
        },
      }) as Repository;
      let n=0;
      const h=makeHandlers({ repo, now: () => '2026-12-15T10:00:00Z', newId: () => `i${++n}` }) as unknown as H;
      const broken=await h.bootstrapDemo!({ linkJira: false }, admin);
      expect(broken.ok, `fail after ${failAfter}`).toBe(false);
      expect(!broken.ok && broken.error.code).toBe('INTERNAL');
      expect((await h.bootstrapDemo!({ linkJira: false }, admin)).ok).toBe(true);
      const clean=createMemoryRepository('ref');
      const hc=makeHandlers({ repo: clean, now: () => '2026-12-15T10:00:00Z', newId: () => `i${++n}` }) as unknown as H;
      expect((await hc.bootstrapDemo!({ linkJira: false }, admin)).ok).toBe(true);
      expect(await counts(real), `fail after ${failAfter}`).toEqual(await counts(clean));
      expect(((await h.setupStatus!({}, admin)) as Result<{ demoLoaded: boolean }>).ok).toBe(true);
    }
  });
});
