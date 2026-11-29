// Performance budget for the heatmap. Runs in its own vitest project ("perf", groupOrder 1), after all
// other tests have finished, so other suites competing for the CPU cannot distort the timing (D36).
import { describe, expect, it } from 'vitest';
import { heatmap, KNOWN_CONTAINER_TYPES, TermsSchema, type ChargeRuleInput, type Port, type Terms } from '../src/index';

const PORT: Port={ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' };
const HOLIDAYS={ id: 'H', dates: ['2026-12-25'], names: { '2026-12-25': 'Christmas' } };
const tiers=(free: number, a: number, b: number) => ({
  '40HC': [
    ...(free>0 ? [{ fromDay: 1, toDay: free, ratePerDayMinor: 0 }] : []),
    { fromDay: free + 1, toDay: free + 5, ratePerDayMinor: a },
    { fromDay: free + 6, toDay: null, ratePerDayMinor: b },
  ],
});
const dem=(free: number, a: number, b: number, extra: Partial<ChargeRuleInput>={}): ChargeRuleInput=>({ scope: 'DEMURRAGE', startEvent: 'DISCHARGED', endEvent: 'GATE_OUT_FULL', freeDays: free, currency: 'INR', tiersByContainerType: tiers(free, a, b), ...extra });
const det=(free: number, a: number, b: number, extra: Partial<ChargeRuleInput>={}): ChargeRuleInput=>({ scope: 'DETENTION', startEvent: 'GATE_OUT_FULL', endEvent: 'GATE_IN_EMPTY', freeDays: free, currency: 'INR', tiersByContainerType: tiers(free, a, b), ...extra });
const mk=(party: 'LINE' | 'CUSTOMER', rules: ChargeRuleInput[]): Terms=>
  TermsSchema.parse({ id: party==='LINE' ? 'L' : 'C', name: party==='LINE' ? 'Line terms' : 'Customer terms', party, kind: 'DEFAULT', validFrom: '2020-01-01', rules, billing: { creditDays: 30, invoiceTrigger: 'ON_EMPTY_RETURN' } });

const LINE=mk('LINE', [dem(4, 650000, 900000), det(7, 250000, 400000)]);
const CUST=mk('CUSTOMER', [dem(7, 500000, 700000, { dayCounting: 'WORKING' }), det(10, 200000, 300000, { dayCounting: 'WORKING' })]);
const BASE={ dischargeAt: '2026-12-07T09:30:00+05:30', containerType: '40HC', port: PORT, holidayCalendar: HOLIDAYS };

describe('heatmap performance', () => {
  it('benchmark: 31×31 for all six container types well within budget', () => {
    heatmap(LINE, CUST, BASE); // warm up the JIT
    const BASELINE_MS=150;
    const t0=performance.now();
    for(const type of KNOWN_CONTAINER_TYPES) heatmap(LINE, CUST, { ...BASE, containerType: type });
    const ms=performance.now() - t0;
    console.log(`[bench] heatmap 6×961 cells: ${ms.toFixed(1)} ms (baseline ${BASELINE_MS} ms, fail above ${3 * BASELINE_MS} ms)`);
    expect(ms).toBeLessThan(3 * BASELINE_MS);
  });
});
