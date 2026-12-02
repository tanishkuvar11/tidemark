import { z } from 'zod';
import { DateTime, IANAZone } from 'luxon';
import { isValidIso6346 } from './iso6346';

// ---------- primitives ----------

export const ISODateSchema=z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a date as YYYY-MM-DD')
  .refine((s) => DateTime.fromISO(s, { zone: 'UTC' }).isValid, 'Not a real calendar date');

/** An instant with an explicit zone: trailing Z or ±hh:mm. Naive local times are rejected. */
export const ISOInstantSchema=z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/, 'Expected ISO-8601 with a zone offset, e.g. 2026-12-01T10:00:00+05:30')
  .refine((s) => DateTime.fromISO(s, { setZone: true }).isValid, 'Not a valid instant');

export const IanaZoneSchema=z.string().refine((s) => IANAZone.isValidZone(s), 'Unknown IANA time zone');
export const CurrencySchema=z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 code such as INR');
export const MinorAmountSchema=z.number().int('Amounts are integers in minor units').refine(Number.isSafeInteger, 'Amount too large');

// ---------- reference data ----------

export const PortSchema=z.object({
  code: z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}$/, 'Expected a UN/LOCODE such as INNSA'),
  name: z.string().min(1),
  timeZone: IanaZoneSchema,
  holidayCalendarId: z.string().optional(),
});
export type Port=z.infer<typeof PortSchema>;

export const HolidayCalendarSchema=z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  dates: z.array(ISODateSchema),
  names: z.record(ISODateSchema, z.string()).optional(),
  illustrative: z.boolean().optional(),
});
export type HolidayCalendar=z.infer<typeof HolidayCalendarSchema>;

export const KNOWN_CONTAINER_TYPES=['20GP', '40GP', '40HC', '45HC', '20RF', '40RF'] as const;
/** Extensible: any size+type code like 20OT or 40FR is accepted; tariffs decide what is priced. */
export const ContainerTypeSchema=z.string().regex(/^\d{2}[A-Z]{2}$/, 'Expected a size/type code such as 40HC');
export type ContainerType=z.infer<typeof ContainerTypeSchema>;

export const ContainerSchema=z.object({
  id: z.string().refine(isValidIso6346, 'Not a valid ISO 6346 container number (check digit)'),
  type: ContainerTypeSchema,
  shipmentId: z.string().min(1),
});
export type Container=z.infer<typeof ContainerSchema>;

export const IMPORT_EVENT_KINDS=['DISCHARGED', 'GATE_OUT_FULL', 'GATE_IN_EMPTY'] as const;
/** Export-side kinds are modelled as extension points; only import is implemented. */
export const EXPORT_EVENT_KINDS=['GATE_OUT_EMPTY', 'GATE_IN_FULL', 'LOADED'] as const;
export const EventKindSchema=z.enum([...IMPORT_EVENT_KINDS, ...EXPORT_EVENT_KINDS]);
export type EventKind=z.infer<typeof EventKindSchema>;

export const ContainerEventSchema=z.object({
  id: z.string().min(1),
  containerId: z.string().min(1),
  kind: EventKindSchema,
  at: ISOInstantSchema,
  source: z.enum(['demo-seed', 'manual', 'import']),
  sourceRef: z.string().optional(),
});
export type ContainerEvent=z.infer<typeof ContainerEventSchema>;

// ---------- tariffs and rules ----------

export const TariffTierSchema=z
  .object({
    fromDay: z.number().int().min(1),
    toDay: z.number().int().min(1).nullable(),
    // Same cap as the engine (bug-004): keeps any ledger total an exact integer.
    ratePerDayMinor: MinorAmountSchema.refine((n) => n>=0, 'Rates cannot be negative').refine((n) => n<=1e11, 'Rate too large (at most 1,000,000,000.00 a day)'),
  })
  .refine((t) => t.toDay===null || t.toDay>=t.fromDay, { message: 'toDay must be ≥ fromDay', path: ['toDay'] });
export type TariffTier=z.infer<typeof TariffTierSchema>;

export const TierListSchema=z.array(TariffTierSchema).min(1, 'At least one tier').superRefine((tiers, ctx) => {
  tiers.forEach((t, i) => {
    const next=tiers[i + 1];
    if(next===undefined) {
      if(t.toDay!==null) ctx.addIssue({ code: 'custom', path: [i, 'toDay'], message: 'The last tier must be open-ended (toDay: null)' });
      return;
    }
    if(t.toDay===null) ctx.addIssue({ code: 'custom', path: [i, 'toDay'], message: 'Only the last tier may be open-ended' });
    else if(next.fromDay!==t.toDay + 1) ctx.addIssue({ code: 'custom', path: [i + 1, 'fromDay'], message: `Tiers must be contiguous: expected fromDay ${t.toDay + 1}` });
  });
});

