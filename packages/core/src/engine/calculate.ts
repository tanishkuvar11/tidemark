import { countDays } from '../calendar/countDays';
import { localDate, tryParseInstant, isValidZone } from '../calendar/time';
import type { ChargeRule, Container, ContainerEvent, HolidayCalendar, Port, Terms } from '../model/schemas';
import { priceDay } from './price';
import { explain, scopeLabel } from './explain';
import type { Charge, Ledger, LedgerWarning, Receipt } from './types';

export interface CalculateInput {
  container: Container;
  events: readonly ContainerEvent[];
  terms: Terms;
  port: Port;
  holidayCalendar?: HolidayCalendar;
  /** Explicit "now". Events after asOf are treated as not yet happened. */
  asOf: string;
}

export function ruleRef(terms: Terms, rule: ChargeRule): string {
  return `${terms.id}#${rule.scope}`;
}

function clauseFor(terms: Terms, rule: ChargeRule, field: 'freeDays' | 'tiers' | 'dayCounting'): string | undefined {
  const refs=terms.clauseRefs;
  if(!refs) return undefined;
  return refs[`${rule.scope}.${field}`] ?? refs[rule.scope];
}

interface CleanEvents {
  events: ContainerEvent[];
  warnings: LedgerWarning[];
}

/** Keeps this container's valid, already-happened events, sorted by instant then id. */
function cleanEvents(containerId: string, events: readonly ContainerEvent[], asOfMs: number): CleanEvents {
  const warnings: LedgerWarning[]=[];
  const keep: { e: ContainerEvent; ms: number }[]=[];
  for(const e of events) {
    if(e.containerId!==containerId) {
      warnings.push({ code: 'FOREIGN_EVENT', severity: 'info', eventId: e.id, message: `Event ${e.id} belongs to ${e.containerId} and was ignored.` });
      continue;
    }
    const at=tryParseInstant(e.at);
    if(!at) {
      warnings.push({ code: 'INVALID_EVENT', severity: 'warn', eventId: e.id, message: `Event ${e.id} has an invalid timestamp "${e.at}" and was ignored.` });
      continue;
    }
    if(at.toMillis()>asOfMs) {
      warnings.push({ code: 'EVENT_AFTER_AS_OF', severity: 'info', eventId: e.id, message: `Event ${e.id} (${e.kind}) is after the as-of time and was not used.` });
      continue;
    }
    keep.push({ e, ms: at.toMillis() });
  }
  keep.sort((a, b) => a.ms - b.ms || (a.e.id<b.e.id ? -1 : a.e.id>b.e.id ? 1 : 0));
  return { events: keep.map((k) => k.e), warnings };
}

const ENUMS={
  dayCounting: ['CALENDAR', 'WORKING'],
  firstDayConvention: ['START_DAY_COUNTS', 'NEXT_DAY_COUNTS'],
  partialDay: ['FULL_DAY', 'PRORATE_HOURS'],
  tierNumbering: ['ABSOLUTE', 'AFTER_FREE_TIME'],
} as const;

const nonNegInt=(n: unknown, max=Number.MAX_SAFE_INTEGER) => typeof n==='number' && Number.isSafeInteger(n) && n>=0 && n<=max;

/**
 * Why a rule cannot be calculated, or null. Terms normally pass TermsSchema first, but the engine is
 * also fed unvalidated data (storage, the simulator's editor), and must never throw or return NaN.
 */
export function ruleProblem(rule: ChargeRule): string | null {
  if(!nonNegInt(rule.freeDays, 3660)) return `free days must be a whole number from 0 to 3660 (got ${String(rule.freeDays)})`;
  for(const [field, allowed] of Object.entries(ENUMS)) {
    const v=(rule as unknown as Record<string, unknown>)[field];
    if(!(allowed as readonly unknown[]).includes(v)) return `${field} must be one of ${allowed.join(', ')} (got ${JSON.stringify(v)})`;
  }
  if(!Array.isArray(rule.weeklyOffDays) || !rule.weeklyOffDays.every((d) => nonNegInt(d, 6))) return 'weekly off days must be weekday numbers 0 (Sunday) to 6';
  for(const [type, tiers] of Object.entries(rule.tiersByContainerType ?? {})) {
    if(!Array.isArray(tiers)) return `the ${type} tiers are not a list`;
    for(const t of tiers) {
      if(!nonNegInt(t.fromDay) || t.fromDay<1) return `a ${type} tier starts on day ${String(t.fromDay)}; tiers start on day 1 or later`;
      if(t.toDay!==null && (!nonNegInt(t.toDay) || t.toDay<t.fromDay)) return `a ${type} tier ends on day ${String(t.toDay)}, before it starts`;
      // Cap: 1e11 minor units a day x 3660 days x 3 rules stays below Number.MAX_SAFE_INTEGER (9.0e15).
      if(!nonNegInt(t.ratePerDayMinor, 1e11)) return `a ${type} rate must be a whole, non-negative amount in minor units (got ${String(t.ratePerDayMinor)})`;
    }
  }
  return null;
}

