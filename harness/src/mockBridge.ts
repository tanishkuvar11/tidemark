// Mock of the subset of @forge/bridge Tidemark uses. Resolver calls go straight to the real handler
// code (app/src/resolvers/handlers.ts) on an in-memory repository with a fake Jira, so the harness
// exercises production logic end to end without Atlassian.
//
// URL parameters: surface=ledger|project, theme=light|dark, state=loading|error, data=empty|unlinked,
// issue=<key> (issue panel context; defaults to the hero shipment's issue), tab=simulator|exposure|setup
import { makeHandlers } from '../../app/src/resolvers/handlers';
import { createMemoryRepository } from '../../app/src/storage/memory';
import { createFakeJira } from '../../app/src/jira/port';
import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';

const params=new URLSearchParams(location.search);
let seq=0;
const repo=createMemoryRepository('harness');
const handlers=makeHandlers({
  repo,
  jira: createFakeJira(),
  now: () => '2026-12-15T10:00:00.000Z',
  newId: () => `harness-${String(++seq).padStart(6, '0')}`,
  selfTestRepo: () => createMemoryRepository('harness-selftest'),
}) as unknown as Record<string, (p: unknown, c?: unknown) => Promise<unknown>>;

const ready: Promise<string | undefined>=(async () => {
  if(params.get('data')==='empty') return undefined;
  const ctx={ accountId: 'harness-user' };
  // data=unlinked: demo data in storage but no Jira links (e.g. an earlier load that timed out).
  if(params.get('data')==='unlinked') {
    await handlers.bootstrapDemo?.({ linkJira: false }, ctx);
    return undefined;
  }
  const boot=(await handlers.bootstrapDemo?.({}, ctx)) as { ok: boolean; data?: { jira?: { projectKey?: string; remaining?: number } } };
  let remaining=boot.data?.jira?.remaining ?? 0;
  for(let i=0; i<10 && remaining>0; i++) {
    const r=(await handlers.linkDemoIssues?.({ projectKey: boot.data?.jira?.projectKey, batch: 20 }, ctx)) as { data?: { remaining?: number } };
    remaining=r.data?.remaining ?? 0;
  }
  const meta=await repo.getMeta<{ heroShipmentId: string }>('demo');
  return meta ? (await repo.issueLinks.get(meta.heroShipmentId))?.issueKey : undefined;
})();

export async function invoke<T>(name: string, payload?: unknown): Promise<T> {
  if(params.get('state')==='error') throw new Error('Simulated network failure');
  if(params.get('state')==='loading') return new Promise<T>(() => undefined);
  const heroIssue=await ready;
  const fn=handlers[name];
  if(!fn) throw new Error(`Unknown resolver: ${name}`);
  const issueKey=params.get('issue') ?? (params.get('surface')==='ledger' ? heroIssue : undefined);
  const out=await fn(payload, { accountId: 'harness-user', ...(issueKey ? { issueKey } : {}), projectKey: 'TDM' });
  // Forge sends resolver results as JSON; round-trip here so anything JSON can't carry (bigint,
  // Map, Date, undefined in arrays) fails in the harness exactly as it would in Jira.
  return JSON.parse(JSON.stringify(out)) as T;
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
    return { theme: { colorMode: params.get('theme') ?? 'light' }, extension: {} };
  },
};

export const router={
  async navigate(url: string) {
    console.log(`[harness] router.navigate(${url})`);
    (window as unknown as { __navigations: string[] }).__navigations=[...((window as unknown as { __navigations?: string[] }).__navigations ?? []), url];
  },
};
