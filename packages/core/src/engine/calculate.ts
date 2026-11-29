import { countDays } from '../calendar/countDays';
import { localDate, tryParseInstant, isValidZone } from '../calendar/time';
import { mulDivRound } from '../model/money';
import type { ChargeRule, Container, ContainerEvent, HolidayCalendar, Port, TariffTier, Terms } from '../model/schemas';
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

export function findTier(tiers: readonly TariffTier[], tierDay: number): { tier: TariffTier; index: number } | undefined {
  for(let i=0; i<tiers.length; i++) {
    const t=tiers[i] as TariffTier;
    if(tierDay>=t.fromDay && (t.toDay===null || tierDay<=t.toDay)) return { tier: t, index: i + 1 };
  }
  return undefined;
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
    let status: Receipt['status']=d.status;
    let tierIndex: number | undefined;
    let tierFromDay: number | undefined;
    let tierToDay: number | null | undefined;
    let rateMinor: number | undefined;
    let amountMinor=0;

    if(d.status==='CHARGEABLE') {
      const tierDay=rule.tierNumbering==='ABSOLUTE' ? (d.index as number) : (d.index as number) - rule.freeDays;
      const hit=tiers ? findTier(tiers, tierDay) : undefined;
      if(!hit) {
        status='UNPRICED';
        if(tiers && !missingTierWarned) {
          missingTierWarned=true;
          warnings.push({ code: 'NO_TIER_FOR_DAY', severity: 'warn', scope: rule.scope, message: `${terms.name} has no ${label} tier covering day ${tierDay} for ${container.type}.` });
        }
      } else {
        tierIndex=hit.index;
        tierFromDay=hit.tier.fromDay;
        tierToDay=hit.tier.toDay;
        rateMinor=hit.tier.ratePerDayMinor;
        amountMinor=d.fraction.num===d.fraction.den ? rateMinor : mulDivRound(rateMinor, d.fraction.num, d.fraction.den);
      }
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
 * no I/O, and bad event data produces warnings plus a best-effort ledger instead of an exception.
 * Throws only for programmer errors (an invalid asOf or time zone).
 */
export function calculate(input: CalculateInput): Ledger {
  const { container, terms, port }=input;
  const asOf=tryParseInstant(input.asOf);
  if(!asOf) throw new RangeError(`asOf must be an ISO instant with an offset, got "${input.asOf}"`);
  if(!isValidZone(port.timeZone)) throw new RangeError(`Port ${port.code} has an unknown time zone "${port.timeZone}"`);

  const { events, warnings }=cleanEvents(container.id, input.events, asOf.toMillis());
  const currency=terms.rules[0]?.currency ?? terms.fx?.billingCurrency ?? 'XXX';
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
    for(const rule of terms.rules) {
      const charge=calculateRule(input, rule, events, warnings);
      ledger.charges.push(charge);
      ledger.totalMinor+=charge.totalMinor;
    }
  }

  ledger.confidence=warnings.some((w) => w.severity==='warn') ? 'PARTIAL' : 'COMPLETE';
  return ledger;
}
