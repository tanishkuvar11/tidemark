// Behavioural contract every Repository implementation must satisfy. No test-framework imports, so the
// same suite runs under Vitest (MemoryRepository) and inside Forge via the self-test web trigger (SQL).
import { generateDemo, type ContainerEvent } from '@tidemark/core';
import type { Repository } from './repository';

export interface ContractCase {
  name: string;
  run: (repo: Repository) => Promise<void>;
}

class ContractError extends Error {}

function assert(cond: unknown, msg: string): asserts cond {
  if(!cond) throw new ContractError(msg);
}

function eq(actual: unknown, expected: unknown, msg: string) {
  const a=String(JSON.stringify(actual));
  const e=String(JSON.stringify(expected));
  if(a!==e) throw new ContractError(`${msg}\n  expected: ${e.slice(0, 400)}\n  actual:   ${a.slice(0, 400)}`);
}

// A small, valid slice of the demo dataset keeps the suite fast but realistic.
const demo=generateDemo();
const shipment=demo.shipments[0]!;
const containers=demo.containers.filter((c) => c.shipmentId===shipment.id);
const events=demo.events.filter((e) => containers.some((c) => c.id===e.containerId));

export const REPOSITORY_CONTRACT: ContractCase[]=[
  {
    name: 'starts empty after clearAll',
    run: async (r) => {
      await r.clearAll();
      eq(await r.shipments.count(), 0, 'shipments count');
      eq(await r.events.list(), [], 'events');
      eq(await r.getMeta('x'), undefined, 'meta');
    },
  },
  {
    name: 'upsert then get returns an equal copy',
    run: async (r) => {
      await r.clearAll();
      await r.shipments.upsert([shipment]);
      eq(await r.shipments.get(shipment.id), shipment, 'shipment round trip');
      eq(await r.shipments.get('nope'), undefined, 'missing id');
    },
  },
  {
    name: 'upsert is idempotent and replaces by id',
    run: async (r) => {
      await r.clearAll();
      await r.shipments.upsert([shipment]);
      await r.shipments.upsert([shipment, { ...shipment, vesselVoyage: 'Changed 001W' }]);
      eq(await r.shipments.count(), 1, 'count after double upsert');
      eq((await r.shipments.get(shipment.id))?.vesselVoyage, 'Changed 001W', 'replaced value');
    },
  },
  {
    name: 'list filters on indexed columns and orders by id',
    run: async (r) => {
      await r.clearAll();
      await r.containers.upsert([...containers].reverse());
      await r.events.upsert(events);
      const byShipment=await r.containers.list({ shipment_id: shipment.id });
      eq(byShipment.map((c) => c.id), [...containers].map((c) => c.id).sort(), 'containers by shipment, sorted');
      eq(await r.containers.list({ shipment_id: 'none' }), [], 'no match');
      const c0=containers[0]!;
      const evs=await r.events.list({ container_id: c0.id });
      eq(evs.map((e) => e.id).sort(), events.filter((e) => e.containerId===c0.id).map((e) => e.id).sort(), 'events by container');
      const gi=await r.events.list({ container_id: c0.id, kind: 'GATE_IN_EMPTY' });
      assert(gi.every((e) => e.kind==='GATE_IN_EMPTY' && e.containerId===c0.id), 'combined filter');
    },
  },
  {
    name: 'listIn returns rows whose column is any of the values, ordered by id (one query per chunk)',
    run: async (r) => {
      await r.clearAll();
      await r.events.upsert([...events].reverse());
      const two=containers.slice(0, 2).map((c) => c.id);
      const got=await r.events.listIn('container_id', [...two, two[0]!, 'NOPE0000000']);
      eq(got.map((e) => e.id), events.filter((e) => two.includes(e.containerId)).map((e) => e.id).sort(), 'events of two containers, deduplicated, sorted by id');
      eq(await r.events.listIn('container_id', []), [], 'empty list');
    },
  },
  {
    name: 'claims: exactly one of many racing claimers wins; release frees only its own keys',
    run: async (r) => {
      await r.clearAll();
      const wins=await Promise.all(Array.from({ length: 8 }, (_, i) => r.claim(['day:C1:2026-12-01', `extra:${i}`], `owner-${i}`)));
      eq(wins.filter(Boolean).length, 1, 'one winner');
      const winner=`owner-${wins.indexOf(true)}`;
      assert(!(await r.claim(['day:C1:2026-12-01'], 'late')), 'taken key refuses a new owner');
      assert(await r.claim(['day:C1:2026-12-01'], winner), 'the owner may claim again');
      // A failed claim leaves nothing behind: its other key is free for someone else.
      assert(await r.claim(['extra:0', 'extra:1', 'extra:2', 'extra:3', 'extra:4', 'extra:5', 'extra:6', 'extra:7'].filter((k) => k!==`extra:${wins.indexOf(true)}`), 'third'), 'losers released their keys');
      await r.release(['day:C1:2026-12-01'], 'not-the-owner');
      assert(!(await r.claim(['day:C1:2026-12-01'], 'late')), 'release by another owner does nothing');
      await r.release(['day:C1:2026-12-01'], winner);
      assert(await r.claim(['day:C1:2026-12-01'], 'late'), 'released key can be claimed');
      assert(await r.claim([], 'anyone'), 'empty claim succeeds');
    },
  },
  {
    name: 'getMany returns found items only, deduplicated',
    run: async (r) => {
      await r.clearAll();
      await r.containers.upsert(containers);
      const ids=containers.map((c) => c.id);
      const got=await r.containers.getMany(ids);
      eq(got.map((c) => c.id), [...ids].sort(), 'getMany');
      eq((await r.containers.getMany([ids[0]!, ids[0]!, 'missing'])).length, 1, 'dedupe + missing');
      eq(await r.containers.getMany([]), [], 'empty');
    },
  },
  {
    name: 'remove deletes only the given ids',
    run: async (r) => {
      await r.clearAll();
      await r.containers.upsert(containers);
      await r.containers.remove([containers[0]!.id]);
      eq(await r.containers.count(), containers.length - 1, 'count after remove');
      await r.containers.remove([]);
      eq(await r.containers.count(), containers.length - 1, 'empty remove is a no-op');
    },
  },
  {
    name: 'complex payloads survive storage exactly (terms with nested tiers, optional fields)',
    run: async (r) => {
      await r.clearAll();
      await r.terms.upsert(demo.terms);
      for(const t of demo.terms) eq(await r.terms.get(t.id), t, `terms ${t.id}`);
      eq((await r.terms.list({ party: 'LINE' })).map((t) => t.id), demo.terms.filter((t) => t.party==='LINE').map((t) => t.id).sort(), 'terms by party');
      eq((await r.terms.list({ counterparty_id: 'CU-BRT' })).map((t) => t.id), ['CT-BRT'], 'terms by counterparty');
      const withUnicode={ ...shipment, id: 'SHP-UNI', vesselVoyage: 'Ünïcode ₹ “quotes” \'single\' \\ backslash' };
      await r.shipments.upsert([withUnicode]);
      eq(await r.shipments.get('SHP-UNI'), withUnicode, 'unicode and escaping');
    },
  },
  {
    name: 'openContainerIds lists containers without an empty return',
    run: async (r) => {
      await r.clearAll();
      const a={ ...containers[0]!, id: 'AAAU0000001' };
      const b={ ...containers[0]!, id: 'BBBU0000001' };
      const ev=(id: string, containerId: string, kind: ContainerEvent['kind']): ContainerEvent=>({ id, containerId, kind, at: '2026-12-01T10:00:00+05:30', source: 'manual' });
      await r.containers.upsert([a, b]);
      await r.events.upsert([ev('e1', a.id, 'DISCHARGED'), ev('e2', b.id, 'DISCHARGED'), ev('e3', b.id, 'GATE_IN_EMPTY')]);
      eq(await r.openContainerIds(), [a.id], 'open containers');
    },
  },
  {
    name: 'meta values round-trip and overwrite',
    run: async (r) => {
      await r.clearAll();
      await r.setMeta('demo', { asOf: '2026-12-15T09:00:00+05:30', n: 3, nested: { ok: true } });
      eq(await r.getMeta('demo'), { asOf: '2026-12-15T09:00:00+05:30', n: 3, nested: { ok: true } }, 'meta round trip');
      await r.setMeta('demo', 'replaced');
      eq(await r.getMeta('demo'), 'replaced', 'meta overwrite');
    },
  },
  {
    name: 'bulk upsert of a full dataset (hundreds of rows) is consistent',
    run: async (r) => {
      await r.clearAll();
      await r.containers.upsert(demo.containers);
      await r.events.upsert(demo.events);
      await r.charges.upsert(demo.charges);
      eq(await r.containers.count(), demo.containers.length, 'containers');
      eq(await r.events.count(), demo.events.length, 'events');
      eq((await r.charges.list({ customer_id: 'CU-HRV' })).length, demo.charges.filter((c) => c.customerId==='CU-HRV').length, 'charges by customer');
      await r.clearAll();
      eq(await r.events.count(), 0, 'cleared');
    },
  },
];

export interface ContractRun {
  name: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export async function runContract(repo: Repository, now: () => number=() => Date.now()): Promise<ContractRun[]> {
  const out: ContractRun[]=[];
  for(const c of REPOSITORY_CONTRACT) {
    const t0=now();
    try {
      await c.run(repo);
      out.push({ name: c.name, ok: true, ms: now() - t0 });
    } catch(e) {
      out.push({ name: c.name, ok: false, ms: now() - t0, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