export const ChargeScopeSchema=z.enum(['DEMURRAGE', 'DETENTION', 'COMBINED']);
export type ChargeScope=z.infer<typeof ChargeScopeSchema>;

/** Default clocks for import-side scopes. */
export const DEFAULT_SCOPE_EVENTS: Readonly<Record<ChargeScope, { startEvent: EventKind; endEvent: EventKind }>>={
  DEMURRAGE: { startEvent: 'DISCHARGED', endEvent: 'GATE_OUT_FULL' },
  DETENTION: { startEvent: 'GATE_OUT_FULL', endEvent: 'GATE_IN_EMPTY' },
  COMBINED: { startEvent: 'DISCHARGED', endEvent: 'GATE_IN_EMPTY' },
};

/**
 * How one charge type is calculated. Defaults are the most common conventions; see docs/DOMAIN_ASSUMPTIONS.md.
 */
export const ChargeRuleSchema=z
  .object({
    scope: ChargeScopeSchema,
    startEvent: EventKindSchema,
    endEvent: EventKindSchema,
    freeDays: z.number().int().min(0).max(365),
    dayCounting: z.enum(['CALENDAR', 'WORKING']).default('CALENDAR'),
    weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(6).default([0]),
    firstDayConvention: z.enum(['START_DAY_COUNTS', 'NEXT_DAY_COUNTS']).default('START_DAY_COUNTS'),
    partialDay: z.enum(['FULL_DAY', 'PRORATE_HOURS']).default('FULL_DAY'),
    tierNumbering: z.enum(['ABSOLUTE', 'AFTER_FREE_TIME']).default('ABSOLUTE'),
    exclusionsApplyAfterFreeTime: z.boolean().default(false),
    tiersByContainerType: z.record(ContainerTypeSchema, TierListSchema),
    currency: CurrencySchema,
  })
  .superRefine((r, ctx) => {
    if(r.startEvent===r.endEvent) ctx.addIssue({ code: 'custom', path: ['endEvent'], message: 'Start and end events must differ' });
    for(const [type, tiers] of Object.entries(r.tiersByContainerType)) {
      const first=tiers[0];
      if(!first) continue;
      if(r.tierNumbering==='AFTER_FREE_TIME' && first.fromDay!==1) {
        ctx.addIssue({ code: 'custom', path: ['tiersByContainerType', type, 0, 'fromDay'], message: 'With AFTER_FREE_TIME numbering the first tier starts at day 1' });
      }
      if(r.tierNumbering==='ABSOLUTE' && first.fromDay>r.freeDays + 1) {
        ctx.addIssue({ code: 'custom', path: ['tiersByContainerType', type, 0, 'fromDay'], message: `The first tier must start by day ${r.freeDays + 1} (the first chargeable day)` });
      }
    }
  });
export type ChargeRule=z.infer<typeof ChargeRuleSchema>;
export type ChargeRuleInput=z.input<typeof ChargeRuleSchema>;

export const TermsSchema=z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    party: z.enum(['LINE', 'CUSTOMER']),
    /** CONTRACT: negotiated with one counterparty. PORT_TARIFF: published per port. DEFAULT: fallback. */
    kind: z.enum(['CONTRACT', 'PORT_TARIFF', 'DEFAULT']).default('CONTRACT'),
    counterpartyId: z.string().min(1).optional(),
    /** Empty = applies at every port. */
    portCodes: z.array(z.string()).default([]),
    validFrom: ISODateSchema,
    validTo: ISODateSchema.optional(),
    rules: z.array(ChargeRuleSchema),
    mode: z.enum(['NEGOTIATED', 'AT_ACTUALS']).default('NEGOTIATED'),
    /** Optimistic concurrency: the stored revision; a save names the revision it started from (bug-013). */
    revision: z.number().int().min(0).optional(),
    billing: z.object({
      creditDays: z.number().int().min(0).max(730),
      invoiceTrigger: z.enum(['ON_EMPTY_RETURN', 'ON_GATE_OUT', 'MONTHLY']),
    }),
    fx: z
      .object({
        billingCurrency: CurrencySchema,
        rateSource: z.literal('MANUAL_TABLE'),
        rateDateRule: z.enum(['INVOICE_DATE', 'EVENT_DATE']),
      })
      .optional(),
    /**
     * Source clause per rule field, cited on receipts. Keys: `<SCOPE>.freeDays`, `<SCOPE>.tiers`,
     * `<SCOPE>.dayCounting`, or `<SCOPE>` as a fallback. Example: { "DEMURRAGE.tiers": "§4.2" }.
     */
    clauseRefs: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((t, ctx) => {
    if(t.mode==='NEGOTIATED' && t.rules.length===0) ctx.addIssue({ code: 'custom', path: ['rules'], message: 'Negotiated terms need at least one rule' });
    const scopes=t.rules.map((r) => r.scope);
    if(new Set(scopes).size!==scopes.length) ctx.addIssue({ code: 'custom', path: ['rules'], message: 'Each scope may appear only once' });
    if(scopes.includes('COMBINED') && scopes.some((s) => s!=='COMBINED')) {
      ctx.addIssue({ code: 'custom', path: ['rules'], message: 'COMBINED free time cannot be mixed with separate DEMURRAGE/DETENTION rules' });
    }
    if(new Set(t.rules.map((r) => r.currency)).size>1) ctx.addIssue({ code: 'custom', path: ['rules'], message: 'All rules in one Terms must use the same currency' });
    if(t.validTo!==undefined && t.validTo<t.validFrom) ctx.addIssue({ code: 'custom', path: ['validTo'], message: 'validTo is before validFrom' });
    if(t.kind==='CONTRACT' && t.counterpartyId===undefined) ctx.addIssue({ code: 'custom', path: ['counterpartyId'], message: 'A contract needs a counterparty' });
  });
