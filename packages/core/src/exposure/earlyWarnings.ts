import { DateTime } from 'luxon';
import { calculate } from '../engine/calculate';
import { mirrorAtActuals } from '../gap/compare';
import { inZone, tryParseInstant } from '../calendar/time';
import type { Charge, Ledger } from '../engine/types';
import type { ChargeScope, Container, ContainerEvent, HolidayCalendar, Port, Terms } from '../model/schemas';

export interface WarningContext {
  container: Container;
  events: readonly ContainerEvent[];
  port: Port;
  holidayCalendar?: HolidayCalendar;
  lineTerms: Terms;
  customerTerms?: Terms;
}

export interface EarlyWarning {
  containerId: string;
  scope: ChargeScope;
  /** EXPIRING: free time ends within the horizon. CHARGING: already past free time and still running. */
  state: 'EXPIRING' | 'CHARGING';
  /** Last free day (port-local), when known. */
  freeTimeEndsOn: string | null;
  /** First (or current) chargeable day. */
  chargeableFrom: string;
  /** Whole hours from asOf to the start of chargeableFrom (0 when already charging). */
  hoursLeft: number;
  currency: string;
  /** What the line will charge per day once chargeable (rate on chargeableFrom). */
  lineCostPerDayMinor: number;
  /** What the customer's terms recover for the same day. */
  customerRecoveryPerDayMinor: number;
  /** line − customer per day; positive = the forwarder loses this much every extra day. */
  gapPerDayMinor: number;
}

function chargeFor(l: Ledger, scope: ChargeScope): Charge | undefined {
  return l.charges.find((c) => c.scope===scope);
}

/** Customer amount for a date, whichever customer scope covers it (combined or split). */
function customerAmountOn(l: Ledger | undefined, date: string): number {
  if(!l) return 0;
  return l.charges.reduce((s, c) => s + c.days.filter((d) => d.date===date).reduce((a, d) => a + d.amountMinor, 0), 0);
}

/**
 * Containers whose running clocks will start costing money within the horizon (or already do),
 * with the per-day cost and the per-day gap against the customer's terms. Prevention, not cure.
 */
export function earlyWarnings(contexts: readonly WarningContext[], asOf: string, horizonDays: number): EarlyWarning[] {
  const out: EarlyWarning[]=[];
  for(const ctx of contexts) {
    const zone=ctx.port.timeZone;
    const now=inZone(asOf, zone);
    const today=now.toISODate() as string;
    const projectedAsOf=now.startOf('day').plus({ days: horizonDays + 1 }).toISO() as string;
    const base={ container: ctx.container, events: ctx.events, port: ctx.port, ...(ctx.holidayCalendar ? { holidayCalendar: ctx.holidayCalendar } : {}) };
    const lineLater=calculate({ ...base, terms: ctx.lineTerms, asOf: projectedAsOf });
    // Day classification runs in date order, so with no event between asOf and the horizon end, the
    // ledger "now" is the projected ledger's days up to today (same statuses). One calculation instead of
    // two (bug-009). If such an event exists, calculate "now" separately, exactly as before.
    const asOfMs=Date.parse(asOf);
    const projMs=Date.parse(projectedAsOf);
    const eventInHorizon=ctx.events.some((e) => {
      const t=tryParseInstant(e.at)?.toMillis();
      return t!==undefined && t>asOfMs && t<=projMs;
    });
    // "Now" holds exactly the days that start before asOf (an asOf at local midnight does not touch the
    // new date), for full-day and pro-rata counting alike.
    const lineNow: Pick<Ledger, 'charges'>=eventInHorizon ? calculate({ ...base, terms: ctx.lineTerms, asOf }) : { charges: lineLater.charges.map((c) => ({ ...c, days: c.days.filter((d) => Date.parse(d.from)<asOfMs) })) };
    // The customer side is only needed for containers that warn (most do not): computed lazily, once.
    let custCache: Ledger | undefined | null=null;
    const custLater=(): Ledger | undefined => {
      if(custCache===null) custCache=!ctx.customerTerms ? undefined : ctx.customerTerms.mode==='AT_ACTUALS' ? mirrorAtActuals(lineLater, ctx.customerTerms) : calculate({ ...base, terms: ctx.customerTerms, asOf: projectedAsOf });
      return custCache;
    };

    for(const charge of lineNow.charges) {
      if(charge.status!=='RUNNING') continue;
      const later=chargeFor(lineLater, charge.scope);
      if(!later) continue;
      const alreadyCharging=charge.days.some((d) => d.status==='CHARGEABLE' || d.status==='UNPRICED');
      const target=alreadyCharging
        ? later.days.find((d) => d.date===today && (d.status==='CHARGEABLE' || d.status==='UNPRICED')) ?? [...charge.days].reverse().find((d) => d.status==='CHARGEABLE')
        : later.days.find((d) => d.date>today && (d.status==='CHARGEABLE' || d.status==='UNPRICED'));
      if(!target) continue;
      const lastFree=[...later.days].reverse().find((d) => d.status==='FREE' && d.date<target.date);
      const startOfTarget=DateTime.fromISO(target.date, { zone }).startOf('day');
      const hoursLeft=alreadyCharging ? 0 : Math.max(0, Math.floor(startOfTarget.diff(now, 'hours').hours));
      const lineCost=target.rateMinor ?? 0;
      const custAmt=customerAmountOn(custLater(), target.date);
      out.push({
        containerId: ctx.container.id,
        scope: charge.scope,
        state: alreadyCharging ? 'CHARGING' : 'EXPIRING',
        freeTimeEndsOn: lastFree?.date ?? null,
        chargeableFrom: target.date,
        hoursLeft,
        currency: charge.currency,
        lineCostPerDayMinor: lineCost,
        customerRecoveryPerDayMinor: custAmt,
        gapPerDayMinor: lineCost - custAmt,
      });
    }
  }
  const order={ EXPIRING: 0, CHARGING: 1 } as const;
  return out.sort((a, b) => order[a.state] - order[b.state] || (a.chargeableFrom<b.chargeableFrom ? -1 : a.chargeableFrom>b.chargeableFrom ? 1 : 0) || b.gapPerDayMinor - a.gapPerDayMinor || (a.containerId<b.containerId ? -1 : 1));
}

