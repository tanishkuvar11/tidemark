// What a customer may see about one container: its own D&D days under its own terms, and nothing about
// what the shipping line charged the forwarder. Built by copying an explicit allow-list of fields from
// the customer ledger only, so a new field on Receipt or GapResult can never leak by accident.
import type { ChargeScope } from '../model/schemas';
import type { Ledger, ReceiptStatus } from '../engine/types';
import type { GapResult } from '../gap/compare';

export interface CustomerDay {
  date: string;
  scope: ChargeScope;
  status: ReceiptStatus;
  dayIndex: number | null;
  tierIndex?: number;
  tierFromDay?: number;
  tierToDay?: number | null;
  rateMinor?: number;
  amountMinor: number;
  ruleRef: string;
  clauseRef?: string;
  explanation: string;
}

export interface CustomerChargeView {
  scope: ChargeScope;
  status: 'NOT_STARTED' | 'RUNNING' | 'CLOSED';
  freeDays: number;
  chargeableDays: number;
  totalMinor: number;
}

export interface CustomerContainerView {
  containerId: string;
  containerType: string;
  termsId: string;
  termsName: string;
  currency: string;
  asOf: string;
  totalMinor: number;
  charges: CustomerChargeView[];
  days: CustomerDay[];
  confidence: 'COMPLETE' | 'PARTIAL';
}

/** Field names that must never appear in anything sent to a customer (checked by tests). */
export const LINE_ONLY_FIELDS=['lineLedger', 'lineTotalMinor', 'gapMinor', 'lineCostPerDayMinor', 'gapPerDayMinor', 'lineAmountMinor', 'lineTermsId', 'lineTerms', 'attribution', 'lineReceipt', 'lineLedgerTotal'] as const;

export function customerLedgerView(ledger: Ledger): CustomerContainerView {
  const days: CustomerDay[]=[];
  for(const ch of ledger.charges) {
    for(const r of ch.days) {
      days.push({
        date: r.date,
        scope: ch.scope,
        status: r.status,
        dayIndex: r.dayIndex,
        ...(r.tierIndex!==undefined ? { tierIndex: r.tierIndex } : {}),
        ...(r.tierFromDay!==undefined ? { tierFromDay: r.tierFromDay } : {}),
        ...(r.tierToDay!==undefined ? { tierToDay: r.tierToDay } : {}),
        ...(r.rateMinor!==undefined ? { rateMinor: r.rateMinor } : {}),
        amountMinor: r.amountMinor,
        ruleRef: r.ruleRef,
        ...(r.clauseRef!==undefined ? { clauseRef: r.clauseRef } : {}),
        explanation: r.explanation,
      });
    }
  }
  return {
    containerId: ledger.containerId,
    containerType: ledger.containerType,
    termsId: ledger.termsId,
    termsName: ledger.termsName,
    currency: ledger.currency,
    asOf: ledger.asOf,
    totalMinor: ledger.totalMinor,
    charges: ledger.charges.map((c) => ({ scope: c.scope, status: c.status, freeDays: c.freeDays, chargeableDays: c.chargeableDays, totalMinor: c.totalMinor })),
    days,
    confidence: ledger.confidence,
  };
}

/** The customer's view of a comparison: only the customer ledger is read. */
export function customerView(gap: GapResult): CustomerContainerView {
  return customerLedgerView(gap.customerLedger);
}
