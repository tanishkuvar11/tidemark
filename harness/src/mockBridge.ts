// Mock of the subset of @forge/bridge Tidemark uses. Resolver calls go straight to the real handler
// code (app/src/resolvers/handlers.ts) on an in-memory repository with a fake Jira + JSM, so the harness
// exercises production logic end to end without Atlassian.
//
// URL parameters:
//   surface=ledger|project|portal, theme=light|dark, state=loading|error|timeout, data=empty|unlinked,
//   issue=<key> (issue panel context; defaults to the hero shipment's issue), tab=simulator|exposure|setup,
//   scale=big (about 2,200 containers over 900 shipments, loaded over the demo),
//   graph=down | jsm=down (that service fails every call once the demo is set up),
//   portal=off (leave the customer portal unconnected), graph=off (Teamwork Graph not connected), as=<accountId> (portal user; default a Brightmart
//   customer), request=<key> (portal request page context),
//   scenario=custNoTariff (customer terms lack a 40HC tariff) | billed (hero frozen, then an event corrected: v1 -> v2) | dispute (a portal dispute, under
//   review) | rejected (a portal dispute, rejected with the receipts).
import { makeHandlers, PORTAL_HANDLER_NAMES } from '../../app/src/resolvers/handlers';
import { createMemoryRepository } from '../../app/src/storage/memory';
import { createFakeJira } from '../../app/src/jira/port';
import { createFakeGraph } from '../../app/src/graph/port';
import { graphConnectionChanged } from '../../app/src/service/graph';
import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';
import { generateDemo } from '@tidemark/core';

const params=new URLSearchParams(location.search);
const CUSTOMER='harness-customer';
const ADMIN='harness-admin';
let seq=0;
const repo=createMemoryRepository('harness');
const jira=createFakeJira({ serviceDesks: [{ id: '1', projectKey: 'TDMS', projectName: 'Tidemark Customer Service' }] });
type HandlerMap=Record<string, (p: unknown, c?: unknown) => Promise<{ ok: boolean; data?: unknown; error?: unknown }>>;
const graph=createFakeGraph();
const deps={
  repo,
  jiraApp: jira,
  graph,
  now: () => '2026-12-15T10:00:00.000Z',
  newId: () => `harness-${String(++seq).padStart(6, '0')}`,
  selfTestRepo: () => createMemoryRepository('harness-selftest'),
};
const handlers=makeHandlers({ ...deps, jira }) as unknown as HandlerMap;
// Portal calls run "as the customer" (asUser), exactly like the separate portal Forge function.
const asCustomer=makeHandlers({ ...deps, jira: jira.asAccount(params.get('as') ?? CUSTOMER) }) as unknown as HandlerMap;

async function data<T>(p: Promise<{ ok: boolean; data?: unknown; error?: unknown }>): Promise<T> {
  const r=await p;
  if(!r.ok) throw new Error(`harness setup: ${JSON.stringify(r.error)}`);
  return r.data as T;
}

