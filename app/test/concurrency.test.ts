// Debug pass, Phase 3: parallel writes on the same entity. Storage calls get small random delays so
// requests interleave like separate Forge invocations would.
import { describe, expect, it } from 'vitest';
import type { CallContext, Result } from '@tidemark/contracts';
import { generateDemo } from '@tidemark/core';
import { makeHandlers } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';
import type { Repository } from '../src/storage/repository';

function jittery(repo: Repository, seed: number): Repository {
  let s=seed;
  const rnd=() => {
    s=(s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const wrap=(o: object): object =>
    new Proxy(o, {
      get(t, p, r) {
        const v=Reflect.get(t, p, r);
        if(typeof v==='function')
          return async (...a: unknown[]) => {
            await new Promise((res) => setTimeout(res, Math.floor(rnd() * 4)));
            return (v as (...x: unknown[]) => unknown).apply(t, a);
          };
        if(v && typeof v==='object') return wrap(v);
        return v;
      },
    });
  return wrap(repo) as Repository;
}

const demo=generateDemo();
const admin: CallContext={ accountId: 'admin', accountType: 'licensed' };

async function setup(seed: number) {
  const repo=jittery(createMemoryRepository(`c${seed}`), seed);
  let n=0;
  const h=makeHandlers({ repo, now: () => '2026-12-15T10:00:00Z', newId: () => `id${String(++n).padStart(6, '0')}` }) as unknown as Record<string, (p: unknown, c?: CallContext) => Promise<Result<unknown>>>;
  expect((await h.bootstrapDemo!({ linkJira: false }, admin)).ok).toBe(true);
  return { repo, h };
}

describe('concurrency', () => {
  it('bug-011 parallel disputes on the same day: exactly one succeeds, the rest are told it is taken', async () => {
    for(const seed of [1, 2, 3, 4, 5]) {
      const { repo, h }=await setup(seed);
      const charge=`CHG-${demo.hero.containerId}`;
      const cmp=(await h.compare!({ containerId: demo.hero.containerId, withAttribution: false }, admin)) as Result<{ gap: { customerLedger: { charges: { days: { date: string; amountMinor: number }[] }[] } } }>;
      const day=cmp.ok ? cmp.data.gap.customerLedger.charges.flatMap((c) => c.days).find((d) => d.amountMinor>0)!.date : '';
      const before=(await repo.disputes.list({ charge_id: charge })).length;
      const results=await Promise.all(Array.from({ length: 6 }, (_, i) => h.raiseDispute!({ chargeId: charge, days: [day], reason: `Parallel request number ${i}` }, admin)));
      const okCount=results.filter((r) => r.ok).length;
      expect(okCount, `seed ${seed}`).toBe(1);
      for(const r of results.filter((x) => !x.ok)) expect(!r.ok && r.error.code).toBe('CONFLICT');
      const open=(await repo.disputes.list({ charge_id: charge })).filter((d) => d.status==='OPEN' && d.dayDates.includes(day));
      expect(open, `seed ${seed}`).toHaveLength(1);
      expect((await repo.disputes.list({ charge_id: charge })).length).toBe(before + 1);
    }
  }, 120_000);

  it('bug-012 parallel decisions on one dispute: one wins, the others get CONFLICT, history is not corrupted', async () => {
    for(const seed of [11, 12, 13]) {
      const { repo, h }=await setup(seed);
      const d=(await repo.disputes.list()).find((x) => x.status==='OPEN')!;
      const results=await Promise.all([h.resolveDispute!({ disputeId: d.id, status: 'ACCEPTED' }, admin), h.resolveDispute!({ disputeId: d.id, status: 'REJECTED' }, admin), h.resolveDispute!({ disputeId: d.id, status: 'ACCEPTED' }, admin)]);
      expect(results.filter((r) => r.ok).length, `seed ${seed}`).toBe(1);
      const after=(await repo.disputes.get(d.id))!;
      expect(['ACCEPTED', 'REJECTED']).toContain(after.status);
      expect(after.history?.filter((x) => x.status==='ACCEPTED' || x.status==='REJECTED')).toHaveLength(1);
    }
  }, 120_000);

  it('bug-012 a failed write gives the claim back, so the dispute can still move', async () => {
    const { repo, h }=await setup(21);
    const d=(await repo.disputes.list()).find((x) => x.status==='OPEN')!;
    const real=repo.disputes.upsert.bind(repo.disputes);
    let fail=true;
    repo.disputes.upsert=async (items) => {
      if(fail) {
        fail=false;
        throw new Error('storage unavailable');
      }
      return real(items);
    };
    const first=await h.resolveDispute!({ disputeId: d.id, status: 'UNDER_REVIEW' }, admin);
    expect(!first.ok && first.error.code).toBe('INTERNAL');
    const retry=await h.resolveDispute!({ disputeId: d.id, status: 'UNDER_REVIEW' }, admin);
    expect(retry.ok).toBe(true);
    expect((await repo.disputes.get(d.id))!.status).toBe('UNDER_REVIEW');
  });

  it('bug-011 decided disputes free their days; a new dispute on them is allowed', async () => {
    const { repo, h }=await setup(22);
    const charge=`CHG-${demo.hero.containerId}`;
    const cmp=(await h.compare!({ containerId: demo.hero.containerId, withAttribution: false }, admin)) as Result<{ gap: { customerLedger: { charges: { days: { date: string; amountMinor: number }[] }[] } } }>;
    const day=cmp.ok ? cmp.data.gap.customerLedger.charges.flatMap((c) => c.days).find((x) => x.amountMinor>0)!.date : '';
    const a=(await h.raiseDispute!({ chargeId: charge, days: [day], reason: 'First dispute on this day' }, admin)) as Result<{ dispute: { id: string } }>;
    expect(a.ok).toBe(true);
    expect((await h.raiseDispute!({ chargeId: charge, days: [day], reason: 'Second while the first is open' }, admin)).ok).toBe(false);
    expect((await h.resolveDispute!({ disputeId: a.ok ? a.data.dispute.id : '', status: 'REJECTED' }, admin)).ok).toBe(true);
    expect((await h.raiseDispute!({ chargeId: charge, days: [day], reason: 'New evidence after rejection' }, admin)).ok).toBe(true);
    expect((await repo.disputes.list({ charge_id: charge })).filter((x) => x.dayDates.includes(day))).toHaveLength(2);
  });

  it('bug-013 two editors saving the same terms: one wins, the other is told; no silent lost update', async () => {
    for(const seed of [31, 32, 33]) {
      const { repo, h }=await setup(seed);
      const base=(await repo.terms.get('CT-BRT'))!;
      const rev=base.revision ?? 0;
      const a={ ...base, revision: rev, rules: base.rules.map((r) => ({ ...r, freeDays: r.freeDays + 1 })) };
      const b={ ...base, revision: rev, name: 'Renamed by the other editor' };
      const results=await Promise.all([h.upsertTerms!({ terms: a }, admin), h.upsertTerms!({ terms: b }, admin)]);
      expect(results.filter((r) => r.ok).length, `seed ${seed}`).toBe(1);
      const lost=results.find((r) => !r.ok)!;
      expect(!lost.ok && lost.error).toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/changed by someone else/) });
      expect((await repo.terms.get('CT-BRT'))!.revision).toBe(rev + 1);
    }
  });

  it('bug-013 a save from a stale revision is refused; from the current one it succeeds', async () => {
    const { repo, h }=await setup(34);
    const t=(await repo.terms.get('CT-BRT'))!;
    const first=(await h.upsertTerms!({ terms: { ...t, revision: t.revision ?? 0, name: 'v1' } }, admin)) as Result<{ terms: { revision?: number } }>;
    expect(first.ok && first.data.terms.revision).toBe((t.revision ?? 0) + 1);
    const stale=await h.upsertTerms!({ terms: { ...t, revision: t.revision ?? 0, name: 'stale' } }, admin);
    expect(!stale.ok && stale.error.code).toBe('CONFLICT');
    expect((await repo.terms.get('CT-BRT'))!.name).toBe('v1');
    expect((await h.upsertTerms!({ terms: { ...t, revision: (t.revision ?? 0) + 1, name: 'v2' } }, admin)).ok).toBe(true);
  });
});
