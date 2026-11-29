import { formatDate, WEEKDAY_NAMES, weekdayOf } from '../calendar/time';
import { formatMoney } from '../model/money';
import type { ChargeScope } from '../model/schemas';
import type { DayReason } from '../calendar/countDays';
import type { ReceiptStatus } from './types';

const SCOPE_LABEL: Readonly<Record<ChargeScope, string>>={
  DEMURRAGE: 'demurrage',
  DETENTION: 'detention',
  COMBINED: 'combined D&D',
};

export function scopeLabel(scope: ChargeScope): string {
  return SCOPE_LABEL[scope];
}

export interface ExplainInput {
  scope: ChargeScope;
  status: ReceiptStatus;
  date: string;
  dayIndex: number | null;
  freeDays: number;
  termsName: string;
  clauseRef?: string;
  currency: string;
  containerType: string;
  tierNumbering: 'ABSOLUTE' | 'AFTER_FREE_TIME';
  tierIndex?: number;
  tierFromDay?: number;
  tierToDay?: number | null;
  rateMinor?: number;
  fraction: { num: number; den: number };
  amountMinor: number;
  reasons: readonly DayReason[];
  holidayName?: string;
}

function duration(ms: number): string {
  const totalMin=Math.round(ms / 60000);
  const h=Math.floor(totalMin / 60);
  const m=totalMin % 60;
  return m===0 ? `${h}h` : `${h}h ${m}m`;
}

function under(i: ExplainInput): string {
  return i.clauseRef ? `under ${i.termsName} ${i.clauseRef}` : `under ${i.termsName}`;
}

function tierText(i: ExplainInput): string {
  const range=i.tierToDay===null || i.tierToDay===undefined ? `${i.tierFromDay}+` : i.tierFromDay===i.tierToDay ? `${i.tierFromDay}` : `${i.tierFromDay}–${i.tierToDay}`;
  const unit=i.tierNumbering==='AFTER_FREE_TIME' ? 'chargeable days' : i.tierFromDay===i.tierToDay ? 'day' : 'days';
  return `tier ${i.tierIndex} (${unit} ${range})`;
}

function exclusionName(i: ExplainInput): string {
  if(i.reasons.includes('HOLIDAY')) return i.holidayName ? `holiday (${i.holidayName})` : 'holiday';
  return `weekly off-day (${WEEKDAY_NAMES[weekdayOf(i.date)]})`;
}

/** A short human sentence built only from the receipt's structured fields. */
export function explain(i: ExplainInput): string {
  const scope=scopeLabel(i.scope);
  const when=formatDate(i.date);
  switch(i.status) {
    case 'FREE':
      return `Day ${i.dayIndex} of ${scope} (${when}): free — day ${i.dayIndex} of ${i.freeDays} free days ${under(i)}.`;
    case 'EXCLUDED_OFFDAY':
    case 'EXCLUDED_HOLIDAY': {
      const phase=i.reasons.includes('EXCLUDED_AFTER_FREE_TIME') ? 'excluded even after free time' : 'not counted during free time';
      return `${when} is not counted for ${scope}: ${exclusionName(i)}, ${phase} ${under(i)}.`;
    }
    case 'UNPRICED':
      return `Day ${i.dayIndex} of ${scope} (${when}) is chargeable, but ${i.termsName} has no rate for this day for ${i.containerType} containers; charged ${formatMoney(0, i.currency)} pending a tariff.`;
    case 'CHARGEABLE': {
      let s=`Day ${i.dayIndex} of ${scope} (${when}): ${tierText(i)} at ${formatMoney(i.rateMinor ?? 0, i.currency)}/day ${under(i)}.`;
      if(i.fraction.num<i.fraction.den) {
        const pct=Math.round((i.fraction.num * 100) / i.fraction.den);
        s+=` Part day: ${duration(i.fraction.num)} of ${duration(i.fraction.den)} (${pct}%), charged ${formatMoney(i.amountMinor, i.currency)}.`;
      }
      if(i.reasons.includes('CHARGED_DESPITE_EXCLUSION')) {
        s+=` This ${exclusionName(i)} is charged because free time has ended.`;
      }
      return s;
    }
  }
}
