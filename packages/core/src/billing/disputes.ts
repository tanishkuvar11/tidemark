// Dispute lifecycle: Open -> Under review -> Accepted (credit) / Rejected (with a receipt-based reply).
// Pure: the caller supplies the clock and the receipts.
import { formatMoney } from '../model/money';
import type { Dispute } from '../model/schemas';
import type { CustomerDay } from './customerView';

export type DisputeStatus=Dispute['status'];

export const DISPUTE_TRANSITIONS: Readonly<Record<DisputeStatus, readonly DisputeStatus[]>>={
  OPEN: ['UNDER_REVIEW', 'ACCEPTED', 'REJECTED'],
  UNDER_REVIEW: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: [],
  REJECTED: [],
};

export const DISPUTE_LABEL: Readonly<Record<DisputeStatus, string>>={ OPEN: 'Open', UNDER_REVIEW: 'Under review', ACCEPTED: 'Accepted (credited)', REJECTED: 'Rejected' };

export class DisputeTransitionError extends Error {
  constructor(
    readonly from: DisputeStatus,
    readonly to: DisputeStatus,
  ) {
    super(`A dispute that is ${DISPUTE_LABEL[from].toLowerCase()} cannot move to ${DISPUTE_LABEL[to].toLowerCase()}.`);
    this.name='DisputeTransitionError';
  }
}

export function canTransition(from: DisputeStatus, to: DisputeStatus): boolean {
  return DISPUTE_TRANSITIONS[from].includes(to);
}

export function isFinal(status: DisputeStatus): boolean {
  return DISPUTE_TRANSITIONS[status].length===0;
}

/** Moves a dispute to its next status, appending history. Throws DisputeTransitionError if not allowed. */
export function transitionDispute(d: Dispute, to: DisputeStatus, at: string, note?: string): Dispute {
  if(!canTransition(d.status, to)) throw new DisputeTransitionError(d.status, to);
  const trimmed=note?.trim();
  const history=[...(d.history ?? [{ status: d.status, at: d.raisedAt ?? at }]), { status: to, at, ...(trimmed ? { note: trimmed } : {}) }];
  return {
    ...d,
    status: to,
    history,
    ...(isFinal(to) ? { resolvedAt: at } : {}),
    ...(trimmed ? { resolutionNote: trimmed } : {}),
  };
}

function dayLabel(date: string): string {
  const [y, m, d]=date.split('-').map(Number) as [number, number, number];
  const dt=new Date(Date.UTC(y, m - 1, d));
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()]} ${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}`;
}

/**
 * The reply sent to the customer when a dispute is rejected: one line per disputed day, quoting that
 * day's receipt under the customer's own terms. Uses only customer-side receipts.
 */
export function rejectionReply(d: Dispute, customerDays: readonly CustomerDay[], currency: string, note?: string): string {
  const lines=[`We reviewed your dispute of ${d.dayDates.length} day${d.dayDates.length===1 ? '' : 's'} (${formatMoney(d.amountMinor ?? 0, currency)}). The charges stand under your agreed terms:`];
  for(const date of d.dayDates) {
    const rs=customerDays.filter((r) => r.date===date && r.amountMinor>0);
    if(rs.length===0) {
      lines.push(`- ${dayLabel(date)}: no charge on this day any more.`);
      continue;
    }
    for(const r of rs) lines.push(`- ${dayLabel(date)} (${r.scope.toLowerCase()}): ${formatMoney(r.amountMinor, currency)}. ${r.explanation}${r.clauseRef && !r.explanation.includes(r.clauseRef) ? ` [${r.clauseRef}]` : ''}`);
  }
  if(note?.trim()) lines.push('', note.trim());
  return lines.join('\n');
}

/** The reply sent when a dispute is accepted. */
export function acceptanceReply(d: Dispute, currency: string, note?: string): string {
  const days=d.dayDates.map(dayLabel).join(', ');
  return [`Your dispute is accepted. We will credit ${formatMoney(d.amountMinor ?? 0, currency)} for ${days}.`, ...(note?.trim() ? ['', note.trim()] : [])].join('\n');
}
