import { beforeAll, describe, expect, it } from 'vitest';
import type { Result } from '@tidemark/contracts';
import { generateDemo } from '@tidemark/core';
import { makeHandlers, type Handlers } from '../src/resolvers/handlers';
import { createMemoryRepository } from '../src/storage/memory';

function setup() {
  let seq=0;
  const repo=createMemoryRepository('test');
  const logs: string[]=[];
  const h=makeHandlers({
    repo,
    now: () => '2026-12-15T10:00:00.000Z',
    newId: () => `id${String(++seq).padStart(8, '0')}`,
    log: { info: (m) => logs.push(m), error: (m) => logs.push(`ERR ${m}`) },
    selfTestRepo: () => createMemoryRepository('selftest'),
  });
  return { h, repo, logs };
}

function ok<T>(r: Result<T>): T {
  if(!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.message} ${JSON.stringify(r.error.fieldErrors ?? {})}`);
  return r.data;
}

const demo=generateDemo();
let h: Handlers;
let repo: ReturnType<typeof setup>['repo'];
let logs: string[];

beforeAll(async () => {
  ({ h, repo, logs }=setup());
  ok(await h.bootstrapDemo({}));
});

describe('bootstrapDemo / resetDemo', () => {
  it('loads the dataset and is idempotent', async () => {
    const again=ok(await h.bootstrapDemo({}));
    expect(again.created).toBe(false);
    expect(await repo.containers.count()).toBe(demo.containers.length);
    expect(await repo.events.count()).toBe(demo.events.length);
    expect(again.heroContainerId).toBe(demo.hero.containerId);
  });

  it('reset needs explicit confirmation, then clears everything', async () => {
    const { h: h2, repo: r2 }=setup();
    ok(await h2.bootstrapDemo({}));
    const refused=await h2.resetDemo({});
    expect(refused.ok).toBe(false);
    ok(await h2.resetDemo({ confirm: true }));
    expect(await r2.shipments.count()).toBe(0);
    expect(await r2.getMeta('demo')).toBeUndefined();
  });
});

describe('getContainerLedger / compare', () => {
  it('returns the hero shipment with both ledgers, gap and attribution', async () => {
    const res=ok(await h.getContainerLedger({ shipmentId: demo.hero.shipmentId }));
    expect(res.asOf).toBe(demo.asOf);
    expect(res.shipment.blNumber).toBe('MRDN-NSA-24117');
    expect(res.customer?.name).toBe('Brightmart Retail');
    const hero=res.containers.find((c) => c.container.id===demo.hero.containerId)!;
    expect(hero.gap.gapMinor).toBe(5_850_000);
    expect(hero.attribution?.contributions.reduce((s, c) => s + c.contributionMinor, 0)).toBe(5_850_000);
    expect(hero.lineTermsId).toBe('LT-MRD');
    expect(hero.customerTermsId).toBe('CT-BRT');
    expect(hero.charge?.lineAmountMinor).toBe(8_750_000);
  });

  it('finds the shipment from a container id or an issue key', async () => {
    expect(ok(await h.getContainerLedger({ containerId: demo.hero.containerId })).shipment.id).toBe(demo.hero.shipmentId);
    await repo.issueLinks.upsert([{ shipmentId: demo.hero.shipmentId, issueKey: 'TDM-1', issueId: '10001', projectKey: 'TDM' }]);
    const viaIssue=ok(await h.getContainerLedger({ issueKey: 'TDM-1' }));
    expect(viaIssue.issue?.issueKey).toBe('TDM-1');
  });

  it('returns NOT_FOUND with a friendly message for unknown ids', async () => {
    for(const p of [{ containerId: 'NOPE' }, { issueKey: 'TDM-999' }, { shipmentId: 'X' }]) {
      const r=await h.getContainerLedger(p);
      expect(r.ok).toBe(false);
      if(!r.ok) {
        expect(r.error.code).toBe('NOT_FOUND');
        expect(r.error.message).toMatch(/not found|not linked/);
      }
    }
  });

  it('rejects malformed input with field errors', async () => {
    const r=await h.getContainerLedger({ containerId: '' });
    expect(r.ok).toBe(false);
    if(!r.ok) expect(r.error.code).toBe('VALIDATION');
  });

  it('compare can override terms (what-if) and skip attribution', async () => {
    const base=ok(await h.compare({ containerId: demo.hero.containerId }));
    const asStandard=ok(await h.compare({ containerId: demo.hero.containerId, customerTermsId: 'CT-STD', withAttribution: false }));
    expect(asStandard.customerTermsId).toBe('CT-STD');
    expect(asStandard.attribution).toBeUndefined();
    expect(asStandard.gap.gapMinor).toBeLessThan(base.gap.gapMinor);
    const missing=await h.compare({ containerId: demo.hero.containerId, customerTermsId: 'NOPE' });
    expect(!missing.ok && missing.error.code).toBe('NOT_FOUND');
  });
});

describe('getHeatmapInputs', () => {
  it('defaults to the hero story and returns observed dwell times', async () => {
    const r=ok(await h.getHeatmapInputs({}));
    expect([r.lineTerms.id, r.customerTerms.id, r.port.code]).toEqual(['LT-MRD', 'CT-BRT', 'INNSA']);
    expect(r.customerReason).toMatch(/Brightmart negotiated/);
    expect(r.dwell.length).toBeGreaterThanOrEqual(5);
    expect(r.options.customers).toHaveLength(4);
    expect(r.holidayCalendar?.illustrative).toBe(true);
  });
  it('resolves other combinations, including the at-actuals customer', async () => {
    const r=ok(await h.getHeatmapInputs({ customerId: 'CU-KST', lineId: 'LN-CBS', portCode: 'INMUN' }));
    expect(r.customerTerms.mode).toBe('AT_ACTUALS');
    expect(r.lineTerms.id).toBe('LT-CBS');
  });
  it('fails clearly when nothing is loaded', async () => {
    const r=await setup().h.getHeatmapInputs({});
    expect(!r.ok && r.error.message).toMatch(/Load the demo data/);
  });
});

describe('getExposure / listEarlyWarnings', () => {
  it('computes exposure for the current quarter at the demo clock', async () => {
    const r=ok(await h.getExposure({}));
    expect(r.exposure.asOf).toBe(demo.asOf);
    expect(r.exposure.totals.outstandingMinor).toBeGreaterThan(0);
    expect(r.exposure.byCustomer.map((c) => c.customerName)).toContain('Lotus Home Textiles');
  });
  it('lists early warnings enriched with shipment and customer', async () => {
    const r=ok(await h.listEarlyWarnings({ horizonDays: 3 }));
    expect(r.warnings.filter((w) => w.state==='EXPIRING').length).toBeGreaterThanOrEqual(3);
    expect(r.warnings[0]?.blNumber).toMatch(/^[A-Z]{4}-[A-Z]{3}-\d{5}$/);
    expect(r.warnings[0]?.customerName).toBeTruthy();
  });
  it('defaults the horizon and validates its range', async () => {
    expect(ok(await h.listEarlyWarnings({})).horizonDays).toBe(3);
    expect((await h.listEarlyWarnings({ horizonDays: 999 })).ok).toBe(false);
  });
});

describe('upsertTerms', () => {
  it('saves valid terms and reports created vs updated', async () => {
    const t=demo.terms.find((x) => x.id==='CT-BRT')!;
    expect(ok(await h.upsertTerms({ terms: { ...t, id: 'CT-NEW', name: 'New terms' } })).created).toBe(true);
    expect(ok(await h.upsertTerms({ terms: { ...t, id: 'CT-NEW', name: 'Renamed' } })).created).toBe(false);
    expect((await repo.terms.get('CT-NEW'))?.name).toBe('Renamed');
  });
  it('returns a clear error per field', async () => {
    const t=demo.terms.find((x) => x.id==='CT-BRT')!;
    const bad={ ...t, validFrom: '2026-13-01', rules: [{ ...t.rules[0]!, freeDays: -1 }] };
    const r=await h.upsertTerms({ terms: bad });
    expect(r.ok).toBe(false);
    if(!r.ok) {
      expect(r.error.code).toBe('VALIDATION');
      expect(Object.keys(r.error.fieldErrors ?? {})).toEqual(expect.arrayContaining(['validFrom', 'rules.0.freeDays']));
    }
  });
});

describe('disputes', () => {
  const heroCharge=`CHG-${demo.hero.containerId}`;
  it('raises a dispute on charged customer days with the amount from the receipts', async () => {
    const ledger=ok(await h.compare({ containerId: demo.hero.containerId, withAttribution: false }));
    const charged=ledger.gap.customerLedger.charges.flatMap((c) => c.days).filter((d) => d.amountMinor>0);
    const days=charged.slice(-2).map((d) => d.date);
    const expected=charged.filter((d) => days.includes(d.date)).reduce((s, d) => s + d.amountMinor, 0);
    const d=ok(await h.raiseDispute({ chargeId: heroCharge, days, reason: 'Depot refused the empty return on these days.' })).dispute;
    expect(d).toMatchObject({ status: 'OPEN', amountMinor: expected, dayDates: [...days].sort() });
    expect(d.history).toEqual([{ status: 'OPEN', at: '2026-12-15T10:00:00.000Z' }]);
    // The same days cannot be disputed twice while open.
    const dup=await h.raiseDispute({ chargeId: heroCharge, days, reason: 'Again, the same days please.' });
    expect(!dup.ok && dup.error.code).toBe('CONFLICT');
  });

  it('rejects free days and short reasons', async () => {
    const free=await h.raiseDispute({ chargeId: heroCharge, days: ['2026-10-26'], reason: 'This was a free day.' });
    expect(!free.ok && free.error.fieldErrors?.['days.0']?.[0]).toMatch(/no customer charge/);
    const short=await h.raiseDispute({ chargeId: heroCharge, days: ['2026-11-20'], reason: 'no' });
    expect(!short.ok && short.error.fieldErrors?.reason?.[0]).toMatch(/at least 5/);
  });

  it('moves through the lifecycle and refuses illegal transitions', async () => {
    const id=(await repo.disputes.list({ charge_id: heroCharge }))[0]!.id;
    expect(ok(await h.resolveDispute({ disputeId: id, status: 'UNDER_REVIEW' })).dispute.status).toBe('UNDER_REVIEW');
    const done=ok(await h.resolveDispute({ disputeId: id, status: 'REJECTED', note: 'Receipts show the depot was open; days stand.' })).dispute;
    expect(done).toMatchObject({ status: 'REJECTED', resolvedAt: '2026-12-15T10:00:00.000Z', resolutionNote: 'Receipts show the depot was open; days stand.' });
    expect(done.history?.map((x) => x.status)).toEqual(['OPEN', 'UNDER_REVIEW', 'REJECTED']);
    const again=await h.resolveDispute({ disputeId: id, status: 'ACCEPTED' });
    expect(!again.ok && again.error.code).toBe('CONFLICT');
    expect(!again.ok && again.error.message).toMatch(/rejected cannot move to accepted/);
    const missing=await h.resolveDispute({ disputeId: 'nope', status: 'ACCEPTED' });
    expect(!missing.ok && missing.error.code).toBe('NOT_FOUND');
  });
});

describe('recordPayment', () => {
  it('records a payment that exposure then reflects', async () => {
    const before=ok(await h.getExposure({}));
    const c=before.exposure.byCharge.find((x) => x.outstandingMinor>0)!;
    ok(await h.recordPayment({ chargeRef: c.chargeId, party: 'CUSTOMER', amountMinor: c.outstandingMinor, paidAt: '2026-12-14T12:00:00+05:30' }));
    const after=ok(await h.getExposure({}));
    expect(after.exposure.totals.outstandingMinor).toBe(before.exposure.totals.outstandingMinor - c.outstandingMinor);
  });
  it('validates amount and charge', async () => {
    expect((await h.recordPayment({ chargeRef: 'x', party: 'LINE', amountMinor: 0, paidAt: '2026-12-14T12:00:00Z' })).ok).toBe(false);
    const r=await h.recordPayment({ chargeRef: 'nope', party: 'LINE', amountMinor: 1, paidAt: '2026-12-14T12:00:00Z' });
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
  });
});

describe('errors, logging and self-test', () => {
  it('turns unexpected exceptions into a friendly INTERNAL error with a correlation id, and logs it', async () => {
    const { h: h2, repo: r2, logs: l2 }=setup();
    r2.shipments.get=async () => {
      throw new Error('disk on fire');
    };
    const r=await h2.getContainerLedger({ shipmentId: 'X' });
    expect(r.ok).toBe(false);
    if(!r.ok) {
      expect(r.error.code).toBe('INTERNAL');
      expect(r.error.message).not.toContain('disk on fire');
      expect(r.error.message).toContain(r.error.correlationId);
    }
    expect(l2.some((m) => m.startsWith('ERR [tidemark] getContainerLedger failed'))).toBe(true);
  });

  it('every successful call carries a correlation id and is logged', async () => {
    const r=await h.hello({ surface: 'ledger' });
    expect(r.ok && r.correlationId.length).toBe(8);
    expect(logs.some((m) => m==='[tidemark] hello ok')).toBe(true);
  });

  it('self-test runs the contract suite in an isolated namespace and never touches live data', async () => {
    const before=await repo.containers.count();
    const r=ok(await h.selfTest({}));
    expect(r).toMatchObject({ backend: 'memory', namespace: 'selftest', failed: 0 });
    expect(await repo.containers.count()).toBe(before);
  });

  it('self-test refuses to run on the live namespace or when unavailable', async () => {
    const live=createMemoryRepository('same');
    const h2=makeHandlers({ repo: live, now: () => '2026-12-15T10:00:00Z', newId: () => 'abcdefgh-1', selfTestRepo: () => live });
    const r=await h2.selfTest({});
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    const h3=makeHandlers({ repo: live, now: () => '2026-12-15T10:00:00Z', newId: () => 'abcdefgh-1' });
    expect(!(await h3.selfTest({})).ok).toBe(true);
  });
});
