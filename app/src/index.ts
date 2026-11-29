import Resolver from '@forge/resolver';
import { randomUUID } from 'node:crypto';
import { makeHandlers, type Logger } from './resolvers/handlers';
import { createSqlRepository, schemaStatements } from './storage/sql';
import { ensureSchema, forgeSqlClient, listMigrations } from './storage/forgeSql';
import { forgeJira } from './jira/forgeJira';
import type { CallContext } from '@tidemark/contracts';

const LIVE_NS='live';
const SELFTEST_NS='selftest';

const log: Logger={
  info: (msg, data) => console.log(msg, data ? JSON.stringify(data) : ''),
  error: (msg, data) => console.error(msg, data ? JSON.stringify(data) : ''),
};

const repo=createSqlRepository(forgeSqlClient, LIVE_NS);
const handlers=makeHandlers({
  repo,
  now: () => new Date().toISOString(),
  newId: () => randomUUID(),
  jira: forgeJira('user'),
  log,
  selfTestRepo: () => createSqlRepository(forgeSqlClient, SELFTEST_NS),
  platformChecks: async () => {
    const applied=new Set((await listMigrations()).map((m) => m.name));
    const expected=schemaStatements().map((s) => s.name);
    const missing=expected.filter((n) => !applied.has(n));
    return [{ name: `migrations applied (${expected.length - missing.length}/${expected.length})`, ok: missing.length===0, ...(missing.length ? { detail: `missing: ${missing.join(', ')}` } : {}) }];
  },
});

const resolver=new Resolver();
for(const [name, fn] of Object.entries(handlers)) {
  resolver.define(name, async ({ payload, context }) => {
    await ensureSchema();
    const ext=(context as { extension?: { issue?: { key?: string }; project?: { key?: string } } }).extension;
    const call: CallContext={
      ...((context as { accountId?: string }).accountId ? { accountId: (context as { accountId: string }).accountId } : {}),
      ...(ext?.issue?.key ? { issueKey: ext.issue.key } : {}),
      ...(ext?.project?.key ? { projectKey: ext.project.key } : {}),
    };
    return (fn as (p: unknown, c: CallContext) => Promise<unknown>)(payload as unknown, call);
  });
}

export const handler=resolver.getDefinitions();

/** Lifecycle trigger (install / upgrade): create or migrate the schema. */
export async function migrate(): Promise<void> {
  const applied=await ensureSchema();
  log.info('[tidemark] migrations run', { applied });
}

interface WebTriggerRequest {
  headers?: Record<string, string[] | undefined>;
}

/**
 * Self-test web trigger: runs the repository contract suite against real Forge SQL in an isolated
 * namespace. Protected by a shared secret (Forge variable SELFTEST_TOKEN) sent as x-tidemark-selftest.
 */
export async function selfTestTrigger(req: WebTriggerRequest) {
  const expected=process.env.SELFTEST_TOKEN;
  const got=req.headers?.['x-tidemark-selftest']?.[0];
  const json=(statusCode: number, body: unknown) => ({ statusCode, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(body) });
  if(!expected || got!==expected) return json(403, { error: 'forbidden' });
  await ensureSchema();
  const res=await handlers.selfTest({});
  return json(res.ok && res.data.failed===0 ? 200 : 500, res);
}