function calculateRule(input: CalculateInput, rule: ChargeRule, events: readonly ContainerEvent[], warnings: LedgerWarning[]): Charge {
  const { terms, container, port }=input;
  const ref=ruleRef(terms, rule);
  const charge: Charge={
    scope: rule.scope,
    ruleRef: ref,
    currency: rule.currency,
    status: 'NOT_STARTED',
    freeDays: rule.freeDays,
    countedDays: 0,
    chargeableDays: 0,
    excludedDays: 0,
    totalMinor: 0,
    days: [],
  };
  const label=scopeLabel(rule.scope);
  const problem=ruleProblem(rule);
  if(problem) {
    warnings.push({ code: 'INVALID_RULE', severity: 'warn', scope: rule.scope, message: `The ${label} rule in ${terms.name} cannot be calculated: ${problem}.` });
    return charge;
  }

  const starts=events.filter((e) => e.kind===rule.startEvent);
  const ends=events.filter((e) => e.kind===rule.endEvent);
  for(const dup of [...starts.slice(1), ...ends.slice(1)]) {
    warnings.push({ code: 'DUPLICATE_EVENT', severity: 'warn', scope: rule.scope, eventId: dup.id, message: `Duplicate ${dup.kind} event ${dup.id}; the earliest one is used for ${label}.` });
  }
  const start=starts[0];
  const end=ends[0];

  if(!start) {
    if(end) {
      warnings.push({ code: 'MISSING_START_EVENT', severity: 'warn', scope: rule.scope, message: `${rule.endEvent} is recorded but ${rule.startEvent} is missing, so ${label} cannot be calculated.` });
    } else {
      warnings.push({ code: 'NOT_STARTED', severity: 'info', scope: rule.scope, message: `The ${label} clock has not started (no ${rule.startEvent} event).` });
    }
    return charge;
  }
  charge.startEventId=start.id;

  const startDate=localDate(start.at, port.timeZone);
  if(startDate<terms.validFrom || (terms.validTo!==undefined && startDate>terms.validTo)) {
    warnings.push({
      code: 'TERMS_NOT_VALID_ON_DATE',
      severity: 'warn',
      scope: rule.scope,
      message: `${terms.name} is valid ${terms.validFrom} to ${terms.validTo ?? 'open'}, but the ${label} clock started on ${startDate}.`,
    });
  }

  let endAt: string | undefined;
  if(end) {
    const endMs=tryParseInstant(end.at)?.toMillis() ?? 0;
    const startMs=tryParseInstant(start.at)?.toMillis() ?? 0;
    if(endMs<startMs) {
      warnings.push({
        code: 'OUT_OF_ORDER_EVENTS',
        severity: 'warn',
        scope: rule.scope,
        eventId: end.id,
        message: `${rule.endEvent} (${end.at}) is before ${rule.startEvent} (${start.at}); no ${label} days are charged until the events are corrected.`,
      });
      endAt=start.at;
    } else {
      endAt=end.at;
    }
    charge.endEventId=end.id;
    charge.status='CLOSED';
  } else {
    charge.status='RUNNING';
    warnings.push({ code: 'RUNNING', severity: 'info', scope: rule.scope, message: `No ${rule.endEvent} yet; ${label} is counted up to ${input.asOf}.` });
  }

  const counted=countDays({
    rule,
    timeZone: port.timeZone,
    holidays: input.holidayCalendar?.dates ?? [],
    startAt: start.at,
    ...(endAt!==undefined ? { endAt } : {}),
    asOf: input.asOf,
  });
  if(counted.truncated) {
    warnings.push({ code: 'TRUNCATED', severity: 'warn', scope: rule.scope, message: `The ${label} period is implausibly long and was cut off at ${counted.days.length} days.` });
  }

  const tiers=rule.tiersByContainerType[container.type];
  if(!tiers) {
    warnings.push({
      code: 'NO_TARIFF_FOR_CONTAINER_TYPE',
      severity: 'warn',
      scope: rule.scope,
      message: `${terms.name} has no ${label} tariff for ${container.type}; chargeable days are listed unpriced until one is added.`,
    });
  }

  let missingTierWarned=false;
  for(const d of counted.days) {
    const priced=priceDay(rule, tiers, d);
    const { status, tierIndex, tierFromDay, tierToDay, rateMinor, amountMinor }=priced;
    if(priced.missingTierDay!==undefined && !missingTierWarned) {
      missingTierWarned=true;
      warnings.push({ code: 'NO_TIER_FOR_DAY', severity: 'warn', scope: rule.scope, message: `${terms.name} has no ${label} tier covering day ${priced.missingTierDay} for ${container.type}.` });
    }

    const field=status==='FREE' ? 'freeDays' : status==='CHARGEABLE' || status==='UNPRICED' ? 'tiers' : 'dayCounting';
    const clauseRef=clauseFor(terms, rule, field);
    const holidayName=input.holidayCalendar?.names?.[d.date];

    const receipt: Receipt={
      date: d.date,
      dayIndex: d.index,
      status,
      fraction: d.fraction,
      amountMinor,
      from: d.from,
      to: d.to,
      startEventId: start.id,
      ruleRef: ref,
      reasons: d.reasons,
      explanation: '',
      ...(end ? { endEventId: end.id } : {}),
      ...(tierIndex!==undefined ? { tierIndex, tierFromDay, tierToDay, rateMinor } : {}),
      ...(clauseRef!==undefined ? { clauseRef } : {}),
    };
    receipt.explanation=explain({
      scope: rule.scope,
      status,
      date: d.date,
      dayIndex: d.index,
      freeDays: rule.freeDays,
      termsName: terms.name,
      currency: rule.currency,
      containerType: container.type,
      tierNumbering: rule.tierNumbering,
      fraction: d.fraction,
      amountMinor,
      reasons: d.reasons,
      ...(clauseRef!==undefined ? { clauseRef } : {}),
      ...(holidayName!==undefined ? { holidayName } : {}),
      ...(tierIndex!==undefined ? { tierIndex, tierFromDay, tierToDay, rateMinor } : {}),
    });

    charge.days.push(receipt);
    charge.totalMinor+=amountMinor;
    if(d.index!==null) charge.countedDays+=1;
    else charge.excludedDays+=1;
    if(status==='CHARGEABLE' || status==='UNPRICED') charge.chargeableDays+=1;
  }
  return charge;
}

