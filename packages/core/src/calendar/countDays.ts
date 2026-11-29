import type { DateTime } from 'luxon';
import type { ChargeRule } from '../model/schemas';
import { inZone, weekdayOf } from './time';

export type DayStatus='FREE' | 'CHARGEABLE' | 'EXCLUDED_OFFDAY' | 'EXCLUDED_HOLIDAY';

export type DayReason=
  | 'START_DAY'
  | 'NEXT_DAY_CONVENTION'
  | 'WITHIN_FREE_TIME'
  | 'FREE_TIME_EXHAUSTED'
  | 'WEEKLY_OFF_DAY'
  | 'HOLIDAY'
  | 'EXCLUDED_DURING_FREE_TIME'
  | 'EXCLUDED_AFTER_FREE_TIME'
  | 'CHARGED_DESPITE_EXCLUSION'
  | 'PARTIAL_DAY'
  | 'RUNNING_TO_AS_OF';

export interface DayRecord {
  /** Port-local calendar date. */
  date: string;
  /** 1-based count of days that consume time (free or chargeable). null for excluded days. */
  index: number | null;
  status: DayStatus;
  /** Share of the day that counts: 1/1 for FULL_DAY; covered/length in ms for PRORATE_HOURS. */
  fraction: { num: number; den: number };
  /** The span of time this record covers (clipped to the start and end instants). */
  from: string;
  to: string;
  reasons: DayReason[];
}

export type CountingRule=Pick<
  ChargeRule,
  'freeDays' | 'dayCounting' | 'weeklyOffDays' | 'firstDayConvention' | 'partialDay' | 'exclusionsApplyAfterFreeTime'
>;

export interface CountDaysInput {
  rule: CountingRule;
  timeZone: string;
  holidays?: Iterable<string>;
  startAt: string;
  /** Omit when the clock is still running; counting stops at asOf. */
  endAt?: string;
  /** Explicit "now". Core never reads the system clock. */
  asOf: string;
  /** Safety cap on generated days. */
  maxDays?: number;
}

export interface CountDaysResult {
  days: DayRecord[];
  running: boolean;
  /** The end instant actually used (endAt, or asOf when running). */
  effectiveEndAt: string;
  /** True when the end is not after the start (nothing to count). */
  empty: boolean;
  truncated: boolean;
}

export const DEFAULT_MAX_DAYS=3660;

/**
 * Lists the days between a start and end instant in the port's local time zone, and marks each one
 * free, chargeable or excluded according to the rule's counting conventions.
 *
 * FULL_DAY: every local calendar date touched by [start, end) counts as one day. An end at exactly
 * 00:00 local does not touch that date. NEXT_DAY_COUNTS starts counting on the following date.
 *
 * PRORATE_HOURS: the clock runs in local-day steps from the start instant (or from the next local
 * midnight with NEXT_DAY_COUNTS); the last step may be partial and is charged pro rata.
 */
export function countDays(input: CountDaysInput): CountDaysResult {
  const { rule, timeZone }=input;
  const running=input.endAt===undefined;
  const effectiveEndAt=input.endAt ?? input.asOf;
  const start=inZone(input.startAt, timeZone);
  const end=inZone(effectiveEndAt, timeZone);
  const holidays=new Set(input.holidays ?? []);
  const maxDays=input.maxDays ?? DEFAULT_MAX_DAYS;
  const result: CountDaysResult={ days: [], running, effectiveEndAt, empty: false, truncated: false };

  if(end.toMillis()<=start.toMillis()) {
    result.empty=true;
    return result;
  }

  const offDays=new Set(rule.weeklyOffDays);
  let counted=0;

  const classify=(date: string, from: DateTime, to: DateTime, fraction: { num: number; den: number }, first: boolean, last: boolean) => {
    const reasons: DayReason[]=[];
    if(first) reasons.push(rule.firstDayConvention==='START_DAY_COUNTS' ? 'START_DAY' : 'NEXT_DAY_CONVENTION');
    if(fraction.num<fraction.den) reasons.push('PARTIAL_DAY');
    if(last && running) reasons.push('RUNNING_TO_AS_OF');

    const isHoliday=rule.dayCounting==='WORKING' && holidays.has(date);
    const isOffDay=rule.dayCounting==='WORKING' && offDays.has(weekdayOf(date));
    if(isHoliday) reasons.push('HOLIDAY');
    if(isOffDay) reasons.push('WEEKLY_OFF_DAY');

    let status: DayStatus;
    let index: number | null;
    const inFreeTime=counted<rule.freeDays;
    if((isHoliday || isOffDay) && (inFreeTime || rule.exclusionsApplyAfterFreeTime)) {
      status=isHoliday ? 'EXCLUDED_HOLIDAY' : 'EXCLUDED_OFFDAY';
      index=null;
      reasons.push(inFreeTime ? 'EXCLUDED_DURING_FREE_TIME' : 'EXCLUDED_AFTER_FREE_TIME');
    } else {
      counted+=1;
      index=counted;
      if(counted<=rule.freeDays) {
        status='FREE';
        reasons.push('WITHIN_FREE_TIME');
      } else {
        status='CHARGEABLE';
        reasons.push('FREE_TIME_EXHAUSTED');
        if(isHoliday || isOffDay) reasons.push('CHARGED_DESPITE_EXCLUSION');
      }
    }
    result.days.push({ date, index, status, fraction, from: from.toISO() as string, to: to.toISO() as string, reasons });
  };

  if(rule.partialDay==='FULL_DAY') {
    let day=start.startOf('day');
    if(rule.firstDayConvention==='NEXT_DAY_COUNTS') day=day.plus({ days: 1 });
    let lastDay=end.startOf('day');
    if(end.toMillis()===lastDay.toMillis()) lastDay=lastDay.minus({ days: 1 });
    let first=true;
    while(day.toMillis()<=lastDay.toMillis()) {
      if(result.days.length>=maxDays) {
        result.truncated=true;
        break;
      }
      const next=day.plus({ days: 1 });
      const from=first && day.toMillis()<start.toMillis() ? start : day;
      const to=next.toMillis()>end.toMillis() ? end : next;
      classify(day.toISODate() as string, from, to, { num: 1, den: 1 }, first, day.toMillis()===lastDay.toMillis());
      first=false;
      day=next;
    }
    if(result.days.length===0) result.empty=true;
    return result;
  }

  // PRORATE_HOURS
  let clock=rule.firstDayConvention==='NEXT_DAY_COUNTS' ? start.startOf('day').plus({ days: 1 }) : start;
  let first=true;
  while(clock.toMillis()<end.toMillis()) {
    if(result.days.length>=maxDays) {
      result.truncated=true;
      break;
    }
    const next=clock.plus({ days: 1 });
    const to=next.toMillis()>end.toMillis() ? end : next;
    const fraction={ num: to.toMillis() - clock.toMillis(), den: next.toMillis() - clock.toMillis() };
    classify(clock.toISODate() as string, clock, to, fraction, first, to.toMillis()===end.toMillis());
    first=false;
    clock=next;
  }
  if(result.days.length===0) result.empty=true;
  return result;
}
