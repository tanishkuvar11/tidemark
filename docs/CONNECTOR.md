# Tidemark D&D records: Teamwork Graph connector

Connector documentation required by Atlassian's connector requirements
(https://developer.atlassian.com/platform/teamwork-graph/connector-requirements-and-best-practices/).

## Data scope
- **Source system:** Tidemark's own app storage (Forge SQL) on the same site. No external system.
- **Object type:** `atlassian:document` only.
- **Objects:** one per shipment ("D&D record · BL … · customer") and one per container ("Container … · BL …").
- **Fields:** display name, URL back to the Tidemark ledger on the Jira issue, created and updated times, labels, and a
  plain-text summary built from an allowlist: bill of lading, customer and shipping line names, port, vessel and voyage,
  container numbers and type, D&D status. Each object is associated with its Jira issue key; containers name their
  shipment as parent.
- **Never included:** amounts, rates, tariffs, contract terms, gaps, margins, payments, currencies, people. A second
  check refuses any object whose text mentions them.

## Permissions handling
- `replicatesPermissions: false`. Every object is visible to everyone in the Atlassian workspace
  (`ATLASSIAN_WORKSPACE` principal). This is why only non-commercial metadata is published.

## Sync behaviour
- `syncFidelity: upsert`, `supportsIncrementalSync: true`.
- Full publish when the connector is connected (CREATED or UPDATED event) and when the demo is linked to Jira.
- Incremental: a shipment and its containers are re-published when its workflow state changes.
- On demand: Setup, Teamwork Graph, **Publish now**.

## Data deletion
- **Setup, Remove demo data** deletes Tidemark's objects from the graph before deleting the app data.
- Deleting a single shipment is not a user action in Tidemark, so there is no per-object delete outside that.
- **Disconnecting the connector** removes everything this connection ingested (Atlassian does this); Tidemark stops
  publishing when it receives the DELETED event.

## Customer controls
- Connect or disconnect in Atlassian Administration (Apps, the site, Connected apps, Tidemark, Connections).
- Publish now, and see the last result, in Tidemark's Setup.
- Remove demo data removes the objects.

## Requirements
- Connectors are available for apps installed into Jira, and need **Rovo** on the site.
- Installing an app with Teamwork Graph scopes needs an **organization admin**.
