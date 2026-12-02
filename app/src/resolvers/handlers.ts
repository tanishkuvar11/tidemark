// Resolver table with no Forge imports, so the harness and tests run the exact production code.
// Every handler validates its input with zod and returns a Result envelope; nothing throws to the UI.
import { z, ZodError } from 'zod';
import { coreVersion, greet } from '@tidemark/core';
import {
  BootstrapDemoInput,
  CompareInput,
  EarlyWarningsInput,
  ExposureInput,
  HeatmapInputsInput,
  LedgerInput,
  RaiseDisputeInput,
  RecordPaymentInput,
  ResetDemoInput,
  ResolveDisputeInput,
  SetWorkflowStateInput,
  LinkDemoIssuesInput,
  EmptyInput,
  UpsertTermsInput,
  FreezeSnapshotInput,
  ShipmentIdInput,
  RecordEventInput,
  RunEarlyWarningsInput,
  PortalSetupInput,
  PortalLedgerInput,
  PortalRaiseDisputeInput,
  GraphSyncInput,
  GraphRecordInput,
  PORTAL_ACCOUNT_TYPES,
  type CallContext,
  type Result,
  type SelfTestResponse,
} from '@tidemark/contracts';
import { fieldErrorsOf, ServiceError, toAppError } from '../service/errors';
import * as svc from '../service/services';
import * as billing from '../service/billing';
import * as portal from '../service/portal';
import { runEarlyWarnings } from '../service/warnings';
import * as graphSvc from '../service/graph';
import type { Ctx } from '../service/services';
import type { Repository } from '../storage/repository';
import { runContract } from '../storage/contract';

export interface HelloResponse {
  message: string;
  coreVersion: string;
  surface: string;
  pingCount: number;
}

export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export interface HandlerDeps extends Ctx {
  log?: Logger;
  /** Repository factory for the self-test namespace (never the live one). */
  selfTestRepo?: () => Repository;
  /** Extra checks only the Forge runtime can make (e.g. that migrations ran). */
  platformChecks?: () => Promise<{ name: string; ok: boolean; detail?: string }[]>;
}

const silent: Logger={ info: () => undefined, error: () => undefined };

type Handler=(payload: unknown, call?: CallContext) => Promise<Result<unknown>>;

