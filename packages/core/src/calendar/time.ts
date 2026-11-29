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

/**
 * The instant (ISO with the zone's offset) of a wall-clock date and time in a zone, e.g. what a
 * terminal's gate log says. A time that does not exist (spring-forward gap) moves forward, as Luxon does.
 */
export function instantFromLocal(date: string, time: string, zone: string): string {
  if(!isValidZone(zone)) throw new RangeError(`Unknown IANA time zone: ${zone}`);
  const d=DateTime.fromISO(`${date}T${time}`, { zone });
  if(!d.isValid) throw new RangeError(`Invalid local date/time: ${date} ${time}`);
  return d.toISO({ suppressMilliseconds: true }) as string;
}

/** The wall-clock date and time (HH:mm) of an instant in a zone, for editing. */
export function localDateTime(iso: string, zone: string): { date: string; time: string } {
  const d=inZone(iso, zone);
  return { date: d.toISODate() as string, time: d.toFormat('HH:mm') };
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

// ---------- integer day numbers (fast paths) ----------

/** Days since 1970-01-01 for a YYYY-MM-DD date (proleptic Gregorian; Hinnant's algorithm). */
export function epochDayOf(date: string): number {
  let y=Number(date.slice(0, 4));
  const m=Number(date.slice(5, 7));
  const d=Number(date.slice(8, 10));
  y-=m<=2 ? 1 : 0;
  const era=Math.floor(y / 400);
  const yoe=y - era * 400;
  const doy=Math.floor((153 * (m + (m>2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe=yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Inverse of epochDayOf. */
export function dateOfEpochDay(n: number): string {
  const z=n + 719468;
  const era=Math.floor(z / 146097);
  const doe=z - era * 146097;
  const yoe=Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy=doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp=Math.floor((5 * doy + 2) / 153);
  const d=doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m=mp + (mp<10 ? 3 : -9);
  const y=yoe + era * 400 + (m<=2 ? 1 : 0);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 0=Sunday … 6=Saturday for an epoch day. */
export function weekdayOfEpochDay(n: number): number {
  return (((n + 4) % 7) + 7) % 7;
}
