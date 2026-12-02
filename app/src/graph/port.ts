// Teamwork Graph connector operations Tidemark needs, behind an interface so services stay testable.
// Production: forgeGraph.ts (@forge/teamwork-graph). Tests and the harness: createFakeGraph.

export interface GraphWriteResult {
  accepted: number;
  rejected: { id: string; errors: string[] }[];
}

export interface GraphIndexStatus {
  /** INDEXED: searchable in Rovo / Atlassian Search. */
  status: 'INDEXED' | 'NOT_INDEXED' | 'UNKNOWN' | 'UNSUPPORTED_ENTITY';
  checkedAt?: string;
}

export interface GraphPort {
  /** Upserts objects by external id (batches of 100). */
  setObjects(objects: readonly object[], connectionId: string): Promise<GraphWriteResult>;
  /** The stored object, or null when it is not in the graph. */
  getObject(objectType: string, externalId: string, connectionId: string): Promise<Record<string, unknown> | null>;
  indexStatus(objectType: string, externalId: string, connectionId: string): Promise<GraphIndexStatus | null>;
  deleteObjects(objectType: string, externalIds: readonly string[], connectionId: string): Promise<void>;
}

export class GraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name='GraphError';
  }
}

/** In-memory graph. `fail` makes every call throw (an outage); `reject` rejects matching ids. */
export function createFakeGraph() {
  const objects=new Map<string, Record<string, unknown>>();
  const state={ fail: false, calls: 0, reject: (_id: string) => false };
  const key=(type: string, id: string, conn: string) => `${conn}|${type}|${id}`;
  const guard=() => {
    state.calls++;
    if(state.fail) throw new GraphError('Teamwork Graph is unavailable');
  };
  const port: GraphPort & { objects: typeof objects; state: typeof state } & { count(connectionId: string): number } = {
    objects,
    state,
    count: (conn) => [...objects.keys()].filter((k) => k.startsWith(`${conn}|`)).length,
    async setObjects(list, connectionId) {
      guard();
      if(list.length===0) throw new GraphError('objects array cannot be empty');
      const out: GraphWriteResult={ accepted: 0, rejected: [] };
      for(let i=0; i<list.length; i+=100) {
        for(const o of list.slice(i, i + 100)) {
          const obj=structuredClone(o) as Record<string, unknown>;
          const id=String(obj.id);
          if(state.reject(id)) {
            out.rejected.push({ id, errors: ['rejected by the fake graph'] });
            continue;
          }
          const type=Object.keys(obj).find((k) => k.startsWith('atlassian:')) ?? 'unknown';
          const prev=objects.get(key(type, id, connectionId));
          // Like the real graph: an older updateSequenceNumber does not overwrite a newer one.
          if(prev && Number(prev.updateSequenceNumber)>Number(obj.updateSequenceNumber)) {
            out.accepted++;
            continue;
          }
          objects.set(key(type, id, connectionId), obj);
          out.accepted++;
        }
      }
      return out;
    },
    async getObject(type, id, connectionId) {
      guard();
      return objects.get(key(type, id, connectionId)) ?? null;
    },
    async indexStatus(type, id, connectionId) {
      guard();
      return objects.has(key(type, id, connectionId)) ? { status: 'INDEXED', checkedAt: '2026-12-15T10:00:00.000Z' } : { status: 'NOT_INDEXED' };
    },
    async deleteObjects(type, ids, connectionId) {
      guard();
      for(const id of ids) objects.delete(key(type, id, connectionId));
    },
  };
  return port;
}
