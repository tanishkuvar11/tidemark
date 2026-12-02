// Request/response shapes shared by the Forge resolvers and every Custom UI surface.
// Inputs are zod schemas (validated server-side); responses are plain types.
import { z } from 'zod';
import {
  ISODateSchema,
  ISOInstantSchema,
  MinorAmountSchema,
  type Attribution,
  type BillingSnapshot,
  type CustomerContainerView,
  EventKindSchema,
  type SnapshotDiff,
  type Container,
  type ContainerCharge,
  type ContainerEvent,
  type Customer,
  type Dispute,
  type EarlyWarning,
  type Exposure,
  type GapResult,
  type HolidayCalendar,
  type Line,
  type Payment,
  type Port,
  type Shipment,
  type Terms,
} from '@tidemark/core';

// ---------- envelope ----------

export type ErrorCode='VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'INTERNAL';

export interface AppError {
  code: ErrorCode;
  /** Friendly, user-facing message. */
  message: string;
  /** Per-field messages for VALIDATION errors, keyed by dotted path. */
  fieldErrors?: Record<string, string[]>;
  correlationId: string;
}

export type Result<T>={ ok: true; data: T; correlationId: string } | { ok: false; error: AppError };

// ---------- shared records ----------

/** Link between a shipment and its Jira issue (created in L4). */
export const WORKFLOW_STATES=['RUNNING', 'READY_TO_BILL', 'BILLED', 'DISPUTED', 'SETTLED'] as const;
export type WorkflowState=(typeof WORKFLOW_STATES)[number];
export const WORKFLOW_LABEL: Readonly<Record<WorkflowState, string>>={ RUNNING: 'D&D: Running', READY_TO_BILL: 'D&D: Ready to bill', BILLED: 'D&D: Billed', DISPUTED: 'D&D: Disputed', SETTLED: 'D&D: Settled' };
/** Jira labels cannot contain spaces; these mirror the workflow state on the issue. */
export const WORKFLOW_JIRA_LABEL: Readonly<Record<WorkflowState, string>>={ RUNNING: 'dd-running', READY_TO_BILL: 'dd-ready-to-bill', BILLED: 'dd-billed', DISPUTED: 'dd-disputed', SETTLED: 'dd-settled' };

export const IssueLinkSchema=z.object({ shipmentId: z.string().min(1), issueKey: z.string().min(1), issueId: z.string().min(1), projectKey: z.string().min(1), state: z.enum(WORKFLOW_STATES).optional() });
export type IssueLink=z.infer<typeof IssueLinkSchema>;

/** Identity and location supplied by the Forge runtime (never by the client payload). */
export interface CallContext {
  accountId?: string;
  /** From the Forge context: 'licensed' for Jira users; 'customer', 'unlicensed' or 'anonymous' on the portal. */
  accountType?: string;
  issueKey?: string;
  projectKey?: string;
  /** JSM portal modules: the customer request the module is shown on. */
  requestKey?: string;
  moduleKey?: string;
}

/** Account types that may only reach the portal handlers. */
export const PORTAL_ACCOUNT_TYPES=['customer', 'unlicensed', 'anonymous'] as const;

// ---------- inputs ----------

