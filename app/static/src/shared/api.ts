import { invoke } from '@forge/bridge';
import type { AppError, Result } from '@tidemark/contracts';

/** Thrown by call() when a resolver returns { ok: false }. Carries the friendly message and field errors. */
export class ResolverError extends Error {
  constructor(readonly error: AppError) {
    super(error.message);
  }
}

/**
 * Forge stops a resolver after 25 seconds. If no answer has come after this long, the call is given up
 * so the screen can offer a retry instead of a skeleton that never ends (L7).
 */
export const CALL_TIMEOUT_MS=30_000;
const SLOW='Tidemark took too long to answer. Try again in a moment; if it keeps happening, reload the page.';

/** Calls a resolver and unwraps the Result envelope. */
export async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let res: Result<T>;
  try {
    res=(await Promise.race([
      invoke<Result<T>>(name, payload),
      new Promise<never>((_r, reject) => {
        timer=setTimeout(() => reject(new Error(SLOW)), CALL_TIMEOUT_MS);
      }),
    ])) as Result<T>;
  } catch(e) {
    // The platform's own timeout or gateway errors read as a stack-like text; say what happened instead.
    const m=e instanceof Error ? e.message : String(e);
    if(/timed? ?out|timeout|\b50[234]\b/i.test(m)) throw new Error(SLOW);
    throw e;
  } finally {
    if(timer!==undefined) clearTimeout(timer);
  }
  if(!res || typeof res!=='object' || !('ok' in res)) throw new Error(`Unexpected response from ${name}`);
  if(!res.ok) throw new ResolverError(res.error);
  return res.data;
}
