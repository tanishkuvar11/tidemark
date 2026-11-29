// Billing snapshots: when ops marks a shipment ready to bill, the customer-side ledger is frozen into an
// immutable, versioned record. Each version carries a content hash and a chain hash over the previous
// version, so an invoice can be defended ("this is exactly what we billed, and nothing changed since")
// and any later edit shows up as a new version with a day-level diff.
import type { ChargeScope } from '../model/schemas';
import type { ReceiptStatus } from '../engine/types';
import type { CustomerContainerView } from './customerView';
import { canonicalJson, sha256Hex } from './sha256';

export interface SnapshotDay {
  date: string;
  scope: ChargeScope;
  status: ReceiptStatus;
  tierIndex?: number;
  rateMinor?: number;
  amountMinor: number;
}

export interface SnapshotContainer {
  containerId: string;
  containerType: string;
  termsId: string;
  totalMinor: number;
  days: SnapshotDay[];
}

/** What is billed. Deliberately excludes asOf and explanations, so re-rendering does not change it. */
export interface SnapshotContent {
  shipmentId: string;
  blNumber: string;
  customerId: string;
  currency: string;
  totalMinor: number;
  containers: SnapshotContainer[];
}

export interface BillingSnapshot {
  id: string;
  shipmentId: string;
  version: number;
  createdAt: string;
  createdBy?: string;
  /** Why this version exists, e.g. "Marked ready to bill" or "Gate-in empty corrected". */
  reason: string;
  /** Ledger clock the snapshot was computed at. */
  asOf: string;
  contentHash: string;
  prevHash: string | null;
  /** sha256 over {version, prevHash, contentHash}: changing any earlier version breaks the chain. */
  hash: string;
  content: SnapshotContent;
}

export function snapshotContent(shipment: { id: string; blNumber: string; customerId: string }, views: readonly CustomerContainerView[]): SnapshotContent {
  const containers=[...views]
    .sort((a, b) => (a.containerId<b.containerId ? -1 : a.containerId>b.containerId ? 1 : 0))
    .map((v) => ({
      containerId: v.containerId,
      containerType: v.containerType,
      termsId: v.termsId,
      totalMinor: v.totalMinor,
      days: v.days
        .map((d) => ({ date: d.date, scope: d.scope, status: d.status, ...(d.tierIndex!==undefined ? { tierIndex: d.tierIndex } : {}), ...(d.rateMinor!==undefined ? { rateMinor: d.rateMinor } : {}), amountMinor: d.amountMinor }))
        .sort((a, b) => (a.scope===b.scope ? (a.date<b.date ? -1 : a.date>b.date ? 1 : 0) : a.scope<b.scope ? -1 : 1)),
    }));
  const currencies=[...new Set(views.map((v) => v.currency))];
  if(currencies.length>1) throw new Error(`A billing snapshot needs one currency; got ${currencies.join(', ')}.`);
  return {
    shipmentId: shipment.id,
    blNumber: shipment.blNumber,
    customerId: shipment.customerId,
    currency: currencies[0] ?? 'INR',
    totalMinor: containers.reduce((s, c) => s + c.totalMinor, 0),
    containers,
  };
}

export function contentHash(content: SnapshotContent): string {
  return sha256Hex(canonicalJson(content));
}

function chainHash(version: number, prevHash: string | null, cHash: string): string {
  return sha256Hex(canonicalJson({ version, prevHash, contentHash: cHash }));
}

/**
 * Next snapshot for a shipment. Returns `created: false` (and the previous snapshot) when the content
 * is unchanged, so freezing twice never makes a duplicate version.
 */
