import Resolver from '@forge/resolver';
import { randomUUID } from 'node:crypto';
import { makeHandlers, PORTAL_HANDLER_NAMES, type Logger } from './resolvers/handlers';
import { createSqlRepository, schemaStatements } from './storage/sql';
import { ensureSchema, forgeSqlClient, listMigrations } from './storage/forgeSql';
import { forgeJira } from './jira/forgeJira';
import { forgeGraph } from './graph/forgeGraph';
import { graphConnectionChanged, graphRecord } from './service/graph';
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
  jiraApp: forgeJira('app'),
  graph: forgeGraph(),
  log,
  selfTestRepo: () => createSqlRepository(forgeSqlClient, SELFTEST_NS),
  platformChecks: async () => {
    const applied=new Set((await listMigrations()).map((m) => m.name));
    const expected=schemaStatements().map((s) => s.name);
    const missing=expected.filter((n) => !applied.has(n));
    const checks=[{ name: `migrations applied (${expected.length - missing.length}/${expected.length})`, ok: missing.length===0, ...(missing.length ? { detail: `missing: ${missing.join(', ')}` } : {}) }];
    // Teamwork Graph read-back (read-only): the hero shipment's record and its containers, live connection.
    const conn=await repo.getMeta<{ connectionId: string } | null>('graphConnection');
    const demo=await repo.getMeta<{ heroShipmentId: string }>('demo');
    if(conn && demo) {
      const r=await graphRecord({ repo, now: () => new Date().toISOString(), newId: () => randomUUID(), graph: forgeGraph() }, { shipmentId: demo.heroShipmentId });
      checks.push({ name: `graph: hero record read back (${r.found ? `found, ${r.containersFound}/${r.containersTotal} containers, index ${r.indexStatus ?? 'unknown'}` : 'not found'})`, ok: r.found && r.containersFound===r.containersTotal, ...(r.error ? { detail: r.error } : {}) });
    } else checks.push({ name: 'graph: not connected yet (skipped)', ok: true });
    return checks;
  },
});

interface ForgeCallContext {
  accountId?: string;
  accountType?: string;
  moduleKey?: string;
  extension?: { issue?: { key?: string }; project?: { key?: string }; request?: { key?: string } };
}

/** Builds the call context from the Forge runtime (never from the client payload). */
function callContext(context: unknown): CallContext {
  const c=context as ForgeCallContext;
  const ext=c.extension;
  return {
    ...(c.accountId ? { accountId: c.accountId } : {}),
    ...(c.accountType ? { accountType: c.accountType } : {}),
    ...(c.moduleKey ? { moduleKey: c.moduleKey } : {}),
    ...(ext?.issue?.key ? { issueKey: ext.issue.key } : {}),
    ...(ext?.project?.key ? { projectKey: ext.project.key } : {}),
    ...(ext?.request?.key ? { requestKey: ext.request.key } : {}),
  };
}

function defineAll(resolver: Resolver, names: readonly string[]): void {
  for(const name of names) {
    const fn=(handlers as Record<string, (p: unknown, c: CallContext) => Promise<unknown>>)[name];
    if(!fn) throw new Error(`No handler ${name}`);
    resolver.define(name, async ({ payload, context }) => {
      await ensureSchema();
      return fn(payload as unknown, callContext(context));
    });
  }
}

// Jira surfaces (issue panel, project page): all handlers. Ops handlers refuse portal account types too.
const resolver=new Resolver();
defineAll(resolver, Object.keys(handlers));
export const handler=resolver.getDefinitions();

// JSM portal modules: only the customer-scoped handlers exist on this function.
const portalResolver=new Resolver();
defineAll(portalResolver, PORTAL_HANDLER_NAMES);
export const portalHandler=portalResolver.getDefinitions();

/** Scheduled trigger (daily): early-warning comments, as the app, idempotent per warning. */
export async function earlyWarningsTrigger(): Promise<void> {
  await ensureSchema();
  const res=await handlers.runEarlyWarnings({ horizonDays: 3 });
  if(res.ok) log.info('[tidemark] early warnings', { asOf: res.data.asOf, warnings: res.data.warnings, posted: res.data.posted.length, alreadyPosted: res.data.alreadyPosted, errors: res.data.errors });
  else log.error('[tidemark] early warnings failed', { error: res.error });
}

/**
 * graph:connector onConnectionChange: an admin connected, edited or removed the Teamwork Graph
 * connector. Stores the connection id and publishes the records straight away.
 */
export async function graphConnectionChange(event: { action?: string; connectionId?: string; name?: string; payload?: { action?: string; connectionId?: string; name?: string } }): Promise<void> {
  await ensureSchema();
  const e=event.payload ?? event;
  const ctx={ repo, now: () => new Date().toISOString(), newId: () => randomUUID(), jiraApp: forgeJira('app'), graph: forgeGraph(), log };
  await graphConnectionChanged(ctx, e);
  log.info('[tidemark] graph connection', { action: e.action ?? 'unknown' });
  if(e.action!=='DELETED') {
    const res=await handlers.graphSync({});
    log.info('[tidemark] graph initial sync', res.ok ? { objects: res.data.objects, accepted: res.data.accepted, rejected: res.data.rejected.length, error: res.data.error ?? null } : { error: res.error });
  }
}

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