const ready: Promise<string | undefined>=(async () => {
  if(params.get('data')==='empty') return undefined;
  const ctx={ accountId: ADMIN, accountType: 'licensed' };
  // data=unlinked: demo data in storage but no Jira links (e.g. an earlier load that timed out).
  if(params.get('data')==='unlinked') {
    await handlers.bootstrapDemo?.({ linkJira: false }, ctx);
    return undefined;
  }
  // graph=off: the Teamwork Graph connector is not connected yet.
  if(params.get('graph')!=='off') await graphConnectionChanged(deps, { action: 'CREATED', connectionId: 'harness-conn', name: 'Tidemark D&D records' });
  const boot=await data<{ heroShipmentId: string; heroContainerId: string; jira?: { projectKey?: string; remaining?: number } }>(handlers.bootstrapDemo!({}, ctx));
  let remaining=boot.jira?.remaining ?? 0;
  for(let i=0; i<10 && remaining>0; i++) remaining=(await data<{ remaining?: number }>(handlers.linkDemoIssues!({ projectKey: boot.jira?.projectKey, batch: 20 }, ctx))).remaining ?? 0;
  if(params.get('portal')!=='off') {
    const setup=await data<{ organizations: { customerId: string; organizationId: string }[] }>(handlers.portalSetup!({}, ctx));
    const brt=setup.organizations.find((o) => o.customerId==='CU-BRT');
    if(brt) await jira.addUsersToOrganization(brt.organizationId, [CUSTOMER]);
  }
  if(params.get('scale')==='big') {
    // Large data (L7): the 900-shipment dataset written over the demo, without Jira issues for the extra shipments.
    const big=generateDemo({ shipments: 900 });
    await repo.shipments.upsert(big.shipments);
    await repo.containers.upsert(big.containers);
    await repo.events.upsert(big.events);
    await repo.charges.upsert(big.charges);
    await repo.payments.upsert(big.payments);
    await repo.disputes.upsert(big.disputes);
  }
  const scenario=params.get('scenario');
  if(scenario==='foreignCharge') {
    // One charge billed in EUR: Exposure must keep it out of the dollar totals and say so (bug-007).
    const c=(await repo.charges.list())[0];
    if(c) await repo.charges.upsert([{ ...c, currency: 'EUR' }]);
    for(const p of (await repo.payments.list()).filter((x) => x.chargeRef===c?.id)) await repo.payments.upsert([{ ...p, currency: 'EUR' }]);
  }
  if(scenario==='custNoTariff') {
    // Customer terms that only price 20GP: every 40HC customer day is unpriced (a data problem).
    const ct=await repo.terms.get('CT-BRT');
    if(ct) await data(handlers.upsertTerms!({ terms: { ...ct, rules: ct.rules.map((r) => ({ ...r, tiersByContainerType: { '20GP': r.tiersByContainerType['40HC'] ?? [] } })) } }, ctx));
  }
  if(scenario==='billed') {
    await data(handlers.freezeSnapshot!({ shipmentId: boot.heroShipmentId, reason: 'Invoice INV-2026-1188' }, ctx));
    const evs=await repo.events.list({ container_id: boot.heroContainerId });
    const gi=evs.find((e) => e.kind==='GATE_IN_EMPTY');
    if(gi) await data(handlers.recordEvent!({ containerId: boot.heroContainerId, kind: 'GATE_IN_EMPTY', at: new Date(Date.parse(gi.at) + 2 * 86_400_000).toISOString(), note: 'Depot EIR 4471 shows a later return' }, ctx));
  }
  if(scenario==='dispute' || scenario==='rejected') {
    const cctx={ accountId: CUSTOMER, accountType: 'customer' };
    const view=await data<{ containers: { containerId: string; days: { date: string; amountMinor: number }[] }[]; disputableContainerIds: string[] }>(asCustomer.portalLedger!({ shipmentId: boot.heroShipmentId }, cctx));
    const c=view.containers.find((x) => x.containerId===boot.heroContainerId)!;
    const days=c.days.filter((d) => d.amountMinor>0).slice(-2).map((d) => d.date);
    const r=await data<{ dispute: { id: string } }>(asCustomer.portalRaiseDispute!({ containerId: c.containerId, days, reason: 'The empty depot was closed for stocktaking on these days.' }, cctx));
    await data(handlers.resolveDispute!({ disputeId: r.dispute.id, status: 'UNDER_REVIEW' }, ctx));
    if(scenario==='rejected') await data(handlers.resolveDispute!({ disputeId: r.dispute.id, status: 'REJECTED', note: 'The depot was open; its gate log shows other returns on both days.' }, ctx));
  }
  // Outages after setup (L7): the graph or Jira Service Management stops answering.
  if(params.get('graph')==='down') graph.state.fail=true;
  if(params.get('jsm')==='down') jira.jsmDown=true;
  const meta=await repo.getMeta<{ heroShipmentId: string }>('demo');
  return meta ? (await repo.issueLinks.get(meta.heroShipmentId))?.issueKey : undefined;
})();

export async function invoke<T>(name: string, payload?: unknown): Promise<T> {
  if(params.get('state')==='error') throw new Error('Simulated network failure');
  if(params.get('state')==='loading') return new Promise<T>(() => undefined);
  // The platform's timeout: the resolver ran past Forge's 25 s limit.
  if(params.get('state')==='timeout') throw new Error('Function invocation timed out after 25000 ms');
  const heroIssue=await ready;
  const w=window as unknown as { __seededAt?: number; __calls?: { name: string; ms: number }[] };
  w.__seededAt??=performance.now();
  const t0=performance.now();
  let out: unknown;
  if(params.get('surface')==='portal') {
    // The portal Forge function defines only the portal handlers.
    if(!(PORTAL_HANDLER_NAMES as readonly string[]).includes(name)) throw new Error(`Unknown resolver: ${name}`);
    const request=params.get('request');
    out=await asCustomer[name]!(payload, { accountId: params.get('as') ?? CUSTOMER, accountType: 'customer', ...(request ? { requestKey: request } : {}) });
  } else {
    const fn=handlers[name];
    if(!fn) throw new Error(`Unknown resolver: ${name}`);
    const issueKey=params.get('issue') ?? (params.get('surface')==='ledger' ? heroIssue : undefined);
    out=await fn(payload, { accountId: ADMIN, accountType: 'licensed', ...(issueKey ? { issueKey } : {}), projectKey: 'TDM' });
  }
  // Forge sends resolver results as JSON; round-trip here so anything JSON can't carry (bigint,
  // Map, Date, undefined in arrays) fails in the harness exactly as it would in Jira.
  const result=JSON.parse(JSON.stringify(out)) as T;
  (w.__calls??=[]).push({ name, ms: Math.round(performance.now() - t0) });
  return result;
}

export const view={
  theme: {
    async enable(): Promise<void> {
      const mode=params.get('theme')==='dark' ? 'dark' : 'light';
      // In Jira, view.theme.enable() loads the host theme; here we load the same ADS theme CSS.
      await setGlobalTheme({ colorMode: mode, light: 'light', dark: 'dark' });
      document.body.style.background=mode==='dark' ? '#1F1F21' : '#FFFFFF';
    },
  },
  async getContext() {
    const request=params.get('request');
    return { theme: { colorMode: params.get('theme') ?? 'light' }, extension: request ? { request: { key: request } } : {} };
  },
};

export const router={
  async navigate(url: string) {
    console.log(`[harness] router.navigate(${url})`);
    (window as unknown as { __navigations: string[] }).__navigations=[...((window as unknown as { __navigations?: string[] }).__navigations ?? []), url];
  },
};
