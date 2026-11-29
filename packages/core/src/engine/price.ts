import type { DayRecord } from '../calendar/countDays';
import { mulDivRound } from '../model/money';
import type { ChargeRule, TariffTier } from '../model/schemas';
import type { ReceiptStatus } from './types';

export function findTier(tiers: readonly TariffTier[], tierDay: number): { tier: TariffTier; index: number } | undefined {
  for(let i=0; i<tiers.length; i++) {
    const t=tiers[i] as TariffTier;
    if(tierDay>=t.fromDay && (t.toDay===null || tierDay<=t.toDay)) return { tier: t, index: i + 1 };
  }
  return undefined;
}

export interface PricedDay {
  status: ReceiptStatus;
  tierIndex?: number;
  tierFromDay?: number;
  tierToDay?: number | null;
  rateMinor?: number;
  /** Full-day amount (before pro-rating). 0 when not chargeable. */
  fullDayMinor: number;
  amountMinor: number;
  /** Set when a chargeable day has no tier (unvalidated or incomplete tariff). */
  missingTierDay?: number;
}

/** Prices one counted day. Shared by the engine and the fast heatmap path so they cannot drift apart. */
export function priceDay(rule: Pick<ChargeRule, 'tierNumbering' | 'freeDays'>, tiers: readonly TariffTier[] | undefined, d: Pick<DayRecord, 'status' | 'index' | 'fraction'>): PricedDay {
  if(d.status!=='CHARGEABLE') return { status: d.status, fullDayMinor: 0, amountMinor: 0 };
  const tierDay=rule.tierNumbering==='ABSOLUTE' ? (d.index as number) : (d.index as number) - rule.freeDays;
  const hit=tiers ? findTier(tiers, tierDay) : undefined;
  if(!hit) return { status: 'UNPRICED', fullDayMinor: 0, amountMinor: 0, ...(tiers ? { missingTierDay: tierDay } : {}) };
  const rate=hit.tier.ratePerDayMinor;
  const amount=d.fraction.num===d.fraction.den ? rate : mulDivRound(rate, d.fraction.num, d.fraction.den);
  return { status: 'CHARGEABLE', tierIndex: hit.index, tierFromDay: hit.tier.fromDay, tierToDay: hit.tier.toDay, rateMinor: rate, fullDayMinor: rate, amountMinor: amount };
}