export type Terms=z.infer<typeof TermsSchema>;
export type TermsInput=z.input<typeof TermsSchema>;

// ---------- parties and business records ----------

export const CustomerSchema=z.object({ id: z.string().min(1), name: z.string().min(1), creditDays: z.number().int().min(0).optional() });
export type Customer=z.infer<typeof CustomerSchema>;

export const LineSchema=z.object({ id: z.string().min(1), name: z.string().min(1), code: z.string().min(2).max(6) });
export type Line=z.infer<typeof LineSchema>;

export const ShipmentSchema=z.object({
  id: z.string().min(1),
  blNumber: z.string().min(4),
  customerId: z.string().min(1),
  lineId: z.string().min(1),
  portCode: z.string().min(5),
  vesselVoyage: z.string().min(1),
  containerIds: z.array(z.string()).min(1),
});
export type Shipment=z.infer<typeof ShipmentSchema>;

export const DisputeSchema=z.object({
  id: z.string().min(1),
  /** ContainerCharge.id */
  chargeId: z.string().min(1),
  dayDates: z.array(ISODateSchema).min(1),
  reason: z.string().min(1),
  status: z.enum(['OPEN', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED']),
  /** Customer-side amount of the disputed days, fixed when the dispute is raised. */
  amountMinor: MinorAmountSchema.optional(),
  raisedAt: ISOInstantSchema.optional(),
  resolvedAt: ISOInstantSchema.optional(),
  resolutionNote: z.string().optional(),
  /** Status history, oldest first. */
  history: z.array(z.object({ status: z.enum(['OPEN', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED']), at: ISOInstantSchema, note: z.string().optional() })).optional(),
  /** Where the dispute was raised: by ops in Jira, or by the customer in the service portal. */
  origin: z.enum(['OPS', 'PORTAL']).optional(),
  /** The JSM customer request that carries the conversation with the customer, if any. */
  requestKey: z.string().optional(),
  /** No longer written (D50: Tidemark stores no Atlassian account IDs); kept so older rows still parse. */
  raisedByAccountId: z.string().optional(),
  /** The reply sent to the customer when the dispute was decided. */
  reply: z.string().optional(),
});
export type Dispute=z.infer<typeof DisputeSchema>;

export const PaymentSchema=z.object({
  id: z.string().min(1),
  chargeRef: z.string().min(1),
  party: z.enum(['LINE', 'CUSTOMER']),
  amountMinor: MinorAmountSchema,
  currency: CurrencySchema,
  paidAt: ISOInstantSchema,
});
export type Payment=z.infer<typeof PaymentSchema>;

/**
 * The money view of one container: what the line charged the forwarder and what the forwarder bills
 * its customer. Payments reference it by id (Payment.chargeRef).
 */
export const ContainerChargeSchema=z.object({
  id: z.string().min(1),
  containerId: z.string().min(1),
  shipmentId: z.string().min(1),
  customerId: z.string().min(1),
  lineId: z.string().min(1),
  currency: CurrencySchema,
  lineAmountMinor: MinorAmountSchema,
  customerAmountMinor: MinorAmountSchema,
  /** When the clock stopped (empty return); absent while running. */
  closedAt: ISOInstantSchema.optional(),
  invoicedToCustomerAt: ISOInstantSchema.optional(),
  customerCreditDays: z.number().int().min(0),
});
export type ContainerCharge=z.infer<typeof ContainerChargeSchema>;