export const ProjectKeySchema=z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Project keys are 2–10 capital letters or digits, starting with a letter');
export const BootstrapDemoInput=z.object({ seed: z.number().int().optional(), asOf: ISOInstantSchema.optional(), projectKey: ProjectKeySchema.optional(), linkJira: z.boolean().optional() }).strict();
export const LinkDemoIssuesInput=z.object({ projectKey: ProjectKeySchema.optional(), batch: z.number().int().min(1).max(50).default(20) }).strict();
export const SetWorkflowStateInput=z.object({ shipmentId: z.string().min(1), state: z.enum(WORKFLOW_STATES) }).strict();
export const EmptyInput=z.object({}).strict();
export const ResetDemoInput=z.object({ confirm: z.literal(true) }).strict();
export const LedgerInput=z.union([
  z.object({}).strict(),
  z.object({ containerId: z.string().min(1) }).strict(),
  z.object({ issueKey: z.string().min(1) }).strict(),
  z.object({ shipmentId: z.string().min(1) }).strict(),
]);
export const CompareInput=z.object({ containerId: z.string().min(1), customerTermsId: z.string().optional(), lineTermsId: z.string().optional(), withAttribution: z.boolean().optional() }).strict();
export const HeatmapInputsInput=z.object({ customerId: z.string().optional(), lineId: z.string().optional(), portCode: z.string().optional() }).strict();
export const ExposureInput=z.object({ asOf: ISOInstantSchema.optional(), window: z.object({ from: ISODateSchema, to: ISODateSchema }).optional() }).strict();
export const EarlyWarningsInput=z.object({ horizonDays: z.number().int().min(0).max(60).default(3) }).strict();
export const UpsertTermsInput=z.object({ terms: z.unknown() }).strict();
export const RaiseDisputeInput=z.object({ chargeId: z.string().min(1), days: z.array(ISODateSchema).min(1, 'Select at least one day'), reason: z.string().trim().min(5, 'Please give a reason of at least 5 characters').max(2000) }).strict();
export const ResolveDisputeInput=z.object({ disputeId: z.string().min(1), status: z.enum(['UNDER_REVIEW', 'ACCEPTED', 'REJECTED']), note: z.string().max(2000).optional() }).strict();
export const RecordPaymentInput=z.object({ chargeRef: z.string().min(1), party: z.enum(['LINE', 'CUSTOMER']), amountMinor: MinorAmountSchema.refine((n) => n>0, 'Amount must be positive'), paidAt: ISOInstantSchema }).strict();

export const ShipmentIdInput=z.object({ shipmentId: z.string().min(1) }).strict();
export const FreezeSnapshotInput=z.object({ shipmentId: z.string().min(1), reason: z.string().trim().min(3).max(200).optional() }).strict();
export const RecordEventInput=z.object({ containerId: z.string().min(1), kind: EventKindSchema, at: ISOInstantSchema, note: z.string().max(500).optional() }).strict();
export const RunEarlyWarningsInput=z.object({ asOf: ISOInstantSchema.optional(), horizonDays: z.number().int().min(1).max(14).default(3), dryRun: z.boolean().optional() }).strict();
export const PortalSetupInput=z.object({ serviceDeskId: z.string().min(1).optional(), requestTypeId: z.string().min(1).optional(), previewAs: z.string().min(1).optional() }).strict();
export const PortalLedgerInput=z.object({ shipmentId: z.string().min(1).optional() }).strict();
export const PortalRaiseDisputeInput=z.object({ containerId: z.string().min(1), days: z.array(ISODateSchema).min(1, 'Select at least one day').max(60), reason: z.string().trim().min(5, 'Please give a reason of at least 5 characters').max(2000) }).strict();

export type BootstrapDemoRequest=z.input<typeof BootstrapDemoInput>;
export type LedgerRequest=z.input<typeof LedgerInput>;
export type CompareRequest=z.input<typeof CompareInput>;
export type HeatmapInputsRequest=z.input<typeof HeatmapInputsInput>;
export type ExposureRequest=z.input<typeof ExposureInput>;
export type EarlyWarningsRequest=z.input<typeof EarlyWarningsInput>;
export type RaiseDisputeRequest=z.input<typeof RaiseDisputeInput>;
export type ResolveDisputeRequest=z.input<typeof ResolveDisputeInput>;
export type RecordPaymentRequest=z.input<typeof RecordPaymentInput>;

// ---------- responses ----------

export interface JiraLinkResult {
  ok: boolean;
  projectKey?: string;
  projectCreated?: boolean;
  issuesCreated: number;
  issuesExisting: number;
  /** Friendly reason when Jira linking failed; the data itself is still loaded. */
  message?: string;
  /** True when Tidemark could not create a project and the admin should pick one. */
  needsProjectChoice?: boolean;
  /** Shipments still to link or create; call linkDemoIssues again until 0. */
  remaining?: number;
  linked?: number;
  total?: number;
}

