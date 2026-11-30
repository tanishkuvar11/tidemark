// Repository on a MySQL-compatible SQL database (Forge SQL in production). The SQL client is injected,
// so this file has no Forge imports. One statement per call (a Forge SQL rule); no transactions are
// assumed: upserts are idempotent and keyed by (ns, id), so a retried bootstrap converges.
import { ENTITIES, ENTITY_KEYS, type Collection, type Collections, type EntityDef, type Repository, type Where } from './repository';

export interface SqlClient {
  /** Runs one parameterised statement and returns its rows (empty for DML). */
  query<T=Record<string, unknown>>(statement: string, params?: readonly unknown[]): Promise<T[]>;
}

const META_TABLE='tm_meta';
const CLAIMS_TABLE='tm_claims';
const PAGE=500;
const MAX_ROWS_PER_INSERT=200;
const MAX_BYTES_PER_INSERT=700_000; // Forge SQL request limit is 1 MiB

function colsOf(d: EntityDef<unknown, string>): string[] {
  return Object.keys(d.columns);
}

/** DDL for every table. Idempotent (IF NOT EXISTS); used by the migration runner. */
export function schemaStatements(): { name: string; ddl: string }[] {
  const out=ENTITY_KEYS.map((k) => {
    const d=ENTITIES[k] as EntityDef<unknown, string>;
    const cols=colsOf(d);
    const colDdl=cols.map((c) => `${c} VARCHAR(128) NULL`);
    const idx=cols.map((c) => `INDEX idx_${d.table}_${c} (ns, ${c})`);
    return {
      name: `v001_create_${d.table}`,
      ddl: [`CREATE TABLE IF NOT EXISTS ${d.table} (`, ['ns VARCHAR(64) NOT NULL', 'id VARCHAR(128) NOT NULL', ...colDdl, 'payload MEDIUMTEXT NOT NULL', 'PRIMARY KEY (ns, id)', ...idx].join(', '), ')'].join(''),
    };
  });
  out.push({ name: `v002_create_${CLAIMS_TABLE}`, ddl: `CREATE TABLE IF NOT EXISTS ${CLAIMS_TABLE} (ns VARCHAR(64) NOT NULL, k VARCHAR(255) NOT NULL, owner VARCHAR(128) NOT NULL, PRIMARY KEY (ns, k))` });
  out.push({ name: `v001_create_${META_TABLE}`, ddl: `CREATE TABLE IF NOT EXISTS ${META_TABLE} (ns VARCHAR(64) NOT NULL, k VARCHAR(128) NOT NULL, v MEDIUMTEXT NOT NULL, PRIMARY KEY (ns, k))` });
  return out;
}

class SqlCollection<T, C extends string> implements Collection<T, C> {
  private readonly cols: string[];
  constructor(readonly def: EntityDef<T, C>, private readonly db: SqlClient, private readonly ns: string) {
    this.cols=colsOf(def as EntityDef<unknown, string>);
  }

  async upsert(items: readonly T[]) {
    if(items.length===0) return;
    // Last write wins within one call, as with the in-memory map.
    const byId=new Map<string, T>();
    for(const i of items) byId.set(this.def.idOf(i), i);
    const rows=[...byId.values()].map((i) => [this.ns, this.def.idOf(i), ...this.cols.map((c) => this.def.columns[c as C](i)), JSON.stringify(i)]);
    const allCols=['ns', 'id', ...this.cols, 'payload'];
    const tuple=`(${allCols.map(() => '?').join(', ')})`;
    const update=[...this.cols, 'payload'].map((c) => `${c}=VALUES(${c})`).join(', ');
    let batch: unknown[][]=[];
    let bytes=0;
    const flush=async () => {
      if(batch.length===0) return;
      await this.db.query(`INSERT INTO ${this.def.table} (${allCols.join(', ')}) VALUES ${batch.map(() => tuple).join(', ')} ON DUPLICATE KEY UPDATE ${update}`, batch.flat());
      batch=[];
      bytes=0;
    };
    for(const r of rows) {
      const size=String(r[r.length - 1]).length;
      if(batch.length>=MAX_ROWS_PER_INSERT || (batch.length>0 && bytes + size>MAX_BYTES_PER_INSERT)) await flush();
      batch.push(r);
      bytes+=size;
    }
    await flush();
  }

  async get(id: string) {
    const rows=await this.db.query<{ payload: string }>(`SELECT payload FROM ${this.def.table} WHERE ns = ? AND id = ?`, [this.ns, id]);
    return rows[0] ? (JSON.parse(rows[0].payload) as T) : undefined;
  }

  async getMany(ids: readonly string[]) {
    const unique=[...new Set(ids)];
    const out: T[]=[];
    for(let i=0; i<unique.length; i+=PAGE) {
      const chunk=unique.slice(i, i + PAGE);
      const rows=await this.db.query<{ payload: string }>(`SELECT payload FROM ${this.def.table} WHERE ns = ? AND id IN (${chunk.map(() => '?').join(', ')}) ORDER BY id`, [this.ns, ...chunk]);
      out.push(...rows.map((r) => JSON.parse(r.payload) as T));
    }
    return out.sort((a, b) => (this.def.idOf(a)<this.def.idOf(b) ? -1 : 1));
  }

