import { invoke } from '@forge/bridge';

// invoke() only wraps the body in { body, metadata } when metadata is requested; we never request it.
export async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  return (await invoke<T>(name, payload)) as T;
}
