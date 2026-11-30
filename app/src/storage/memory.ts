import { ENTITIES, ENTITY_KEYS, type Collection, type Collections, type EntityDef, type Repository, type Where } from './repository';

class MemoryCollection<T, C extends string> implements Collection<T, C> {
  private readonly rows=new Map<string, T>();
  constructor(readonly def: EntityDef<T, C>) {}
  async upsert(items: readonly T[]) {
    for(const i of items) this.rows.set(this.def.idOf(i), structuredClone(i));
  }
  async get(id: string) {
    const r=this.rows.get(id);
    return r===undefined ? undefined : structuredClone(r);
  }
  async getMany(ids: readonly string[]) {
    const out: T[]=[];
    for(const id of new Set(ids)) {
      const r=this.rows.get(id);
      if(r!==undefined) out.push(structuredClone(r));
    }
    return out.sort((a, b) => cmp(this.def.idOf(a), this.def.idOf(b)));
  }
  async list(where: Where<C>={}) {
    const conds=Object.entries(where).filter(([, v]) => v!==undefined) as [C, string][];
    return [...this.rows.values()]
      .filter((r) => conds.every(([col, v]) => this.def.columns[col](r)===v))
      .sort((a, b) => cmp(this.def.idOf(a), this.def.idOf(b)))
      .map((r) => structuredClone(r));
  }
  async listIn(column: C, values: readonly string[]) {
    const set=new Set(values);
    return [...this.rows.values()]
      .filter((r) => set.has(this.def.columns[column](r) as string))
      .sort((a, b) => cmp(this.def.idOf(a), this.def.idOf(b)))
      .map((r) => structuredClone(r));
  }
  async remove(ids: readonly string[]) {
    for(const id of ids) this.rows.delete(id);
  }
  async count() {
    return this.rows.size;
  }
  clear() {
    this.rows.clear();
  }
}

function cmp(a: string, b: string) {
  return a<b ? -1 : a>b ? 1 : 0;
}

/** In-memory repository with the same semantics as the SQL one (ordered by id, deep copies). */
export function createMemoryRepository(namespace='memory'): Repository {
  const meta=new Map<string, unknown>();
  const claims=new Map<string, string>();
  const cols=Object.fromEntries(ENTITY_KEYS.map((k) => [k, new MemoryCollection(ENTITIES[k] as EntityDef<unknown, string>)])) as unknown as Collections;
  return {
    ...cols,
    backend: 'memory',
    namespace,
    async getMeta<T>(key: string) {
      const v=meta.get(key);
      return v===undefined ? undefined : (structuredClone(v) as T);
    },
    async setMeta<T>(key: string, value: T) {
      meta.set(key, structuredClone(value));
    },
    // No await before the check-and-set: atomic within one JavaScript turn.
    async claim(keys: readonly string[], owner: string) {
      if(keys.some((k) => claims.has(k) && claims.get(k)!==owner)) return false;
      for(const k of keys) claims.set(k, owner);
      return true;
    },
    async release(keys: readonly string[], owner: string) {
      for(const k of keys) if(claims.get(k)===owner) claims.delete(k);
    },
    async openContainerIds() {
      const closed=new Set((await cols.events.list({ kind: 'GATE_IN_EMPTY' })).map((e) => e.containerId));
      return (await cols.containers.list()).map((c) => c.id).filter((id) => !closed.has(id));
    },
    async clearAll() {
      meta.clear();
      claims.clear();
      for(const k of ENTITY_KEYS) (cols[k] as unknown as MemoryCollection<unknown, string>).clear();
    },
  };
}
