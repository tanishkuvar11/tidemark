// Teamwork Graph connector through @forge/teamwork-graph (shapes per the SDK's own types, v5.4).
import { graph } from '@forge/teamwork-graph';
import { GraphError, type GraphPort } from './port';

const BATCH=100; // setObjects and deleteObjectsByExternalId accept at most 100 per call

export function forgeGraph(): GraphPort {
  return {
    async setObjects(objects, connectionId) {
      const out={ accepted: 0, rejected: [] as { id: string; errors: string[] }[] };
      for(let i=0; i<objects.length; i+=BATCH) {
        const res=await graph.setObjects({ objects: objects.slice(i, i + BATCH) as never, connectionId });
        if(!res.success) throw new GraphError(`Teamwork Graph refused the objects: ${res.error ?? 'unknown error'}`);
        out.accepted+=res.results?.accepted?.length ?? 0;
        // A partial rejection still reports success: read the rejections every time.
        for(const r of res.results?.rejected ?? []) out.rejected.push({ id: JSON.stringify(r.key?.entityId ?? r.key), errors: (r.errors ?? []).map((e) => e.message) });
      }
      return out;
    },
    async getObject(objectType, externalId, connectionId) {
      const res=await graph.getObjectByExternalId({ objectType, externalId, connectionId });
      if(res.success) return (res.object as Record<string, unknown> | undefined) ?? null;
      if(/not\s*found|404/i.test(res.error ?? '')) return null;
      throw new GraphError(`Teamwork Graph read failed: ${res.error ?? 'unknown error'}`);
    },
    async indexStatus(objectType, externalId, connectionId) {
      const res=await graph.getObjectIndexStatusByExternalId({ objectType, externalId, connectionId });
      return res.success ? { status: res.status, checkedAt: res.checkedAt } : null;
    },
    async deleteObjects(objectType, externalIds, connectionId) {
      for(let i=0; i<externalIds.length; i+=BATCH) {
        const res=await graph.deleteObjectsByExternalId({ objectType, externalIds: externalIds.slice(i, i + BATCH), connectionId });
        if(!res.success) throw new GraphError(`Teamwork Graph delete failed: ${res.error ?? 'unknown error'}`);
      }
    },
  };
}