/**
 * Calculates every charge in the Terms for one container. Pure and deterministic: no clock reads,
 * no I/O, and never throws: bad data (events, rules, the clock, the port's time zone) produces
 * warnings plus a best-effort ledger, never NaN or a negative amount (bug-004).
 */
export function calculate(input: CalculateInput): Ledger {
  const { container, terms, port }=input;
  const asOf=typeof input.asOf==='string' ? tryParseInstant(input.asOf) : null;
  const zoneOk=typeof port.timeZone==='string' && port.timeZone!=='' && isValidZone(port.timeZone);
  const rules=Array.isArray(terms.rules) ? terms.rules : [];
  const currency=rules[0]?.currency ?? terms.fx?.billingCurrency ?? 'XXX';
  if(!asOf || !zoneOk) {
    const warning: LedgerWarning=!asOf
      ? { code: 'INVALID_AS_OF', severity: 'warn', message: `The as-of time must be an ISO instant with an offset (got "${String(input.asOf)}"), so nothing was calculated.` }
      : { code: 'INVALID_TIME_ZONE', severity: 'warn', message: `Port ${port.code} has an unknown time zone "${String(port.timeZone)}", so days cannot be counted.` };
    return { containerId: container.id, containerType: container.type, termsId: terms.id, termsName: terms.name, party: terms.party, portCode: port.code, asOf: String(input.asOf), currency, charges: [], totalMinor: 0, warnings: [warning], confidence: 'PARTIAL' };
  }

  const { events, warnings }=cleanEvents(container.id, input.events, asOf.toMillis());
  const ledger: Ledger={
    containerId: container.id,
    containerType: container.type,
    termsId: terms.id,
    termsName: terms.name,
    party: terms.party,
    portCode: port.code,
    asOf: input.asOf,
    currency,
    charges: [],
    totalMinor: 0,
    warnings,
    confidence: 'COMPLETE',
  };

  if(terms.portCodes.length>0 && !terms.portCodes.includes(port.code)) {
    warnings.push({ code: 'PORT_NOT_IN_TERMS', severity: 'warn', message: `${terms.name} covers ${terms.portCodes.join(', ')}, not ${port.code}.` });
  }

  if(terms.mode==='AT_ACTUALS') {
    warnings.push({ code: 'AT_ACTUALS_TERMS', severity: 'info', message: `${terms.name} bills at actuals: the customer is charged exactly what the line charges.` });
  } else {
    for(const rule of rules) {
      const charge=calculateRule(input, rule, events, warnings);
      ledger.charges.push(charge);
      ledger.totalMinor+=charge.totalMinor;
    }
  }

  ledger.confidence=warnings.some((w) => w.severity==='warn') ? 'PARTIAL' : 'COMPLETE';
  return ledger;
}
