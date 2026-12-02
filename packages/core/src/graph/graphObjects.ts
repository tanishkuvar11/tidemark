// Teamwork Graph objects for Tidemark shipments and containers (atlassian:document, linked to the
// shipment's Jira issue). Metadata and relationships only: the connector terms forbid regulated
// financial data, so amounts, rates, contract terms and invoices stay in app storage. Every field that
// may leave the app is on the allowlist below, and a test walks real payloads against it.
import type { Container, Shipment } from '../model/schemas';

export const GRAPH_OBJECT_TYPE='atlassian:document';

/** Every key that may appear anywhere in a graph payload (dotted paths, arrays as []). */
export const GRAPH_ALLOWED_PATHS: readonly string[]=[
  'schemaVersion',
  'id',
  'updateSequenceNumber',
  'displayName',
  'description',
  'url',
  'createdAt',
  'lastUpdatedAt',
  'permissions',
  'permissions.accessControls',
  'permissions.accessControls[]',
  'permissions.accessControls[].principals',
  'permissions.accessControls[].principals[]',
  'permissions.accessControls[].principals[].type',
  'parentKey',
  'parentKey.type',
  'parentKey.value',
  'parentKey.value.entityId',
  'associations',
  'associations.lastUpdatedAt',
  'associations.set',
  'associations.set[]',
  'associations.set[].associationType',
  'associations.set[].values',
  'associations.set[].values[]',
  'atlassian:document',
  'atlassian:document.type',
  'atlassian:document.type.category',
  'atlassian:document.type.mimeType',
  'atlassian:document.content',
  'atlassian:document.content.mimeType',
  'atlassian:document.content.text',
  'atlassian:document.labels',
  'atlassian:document.labels[]',
];

/** Words that must never appear in a key or a value sent to the graph (financial data, terms). */
export const GRAPH_FORBIDDEN=/\b(amounts?|minor|rates?|prices?|costs?|tariffs?|terms|invoices?|credits?|currenc(y|ies)|gaps?|float|margins?|payments?|charges?|paise|rupees?|INR|USD|EUR)\b|[₹$€£]/i;

export interface GraphShipmentInput {
  shipment: Shipment;
  containers: readonly Container[];
  customerName: string;
  lineName: string;
  portName: string;
  /** Human D&D state, e.g. "Billed". */
  stateLabel: string;
  issueKey?: string;
  /** Where the object links to (the Jira issue, or the Tidemark page when there is none). */
  url: string;
  /** When Tidemark synced; also the update sequence (monotonic per sync). */
  syncedAt: string;
}

export interface GraphDocument {
  schemaVersion: '1.0';
  id: string;
  updateSequenceNumber: number;
  displayName: string;
  description: string;
  url: string;
  createdAt: string;
  lastUpdatedAt: string;
  permissions: { accessControls: { principals: { type: 'ATLASSIAN_WORKSPACE' }[] }[] };
  parentKey?: { type: typeof GRAPH_OBJECT_TYPE; value: { entityId: string } };
  associations?: { lastUpdatedAt: string; set: { associationType: 'issueIdOrKeys'; values: string[] }[] };
  'atlassian:document': { type: { category: 'DOCUMENT'; mimeType: 'text/plain' }; content: { mimeType: 'text/plain'; text: string }; labels: string[] };
}

export const shipmentExternalId=(shipmentId: string) => `tidemark-shipment-${shipmentId}`;
export const containerExternalId=(containerId: string) => `tidemark-container-${containerId}`;

function mix(containers: readonly Container[]): string {
  const counts=new Map<string, number>();
  for(const c of containers) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  return [...counts.entries()].map(([t, n]) => `${n}×${t}`).join(' + ');
}

