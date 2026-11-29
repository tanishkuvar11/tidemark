// Mock of the subset of @forge/bridge Tidemark uses. Resolver calls go straight to the
// real handler code (app/src/resolvers/handlers.ts) backed by in-memory storage.
import { makeHandlers } from '../../app/src/resolvers/handlers.js';
import { MemoryKv } from '../../app/src/storage/kv.js';
import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';

const params=new URLSearchParams(location.search);
const handlers=makeHandlers({ kv: new MemoryKv() }) as unknown as Record<string, (p: unknown) => Promise<unknown>>;

export async function invoke<T>(name: string, payload?: unknown): Promise<T> {
  if(params.get('state')==='error') throw new Error('Simulated resolver failure');
  if(params.get('state')==='loading') return new Promise<T>(() => undefined);
  const fn=handlers[name];
  if(!fn) throw new Error(`Unknown resolver: ${name}`);
  return (await fn(payload)) as T;
}

export const view={
  theme: {
    async enable(): Promise<void> {
      const mode=params.get('theme')==='dark' ? 'dark' : 'light';
      // In Jira, view.theme.enable() loads the host theme; here we load the same ADS theme CSS.
      await setGlobalTheme({ colorMode: mode, light: 'light', dark: 'dark' });
      document.body.style.background=mode==='dark' ? '#1D2125' : '#FFFFFF';
    },
  },
  async getContext() {
    return { theme: { colorMode: params.get('theme') ?? 'light' }, extension: {} };
  },
};
