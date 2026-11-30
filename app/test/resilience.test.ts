// bug-008: the "Why?" attribution runs inside every ledger read. If it throws (its v(N)=0 invariant, or
// any future bug), the whole Evidence Ledger failed to load. The ledger must still load without it.
import { describe, expect, it, vi } from 'vitest';
import type { Result } from '@tidemark/contracts';

vi.mock('@tidemark/core', async (importOriginal) => {
  const real=await importOriginal<typeof import('@tidemark/core')>();
  return {
    ...real,
    attributeGap: () => {
      throw new Error('Attribution invariant broken: fully switched gap is 100, expected 0');
    },
  };
});

const { generateDemo }=await import('@tidemark/core');
const { makeHandlers }=await import('../src/resolvers/handlers');
const { createMemoryRepository }=await import('../src/storage/memory');

function ok<T>(r: Result<T>): T {
  if(!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

describe('bug-008 resilience: a failing attribution does not take down the ledger', () => {
  it('bug-008 getContainerLedger still returns every container, without attribution, and logs the failure', async () => {
    const demo=generateDemo();
    const errors: string[]=[];
    let n=0;
    const h=makeHandlers({ repo: createMemoryRepository('r'), now: () => '2026-12-15T10:00:00Z', newId: () => `id${++n}`, log: { info: () => undefined, error: (m, d) => errors.push(`${m} ${JSON.stringify(d)}`) } });
    ok(await h.bootstrapDemo({ linkJira: false }, { accountId: 'a' }));
    const l=ok(await h.getContainerLedger({ shipmentId: demo.hero.shipmentId }, { accountId: 'a' }));
    expect(l.containers).toHaveLength(3);
    expect(l.containers.every((c) => c.attribution===undefined)).toBe(true);
    expect(l.containers.find((c) => c.container.id===demo.hero.containerId)?.gap.gapMinor).toBe(5_850_000);
    expect(errors.join('\n')).toMatch(/attribution failed.*Attribution invariant broken/);
  });
});
