import { DateTime, IANAZone } from 'luxon';

// All date logic goes through Luxon with explicit zones. Nothing here reads the system clock.

export function isValidZone(zone: string): boolean {
  return IANAZone.isValidZone(zone);
}

/** Parses an ISO instant (must carry Z or an offset). Returns null when invalid. */
export function tryParseInstant(iso: string): DateTime | null {
  if(!/(Z|[+-]\d{2}:\d{2})$/.test(iso)) return null;
  const d=DateTime.fromISO(iso, { setZone: true });
  return d.isValid ? d : null;
}

export function parseInstant(iso: string): DateTime {
  const d=tryParseInstant(iso);
  if(!d) throw new RangeError(`Invalid ISO instant (an explicit offset is required): ${iso}`);
  return d;
}

export function inZone(iso: string, zone: string): DateTime {
  if(!isValidZone(zone)) throw new RangeError(`Unknown IANA time zone: ${zone}`);
  return parseInstant(iso).setZone(zone);
}

/** The calendar date (YYYY-MM-DD) of an instant in the given zone. */
export function localDate(iso: string, zone: string): string {
  return inZone(iso, zone).toISODate() as string;
}

/** Adds whole calendar days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return DateTime.fromISO(date, { zone: 'UTC' }).plus({ days }).toISODate() as string;
}

/** 0=Sunday … 6=Saturday (JS convention, matching ChargeRule.weeklyOffDays). */
export function weekdayOf(date: string): number {
  return DateTime.fromISO(date, { zone: 'UTC' }).weekday % 7;
}

export const WEEKDAY_NAMES=['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS=['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "Sun 6 Dec 2026" — deterministic, locale-free. */
export function formatDate(date: string): string {
  const d=DateTime.fromISO(date, { zone: 'UTC' });
  return `${WEEKDAY_NAMES[d.weekday % 7]?.slice(0, 3)} ${d.day} ${MONTHS[d.month - 1]} ${d.year}`;
}

/** Whole days from date a to date b (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round(DateTime.fromISO(b, { zone: 'UTC' }).diff(DateTime.fromISO(a, { zone: 'UTC' }), 'days').days);
}
