import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ChargeRuleSchema,
  ContainerEventSchema,
  ContainerSchema,
  formatMoney,
  iso6346CheckDigit,
  isValidIso6346,
  makeIso6346,
  mulDivRound,
  PortSchema,
  TermsSchema,
  TierListSchema,
  assertMinor,
  currencyExponent,
} from '../src/index';

describe('ISO 6346 check digit', () => {
  // CSQU3054383 is the standard's published example. The other two were derived by hand:
  // MSKU907032: M24 S30 K21 U32 9 0 7 0 3 2 → 24+60+84+256+144+0+448+0+768+1024=2808; 2808 mod 11=3
  // TGHU760430: T31 G17 H18 U32 7 6 0 4 3 0 → 31+34+72+256+112+192+0+512+768+0=1977; 1977 mod 11=8
  it.each(['CSQU3054383', 'MSKU9070323', 'TGHU7604308'])('accepts %s', (id) => {
    expect(isValidIso6346(id)).toBe(true);
  });

  it('computes CSQU305438 → 3 by hand', () => {
    // C=13 S=30 Q=28 U=32 3 0 5 4 3 8, weights 1,2,4,…,512
    // 13 + 60 + 112 + 256 + 48 + 0 + 320 + 512 + 768 + 4096 = 6185; 6185 mod 11 = 3
    expect(iso6346CheckDigit('CSQU305438')).toBe(3);
  });

  it.each(['CSQU3054384', 'CSQU305438', 'CSQX3054383', 'csqu3054383', 'CSQU30543831', '1SQU3054383'])('rejects %s', (id) => {
    expect(isValidIso6346(id)).toBe(false);
  });

  it('returns null for malformed bodies', () => expect(iso6346CheckDigit('ABC')).toBeNull());

  it('every generated number is valid and any other check digit is not', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Z]{3}$/), fc.constantFrom('U', 'J', 'Z'), fc.integer({ min: 0, max: 999999 }), fc.integer({ min: 1, max: 9 }), (owner, cat, serial, bump) => {
        const id=makeIso6346(owner, cat as 'U' | 'J' | 'Z', serial);
        expect(isValidIso6346(id)).toBe(true);
        const wrong=`${id.slice(0, 10)}${(Number(id[10]) + bump) % 10}`;
        expect(isValidIso6346(wrong)).toBe(false);
      }),
    );
  });

  it('makeIso6346 rejects bad parts', () => expect(() => makeIso6346('AB', 'U', 1)).toThrow(RangeError));
});

describe('money', () => {
  it('formats INR with Indian grouping and drops .00', () => {
    expect(formatMoney(650000, 'INR')).toBe('₹6,500');
    expect(formatMoney(1234567890, 'INR')).toBe('₹1,23,45,678.90');
    expect(formatMoney(5, 'INR')).toBe('₹0.05');
    expect(formatMoney(-650000, 'INR')).toBe('−₹6,500');
  });
  it('formats other currencies with thousands grouping', () => {
    expect(formatMoney(123456789, 'USD')).toBe('$1,234,567.89');
    expect(formatMoney(1500, 'JPY')).toBe('¥1,500');
    expect(formatMoney(1234, 'KWD')).toBe('KWD 1.234');
    expect(formatMoney(100, 'AED')).toBe('AED 1');
  });
  it('knows currency exponents', () => {
    expect(currencyExponent('INR')).toBe(2);
    expect(currencyExponent('JPY')).toBe(0);
  });
  it('mulDivRound rounds half away from zero, exactly', () => {
    expect(mulDivRound(240000, 6, 24)).toBe(60000);
    expect(mulDivRound(1, 1, 2)).toBe(1);
    expect(mulDivRound(1, 1, 3)).toBe(0);
    expect(mulDivRound(-1, 1, 2)).toBe(-1);
    expect(mulDivRound(9_000_000_000_000, 1000, 1000)).toBe(9_000_000_000_000);
    expect(() => mulDivRound(1, 1, 0)).toThrow(RangeError);
    expect(() => mulDivRound(0.5, 1, 1)).toThrow(RangeError);
  });
  it('assertMinor rejects floats', () => {
    expect(() => assertMinor(1.5)).toThrow(/minor units/);
    expect(assertMinor(7)).toBe(7);
  });
});

const tier=(fromDay: number, toDay: number | null, ratePerDayMinor=0) => ({ fromDay, toDay, ratePerDayMinor });
const rule=(over: Record<string, unknown>={}) => ({
  scope: 'DEMURRAGE',
  startEvent: 'DISCHARGED',
  endEvent: 'GATE_OUT_FULL',
  freeDays: 3,
  currency: 'INR',
  tiersByContainerType: { '40HC': [tier(1, 3), tier(4, null, 100)] },
  ...over,
});
const terms=(over: Record<string, unknown>={}) => ({
  id: 'T',
  name: 'Terms',
  party: 'LINE',
  counterpartyId: 'L1',
  validFrom: '2026-01-01',
  rules: [rule()],
  billing: { creditDays: 0, invoiceTrigger: 'ON_EMPTY_RETURN' },
  ...over,
});

