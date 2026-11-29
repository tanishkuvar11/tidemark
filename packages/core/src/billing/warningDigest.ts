// Turns early warnings into one message per shipment for the daily trigger, with a stable id per
// warning so the same warning is never posted twice. Two texts: an internal one for the Jira issue
// (line cost, customer recovery and the gap) and a customer one (only what the customer pays).
import { formatMoney } from '../model/money';
import type { EarlyWarning } from '../exposure/earlyWarnings';

export interface ShipmentWarning extends EarlyWarning {
  shipmentId: string;
  blNumber: string;
  customerName: string;
}

export interface WarningDigest {
  shipmentId: string;
  blNumber: string;
  /** Stable ids of the warnings in this digest (container, scope, first chargeable day). */
  warningIds: string[];
  internalText: string;
  customerText: string;
  /** Sum over containers of what the line charges per day once all are charging. */
  lineCostPerDayMinor: number;
  gapPerDayMinor: number;
  currency: string;
}

export function warningId(w: Pick<EarlyWarning, 'containerId' | 'scope' | 'chargeableFrom'>): string {
  return `${w.containerId}:${w.scope}:${w.chargeableFrom}`;
}

function dayLabel(date: string): string {
  const [y, m, d]=date.split('-').map(Number) as [number, number, number];
  const dt=new Date(Date.UTC(y, m - 1, d));
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()]} ${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}`;
}

const SCOPE_WORD={ DEMURRAGE: 'demurrage', DETENTION: 'detention', COMBINED: 'D&D' } as const;

function plural(n: number, word: string): string {
  return `${n} ${word}${n===1 ? '' : 's'}`;
}

/**
 * Groups warnings by shipment, leaving out any whose id is in `alreadyPosted`. Shipments with nothing
 * new are omitted. Order: soonest first.
 */
export function warningDigests(warnings: readonly ShipmentWarning[], alreadyPosted: ReadonlySet<string>=new Set(), horizonHours=72): WarningDigest[] {
  const fresh=warnings.filter((w) => !alreadyPosted.has(warningId(w)));
  const byShipment=new Map<string, ShipmentWarning[]>();
  for(const w of fresh) (byShipment.get(w.shipmentId) ?? byShipment.set(w.shipmentId, []).get(w.shipmentId)!).push(w);
  const out: WarningDigest[]=[];
  for(const [shipmentId, ws] of byShipment) {
    ws.sort((a, b) => a.hoursLeft - b.hoursLeft || (a.containerId<b.containerId ? -1 : 1));
    const first=ws[0] as ShipmentWarning;
    const currency=first.currency;
    const lineCost=ws.reduce((s, w) => s + w.lineCostPerDayMinor, 0);
    const gap=ws.reduce((s, w) => s + w.gapPerDayMinor, 0);
    const recovery=ws.reduce((s, w) => s + w.customerRecoveryPerDayMinor, 0);
    const expiring=ws.filter((w) => w.state==='EXPIRING');
    const charging=ws.filter((w) => w.state==='CHARGING');
    const scopes=[...new Set(expiring.map((w) => SCOPE_WORD[w.scope]))].join(' and ');
    const head: string[]=[];
    if(expiring.length) head.push(`${plural(expiring.length, 'container')} enter${expiring.length===1 ? 's' : ''} ${scopes} within ${horizonHours}h`);
    if(charging.length) head.push(`${plural(charging.length, 'container')} ${charging.length===1 ? 'is' : 'are'} already charging`);
    const internal=[
      `Tidemark early warning: ${head.join('; ')}. Projected line cost ${formatMoney(lineCost, currency)}/day; ${first.customerName}'s terms recover ${formatMoney(recovery, currency)}/day${gap>0 ? `, so you lose ${formatMoney(gap, currency)}/day` : gap<0 ? `, a margin of ${formatMoney(-gap, currency)}/day` : ''}.`,
      ...ws.map((w) => `- ${w.containerId} · ${SCOPE_WORD[w.scope]} from ${dayLabel(w.chargeableFrom)}${w.state==='EXPIRING' ? ` (in ${w.hoursLeft}h)` : ' (charging now)'}: line ${formatMoney(w.lineCostPerDayMinor, currency)}/day, customer ${formatMoney(w.customerRecoveryPerDayMinor, currency)}/day.`),
    ].join('\n');
    const customer=[
      `Reminder for BL ${first.blNumber}:`,
      ...ws.map((w) => {
        const act=w.scope==='DEMURRAGE' ? 'Pick up' : 'Return';
        const by=w.freeTimeEndsOn ? dayLabel(w.freeTimeEndsOn) : dayLabel(w.chargeableFrom);
        return w.state==='EXPIRING'
          ? `- ${act} ${w.containerId} by ${by} to avoid ${SCOPE_WORD[w.scope]} of ${formatMoney(w.customerRecoveryPerDayMinor, currency)}/day.`
          : `- ${w.containerId} is accruing ${SCOPE_WORD[w.scope]} of ${formatMoney(w.customerRecoveryPerDayMinor, currency)}/day.`;
      }),
    ].join('\n');
    out.push({ shipmentId, blNumber: first.blNumber, warningIds: ws.map(warningId), internalText: internal, customerText: customer, lineCostPerDayMinor: lineCost, gapPerDayMinor: gap, currency });
  }
  return out.sort((a, b) => a.blNumber.localeCompare(b.blNumber));
}