export interface BootstrapDemoResponse {
  created: boolean;
  jira?: JiraLinkResult;
  asOf: string;
  counts: Record<string, number>;
  heroShipmentId: string;
  heroContainerId: string;
  durationMs: number;
}

/**
 * Attribution as it crosses the resolver boundary. Forge serializes responses as JSON, which has no
 * bigint, so the exact Shapley fractions travel as decimal strings.
 */
export type WireAttribution=Omit<Attribution, 'exact'> & { exact: { dimension: Attribution['exact'][number]['dimension']; numerator: string; denominator: string }[] };

export function toWireAttribution(a: Attribution): WireAttribution {
  return { ...a, exact: a.exact.map((e) => ({ dimension: e.dimension, numerator: e.numerator.toString(), denominator: e.denominator.toString() })) };
}

export interface ContainerComparison {
  container: Container;
  events: ContainerEvent[];
  lineTermsId: string;
  customerTermsId: string;
  gap: GapResult;
  attribution?: WireAttribution;
  charge?: ContainerCharge;
  disputes: Dispute[];
}

/** The latest billing snapshot of a shipment, and whether today's ledger still matches it. */
export interface BillingStatus {
  version: number;
  hash: string;
  createdAt: string;
  reason: string;
  totalMinor: number;
  currency: string;
  matchesLatest: boolean;
}

export interface LedgerResponse {
  asOf: string;
  state: WorkflowState;
  billing?: BillingStatus;
  shipment: Shipment;
  customer: Customer | undefined;
  line: Line | undefined;
  port: Port | undefined;
  issue?: IssueLink;
  containers: ContainerComparison[];
}

export interface HeatmapInputsResponse {
  asOf: string;
  lineTerms: Terms;
  customerTerms: Terms;
  port: Port;
  holidayCalendar?: HolidayCalendar;
  lineReason: string;
  customerReason: string;
  /** Observed dwell (pickup and return offsets in days) from closed containers, for percentiles. */
  dwell: { pickupDays: number; returnDays: number }[];
  options: { customers: Customer[]; lines: Line[]; ports: Port[] };
}

export interface ExposureResponse {
  exposure: Exposure;
  customers: Customer[];
  /** Per charge: where it lives, for drill-down links. */
  links: Record<string, { shipmentId: string; blNumber: string; issueKey?: string }>;
  window: { from: string; to: string };
}

export interface EarlyWarningRow extends EarlyWarning {
  shipmentId: string;
  blNumber: string;
  customerId: string;
  customerName: string;
  issueKey?: string;
}

export interface EarlyWarningsResponse {
  asOf: string;
  horizonDays: number;
  warnings: EarlyWarningRow[];
}

export interface SetupStatus {
  demoLoaded: boolean;
  asOf?: string;
  projectKey?: string;
  linkedIssues: number;
  heroIssueKey?: string;
  heroShipmentId?: string;
  counts: Record<string, number>;
}

export interface JiraProjectOption {
  id: string;
  key: string;
  name: string;
}

export interface UpsertTermsResponse {
  terms: Terms;
  created: boolean;
}

export interface DisputeResponse {
  dispute: Dispute;
  /** Whether the customer was told (public comment on their portal request). */
  notified?: boolean;
  notifyError?: string;
}

export interface FreezeResponse {
  snapshot: BillingSnapshot;
  created: boolean;
  /** Difference from the previous version, when a new version was created. */
  diff?: SnapshotDiff;
}

export interface SnapshotsResponse {
  shipmentId: string;
  versions: BillingSnapshot[];
  /** diffs[i] compares versions[i] with versions[i + 1]. */
  diffs: SnapshotDiff[];
  verified: { ok: true } | { ok: false; version: number; problem: string };
  /** Today's ledger against the latest version (undefined when nothing is frozen yet). */
  pending?: SnapshotDiff;
}