  async list(where: Where<C>={}) {
    const conds=Object.entries(where).filter(([, v]) => v!==undefined) as [C, string][];
    for(const [c] of conds) if(!this.cols.includes(c)) throw new Error(`Column ${c} is not indexed on ${this.def.table}`);
    const clause=['ns = ?', ...conds.map(([c]) => `${c} = ?`)].join(' AND ');
    const params=[this.ns, ...conds.map(([, v]) => v)];
    const out: T[]=[];
    for(let offset=0; ; offset+=PAGE) {
      const rows=await this.db.query<{ payload: string }>(`SELECT payload FROM ${this.def.table} WHERE ${clause} ORDER BY id LIMIT ${PAGE} OFFSET ${offset}`, params);
      out.push(...rows.map((r) => JSON.parse(r.payload) as T));
      if(rows.length<PAGE) break;
    }
    return out;
  }

  async listIn(column: C, values: readonly string[]) {
    if(!this.cols.includes(column)) throw new Error(`Column ${column} is not indexed on ${this.def.table}`);
    const unique=[...new Set(values)];
    const out: T[]=[];
    for(let i=0; i<unique.length; i+=PAGE) {
      const chunk=unique.slice(i, i + PAGE);
      const rows=await this.db.query<{ payload: string }>(`SELECT payload FROM ${this.def.table} WHERE ns = ? AND ${column} IN (${chunk.map(() => '?').join(', ')}) ORDER BY id`, [this.ns, ...chunk]);
      out.push(...rows.map((r) => JSON.parse(r.payload) as T));
    }
    return out.sort((a, b) => (this.def.idOf(a)<this.def.idOf(b) ? -1 : 1));
  }

  async remove(ids: readonly string[]) {
    const unique=[...new Set(ids)];
    for(let i=0; i<unique.length; i+=PAGE) {
      const chunk=unique.slice(i, i + PAGE);
      await this.db.query(`DELETE FROM ${this.def.table} WHERE ns = ? AND id IN (${chunk.map(() => '?').join(', ')})`, [this.ns, ...chunk]);
    }
  }

  async count() {
    const rows=await this.db.query<{ n: number | string }>(`SELECT COUNT(*) AS n FROM ${this.def.table} WHERE ns = ?`, [this.ns]);
    return Number(rows[0]?.n ?? 0);
  }
}

export function createSqlRepository(db: SqlClient, namespace: string, backend='forge-sql'): Repository {
  const cols=Object.fromEntries(ENTITY_KEYS.map((k) => [k, new SqlCollection(ENTITIES[k] as EntityDef<unknown, string>, db, namespace)])) as unknown as Collections;
  return {
    ...cols,
    backend,
    namespace,
    async getMeta<T>(key: string) {
      const rows=await db.query<{ v: string }>(`SELECT v FROM ${META_TABLE} WHERE ns = ? AND k = ?`, [namespace, key]);
      return rows[0] ? (JSON.parse(rows[0].v) as T) : undefined;
    },
    async setMeta<T>(key: string, value: T) {
      await db.query(`INSERT INTO ${META_TABLE} (ns, k, v) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)`, [namespace, key, JSON.stringify(value)]);
    },
    async claim(keys: readonly string[], owner: string) {
      const unique=[...new Set(keys)];
      if(unique.length===0) return true;
      // One statement: inserts the free keys, leaves taken ones untouched (the primary key decides races).
      await db.query(`INSERT INTO ${CLAIMS_TABLE} (ns, k, owner) VALUES ${unique.map(() => '(?, ?, ?)').join(', ')} ON DUPLICATE KEY UPDATE owner=owner`, unique.flatMap((k) => [namespace, k, owner]));
      const rows=await db.query<{ k: string; owner: string }>(`SELECT k, owner FROM ${CLAIMS_TABLE} WHERE ns = ? AND k IN (${unique.map(() => '?').join(', ')})`, [namespace, ...unique]);
      if(rows.length===unique.length && rows.every((r) => r.owner===owner)) return true;
      // Someone else holds at least one key: give back what this call took.
      await db.query(`DELETE FROM ${CLAIMS_TABLE} WHERE ns = ? AND owner = ? AND k IN (${unique.map(() => '?').join(', ')})`, [namespace, owner, ...unique]);
      return false;
    },
    async release(keys: readonly string[], owner: string) {
      const unique=[...new Set(keys)];
      if(unique.length===0) return;
      await db.query(`DELETE FROM ${CLAIMS_TABLE} WHERE ns = ? AND owner = ? AND k IN (${unique.map(() => '?').join(', ')})`, [namespace, owner, ...unique]);
    },
    async openContainerIds() {
      const rows=await db.query<{ id: string }>(
        `SELECT c.id AS id FROM ${ENTITIES.containers.table} c WHERE c.ns = ? AND NOT EXISTS (SELECT 1 FROM ${ENTITIES.events.table} e WHERE e.ns = c.ns AND e.container_id = c.id AND e.kind = 'GATE_IN_EMPTY') ORDER BY c.id`,
        [namespace],
      );
      return rows.map((r) => r.id);
    },
    async clearAll() {
      for(const k of ENTITY_KEYS) await db.query(`DELETE FROM ${ENTITIES[k].table} WHERE ns = ?`, [namespace]);
      await db.query(`DELETE FROM ${META_TABLE} WHERE ns = ?`, [namespace]);
      await db.query(`DELETE FROM ${CLAIMS_TABLE} WHERE ns = ?`, [namespace]);
    },
  };
}
