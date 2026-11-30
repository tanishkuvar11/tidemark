// Naive reference implementation of the D&D calculation, used only for differential testing.
// Deliberately simple and independent: it walks local calendar dates one at a time, converts time
// zones with Intl (not Luxon), and imports nothing from src/engine or src/calendar (enforced by a test).
// Types come from src/model only.
import type { ChargeRule, ContainerEvent, Terms } from '../../src/model/schemas';

export type OracleStatus='FREE' | 'CHARGEABLE' | 'EXCLUDED_OFFDAY' | 'EXCLUDED_HOLIDAY' | 'UNPRICED';

export interface OracleDay {
  date: string;
  status: OracleStatus;
  index: number | null;
  tierIndex?: number;
  rate?: number;
  amount: number;
}

export interface OracleCharge {
  scope: ChargeRule['scope'];
  status: 'NOT_STARTED' | 'RUNNING' | 'CLOSED';
  days: OracleDay[];
  total: number;
}

export interface OracleInput {
  containerId: string;
  containerType: string;
  events: readonly ContainerEvent[];
  terms: Terms;
  timeZone: string;
  holidays: readonly string[];
  asOf: string;
}

// ---------- time, with Intl only ----------

const formatters=new Map<string, Intl.DateTimeFormat>();

function wallClock(ms: number, zone: string): { y: number; m: number; d: number; h: number; mi: number; s: number; milli: number } {
  let f=formatters.get(zone);
  if(!f) {
    f=new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(zone, f);
  }
  const p: Record<string, number>={};
  for(const part of f.formatToParts(new Date(ms))) if(part.type!=='literal') p[part.type]=Number(part.value);
  const milli=((ms % 1000) + 1000) % 1000;
  return { y: p.year as number, m: p.month as number, d: p.day as number, h: p.hour as number, mi: p.minute as number, s: p.second as number, milli };
}

function pad(n: number, w=2): string {
  return String(n).padStart(w, '0');
}