export function makeHandlers(deps: HandlerDeps) {
  const log=deps.log ?? silent;

  /**
   * `audience` 'ops' handlers refuse portal accounts (customers, unlicensed, anonymous): they return line
   * costs and margins. 'portal' handlers scope everything to the caller's own customer.
   */
  function wrap<S extends z.ZodTypeAny, R>(name: string, schema: S, fn: (input: z.output<S>, ctx: Ctx) => Promise<R>, audience: 'ops' | 'portal'='ops'): (payload: unknown, call?: CallContext) => Promise<Result<R>> {
    return async (payload, call) => {
      const correlationId=deps.newId().slice(0, 8);
      const t0=Date.now();
      try {
        if(audience==='ops' && call?.accountType && (PORTAL_ACCOUNT_TYPES as readonly string[]).includes(call.accountType)) throw new ServiceError('FORBIDDEN', 'This is not available on the customer portal.');
        const parsed=schema.safeParse(payload ?? {});
        if(!parsed.success) throw new ServiceError('VALIDATION', 'Some of the details sent were not valid.', fieldErrorsOf(parsed.error));
        const data=await fn(parsed.data, call ? { ...deps, call } : deps);
        log.info(`[tidemark] ${name} ok`, { correlationId, ms: Date.now() - t0 });
        return { ok: true, data, correlationId };
      } catch(e) {
        const error=toAppError(e instanceof ZodError ? new ServiceError('VALIDATION', 'Invalid data.', fieldErrorsOf(e)) : e, correlationId);
        if(error.code==='INTERNAL') log.error(`[tidemark] ${name} failed`, { correlationId, ms: Date.now() - t0, error: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e) });
        else log.info(`[tidemark] ${name} ${error.code}`, { correlationId, message: error.message });
        return { ok: false, error };
      }
    };
  }

  const handlers={
    // Layer 0 smoke check, kept for the hello card.
    hello: wrap('hello', z.object({ surface: z.string().optional() }).passthrough(), async (p): Promise<HelloResponse> => {
      const prev=(await deps.repo.getMeta<number>('pings')) ?? 0;
      await deps.repo.setMeta('pings', prev + 1);
      return { message: greet(''), coreVersion, surface: p.surface ?? 'unknown', pingCount: (await deps.repo.getMeta<number>('pings')) ?? -1 };
    }),
    bootstrapDemo: wrap('bootstrapDemo', BootstrapDemoInput, (p, c) => svc.bootstrapDemo(c, p)),
    resetDemo: wrap('resetDemo', ResetDemoInput, async (_p, c) => {
      await graphSvc.unpublishGraph(c);
      return svc.resetDemo(c);
    }),
    setupStatus: wrap('setupStatus', EmptyInput, (_p, c) => svc.setupStatus(c)),
    listJiraProjects: wrap('listJiraProjects', EmptyInput, (_p, c) => svc.listJiraProjects(c)),
    linkDemoIssues: wrap('linkDemoIssues', LinkDemoIssuesInput, async (p, c) => {
      const r=await svc.linkDemoIssues(c, p);
      // Once every shipment has its issue, publish the records to Teamwork Graph (best effort).
      if(r.ok && (r.remaining ?? 0)===0) await graphSvc.syncGraphQuietly(c);
      return r;
    }),
    setWorkflowState: wrap('setWorkflowState', SetWorkflowStateInput, async (p, c) => {
      const result=await svc.setWorkflowState(c, p);
      await graphSvc.syncGraphQuietly(c, [p.shipmentId]);
      // Ops -> Billing: marking ready to bill freezes what will be invoiced.
      const frozen=p.state==='READY_TO_BILL' ? await billing.freezeSnapshot(c, { shipmentId: p.shipmentId, reason: 'Marked ready to bill' }) : undefined;
      return { ...result, ...(frozen ? { billing: frozen } : {}) };
    }),
    freezeSnapshot: wrap('freezeSnapshot', FreezeSnapshotInput, (p, c) => billing.freezeSnapshot(c, p)),
    listSnapshots: wrap('listSnapshots', ShipmentIdInput, (p, c) => billing.listSnapshots(c, p)),
    recordEvent: wrap('recordEvent', RecordEventInput, (p, c) => billing.recordEvent(c, p)),
    runEarlyWarnings: wrap('runEarlyWarnings', RunEarlyWarningsInput, (p, c) => runEarlyWarnings(c, p)),
    graphStatus: wrap('graphStatus', EmptyInput, (_p, c) => graphSvc.graphStatus(c)),
    graphSync: wrap('graphSync', GraphSyncInput, (p, c) => graphSvc.syncGraph(c, p)),
    graphRecord: wrap('graphRecord', GraphRecordInput, (p, c) => graphSvc.graphRecord(c, p)),
    portalSetupStatus: wrap('portalSetupStatus', EmptyInput, (_p, c) => portal.portalSetupStatus(c)),
    portalSetup: wrap('portalSetup', PortalSetupInput, (p, c) => portal.portalSetup(c, p)),
    // ----- customer portal (JSM): the only handlers the portal resolver exposes -----
    portalContext: wrap('portalContext', EmptyInput, (_p, c) => portal.portalContext(c), 'portal'),
    portalShipments: wrap('portalShipments', EmptyInput, (_p, c) => portal.portalShipments(c), 'portal'),
    portalLedger: wrap('portalLedger', PortalLedgerInput, (p, c) => portal.portalLedger(c, p), 'portal'),
    portalRaiseDispute: wrap('portalRaiseDispute', PortalRaiseDisputeInput, (p, c) => portal.portalRaiseDispute(c, p), 'portal'),
    getContainerLedger: wrap('getContainerLedger', LedgerInput, (p, c) => svc.getContainerLedger(c, p)),
    compare: wrap('compare', CompareInput, (p, c) => svc.compare(c, p)),
    getHeatmapInputs: wrap('getHeatmapInputs', HeatmapInputsInput, (p, c) => svc.getHeatmapInputs(c, p)),
    getExposure: wrap('getExposure', ExposureInput, (p, c) => svc.getExposure(c, p)),
    listEarlyWarnings: wrap('listEarlyWarnings', EarlyWarningsInput, (p, c) => svc.listEarlyWarnings(c, p)),
    upsertTerms: wrap('upsertTerms', UpsertTermsInput, (p, c) => svc.upsertTerms(c, p)),
    raiseDispute: wrap('raiseDispute', RaiseDisputeInput, (p, c) => svc.raiseDispute(c, p)),
    resolveDispute: wrap('resolveDispute', ResolveDisputeInput, (p, c) => svc.resolveDispute(c, p)),
    recordPayment: wrap('recordPayment', RecordPaymentInput, (p, c) => svc.recordPayment(c, p)),
    selfTest: wrap('selfTest', z.object({}).strict(), async (): Promise<SelfTestResponse> => {
      if(!deps.selfTestRepo) throw new ServiceError('FORBIDDEN', 'Self-test is not available here.');
      const repo=deps.selfTestRepo();
      if(repo.namespace===deps.repo.namespace) throw new ServiceError('FORBIDDEN', 'Self-test must not run against live data.');
      const results=await runContract(repo);
      for(const c of (await deps.platformChecks?.()) ?? []) results.push({ name: `platform: ${c.name}`, ok: c.ok, ms: 0, ...(c.detail ? { error: c.detail } : {}) });
      // Service smoke test on the same backend: full demo load and the main reads, timed.
      const sctx: Ctx={ repo, now: deps.now, newId: deps.newId }; // no Jira: never touch the live site
      const step=async (name: string, fn: () => Promise<string | null>) => {
        const t0=Date.now();
        try {
          const problem=await fn();
          results.push({ name: `service: ${name}`, ok: problem===null, ms: Date.now() - t0, ...(problem ? { error: problem } : {}) });
        } catch(e) {
          results.push({ name: `service: ${name}`, ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) });
        }
      };
      let heroShipment='';
      let heroContainer='';
      await step('bootstrapDemo (full dataset)', async () => {
        await repo.clearAll();
        const b=await svc.bootstrapDemo(sctx, {});
        heroShipment=b.heroShipmentId;
        heroContainer=b.heroContainerId;
        const n=b.counts.containers ?? 0;
        return n>=80 ? null : `only ${n} containers`;
      });
      await step('bootstrapDemo again is idempotent', async () => {
        const before=await repo.events.count();
        await svc.bootstrapDemo(sctx, {});
        const after=await repo.events.count();
        return before===after ? null : `events ${before} → ${after}`;
      });
      await step('getContainerLedger (hero gap ₹58,500)', async () => {
        const l=await svc.getContainerLedger(sctx, { shipmentId: heroShipment });
        const g=l.containers.find((c) => c.container.id===heroContainer)?.gap.gapMinor;
        return g===5_850_000 ? null : `hero gap ${g}`;
      });
      await step('getHeatmapInputs', async () => ((await svc.getHeatmapInputs(sctx, {})).customerTerms.id==='CT-BRT' ? null : 'wrong default terms'));
      await step('getExposure', async () => ((await svc.getExposure(sctx, {})).exposure.totals.outstandingMinor>0 ? null : 'no float'));
      await step('listEarlyWarnings (72h)', async () => ((await svc.listEarlyWarnings(sctx, { horizonDays: 3 })).warnings.length>0 ? null : 'no warnings'));
      await repo.clearAll();
      const failed=results.filter((r) => !r.ok).length;
      log.info(`[tidemark] selfTest ${failed===0 ? 'PASSED' : 'FAILED'}`, { backend: repo.backend, passed: results.length - failed, failed });
      return { backend: repo.backend, namespace: repo.namespace, passed: results.length - failed, failed, results };
    }),
  } satisfies Record<string, Handler>;
  return handlers;
}

export type Handlers=ReturnType<typeof makeHandlers>;

/** Handlers the JSM portal modules may call (bound to a separate Forge function). */
export const PORTAL_HANDLER_NAMES=['portalContext', 'portalShipments', 'portalLedger', 'portalRaiseDispute'] as const satisfies readonly (keyof Handlers)[];
export type ResolverName=keyof Handlers;
