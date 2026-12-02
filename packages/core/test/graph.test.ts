// Layer 6 gate: nothing financial ever goes to Teamwork Graph, and every object has the fields the
// connector requires (atlassian:document, per the SDK types in @forge/teamwork-graph).
import { describe, expect, it } from 'vitest';
import { containerExternalId, generateDemo, GRAPH_ALLOWED_PATHS, graphObjectsFor, graphPayloadProblems, shipmentExternalId, type GraphShipmentInput } from '../src/index';

const demo=generateDemo();
const AT='2026-12-15T10:00:00.000Z';

function inputFor(i: number, over: Partial<GraphShipmentInput>={}): GraphShipmentInput {
  const s=demo.shipments[i]!;
  return {
    shipment: s,
    containers: demo.containers.filter((c) => c.shipmentId===s.id),
    customerName: demo.customers.find((c) => c.id===s.customerId)!.name,
    lineName: demo.lines.find((l) => l.id===s.lineId)!.name,
    portName: demo.ports.find((p) => p.code===s.portCode)!.name,
    stateLabel: 'Billed',
    issueKey: `TDM-${i + 1}`,
    url: `https://example.atlassian.net/browse/TDM-${i + 1}`,
    syncedAt: AT,
    ...over,
  };
}

describe('Teamwork Graph payloads', () => {
  it('contain no amount, rate, terms or currency, and only allowlisted keys (every demo shipment)', () => {
    const all=demo.shipments.flatMap((_s, i) => graphObjectsFor(inputFor(i)));
    expect(all.length).toBe(demo.shipments.length + demo.containers.length);
    expect(graphPayloadProblems(all)).toEqual([]);
    const json=JSON.stringify(all);
    expect(json).not.toMatch(/Minor"|"rate|"terms|₹|INR/);
  });

  it('the check catches financial fields and values if anyone adds them', () => {
    const [doc]=graphObjectsFor(inputFor(0));
    expect(graphPayloadProblems([{ ...doc, amountMinor: 5_850_000 }])).toContain('key not allowed: amountMinor');
    expect(graphPayloadProblems([{ ...doc, description: 'Gap you absorb: ₹58,500' }]).join(' ')).toMatch(/forbidden word in description/);
    expect(graphPayloadProblems([{ ...doc, 'atlassian:document': { ...doc!['atlassian:document'], content: { mimeType: 'text/plain', text: 'Line rate 6500 per day' } } }]).join(' ')).toMatch(/forbidden word in atlassian:document.content.text/);
    // "Port of discharge" is not "charge": words, not substrings.
    expect(graphPayloadProblems([{ ...doc, description: 'Port of discharge: Nhava Sheva' }])).toEqual([]);
  });

  it('builds one shipment document and one per container, linked to the Jira issue', () => {
    const docs=graphObjectsFor(inputFor(0));
    const s=demo.shipments[0]!;
    const [ship, ...conts]=docs;
    expect(ship).toMatchObject({ id: shipmentExternalId(s.id), schemaVersion: '1.0', url: 'https://example.atlassian.net/browse/TDM-1', updateSequenceNumber: Date.parse(AT), associations: { set: [{ associationType: 'issueIdOrKeys', values: ['TDM-1'] }] } });
    expect(ship!.displayName).toBe(`D&D record · BL ${s.blNumber} · Brightmart Retail`);
    expect(ship!['atlassian:document'].content.text).toContain('D&D status: Billed');
    expect(conts.map((c) => c.id)).toEqual(s.containerIds.map(containerExternalId));
    for(const c of conts) {
      expect(c.parentKey).toEqual({ type: 'atlassian:document', value: { entityId: shipmentExternalId(s.id) } });
      expect(c.url).toMatch(/\?tidemarkContainer=/);
    }
    // Required base fields for atlassian:document.
    for(const d of docs) for(const k of ['schemaVersion', 'id', 'updateSequenceNumber', 'displayName', 'url', 'createdAt', 'lastUpdatedAt', 'permissions', 'atlassian:document']) expect(d, k).toHaveProperty(k);
    expect(GRAPH_ALLOWED_PATHS).toContain('atlassian:document.content.text');
  });

  it('without an issue: no association; deterministic for the same input', () => {
    const { issueKey: _k, ...noIssue }=inputFor(1);
    const docs=graphObjectsFor({ ...noIssue, url: 'https://example.atlassian.net/jira/apps/tidemark' });
    expect(docs.every((d) => d.associations===undefined)).toBe(true);
    expect(graphObjectsFor(inputFor(1))).toEqual(graphObjectsFor(inputFor(1)));
  });
});