describe('schemas', () => {
  it('fills rule defaults', () => {
    const r=ChargeRuleSchema.parse(rule());
    expect(r).toMatchObject({ dayCounting: 'CALENDAR', weeklyOffDays: [0], firstDayConvention: 'START_DAY_COUNTS', partialDay: 'FULL_DAY', tierNumbering: 'ABSOLUTE', exclusionsApplyAfterFreeTime: false });
  });

  it.each([
    ['gap between tiers', [tier(1, 3), tier(5, null)]],
    ['open tier before the last', [tier(1, null), tier(2, null)]],
    ['last tier closed', [tier(1, 3), tier(4, 6)]],
    ['toDay before fromDay', [tier(3, 1), tier(2, null)]],
    ['empty', []],
    ['overlapping tiers', [tier(1, 5), tier(3, null)]],
    ['unsorted tiers', [tier(4, null), tier(1, 3)]],
  ])('rejects tiers: %s', (_n, tiers) => {
    expect(TierListSchema.safeParse(tiers).success).toBe(false);
  });

  it('explains tier problems in words a user can act on', () => {
    const msg=(tiers: unknown) => {
      const r=TierListSchema.safeParse(tiers);
      return r.success ? '' : r.error.issues.map((i) => i.message).join(' | ');
    };
    expect(msg([tier(1, 3), tier(5, null)])).toMatch(/Tiers must be contiguous: expected fromDay 4/);
    expect(msg([tier(1, 5), tier(3, null)])).toMatch(/Tiers must be contiguous: expected fromDay 6/);
    expect(msg([tier(4, null), tier(1, 3)])).toMatch(/Only the last tier may be open-ended/);
    expect(msg([tier(1, 3), tier(4, 6)])).toMatch(/The last tier must be open-ended/);
    expect(msg([])).toMatch(/At least one tier/);
  });

  it('rejects negative and fractional rates', () => {
    expect(TierListSchema.safeParse([tier(1, null, -1)]).success).toBe(false);
    expect(TierListSchema.safeParse([tier(1, null, 1.5)]).success).toBe(false);
  });

  it('requires the first tier to cover the first chargeable day', () => {
    const res=ChargeRuleSchema.safeParse(rule({ freeDays: 2, tiersByContainerType: { '40HC': [tier(5, null, 1)] } }));
    expect(res.success).toBe(false);
    if(!res.success) expect(res.error.issues[0]?.message).toMatch(/start by day 3/);
  });

  it('requires AFTER_FREE_TIME tiers to start at 1', () => {
    expect(ChargeRuleSchema.safeParse(rule({ tierNumbering: 'AFTER_FREE_TIME', tiersByContainerType: { '40HC': [tier(2, null, 1)] } })).success).toBe(false);
  });

  it('rejects identical start and end events', () => {
    expect(ChargeRuleSchema.safeParse(rule({ endEvent: 'DISCHARGED' })).success).toBe(false);
  });

  it.each([
    ['no rules when negotiated', { rules: [] }],
    ['duplicate scopes', { rules: [rule(), rule()] }],
    ['combined mixed with split', { rules: [rule(), rule({ scope: 'COMBINED', endEvent: 'GATE_IN_EMPTY' })] }],
    ['mixed currencies', { rules: [rule(), rule({ scope: 'DETENTION', startEvent: 'GATE_OUT_FULL', endEvent: 'GATE_IN_EMPTY', currency: 'USD' })] }],
    ['validTo before validFrom', { validTo: '2025-01-01' }],
    ['contract without counterparty', { counterpartyId: undefined }],
    ['bad date', { validFrom: '2026-02-30' }],
  ])('rejects terms: %s', (_n, over) => {
    expect(TermsSchema.safeParse(terms(over)).success).toBe(false);
  });

  it('accepts at-actuals terms without rules', () => {
    expect(TermsSchema.safeParse(terms({ mode: 'AT_ACTUALS', rules: [] })).success).toBe(true);
  });

  it('validates ports, containers and events', () => {
    expect(PortSchema.safeParse({ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Asia/Kolkata' }).success).toBe(true);
    expect(PortSchema.safeParse({ code: 'INNSA', name: 'Nhava Sheva', timeZone: 'Mars/Olympus' }).success).toBe(false);
    expect(ContainerSchema.safeParse({ id: 'CSQU3054383', type: '40HC', shipmentId: 's' }).success).toBe(true);
    expect(ContainerSchema.safeParse({ id: 'CSQU3054384', type: '40HC', shipmentId: 's' }).success).toBe(false);
    const ev={ id: 'e', containerId: 'c', kind: 'DISCHARGED', source: 'manual' };
    expect(ContainerEventSchema.safeParse({ ...ev, at: '2026-12-01T10:00:00+05:30' }).success).toBe(true);
    expect(ContainerEventSchema.safeParse({ ...ev, at: '2026-12-01T10:00:00' }).success).toBe(false);
    expect(ContainerEventSchema.safeParse({ ...ev, at: '2026-13-01T10:00:00Z' }).success).toBe(false);
  });
});
