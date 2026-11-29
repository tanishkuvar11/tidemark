import { kvs } from '@forge/kvs';
import type { Kv } from './kv.js';

export const forgeKv: Kv={
  async get<T>(key: string) {
    return (await kvs.get(key)) as T | undefined;
  },
  async set<T>(key: string, value: T) {
    await kvs.set(key, value as never);
  },
};
