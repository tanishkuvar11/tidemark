// Storage port. Two implementations: MemoryRepository (tests, harness) and SqlRepository (Forge SQL).
// Every entity lives in its own table keyed by (ns, id); `ns` isolates the live data from self-tests.
import type { BillingSnapshot, Container, ContainerCharge, ContainerEvent, Customer, Dispute, HolidayCalendar, Line, Payment, Port, Shipment, Terms } from '@tidemark/core';
import type { IssueLink } from '@tidemark/contracts';

export interface EntityDef<T, C extends string> {
  table: string;
  idOf: (item: T) => string;
  /** Indexed columns that list() can filter on, extracted from the item. */
  columns: { [K in C]: (item: T) => string | null };
}

export type Where<C extends string>=Partial<Record<C, string>>;

export interface Collection<T, C extends string> {
  readonly def: EntityDef<T, C>;
  upsert(items: readonly T[]): Promise<void>;
  get(id: string): Promise<T | undefined>;
  getMany(ids: readonly string[]): Promise<T[]>;
  list(where?: Where<C>): Promise<T[]>;
  /** Rows whose indexed column equals any of the values (one round trip per chunk, not per value). */
  listIn(column: C, values: readonly string[]): Promise<T[]>;
  remove(ids: readonly string[]): Promise<void>;
  count(): Promise<number>;
}

function def<T, C extends string>(d: EntityDef<T, C>): EntityDef<T, C> {
  return d;
}

export const ENTITIES={
  ports: def<Port, never>({ table: 'tm_ports', idOf: (p) => p.code, columns: {} }),
  holidayCalendars: def<HolidayCalendar, never>({ table: 'tm_holiday_calendars', idOf: (h) => h.id, columns: {} }),
  lines: def<Line, never>({ table: 'tm_lines', idOf: (l) => l.id, columns: {} }),
  customers: def<Customer, never>({ table: 'tm_customers', idOf: (c) => c.id, columns: {} }),
  terms: def<Terms, 'party' | 'counterparty_id'>({ table: 'tm_terms', idOf: (t) => t.id, columns: { party: (t) => t.party, counterparty_id: (t) => t.counterpartyId ?? null } }),
  shipments: def<Shipment, 'customer_id' | 'line_id' | 'port_code'>({ table: 'tm_shipments', idOf: (s) => s.id, columns: { customer_id: (s) => s.customerId, line_id: (s) => s.lineId, port_code: (s) => s.portCode } }),
  containers: def<Container, 'shipment_id'>({ table: 'tm_containers', idOf: (c) => c.id, columns: { shipment_id: (c) => c.shipmentId } }),
  events: def<ContainerEvent, 'container_id' | 'kind'>({ table: 'tm_events', idOf: (e) => e.id, columns: { container_id: (e) => e.containerId, kind: (e) => e.kind } }),
  charges: def<ContainerCharge, 'container_id' | 'customer_id'>({ table: 'tm_charges', idOf: (c) => c.id, columns: { container_id: (c) => c.containerId, customer_id: (c) => c.customerId } }),
  payments: def<Payment, 'charge_ref'>({ table: 'tm_payments', idOf: (p) => p.id, columns: { charge_ref: (p) => p.chargeRef } }),
  disputes: def<Dispute, 'charge_id' | 'status'>({ table: 'tm_disputes', idOf: (d) => d.id, columns: { charge_id: (d) => d.chargeId, status: (d) => d.status } }),
  issueLinks: def<IssueLink, 'issue_key'>({ table: 'tm_issue_links', idOf: (l) => l.shipmentId, columns: { issue_key: (l) => l.issueKey } }),
  snapshots: def<BillingSnapshot, 'shipment_id'>({ table: 'tm_snapshots', idOf: (x) => x.id, columns: { shipment_id: (x) => x.shipmentId } }),
};

type Defs=typeof ENTITIES;
type ItemOf<D>=D extends EntityDef<infer T, infer _C> ? T : never;
// Infer both parameters: matching T against unknown fails (parameter variance) and made C never, so
// column names in list() filters went unchecked.
type ColsOf<D>=D extends EntityDef<infer _T, infer C> ? C : never;
export type Collections={ [K in keyof Defs]: Collection<ItemOf<Defs[K]>, ColsOf<Defs[K]>> };

export interface Repository extends Collections {
  readonly backend: string;
  readonly namespace: string;
  /** Small JSON settings and markers. */
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta<T>(key: string, value: T): Promise<void>;
  /**
   * Atomically claims keys for an owner. Succeeds only if no key is held by another owner (keys the
   * same owner already holds count as claimed); on failure nothing stays claimed by this call.
   * Serialises racing requests across Forge invocations (bug-011, bug-012).
   */
  claim(keys: readonly string[], owner: string): Promise<boolean>;
  /** Releases the keys this owner holds. */
  release(keys: readonly string[], owner: string): Promise<void>;
  /** Ids of containers with no GATE_IN_EMPTY event yet (clocks still running). */
  openContainerIds(): Promise<string[]>;
  /** Deletes everything in this namespace. */
  clearAll(): Promise<void>;
}

export const ENTITY_KEYS=Object.keys(ENTITIES) as (keyof Defs)[];
