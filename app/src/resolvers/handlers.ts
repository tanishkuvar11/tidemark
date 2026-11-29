// Resolver logic with no Forge imports, so the harness and tests can run it with MemoryKv.
import { coreVersion, greet } from '@tidemark/core';
import type { Kv } from '../storage/kv.js';

export interface HelloResponse {
  message: string;
  coreVersion: string;
  surface: string;
  pingCount: number;
}

export interface HandlerDeps {
  kv: Kv;
}

export const PING_KEY='tidemark:l0:pings';

export function makeHandlers(deps: HandlerDeps) {
  return {
    // Writes to storage and reads back, proving the storage round trip.
    async hello(payload: { surface?: string } | undefined): Promise<HelloResponse> {
      const surface=typeof payload?.surface==='string' ? payload.surface : 'unknown';
      const prev=(await deps.kv.get<number>(PING_KEY)) ?? 0;
      await deps.kv.set(PING_KEY, prev + 1);
      const readBack=(await deps.kv.get<number>(PING_KEY)) ?? -1;
      return { message: greet(''), coreVersion, surface, pingCount: readBack };
    },
  };
}

export type Handlers=ReturnType<typeof makeHandlers>;