/** The shipment document and one document per container, linked to the shipment's Jira issue. */
export function graphObjectsFor(input: GraphShipmentInput): GraphDocument[] {
  const { shipment: s, containers }=input;
  const seq=Date.parse(input.syncedAt);
  const base={
    schemaVersion: '1.0' as const,
    updateSequenceNumber: seq,
    createdAt: input.syncedAt,
    lastUpdatedAt: input.syncedAt,
    // Everyone in this Atlassian workspace (the data is metadata only).
    permissions: { accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' as const }] }] },
    ...(input.issueKey ? { associations: { lastUpdatedAt: input.syncedAt, set: [{ associationType: 'issueIdOrKeys' as const, values: [input.issueKey] }] } } : {}),
  };
  const labels=['tidemark', 'demurrage-and-detention'];
  const shipmentText=[
    `Bill of lading ${s.blNumber}`,
    `Customer: ${input.customerName}`,
    `Shipping line: ${input.lineName}`,
    `Port of discharge: ${input.portName}`,
    `Vessel and voyage: ${s.vesselVoyage}`,
    `Containers: ${containers.map((c) => `${c.id} (${c.type})`).join(', ')}`,
    `D&D status: ${input.stateLabel}`,
    ...(input.issueKey ? [`Jira issue: ${input.issueKey}`] : []),
  ].join('\n');
  const shipmentDoc: GraphDocument={
    ...base,
    id: shipmentExternalId(s.id),
    displayName: `D&D record · BL ${s.blNumber} · ${input.customerName}`,
    description: `${mix(containers)} at ${input.portName} with ${input.lineName}. D&D status: ${input.stateLabel}.`,
    url: input.url,
    'atlassian:document': { type: { category: 'DOCUMENT', mimeType: 'text/plain' }, content: { mimeType: 'text/plain', text: shipmentText }, labels },
  };
  const containerDocs: GraphDocument[]=containers.map((c) => ({
    ...base,
    id: containerExternalId(c.id),
    displayName: `Container ${c.id} · BL ${s.blNumber}`,
    description: `${c.type} container on BL ${s.blNumber} (${input.customerName}, ${input.lineName}, ${input.portName}).`,
    url: `${input.url}${input.url.includes('?') ? '&' : '?'}tidemarkContainer=${encodeURIComponent(c.id)}`,
    parentKey: { type: GRAPH_OBJECT_TYPE, value: { entityId: shipmentExternalId(s.id) } },
    'atlassian:document': {
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: [`Container ${c.id} (${c.type})`, `Bill of lading ${s.blNumber}`, `Customer: ${input.customerName}`, `Shipping line: ${input.lineName}`, `Port of discharge: ${input.portName}`].join('\n') },
      labels,
    },
  }));
  return [shipmentDoc, ...containerDocs];
}

/** Every dotted path in a value (arrays as []), for the allowlist check. */
export function graphPaths(v: unknown, prefix=''): string[] {
  if(Array.isArray(v)) return [prefix, ...v.flatMap((x) => graphPaths(x, `${prefix}[]`))].filter(Boolean);
  if(v && typeof v==='object') return Object.entries(v).flatMap(([k, x]) => [prefix ? `${prefix}.${k}` : k, ...graphPaths(x, prefix ? `${prefix}.${k}` : k)].filter((p, i, a) => a.indexOf(p)===i));
  return [];
}

/** Problems with a payload: keys off the allowlist, or forbidden (financial) words in keys or values. */
export function graphPayloadProblems(objects: readonly unknown[]): string[] {
  const allowed=new Set(GRAPH_ALLOWED_PATHS);
  const problems: string[]=[];
  for(const o of objects) {
    for(const p of graphPaths(o)) if(!allowed.has(p)) problems.push(`key not allowed: ${p}`);
    const walk=(v: unknown, path: string) => {
      if(typeof v==='string') {
        // Only free text is checked for words; ids and URLs are identifiers.
        if(path!=='url' && path!=='id' && !path.endsWith('entityId') && GRAPH_FORBIDDEN.test(v)) problems.push(`forbidden word in ${path}: "${v.slice(0, 60)}"`);
      } else if(Array.isArray(v)) v.forEach((x) => walk(x, `${path}[]`));
      else if(v && typeof v==='object') for(const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
    };
    walk(o, '');
  }
  return problems;
}
