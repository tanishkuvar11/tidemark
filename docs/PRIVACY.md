# Tidemark: privacy and data handling

Tidemark is a Forge app that calls no service outside Atlassian. The manifest declares no external fetch and no
remote backend, so Tidemark sends no data off the customer's Atlassian site.

`forge eligibility` reports the app as **not eligible** for the Runs on Atlassian badge for one reason: the
manifest has a web trigger (`tidemark-selftest`), and Forge treats any web trigger as a possible egress path. That
trigger runs the platform self-test on a separate, namespaced test dataset and answers only with pass/fail lines. It
requires a secret token, and it never returns customer data (DECISIONS D49).

## What is stored, where, and why

| Where | What | Why |
|---|---|---|
| **Forge SQL** (app storage on the site; tables `tm_*`) | Ports, holiday calendars, shipping lines, customers (company names), D&D terms, shipments, containers, container events (gate-in/out times with notes), charges, payments, disputes, billing snapshots, issue links, small settings (`tm_meta`), short-lived locks (`tm_claims`) | Working data for the calculations. Money is in integer minor units. Every row is namespaced, so the self-test never touches real data. |
| **Disputes** (Forge SQL) | The days disputed, the reason the customer typed, the JSM request key, and the decision note | To post the decision back to the right request. |
| **Jira issues** (the site's Jira) | One issue per shipment: summary, labels, an issue property linking it to the Tidemark shipment, and comments (early warnings, dispute notes) | So the team works on shipments in Jira, where they already are. |
| **Jira Service Management** | One organization per customer, dispute requests, and replies on those requests | Customers see their own statement and disputes in the portal. Membership of an organization decides which customer a portal user is. |
| **Teamwork Graph** (the site's graph, only after an admin connects the connector) | Metadata only: bill of lading, customer and line names, port, vessel and voyage, container numbers and type, D&D status, and a link to the Jira issue | So Rovo Search, Rovo Chat and Smart Links can find shipments. See below. |
| **Forge logs** | Operational lines (graph sync counts, connector events, errors). No amounts, terms or personal data are logged. | Troubleshooting. |

## Why the graph only holds metadata

Teamwork Graph objects are visible to **everyone on the site** (`ATLASSIAN_WORKSPACE`) and can be read by Rovo.
A forwarder's negotiated rates, line costs, gaps and margins are commercially sensitive, and portal customers must
never see another customer's terms or the line's costs. So nothing with money in it goes to the graph:

- An allowlist of fields builds each object (`graphObjects.ts`: `GRAPH_ALLOWED_PATHS`).
- A second check rejects any payload containing money words or currency symbols (`GRAPH_FORBIDDEN`), and the sync
  refuses to send a payload that fails either check.
- Tests cover both checks (`packages/core/test/graph.test.ts`, `app/test/graph.test.ts`).

## Customer and line data are separated on the server

- The customer portal runs as a **separate Forge function** (`portal-resolver`) that defines only four handlers:
  `portalContext`, `portalShipments`, `portalLedger` and `portalRaiseDispute`. The ops handlers do not exist there.
- The portal handlers work out the customer from the caller's **JSM organization**, never from the request payload. They
  return only customer-side days and totals. Another customer's shipment gets the same answer as a missing one.
- Ops handlers refuse portal accounts (customer, unlicensed, anonymous) with `FORBIDDEN`, even if called directly.
- Tests: `app/test/l5.test.ts` (separation, refusals), `harness/e2e/l5.spec.ts` (no line cost, gap or margin text on
  the portal page).

## Permissions (scopes)

Each scope is the narrowest **current** (non-Beta) scope that Atlassian's REST API specification lists for the calls
Tidemark makes (checked against the published OpenAPI specs; see DECISIONS D48).

| Scope | Used for |
|---|---|
| `storage:app` | Forge SQL |
| `read:jira-work` | Read projects, issue types, issue properties; search Tidemark issues |
| `write:jira-work` | Create the shipment issues, set labels and properties, add comments |
| `manage:jira-configuration` | **Only** to create the `TDM` demo project in one click. Without it, Setup asks for an existing project. |
| `read:servicedesk-request` | List service spaces and request types |
| `write:servicedesk-request` | Raise dispute requests and post replies |
| `manage:servicedesk-customer` | Create customer organizations, add them to the service space, add users, look up a portal user's organizations |
| `read:object:jira`, `write:object:jira`, `delete:object:jira` | Teamwork Graph: publish, read back and remove the metadata records |

## Personal data

Tidemark stores **no personal data** in app storage: no Atlassian account IDs, names or email addresses (DECISIONS D50).
Who raised a portal dispute is recorded by Jira Service Management on the request itself. Which customer a portal user
belongs to is read live from their JSM organization on every call and never copied. Customers and lines are companies.
The free-text fields (dispute reasons, event notes, decision notes) hold whatever people type; the screens ask for
operational facts.

## Removing data

- **Setup → Remove demo data** deletes Tidemark's rows and its Teamwork Graph records. Jira issues and JSM requests
  stay, because they belong to the site, and an admin can delete them.
- **Uninstalling** the app: Forge keeps app storage for a retention period, then deletes it (Atlassian's hosted
  storage data lifecycle). The graph records can be removed first with Remove demo data, or by disconnecting the
  connector.

## Secrets

The repository holds no secrets. The self-test web trigger checks a token stored as an encrypted Forge variable
(`SELFTEST_TOKEN`). Local files with credentials (`.env.local`, `.env.selftest.local`) are git-ignored. A scan of
the full git history found no tokens.
