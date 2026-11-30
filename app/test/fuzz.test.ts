// Debug pass, Phase 3: every resolver with malformed payloads. Each must answer with a structured
// Result: never throw, never leak a stack trace or file path, and never change stored data.
import { describe, expect, it } from 'vitest';
import type { CallContext, Result } from '@tidemark/contracts';
import { generateDemo } from '@tidemark/core';
import { makeHandlers } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';
import { createFakeJira } from '../src/jira/port';
import { ENTITY_KEYS } from '../src/storage/repository';

const demo=generateDemo();
const HUGE='x'.repeat(200_000);
const PAYLOADS: [string, unknown][]=[
  ['undefined', undefined],
  ['null', null],
  ['number', 42],
  ['string', 'hello'],
  ['array', [1, 2, 3]],
  ['empty object', {}],
  ['huge string field', { shipmentId: HUGE, containerId: HUGE, reason: HUGE }],
  ['sql-looking ids', { shipmentId: "S'; DROP TABLE tm_shipments; --", containerId: "' OR 1=1 --", chargeId: '"; DELETE FROM tm_charges; --' }],
  ['script-looking text', { reason: '<script>alert(1)</script>', note: '<img src=x onerror=alert(1)>' }],
  ['wrong types', { shipmentId: 123, containerId: null, days: 'monday', state: 7, horizonDays: 'soon', amountMinor: '100', confirm: 'yes' }],
  ['unknown ids', { shipmentId: 'NOPE', containerId: 'NOPE0000000', chargeId: 'CHG-NOPE', disputeId: 'DSP-NOPE', issueKey: 'ZZZ-999' }],
  ['many days', { chargeId: `CHG-${demo.hero.containerId}`, containerId: demo.hero.containerId, days: Array.from({ length: 5000 }, () => '2026-12-01'), reason: 'too many days' }],
  ['nested', { terms: { rules: [{ tiersByContainerType: { '40HC': [{ fromDay: -1, toDay: 'x', ratePerDayMinor: Number.NaN }] } }] } }],
  ['prototype keys', JSON.parse('{"__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted": true}}}')],
  ['NaN and Infinity', { horizonDays: Number.NaN, amountMinor: Number.POSITIVE_INFINITY, paidAt: 'not a date', asOf: 'tomorrow' }],
];
const CODES=['VALIDATION', 'NOT_FOUND', 'CONFLICT', 'FORBIDDEN'];

async function snapshot(repo: ReturnType<typeof createMemoryRepository>) {
  const out: Record<string, number>={};
  for(const k of ENTITY_KEYS) out[k]=await repo[k].count();
  return out;
}

describe('resolver fuzzing', () => {
  it('every resolver answers malformed input with a clear, structured error and changes nothing', async () => {
    const repo=createMemoryRepository('fuzz');
    const jira=createFakeJira({ serviceDesks: [{ id: '1', projectKey: 'TCS', projectName: 'Tidemark Customer Service' }] });
    let n=0;
    const deps={ repo, jira, jiraApp: jira, now: () => '2026-12-15T10:00:00Z', newId: () => `f${++n}` };
    const h=makeHandlers(deps) as unknown as Record<string, (p: unknown, c?: CallContext) => Promise<Result<unknown>>>;
    const admin: CallContext={ accountId: 'admin', accountType: 'licensed' };
    expect((await h.bootstrapDemo!({ linkJira: false }, admin)).ok).toBe(true);
    expect((await h.portalSetup!({}, admin)).ok).toBe(true);
    const before=await snapshot(repo);
    const metaBefore=JSON.stringify(await repo.getMeta('demo'));
    const contexts: [string, CallContext][]=[['admin', admin], ['customer', { accountId: 'cust', accountType: 'customer' }], ['no context', {}]];
    const internal: string[]=[];
    let calls=0;
    // Resolvers that legitimately change data on valid input are excluded from the "nothing changed"
    // check by giving them only malformed input (none of these payloads is valid for them).
    for(const name of Object.keys(h)) {
      if(name==='selfTest' || name==='resetDemo' || name==='bootstrapDemo' || name==='linkDemoIssues' || name==='portalSetup') continue;
      for(const [pName, payload] of PAYLOADS) {
        for(const [cName, ctx] of contexts) {
          calls++;
          let r: Result<unknown> | undefined;
          await expect((async () => {
            r=await h[name]!(payload, ctx);
          })(), `${name} / ${pName} / ${cName} threw`).resolves.toBeUndefined();
          expect(typeof r?.ok, `${name} / ${pName}`).toBe('boolean');
          if(r && !r.ok) {
            expect(r.error.message.length, `${name} / ${pName} message`).toBeGreaterThan(10);
            expect(r.error.message, `${name} / ${pName} leaks internals`).not.toMatch(/\n\s+at |\.ts:\d+|node_modules|TypeError|ReferenceError|Cannot read propert/);
            if(r.error.code==='INTERNAL') internal.push(`${name} / ${pName} / ${cName}: ${r.error.message}`);
            else expect(CODES, `${name} / ${pName} code`).toContain(r.error.code);
          }
        }
      }
    }
    expect(calls).toBeGreaterThan(500);
    expect(internal, 'malformed input must never be an internal error').toEqual([]);
    expect(await snapshot(repo)).toEqual(before);
    expect(JSON.stringify(await repo.getMeta('demo'))).toBe(metaBefore);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  }, 300_000);
});
