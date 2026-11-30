// Frozen copy of earlyWarnings before the bug-009 optimisation, used only as a test reference.
import { DateTime } from 'luxon';
import { calculate } from '../../src/engine/calculate';
import { mirrorAtActuals } from '../../src/gap/compare';
import { inZone } from '../../src/calendar/time';
import type { Charge, Ledger } from '../../src/engine/types';
import type { ChargeScope, Container, ContainerEvent, HolidayCalendar, Port, Terms } from '../../src/model/schemas';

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
export function earlyWarningsV1(contexts: readonly WarningContext[], asOf: string, horizonDays: number): EarlyWarning[] {
  const out: EarlyWarning[]=[];
  for(const ctx of contexts) {
    const zone=ctx.port.timeZone;
    const now=inZone(asOf, zone);
    const today=now.toISODate() as string;
    const projectedAsOf=now.startOf('day').plus({ days: horizonDays + 1 }).toISO() as string;
    const base={ container: ctx.container, events: ctx.events, port: ctx.port, ...(ctx.holidayCalendar ? { holidayCalendar: ctx.holidayCalendar } : {}) };
    const lineNow=calculate({ ...base, terms: ctx.lineTerms, asOf });
    const lineLater=calculate({ ...base, terms: ctx.lineTerms, asOf: projectedAsOf });
    let custLater: Ledger | undefined;
    if(ctx.customerTerms) {
      custLater=ctx.customerTerms.mode==='AT_ACTUALS' ? mirrorAtActuals(lineLater, ctx.customerTerms) : calculate({ ...base, terms: ctx.customerTerms, asOf: projectedAsOf });
    }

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
      const custAmt=customerAmountOn(custLater, target.date);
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

