import { describe, expect, it } from 'vitest';
import { makeHandlers } from '../src/resolvers/handlers.js';
import { MemoryKv } from '../src/storage/kv.js';

describe('hello resolver', () => {
  it('round-trips a counter through storage', async () => {
    const h=makeHandlers({ kv: new MemoryKv() });
    const a=await h.hello({ surface: 'issuePanel' });
    const b=await h.hello({ surface: 'projectPage' });
    expect(a).toMatchObject({ message: 'Tidemark hello', surface: 'issuePanel', pingCount: 1 });
    expect(b.pingCount).toBe(2);
  });
  it('tolerates a missing payload', async () => {
    const h=makeHandlers({ kv: new MemoryKv() });
    expect((await h.hello(undefined)).surface).toBe('unknown');
  });
});
