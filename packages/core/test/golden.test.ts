import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  calculate,
  ContainerSchema,
  DEFAULT_SCOPE_EVENTS,
  PortSchema,
  TermsSchema,
  type ChargeScope,
  type ContainerEvent,
  type HolidayCalendar,
  type Receipt,
} from '../src/index';

// Loader for test/golden/*.json. Defaults are documented in test/golden/README.md.

interface GoldenCase {
  id: string;
  title: string;
  arithmetic: string[];
  rules: Array<Record<string, unknown> & { scope: ChargeScope }>;
  events: Array<{ kind: ContainerEvent['kind']; at: string; containerId?: string }>;
  containerType?: string;
  port?: 'INNSA' | 'USNYC';
  holidays?: Array<{ date: string; name: string }>;
  validFrom?: string;
  mode?: 'NEGOTIATED' | 'AT_ACTUALS';
  clauseRefs?: Record<string, string>;
  asOf?: string;
  expect: {
    confidence: 'COMPLETE' | 'PARTIAL';
    warnings: string[];
    charges: Array<{ scope: ChargeScope; status: string; pattern: string; totalMinor: number; amounts?: number[] }>;
    explanations?: Record<string, string>;
  };
}

const PORTS={
  INNSA: PortSchema.parse({ code: 'INNSA', name: 'Nhava Sheva (JNPT)', timeZone: 'Asia/Kolkata' }),
  USNYC: PortSchema.parse({ code: 'USNYC', name: 'New York', timeZone: 'America/New_York' }),
};
const CONTAINER_ID='CSQU3054383';
const LETTER: Record<Receipt['status'], string>={ FREE: 'F', CHARGEABLE: 'C', EXCLUDED_OFFDAY: 'X', EXCLUDED_HOLIDAY: 'H', UNPRICED: 'U' };

const dir=join(__dirname, 'golden');
const cases: GoldenCase[]=readdirSync(dir)
  .filter((f) => /^G\d+\.json$/.test(f))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as GoldenCase);

function build(c: GoldenCase) {
  const terms=TermsSchema.parse({
    id: 'T',
    name: 'Golden Line tariff',
    party: 'LINE',
    kind: 'PORT_TARIFF',
    validFrom: c.validFrom ?? '2026-01-01',
    mode: c.mode ?? 'NEGOTIATED',
    billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' },
    rules: c.rules.map((r) => ({ ...DEFAULT_SCOPE_EVENTS[r.scope], currency: 'INR', ...r })),
    ...(c.clauseRefs ? { clauseRefs: c.clauseRefs } : {}),
  });
  const container=ContainerSchema.parse({ id: CONTAINER_ID, type: c.containerType ?? '40HC', shipmentId: 'S1' });
  const events: ContainerEvent[]=c.events.map((e, i) => ({ id: `e${i + 1}`, containerId: e.containerId ?? CONTAINER_ID, kind: e.kind, at: e.at, source: 'manual' }));
  const holidayCalendar: HolidayCalendar | undefined=c.holidays
    ? { id: 'H', dates: c.holidays.map((h) => h.date), names: Object.fromEntries(c.holidays.map((h) => [h.date, h.name])), illustrative: true }
    : undefined;
  return {
    container,
    events,
    terms,
    port: PORTS[c.port ?? 'INNSA'],
    asOf: c.asOf ?? '2027-12-31T00:00:00+05:30',
    ...(holidayCalendar ? { holidayCalendar } : {}),
  };
}

describe('golden cases', () => {
  it('has at least 25 cases', () => expect(cases.length).toBeGreaterThanOrEqual(25));

  it.each(cases.map((c) => [`${c.id} ${c.title}`, c] as const))('%s', (_name, c) => {
    const ledger=calculate(build(c));
    const got={
      confidence: ledger.confidence,
      warnings: [...new Set(ledger.warnings.map((w) => w.code))].sort(),
      charges: ledger.charges.map((ch, i) => {
        const exp=c.expect.charges[i];
        return {
          scope: ch.scope,
          status: ch.status,
          pattern: ch.days.map((d) => LETTER[d.status]).join(''),
          totalMinor: ch.totalMinor,
          ...(exp?.amounts ? { amounts: ch.days.map((d) => d.amountMinor) } : {}),
        };
      }),
    };
    expect(got).toEqual({ confidence: c.expect.confidence, warnings: c.expect.warnings, charges: c.expect.charges });
    expect(ledger.totalMinor).toBe(c.expect.charges.reduce((s, ch) => s + ch.totalMinor, 0));

    for(const ch of ledger.charges) {
      for(const d of ch.days) {
        expect(d.explanation.length).toBeGreaterThan(20);
        if(d.status==='CHARGEABLE') {
          expect(d.rateMinor).toBeTypeOf('number');
          expect(d.tierIndex).toBeTypeOf('number');
        }
      }
    }
    for(const [idx, text] of Object.entries(c.expect.explanations ?? {})) {
      expect(ledger.charges[0]?.days[Number(idx)]?.explanation).toBe(text);
    }
  });
});
