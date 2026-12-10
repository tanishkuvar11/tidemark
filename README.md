# Tidemark

**Every D&D day has a receipt.**

Tidemark is an Atlassian Forge app for freight forwarders. It explains container **demurrage and detention (D&D)**
day by day: what the shipping line charges, what the customer's contract lets the forwarder recover, and the gap
between the two. It lives in Jira and Jira Service Management and publishes its records to the Teamwork Graph.

Built for **Atlassian Codegeist 2026**, category *Apps for Specialized Industries*, bonus *Best apps with Teamwork
Graph integration*.

**Install:** [installation link](https://developer.atlassian.com/console/install/eb3ab8df-4547-4320-a7a8-e87cbe1ea09c?signature=AYABeHywwIDJ7vU%2Bqn7aUDb03FMAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBaFr%2BwKxoaIFbU%2Bz1zzfbPwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDE7gp73DtGcf%2F%2BamuwIBEIA7Ak9nrCYSUk7WGkIkyJHyRg3XF6IHsEStii1ubJpVlRBgMR5wZ%2FD9EVKunoFPMaSYKH2I%2B7xFwyG9CZYAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEI5h%2FbHdb7qjkLAGM9oVYCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMaTmaWEtWK7Ma0xfAAgEQgDv03TpNpuuvWrJJn61I9WVQp6lueiK704Pc3QqwK6q%2BPgZWgbiOfsoRZ3oIOH2JI1W5VWpjZRsEy9ip1AAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXJyip0raT8uPE63wd9%2BcoUAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxY6qDLqPclNzqg9XkCARCAO3tDoOWT6daWR8LVg3xme6VusCfc0lxIBOKivL%2FpJ967lDo0yIQ%2FEKmYQUIe0U1B6tzAESkFSs1sziBXAgAAAAAMAAAQAAAAAAAAAAAAAAAAAOkk4dYprY4gQk5UbKpPVt%2F%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLqpEsDXZllZrpqFkKzgNnoqTRynt4LFCxx9NiNd54KPTBTaK1nFE0N0uH2Afu%2Fe8ABvSx%2BTz65oW%2FehDh7xNz%2BPsw%3D&product=jira) (an organization admin installs it; see [Testing it](#testing-it)).

![The Evidence Ledger: line charges, what the customer pays, and the gap, with a receipt for every day](docs/screens/debug/project-ledger-light-1440.png)

## The problem

When a container sits too long at the port (demurrage) or the customer keeps it too long (detention), the shipping
line charges the forwarder by the day. The forwarder pays the line now and recovers the money from its customer
later, under a **different contract**: different free days, different rates, different counting rules (calendar or
working days, holidays, when the clock starts). Nobody sees the mismatch until the invoices disagree.

In Tidemark's demo, one shipment of three 40-foot containers at Nhava Sheva cost the forwarder **₹2,62,500** in line
charges, of which only **₹87,000** can be billed to the customer. The forwarder absorbs **₹1,75,500**, and on one
container alone **₹58,500**. Every figure has a day-by-day receipt.

## How it works

| Where | What the team gets |
|---|---|
| **Gap Simulator** (project page) | Line terms and customer terms side by side. A loss map shows the gap for every pickup and return day; edit a free day or a rate and it updates as you type. **Why?** breaks a gap into its causes; **Fix the quote** proposes the smallest change to the customer terms that closes it. |
| **Evidence Ledger** (issue panel and project page) | For each container, a calendar strip of every day: free, charged at which tier, or not counted (holiday, weekly off day). Each day opens a receipt with the rule that applied. Correct an event (a gate log time) and the ledger, the billing snapshot and its diff update. |
| **Billing snapshots** | "Mark ready to bill" freezes what the customer will be invoiced, as a hash-chained version with a day-level diff against the previous one. |
| **Disputes** | Ops select charged days and raise a dispute. In the **customer portal** (Jira Service Management) customers see only their own days and totals, dispute specific days, and get the decision on their request. |
| **Exposure** (project page) | Money paid to lines and not yet recovered (the float), its financing cost, ageing by customer, and containers about to start costing money. |
| **Daily early warnings** (scheduled trigger) | Every day, a comment on each shipment issue whose containers start charging within 72 hours, and a reminder to the customer on their open portal request. |
| **Teamwork Graph** (connector) | Shipments and containers are published as records linked to their Jira issues, so Rovo Search, Rovo Chat and Smart Links can find them. Only metadata: amounts, rates and contract terms never leave Tidemark. |

All D&D arithmetic is a pure TypeScript engine (`packages/core`): integer money in minor units, explicit IANA time
zones, and no Forge imports, so it is tested exhaustively outside Forge.

## Architecture

```mermaid
flowchart LR
  subgraph Jira["Jira and Jira Service Management"]
    PP["Project page: Simulator, Ledger, Exposure, Setup"]
    IP["Issue panel: Evidence Ledger"]
    PS["Portal: D&D statement and request detail"]
  end
  subgraph Forge["Forge platform"]
    R["resolver function (ops)"]
    PR["portal-resolver function (customers only)"]
    ST["scheduled trigger: early warnings"]
    GC["graph:connector: Tidemark D&D records"]
    CORE["@tidemark/core: pure D&D engine"]
    SQL[("Forge SQL")]
  end
  TG[("Teamwork Graph")]
  ROVO["Rovo Search and Chat, Smart Links"]
  PP --> R
  IP --> R
  PS --> PR
  R --> CORE
  PR --> CORE
  ST --> CORE
  R --> SQL
  PR --> SQL
  ST --> SQL
  R -- "issues, labels, properties, comments" --> Jira
  PR -- "organizations, requests, replies" --> Jira
  R -- "setObjects and read back" --> TG
  GC -. "connection events" .-> R
  TG --> ROVO
```

- **Two resolver functions.** The portal runs as its own function exposing only four customer handlers, and it
  decides who the customer is from their JSM organization, never from the request. Ops handlers refuse portal
  accounts. Customers never receive a line cost, gap or margin.
- **Forge SQL** holds the working data (ports, terms, shipments, containers, events, charges, payments, disputes,
  snapshots), with migrations on install and upgrade.
- **No egress.** Tidemark calls only Atlassian APIs. See [docs/PRIVACY.md](docs/PRIVACY.md).

### Atlassian modules used

| Module | Key | Purpose |
|---|---|---|
| `jira:projectPage` | `tidemark-project-page` | Gap Simulator, Evidence Ledger, Exposure, Setup and the guided tour |
| `jira:issuePanel` | `tidemark-ledger-panel` | The Evidence Ledger on each shipment issue |
| `jiraServiceManagement:portalSubheader` | `tidemark-portal-statement` | The customer's D&D statement on the portal |
| `jiraServiceManagement:portalRequestDetail` | `tidemark-portal-request` | The disputed shipment's days on a dispute request |
| `graph:connector` | `tidemark-graph` | Publishes shipments and containers to the Teamwork Graph |
| `scheduledTrigger` | `tidemark-early-warnings` | Daily early warnings |
| `trigger` | `tidemark-lifecycle` | SQL migrations on install and upgrade |
| `sql` | `main` | Forge SQL storage |
| `webtrigger` | `tidemark-selftest` | Token-protected self-test on real Forge SQL (separate test namespace) |

## How Tidemark uses the Teamwork Graph

- **Writes:** each shipment and each container becomes an `atlassian:document` object through the
  `graph:connector` module (`@forge/teamwork-graph` `setObjects`), associated with its Jira issue key, so the record
  appears next to the issue and in Rovo. The demo publishes 130 records (40 shipments, 90 containers).
- **Keeps it current:** records are re-published when the connector connects, when a shipment's workflow state
  changes, when the demo is linked to Jira, and on demand from Setup. Remove demo data deletes them.
- **Reads back:** the issue panel's Teamwork Graph card reads the shipment's record and its containers back from the
  graph (`getObjectByExternalId`, `getObjectIndexStatusByExternalId`), and the self-test checks the round trip.
- **Safe by construction:** graph objects are visible to everyone on the site, so each one is built from an allowlist
  of fields, and a second check refuses any record that mentions an amount, rate, currency or margin.
- **Setup:** an admin connects the connector once (Atlassian Administration, then Connected apps, Tidemark,
  Connections, *Tidemark D&D records*, Connect). Connectors need Rovo on the site. Connector documentation:
  [docs/CONNECTOR.md](docs/CONNECTOR.md).

## Testing it

1. An **organization admin** (required for apps with Teamwork Graph scopes) opens the [installation link](https://developer.atlassian.com/console/install/eb3ab8df-4547-4320-a7a8-e87cbe1ea09c?signature=AYABeHywwIDJ7vU%2Bqn7aUDb03FMAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBaFr%2BwKxoaIFbU%2Bz1zzfbPwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDE7gp73DtGcf%2F%2BamuwIBEIA7Ak9nrCYSUk7WGkIkyJHyRg3XF6IHsEStii1ubJpVlRBgMR5wZ%2FD9EVKunoFPMaSYKH2I%2B7xFwyG9CZYAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEI5h%2FbHdb7qjkLAGM9oVYCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMaTmaWEtWK7Ma0xfAAgEQgDv03TpNpuuvWrJJn61I9WVQp6lueiK704Pc3QqwK6q%2BPgZWgbiOfsoRZ3oIOH2JI1W5VWpjZRsEy9ip1AAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXJyip0raT8uPE63wd9%2BcoUAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxY6qDLqPclNzqg9XkCARCAO3tDoOWT6daWR8LVg3xme6VusCfc0lxIBOKivL%2FpJ967lDo0yIQ%2FEKmYQUIe0U1B6tzAESkFSs1sziBXAgAAAAAMAAAQAAAAAAAAAAAAAAAAAOkk4dYprY4gQk5UbKpPVt%2F%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLqpEsDXZllZrpqFkKzgNnoqTRynt4LFCxx9NiNd54KPTBTaK1nFE0N0uH2Afu%2Fe8ABvSx%2BTz65oW%2FehDh7xNz%2BPsw%3D&product=jira), picks the site and approves the permissions.
2. Open any space, then its **Tidemark** tab, and choose **Load demo data** (about 20 seconds). This creates a
   project **TDM** with one issue per shipment. All names are fictional.
3. Follow the four-step tour. **Open the ledger** shows the featured shipment straight away.
4. Optional: the customer portal needs a Jira Service Management space (Setup explains); the Teamwork Graph needs
   Rovo on the site and the one-time Connect step above.

Full judge instructions: [docs/SUBMISSION.md](docs/SUBMISSION.md#testing-instructions).

## Quality

| Measure | Result |
|---|---|
| Unit and integration tests (Vitest) | **442**, plus 2 performance tests at 2,200 containers |
| Golden cases (hand-derived D&D scenarios) | **58** |
| Property-based tests (fast-check) | **28**, plus metamorphic tests and an independent oracle |
| Browser tests (Playwright, incl. axe accessibility in light and dark themes) | **99** |
| Coverage (core and app) | **96.8%** statements, 88.9% branches |
| Mutation score (Stryker, engine and calendar) | **93.7%** |
| Live self-test on Forge SQL | 20 of 20, on development and production |
| Scale | every screen ready within 0.5 s of its data at 2,200 containers |

The debug and hardening pass is written up in [docs/DEBUG_REPORT.md](docs/DEBUG_REPORT.md) (17 bugs found and fixed,
each with a failing test first). Design decisions: [docs/DECISIONS.md](docs/DECISIONS.md). Domain assumptions that
need an expert's confirmation: [docs/DOMAIN_ASSUMPTIONS.md](docs/DOMAIN_ASSUMPTIONS.md).

## Running it yourself

```bash
npm install
npm test               # unit, integration and performance tests
npm run test:coverage  # coverage for core and app
cd harness && npx playwright test   # browser tests against the real resolvers on an in-memory store
cd app && forge deploy && forge install
```

Repository layout: `packages/core` (the engine), `packages/contracts` (resolver types and schemas), `app` (Forge
functions, storage, Jira, JSM and graph adapters, the Custom UI in `app/static`), `harness` (Playwright with a mock
Forge bridge), `docs`.
