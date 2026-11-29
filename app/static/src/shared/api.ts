import { invoke } from '@forge/bridge';
import type { AppError, Result } from '@tidemark/contracts';

/** Thrown by call() when a resolver returns { ok: false }. Carries the friendly message and field errors. */
export class ResolverError extends Error {
  constructor(readonly error: AppError) {
    super(error.message);
  }
}

/** Calls a resolver and unwraps the Result envelope. */
export async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  const res=(await invoke<Result<T>>(name, payload)) as Result<T>;
  if(!res || typeof res!=='object' || !('ok' in res)) throw new Error(`Unexpected response from ${name}`);
  if(!res.ok) throw new ResolverError(res.error);
  return res.data;
}