function dateString(y: number, m: number, d: number): string {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

function localDateOf(ms: number, zone: string): string {
  const w=wallClock(ms, zone);
  return dateString(w.y, w.m, w.d);
}

/** Offset of the zone at an instant, in ms (local wall time minus UTC). */
function offsetAt(ms: number, zone: string): number {
  const w=wallClock(ms, zone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s, w.milli) - ms;
}

/**
 * The instant of a wall-clock time in a zone. When the time occurs twice (DST fall-back), the earlier
 * instant; when it does not exist (spring-forward gap), the time moved forward by the gap.
 */
function instantOf(date: string, h: number, mi: number, s: number, milli: number, zone: string): number {
  const [y, m, d]=date.split('-').map(Number) as [number, number, number];
  const guess=Date.UTC(y, m - 1, d, h, mi, s, milli);
  const offsets=[...new Set([offsetAt(guess - 86_400_000, zone), offsetAt(guess, zone), offsetAt(guess + 86_400_000, zone)])];
  const valid=offsets.map((o) => guess - o).filter((t) => {
    const w=wallClock(t, zone);
    return w.y===y && w.m===m && w.d===d && w.h===h && w.mi===mi && w.s===s && w.milli===milli;
  });
  if(valid.length) return Math.min(...valid);
  return guess - Math.min(...offsets);
}

function nextDate(date: string): string {
  const [y, m, d]=date.split('-').map(Number) as [number, number, number];
  const t=new Date(Date.UTC(y, m - 1, d + 1));
  return dateString(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function previousDate(date: string): string {
  const [y, m, d]=date.split('-').map(Number) as [number, number, number];
  const t=new Date(Date.UTC(y, m - 1, d - 1));
  return dateString(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function weekdayOfDate(date: string): number {
  const [y, m, d]=date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function parseMs(iso: string): number | null {
  if(!/(Z|[+-]\d\d:\d\d)$/.test(iso)) return null;
  const ms=Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

// ---------- the calculation ----------

function roundHalfUp(rate: number, num: number, den: number): number {
  const n=BigInt(rate) * BigInt(num) * 2n + BigInt(den);
  return Number(n / (2n * BigInt(den)));
}

/** Walks the days of one charge. Returns [date, fraction] pairs in order. */
function daysOf(rule: ChargeRule, startMs: number, endMs: number, zone: string): { date: string; num: number; den: number }[] {
  const out: { date: string; num: number; den: number }[]=[];
  if(endMs<=startMs) return out;
  if(rule.partialDay==='FULL_DAY') {
    let date=localDateOf(startMs, zone);
    if(rule.firstDayConvention==='NEXT_DAY_COUNTS') date=nextDate(date);
    let last=localDateOf(endMs, zone);
    const e=wallClock(endMs, zone);
    if(e.h===0 && e.mi===0 && e.s===0 && e.milli===0) last=previousDate(last);
    while(date<=last) {
      out.push({ date, num: 1, den: 1 });
      date=nextDate(date);
    }
    return out;
  }
  // PRORATE_HOURS: one step per local day, keeping the wall-clock time; the last step may be partial.
  let clock=rule.firstDayConvention==='NEXT_DAY_COUNTS' ? instantOf(nextDate(localDateOf(startMs, zone)), 0, 0, 0, 0, zone) : startMs;
  while(clock<endMs) {
    const w=wallClock(clock, zone);
    const date=dateString(w.y, w.m, w.d);
    const next=instantOf(nextDate(date), w.h, w.mi, w.s, w.milli, zone);
    const to=Math.min(next, endMs);
    out.push({ date, num: to - clock, den: next - clock });
    clock=next;
  }
  return out;
}

function chargeOf(input: OracleInput, rule: ChargeRule, events: { e: ContainerEvent; ms: number }[]): OracleCharge {
  const charge: OracleCharge={ scope: rule.scope, status: 'NOT_STARTED', days: [], total: 0 };
  const start=events.find((x) => x.e.kind===rule.startEvent);
  const end=events.find((x) => x.e.kind===rule.endEvent);
  if(!start) return charge;
  let endMs: number;
  if(end) {
    charge.status='CLOSED';
    endMs=end.ms<start.ms ? start.ms : end.ms;
  } else {
    charge.status='RUNNING';
    endMs=parseMs(input.asOf) as number;
  }
  const holidays=new Set(input.holidays);
  const off=new Set(rule.weeklyOffDays);
  const working=rule.dayCounting==='WORKING';
  const tiers=rule.tiersByContainerType[input.containerType];
  let counted=0;
  for(const { date, num, den } of daysOf(rule, start.ms, endMs, input.timeZone)) {
    const holiday=working && holidays.has(date);
    const offDay=working && off.has(weekdayOfDate(date));
    if((holiday || offDay) && (counted<rule.freeDays || rule.exclusionsApplyAfterFreeTime)) {
      charge.days.push({ date, status: holiday ? 'EXCLUDED_HOLIDAY' : 'EXCLUDED_OFFDAY', index: null, amount: 0 });
      continue;
    }
    counted++;
    if(counted<=rule.freeDays) {
      charge.days.push({ date, status: 'FREE', index: counted, amount: 0 });
      continue;
    }
    const tierDay=rule.tierNumbering==='ABSOLUTE' ? counted : counted - rule.freeDays;
    let hit: { i: number; rate: number } | undefined;
    for(let i=0; tiers && i<tiers.length; i++) {
      const t=tiers[i]!;
      if(tierDay>=t.fromDay && (t.toDay===null || tierDay<=t.toDay)) {
        hit={ i: i + 1, rate: t.ratePerDayMinor };
        break;
      }
    }
    if(!hit) {
      charge.days.push({ date, status: 'UNPRICED', index: counted, amount: 0 });
      continue;
    }
    const amount=num===den ? hit.rate : roundHalfUp(hit.rate, num, den);
    charge.days.push({ date, status: 'CHARGEABLE', index: counted, tierIndex: hit.i, rate: hit.rate, amount });
    charge.total+=amount;
  }
  return charge;
}

/** Every charge of the terms for one container, computed the slow, obvious way. */
export function oracle(input: OracleInput): { charges: OracleCharge[]; total: number } {
  const asOfMs=parseMs(input.asOf);
  if(asOfMs===null) return { charges: [], total: 0 };
  const events=input.events
    .filter((e) => e.containerId===input.containerId)
    .map((e) => ({ e, ms: parseMs(e.at) }))
    .filter((x): x is { e: ContainerEvent; ms: number } => x.ms!==null && x.ms<=asOfMs)
    .sort((a, b) => a.ms - b.ms || (a.e.id<b.e.id ? -1 : a.e.id>b.e.id ? 1 : 0));
  if(input.terms.mode==='AT_ACTUALS') return { charges: [], total: 0 };
  const charges=input.terms.rules.map((r) => chargeOf(input, r, events));
  return { charges, total: charges.reduce((s, c) => s + c.total, 0) };
}
