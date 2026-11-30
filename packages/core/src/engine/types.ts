import type { DayReason, DayStatus } from '../calendar/countDays';
import type { ChargeScope, Terms } from '../model/schemas';

export type ReceiptStatus=DayStatus | 'UNPRICED';

/** One day of one charge: what happened, which rule applied, and what it cost. */
export interface Receipt {
  date: string;
  /** 1-based day number counted by the rule (free + chargeable). null for excluded days. */
  dayIndex: number | null;
  status: ReceiptStatus;
  /** 1-based tier position, with the tier's day range as written in the tariff. */
  tierIndex?: number;
  tierFromDay?: number;
  tierToDay?: number | null;
  rateMinor?: number;
  fraction: { num: number; den: number };
  amountMinor: number;
  from: string;
  to: string;
  startEventId: string;
  endEventId?: string;
  ruleRef: string;
  clauseRef?: string;
  explanation: string;
  reasons: DayReason[];
}

export interface Charge {
  scope: ChargeScope;
  ruleRef: string;
  currency: string;
  status: 'NOT_STARTED' | 'RUNNING' | 'CLOSED';
  startEventId?: string;
  endEventId?: string;
  freeDays: number;
  countedDays: number;
  chargeableDays: number;
  excludedDays: number;
  totalMinor: number;
  days: Receipt[];
}

export type WarningCode=
  | 'RUNNING'
  | 'NOT_STARTED'
  | 'MISSING_START_EVENT'
  | 'OUT_OF_ORDER_EVENTS'
  | 'DUPLICATE_EVENT'
  | 'EVENT_AFTER_AS_OF'
  | 'INVALID_EVENT'
  | 'FOREIGN_EVENT'
  | 'TERMS_NOT_VALID_ON_DATE'
  | 'PORT_NOT_IN_TERMS'
  | 'NO_TARIFF_FOR_CONTAINER_TYPE'
  | 'NO_TIER_FOR_DAY'
  | 'AT_ACTUALS_TERMS'
  | 'TRUNCATED'
  | 'INVALID_AS_OF'
  | 'INVALID_TIME_ZONE'
  | 'INVALID_RULE';

export interface LedgerWarning {
  code: WarningCode;
  /** info = expected situation (e.g. clock still running); warn = data problem, result is best effort. */
  severity: 'info' | 'warn';
  message: string;
  scope?: ChargeScope;
  eventId?: string;
}

export interface Ledger {
  containerId: string;
  containerType: string;
  termsId: string;
  termsName: string;
  party: Terms['party'];
  portCode: string;
  asOf: string;
  currency: string;
  charges: Charge[];
  totalMinor: number;
  warnings: LedgerWarning[];
  confidence: 'COMPLETE' | 'PARTIAL';
}
