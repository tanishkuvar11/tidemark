import { migrationRunner, sql } from '@forge/sql';
import { schemaStatements, type SqlClient } from './sql';

export const forgeSqlClient: SqlClient={
  async query<T>(statement: string, params: readonly unknown[]=[]): Promise<T[]> {
    const stmt=sql.prepare<T>(statement);
    if(params.length) stmt.bindParams(...(params as Parameters<typeof stmt.bindParams>));
    const res=await stmt.execute();
    const rows=(res as { rows?: unknown }).rows;
    return Array.isArray(rows) ? (rows as T[]) : [];
  },
};

// Forge allows one migration runner per app; every migration is idempotent DDL.
let enqueued=false;
function enqueueAll() {
  if(enqueued) return;
  for(const m of schemaStatements()) migrationRunner.enqueue(m.name, m.ddl);
  enqueued=true;
}

let ensured: Promise<string[]> | null=null;

/** Runs pending migrations once per runtime instance. Safe to call on every request. */
export function ensureSchema(): Promise<string[]> {
  if(!ensured) {
    enqueueAll();
    ensured=migrationRunner.run().catch((e: unknown) => {
      ensured=null; // retry on the next call
      throw e;
    });
  }
  return ensured;
}

export async function listMigrations(): Promise<{ name: string; migratedAt: string }[]> {
  enqueueAll();
  const list=await migrationRunner.list();
  return list.map((m) => ({ name: m.name, migratedAt: m.migratedAt instanceof Date ? m.migratedAt.toISOString() : String(m.migratedAt) }));
}
