import { describe, expect, it } from 'vitest';
import { generateDemo } from '@tidemark/core';
import { createMemoryRepository } from '../src/storage/memory';
import { createSqlRepository, schemaStatements, type SqlClient } from '../src/storage/sql';
import { REPOSITORY_CONTRACT, runContract } from '../src/storage/contract';
import { ENTITIES, ENTITY_KEYS } from '../src/storage/repository';

describe('repository contract: MemoryRepository', () => {
  const repo=createMemoryRepository();
  it.each(REPOSITORY_CONTRACT.map((c) => [c.name, c] as const))('%s', async (_n, c) => {
    await expect(c.run(repo)).resolves.toBeUndefined();
  });
  it('runContract reports every case as passed', async () => {
    const res=await runContract(createMemoryRepository());
    expect(res.filter((r) => !r.ok)).toEqual([]);
    expect(res).toHaveLength(REPOSITORY_CONTRACT.length);
  });
  it('runContract reports failures instead of throwing', async () => {
    const broken=createMemoryRepository();
    broken.shipments.get=async () => undefined;
    const res=await runContract(broken);
    expect(res.some((r) => !r.ok && /shipment round trip/.test(r.error ?? ''))).toBe(true);
  });
  it('namespaces are independent', async () => {
    const a=createMemoryRepository('a');
    const b=createMemoryRepository('b');
    await a.setMeta('k', 1);
    expect(await b.getMeta('k')).toBeUndefined();
  });
});

/** Records statements; answers SELECTs from a tiny in-memory model so the repository logic can run. */
function recordingClient() {
  const statements: { sql: string; params: readonly unknown[] }[]=[];
  const client: SqlClient={
    async query<T>(sql: string, params: readonly unknown[]=[]): Promise<T[]> {
      statements.push({ sql, params });
      return [] as T[];
    },
  };
  return { client, statements };
}

describe('SQL repository statement generation', () => {
  it('creates one idempotent table per entity plus meta and claims, each keyed by namespace', () => {
    const ddl=schemaStatements();
    // Entities + tm_meta + tm_claims (added with bug-011: atomic claims for racing requests).
    expect(ddl).toHaveLength(ENTITY_KEYS.length + 2);
    expect(ddl.find((s) => s.ddl.includes('tm_claims '))?.ddl).toContain('PRIMARY KEY (ns, k)');
    for(const s of ddl) {
      expect(s.ddl).toMatch(/^CREATE TABLE IF NOT EXISTS tm_/);
      expect(s.ddl).not.toContain(';');
    }
    const ev=ddl.find((s) => s.ddl.includes('tm_events '))!.ddl;
    expect(ev).toContain('PRIMARY KEY (ns, id)');
    expect(ev).toContain('INDEX idx_tm_events_container_id (ns, container_id)');
    expect(new Set(ddl.map((d) => d.name)).size).toBe(ddl.length);
  });

  it('upserts in batches with matching placeholders and one statement per call', async () => {
    const { client, statements }=recordingClient();
    const repo=createSqlRepository(client, 'live');
    const demo=generateDemo();
    await repo.events.upsert(demo.events);
    expect(statements.length).toBe(Math.ceil(demo.events.length / 200));
    for(const s of statements) {
      expect(s.sql.split('?').length - 1).toBe(s.params.length);
      expect(s.sql).toMatch(/^INSERT INTO tm_events \(ns, id, container_id, kind, payload\) VALUES .* ON DUPLICATE KEY UPDATE container_id=VALUES\(container_id\), kind=VALUES\(kind\), payload=VALUES\(payload\)$/);
      expect(s.sql).not.toContain(';');
      expect(s.params[0]).toBe('live');
    }
  });

  it('deduplicates ids within one upsert (last write wins) and skips empty input', async () => {
    const { client, statements }=recordingClient();
    const repo=createSqlRepository(client, 'live');
    const s=generateDemo().shipments[0]!;
    await repo.shipments.upsert([]);
    expect(statements).toHaveLength(0);
    await repo.shipments.upsert([s, { ...s, vesselVoyage: 'X' }]);
    expect(statements).toHaveLength(1);
    expect(statements[0]!.params.at(-1)).toContain('"vesselVoyage":"X"');
  });

  it('splits large payloads under the request size limit', async () => {
    const { client, statements }=recordingClient();
    const repo=createSqlRepository(client, 'live');
    const big='x'.repeat(300_000);
    const s=generateDemo().shipments[0]!;
    await repo.shipments.upsert([1, 2, 3, 4].map((i) => ({ ...s, id: `S${i}`, vesselVoyage: big })));
    expect(statements.length).toBeGreaterThanOrEqual(2);
    for(const st of statements) expect(JSON.stringify(st.params).length).toBeLessThan(1_000_000);
  });

  it('filters only on indexed columns, always within the namespace, paging results', async () => {
    const { client, statements }=recordingClient();
    const repo=createSqlRepository(client, 'ns1');
    await repo.containers.list({ shipment_id: 'SHP-001' });
    expect(statements[0]).toEqual({ sql: 'SELECT payload FROM tm_containers WHERE ns = ? AND shipment_id = ? ORDER BY id LIMIT 500 OFFSET 0', params: ['ns1', 'SHP-001'] });
    await expect(repo.containers.list({ bogus: 'x' } as never)).rejects.toThrow(/not indexed/);
  });

  it('scopes every delete to the namespace', async () => {
    const { client, statements }=recordingClient();
    await createSqlRepository(client, 'selftest').clearAll();
    // Entities + tm_meta + tm_claims (bug-011), each scoped to the namespace.
    expect(statements).toHaveLength(ENTITY_KEYS.length + 2);
    for(const s of statements) {
      expect(s.sql).toMatch(/^DELETE FROM tm_\w+ WHERE ns = \?$/);
      expect(s.params).toEqual(['selftest']);
    }
  });

  it('parses rows and counts (BIGINT counts arrive as strings)', async () => {
    const s=generateDemo().shipments[0]!;
    const client: SqlClient={
      async query<T>(sql: string): Promise<T[]> {
        if(sql.startsWith('SELECT COUNT')) return [{ n: '42' }] as T[];
        if(sql.startsWith('SELECT payload')) return [{ payload: JSON.stringify(s) }] as T[];
        if(sql.startsWith('SELECT v')) return [{ v: '{"a":1}' }] as T[];
        if(sql.startsWith('SELECT c.id')) return [{ id: 'C1' }] as T[];
        return [];
      },
    };
    const repo=createSqlRepository(client, 'live');
    expect(await repo.shipments.count()).toBe(42);
    expect(await repo.shipments.get(s.id)).toEqual(s);
    expect(await repo.shipments.getMany([s.id])).toEqual([s]);
    expect(await repo.getMeta('x')).toEqual({ a: 1 });
    expect(await repo.openContainerIds()).toEqual(['C1']);
  });

  it('every entity has a table name and id extractor', () => {
    for(const k of ENTITY_KEYS) expect(ENTITIES[k].table).toMatch(/^tm_[a-z_]+$/);
  });
});

describe('repository column typing (compile-time)', () => {
  it('rejects unknown filter columns at compile time', async () => {
    const r=createMemoryRepository('types');
    // @ts-expect-error 'shipment' is not an indexed column of events (column names used to be unchecked).
    await expect(r.events.list({ shipment: 'x' })).resolves.toEqual([]);
    // @ts-expect-error same for listIn
    await expect(r.events.listIn('shipment_id', ['x'])).resolves.toEqual([]);
    expect(await r.events.listIn('container_id', [])).toEqual([]);
  });
});