export interface RecordEventResponse {
  event: ContainerEvent;
  replaced: boolean;
  /** Set when the shipment had a billing snapshot: the new version, or the unchanged one. */
  billing?: FreezeResponse;
}

export interface EarlyWarningRun {
  asOf: string;
  horizonDays: number;
  warnings: number;
  posted: { shipmentId: string; issueKey?: string; warningIds: string[]; text: string; customerNotified: boolean }[];
  /** Warnings already posted on an earlier run. */
  alreadyPosted: number;
  dryRun: boolean;
  errors: string[];
}

// ---------- Teamwork Graph (metadata only) ----------

export interface GraphSyncResponse {
  at: string;
  connected: boolean;
  shipments: number;
  objects: number;
  accepted: number;
  rejected: { id: string; errors: string[] }[];
  message: string;
  error?: string;
}

export interface GraphStatusResponse {
  /** An admin has connected the connector (we hold a connection id). */
  connected: boolean;
  /** The graph SDK is available in this runtime. */
  available: boolean;
  connectionName?: string;
  connectedAt?: string;
  lastSync?: GraphSyncResponse;
}

export interface GraphRecordResponse {
  connected: boolean;
  found: boolean;
  displayName?: string;
  lastUpdatedAt?: string;
  url?: string;
  containersFound?: number;
  containersTotal?: number;
  /** INDEXED means searchable in Rovo and Atlassian Search. */
  indexStatus?: string;
  error?: string;
}

export const GraphSyncInput=z.object({ shipmentIds: z.array(z.string().min(1)).max(500).optional() }).strict();
export const GraphRecordInput=z.object({ shipmentId: z.string().min(1).optional() }).strict();

// ---------- customer portal (JSM). Never carries line costs or margins. ----------

export interface PortalCustomerRef {
  id: string;
  name: string;
}

export interface PortalContextResponse {
  configured: boolean;
  customers: PortalCustomerRef[];
  message?: string;
}

export interface PortalDispute {
  id: string;
  containerId: string;
  dayDates: string[];
  reason: string;
  status: Dispute['status'];
  amountMinor: number;
  raisedAt?: string;
  resolvedAt?: string;
  reply?: string;
  requestKey?: string;
}

export interface PortalShipment {
  shipmentId: string;
  blNumber: string;
  customerName: string;
  vesselVoyage: string;
  portName: string;
  containers: number;
  totalMinor: number;
  currency: string;
  openDisputes: number;
  /** "Return MRDU… by Wed 16 Dec to avoid detention of ₹5,000/day." */
  reminders: string[];
}

export interface PortalShipmentsResponse {
  asOf: string;
  customers: PortalCustomerRef[];
  shipments: PortalShipment[];
}

export interface PortalLedgerResponse {
  asOf: string;
  shipment: { id: string; blNumber: string; vesselVoyage: string; portName: string; timeZone: string };
  customerName: string;
  containers: CustomerContainerView[];
  disputes: PortalDispute[];
  /** Containers with an invoiced charge; days on others are still accruing and cannot be disputed yet. */
  disputableContainerIds: string[];
  billed?: { version: number; hash: string; totalMinor: number; createdAt: string };
  /** Set when the module is shown on a request that carries a Tidemark dispute. */
  focusDisputeId?: string;
}

export interface PortalDisputeResponse {
  dispute: PortalDispute;
  requestKey?: string;
  message: string;
}

export interface PortalServiceDesk {
  id: string;
  projectKey: string;
  projectName: string;
}

export interface PortalSetupResponse {
  ok: boolean;
  message: string;
  serviceDesks: PortalServiceDesk[];
  serviceDeskId?: string;
  projectKey?: string;
  requestTypeId?: string;
  requestTypeName?: string;
  organizations: { customerId: string; customerName: string; organizationId: string }[];
  previewAs?: string;
}

export interface PaymentResponse {
  payment: Payment;
}

export interface SelfTestResult {
  name: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface SelfTestResponse {
  backend: string;
  namespace: string;
  passed: number;
  failed: number;
  results: SelfTestResult[];
}