export function nextSnapshot(
  previous: BillingSnapshot | undefined,
  content: SnapshotContent,
  meta: { id: string; createdAt: string; createdBy?: string; reason: string; asOf: string },
): { snapshot: BillingSnapshot; created: boolean } {
  const cHash=contentHash(content);
  if(previous && previous.contentHash===cHash) return { snapshot: previous, created: false };
  if(previous && previous.shipmentId!==content.shipmentId) throw new Error('nextSnapshot: previous snapshot belongs to another shipment');
  const version=(previous?.version ?? 0) + 1;
  const prevHash=previous?.hash ?? null;
  return {
    created: true,
    snapshot: {
      id: meta.id,
      shipmentId: content.shipmentId,
      version,
      createdAt: meta.createdAt,
      ...(meta.createdBy ? { createdBy: meta.createdBy } : {}),
      reason: meta.reason,
      asOf: meta.asOf,
      contentHash: cHash,
      prevHash,
      hash: chainHash(version, prevHash, cHash),
      content,
    },
  };
}

/** Checks every version's hashes and links. Returns the first broken version, if any. */
export function verifySnapshots(versions: readonly BillingSnapshot[]): { ok: true } | { ok: false; version: number; problem: string } {
  const sorted=[...versions].sort((a, b) => a.version - b.version);
  let prev: BillingSnapshot | undefined;
  for(const s of sorted) {
    if(s.version!==(prev?.version ?? 0) + 1) return { ok: false, version: s.version, problem: `version ${s.version} follows ${prev?.version ?? 0}` };
    if(contentHash(s.content)!==s.contentHash) return { ok: false, version: s.version, problem: 'content does not match its hash (edited after freezing)' };
    if(s.prevHash!==(prev?.hash ?? null)) return { ok: false, version: s.version, problem: 'does not link to the previous version' };
    if(chainHash(s.version, s.prevHash, s.contentHash)!==s.hash) return { ok: false, version: s.version, problem: 'chain hash is wrong' };
    prev=s;
  }
  return { ok: true };
}

export interface SnapshotDayChange {
  containerId: string;
  scope: ChargeScope;
  date: string;
  before?: SnapshotDay;
  after?: SnapshotDay;
  deltaMinor: number;
}

export interface SnapshotDiff {
  fromVersion: number;
  toVersion: number;
  totalDeltaMinor: number;
  changes: SnapshotDayChange[];
  containersAdded: string[];
  containersRemoved: string[];
}

/** Day-level differences between two versions (only days whose status, tier, rate or amount changed). */
export function diffSnapshots(a: BillingSnapshot, b: BillingSnapshot): SnapshotDiff {
  const key=(c: string, d: SnapshotDay) => `${c}|${d.scope}|${d.date}`;
  const index=(s: BillingSnapshot) => {
    const m=new Map<string, { containerId: string; day: SnapshotDay }>();
    for(const c of s.content.containers) for(const d of c.days) m.set(key(c.containerId, d), { containerId: c.containerId, day: d });
    return m;
  };
  const ia=index(a);
  const ib=index(b);
  const changes: SnapshotDayChange[]=[];
  for(const k of [...new Set([...ia.keys(), ...ib.keys()])].sort()) {
    const x=ia.get(k);
    const y=ib.get(k);
    if(x && y && canonicalJson(x.day)===canonicalJson(y.day)) continue;
    const ref=(y ?? x) as { containerId: string; day: SnapshotDay };
    changes.push({
      containerId: ref.containerId,
      scope: ref.day.scope,
      date: ref.day.date,
      ...(x ? { before: x.day } : {}),
      ...(y ? { after: y.day } : {}),
      deltaMinor: (y?.day.amountMinor ?? 0) - (x?.day.amountMinor ?? 0),
    });
  }
  const ca=new Set(a.content.containers.map((c) => c.containerId));
  const cb=new Set(b.content.containers.map((c) => c.containerId));
  return {
    fromVersion: a.version,
    toVersion: b.version,
    totalDeltaMinor: b.content.totalMinor - a.content.totalMinor,
    changes,
    containersAdded: [...cb].filter((c) => !ca.has(c)),
    containersRemoved: [...ca].filter((c) => !cb.has(c)),
  };
}
