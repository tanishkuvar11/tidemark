import Resolver from '@forge/resolver';
import { makeHandlers } from './resolvers/handlers.js';
import { forgeKv } from './storage/forgeKv.js';

const handlers=makeHandlers({ kv: forgeKv });
const resolver=new Resolver();

resolver.define('hello', async ({ payload, context }) => {
  const res=await handlers.hello(payload as { surface?: string });
  console.log(`[tidemark] hello surface=${res.surface} pings=${res.pingCount} module=${(context as { moduleKey?: string })?.moduleKey ?? '?'}`);
  return res;
});

export const handler=resolver.getDefinitions();
