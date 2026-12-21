# Devpost submission text

Copy each section into the matching field of the Codegeist 2026 "Enter a Submission" form.

- **Project name:** Tidemark
- **Tagline:** Every D&D day has a receipt.
- **Category:** Apps for Specialized Industries
- **Bonus prize:** Best apps with Teamwork Graph integration
- **App ID (Developer Console):** `eb3ab8df-4547-4320-a7a8-e87cbe1ea09c`
  (full form: `ari:cloud:ecosystem::app/eb3ab8df-4547-4320-a7a8-e87cbe1ea09c`)
- **Project start date:** 29 November 2026 (new project, built entirely in the submission period)
- **Installation link:** https://developer.atlassian.com/console/install/eb3ab8df-4547-4320-a7a8-e87cbe1ea09c?signature=AYABeHywwIDJ7vU%2Bqn7aUDb03FMAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBaFr%2BwKxoaIFbU%2Bz1zzfbPwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDE7gp73DtGcf%2F%2BamuwIBEIA7Ak9nrCYSUk7WGkIkyJHyRg3XF6IHsEStii1ubJpVlRBgMR5wZ%2FD9EVKunoFPMaSYKH2I%2B7xFwyG9CZYAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEI5h%2FbHdb7qjkLAGM9oVYCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMaTmaWEtWK7Ma0xfAAgEQgDv03TpNpuuvWrJJn61I9WVQp6lueiK704Pc3QqwK6q%2BPgZWgbiOfsoRZ3oIOH2JI1W5VWpjZRsEy9ip1AAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXJyip0raT8uPE63wd9%2BcoUAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxY6qDLqPclNzqg9XkCARCAO3tDoOWT6daWR8LVg3xme6VusCfc0lxIBOKivL%2FpJ967lDo0yIQ%2FEKmYQUIe0U1B6tzAESkFSs1sziBXAgAAAAAMAAAQAAAAAAAAAAAAAAAAAOkk4dYprY4gQk5UbKpPVt%2F%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLqpEsDXZllZrpqFkKzgNnoqTRynt4LFCxx9NiNd54KPTBTaK1nFE0N0uH2Afu%2Fe8ABvSx%2BTz65oW%2FehDh7xNz%2BPsw%3D&product=jira
- **Video:** (YouTube link, public). File: `video/tidemark-demo.mp4`, 3 min 54 s; captions: `video/tidemark-demo.srt`

## Inspiration

Freight forwarders move containers for their customers. When a container stays at the port or with the customer
longer than its free time, the shipping line charges **demurrage and detention (D&D)** by the day. The forwarder pays
the line straight away and bills the customer later, under the customer's own contract. Those two contracts almost
never match: different free days, different rates, calendar days on one side and working days on the other, holidays
counted or not. The difference is quietly absorbed, one container at a time, and nobody can say which day cost what.

## What it does

Tidemark turns every D&D day into a receipt, inside Jira and Jira Service Management.

- **Gap Simulator:** line terms and customer terms side by side, with a loss map of the gap for every pickup and
  return day. Edit a free day or a rate and the map updates as you type. **Why?** splits a gap into its causes, and
  **Fix the quote** proposes the smallest change to the customer terms that would have closed it.
- **Evidence Ledger** (on every shipment issue): a calendar strip for each container showing every day as free,
  charged at a tier, or not counted, each with a receipt naming the rule that applied. Correcting an event re-prices
  everything and records the change.
- **Billing snapshots:** "Mark ready to bill" freezes what the customer will be invoiced as a hash-chained version,
  with a day-level diff when anything changes afterwards.
- **Customer portal:** customers see only their own days and totals in the JSM portal, dispute specific days, and get
  the decision posted to their request. They never see the line's costs.
- **Exposure:** the float (paid to lines, not yet recovered), what it costs to finance, ageing by customer, and
  containers about to start costing money.
- **Daily early warnings:** a comment on each shipment issue whose containers start charging within 72 hours, and a
  reminder to the customer on their portal request, so the charge can be avoided rather than argued about.
- **Teamwork Graph:** shipments and containers become records linked to their Jira issues, so Rovo and Smart Links can
  use them, without exposing a single rate or amount.

In the demo, one shipment of three containers cost the forwarder $2,625 in line charges, of which only $870 can
be billed to the customer: $1,755 absorbed, and every dollar traceable to a day and a clause.

## How we built it

- **Forge** with Custom UI (React and Atlassian Design System tokens, light and dark themes), resolvers, Forge SQL with
  migrations, a scheduled trigger, a lifecycle trigger and a `graph:connector`.
- A **pure TypeScript engine** (`@tidemark/core`) does all the D&D arithmetic: integer money in minor units, explicit
  IANA time zones through Luxon, calendar and working-day counting, holiday calendars, tiered rates, proration and
  attribution of a gap to its causes. It has no Forge imports, so it is tested in depth outside Forge.
- **Two resolver functions:** the operations team's, and a separate portal function with only four customer handlers
  that identifies the customer from their JSM organization on every call.
- **Quality:** 443 unit and integration tests, 58 hand-derived golden cases, 28 property-based tests, an independent
  oracle, metamorphic tests, 99 browser tests with axe accessibility checks in both themes, 96.8% statement coverage,
  a 93.7% mutation score, and a live self-test on real Forge SQL (20 of 20 on development and production).

## Challenges we ran into

- D&D rules are full of edge cases: a clock that starts the day after discharge, holidays that only count after free
  time, tiers numbered from the first day or from the end of free time, a return at exactly midnight. Each became a
  golden case derived by hand before any code.
- Scale: at 2,200 containers, early warnings took 7 seconds because the date library recomputed the same time-zone
  offsets. Exact caches brought it to 0.3 seconds, with property tests proving the answers are unchanged.
- Keeping customers' data apart from the line's costs had to be enforced on the server, not just hidden in the UI.

## Accomplishments that we're proud of

- A judge reaches the featured shipment's full ledger in **four clicks** from a fresh install.
- Every number on screen can be traced to a day, a rule and a clause.
- A debug and hardening pass found and fixed 18 bugs, each with a failing test first.

## What we learned

The hard part of D&D is not the arithmetic but the conventions around it. Writing them down as named, tested rules
(and listing the ones that need an expert's confirmation) was what made the arithmetic trustworthy.

## What's next for Tidemark

Importing real line tariffs and gate logs, a Rovo agent that answers "why was this container charged?", and
publishing to the Atlassian Marketplace.

## Built with

forge, typescript, react, atlassian-design-system, forge-sql, jira, jira-service-management, teamwork-graph, luxon,
zod, vitest, fast-check, playwright, stryker

## How it meets the technology requirement

Tidemark is a Forge app (manifest, Forge functions, Custom UI, Forge SQL, triggers) that integrates with **Jira**
(project page, issue panel, issues, labels, properties, comments), **Jira Service Management** (portal subheader and
request detail modules, organizations, requests and replies) and the **Teamwork Graph** (a `graph:connector` that
writes records and an API read-back). It calls no service outside Atlassian.

## Teamwork Graph bonus write-up

Tidemark **connects data into the graph and consumes it back**:

1. **Connector:** the manifest declares a `graph:connector` (*Tidemark D&D records*) for the `atlassian:document`
   object type, with an `onConnectionChange` function. When an admin connects it, Tidemark publishes every shipment
   and container straight away (130 records in the demo).
2. **Linked to Jira:** each record is associated with its shipment's Jira issue key, ready for
   Rovo Search, Rovo Chat and Smart Links once Atlassian has indexed the records.
3. **Kept current:** records are re-published when a shipment's workflow state changes, when the demo is linked to Jira
   and on demand from Setup, and deleted when the demo data is removed.
4. **Read back:** the Evidence Ledger shows a Teamwork Graph card that reads the shipment's record and its containers
   back from the graph, with the index status, and the self-test verifies the round trip on a live site.
5. **Safe for a site-wide graph:** graph records are visible to everyone on the site, so only metadata is published
   (bill of lading, customer, line, port, vessel, containers, D&D status). An allowlist builds each record and a second
   check refuses anything mentioning an amount, rate, currency or margin. Commercial terms stay in Tidemark.
6. **Documented:** data scope, permissions, sync and deletion are described in the connector documentation
   (`docs/CONNECTOR.md`), as Atlassian asks of connectors.

## Why this category (short explanation)

Tidemark is built for one specialised job: the people in freight forwarding who pay demurrage and detention and have to
explain it to customers. The rules it encodes (free days, calendar or working days, public holidays, tiers, when the
clock starts) are knowledge that usually lives in one expert's head and a spreadsheet.

## Other questions on the form

The organisers' checklist says the form also asks these. Check each answer is true for you before you submit.

- **Is this an existing app?** No. It was started on 29 November 2026, inside the submission period.
- **Which AI tools did you use?** Suggested answer: "Claude Code (Anthropic) was used throughout to write, test and document
  the code under my direction. The demo video was assembled with the same tool: real captures of the app in Jira, original
  graphics and music generated in code, and a synthetic narrator voice (Kokoro, open source, Apache 2.0). The app itself
  does not call any AI model."
- **Forge feedback:** what worked well: Forge SQL with migrations, separate functions for the JSM portal, and testing Custom UI
  outside Jira with a mocked bridge. What was hard: (1) records published through a `graph:connector` stayed `NOT_INDEXED` for
  weeks with nothing explaining why; (2) a site without Rovo shows the connector only as "Not available"; (3) a new issue
  panel is hidden until each user opens it from the app menu, which makes first use harder to discover.
- **Survey questions and eligibility checkboxes:** personal to you; nobody else can answer them.

## Testing instructions

**You need:** a Jira Cloud site where you are an **organization admin** (Atlassian requires it for apps with Teamwork Graph scopes). Optional: Jira Service Management on the same site (for
the customer portal) and Rovo (for the Teamwork Graph connector).

1. **Install:** open the installation link, choose your site, and approve the permissions. (One of them,
   *Manage Jira global settings*, is used only to create the demo project; if it is refused, Setup asks you to pick an
   existing project instead.)
2. **Load the demo:** open any space, select its **Tidemark** tab, then **Load demo data**. It takes about 20 seconds
   and creates a project **TDM** with one issue per shipment (40 shipments at three ports: Los Angeles, Rotterdam and Singapore; all names fictional).
3. **Take the tour** shown after loading:
   - **Open the ledger:** the featured shipment, BL MRDN-LAX-24117. Click any day for its receipt and **Why?** for the
     breakdown of the $1,755 loss.
   - **Gap Simulator:** change Brightmart's free days or a rate and watch the loss map; try **Fix the quote**.
   - **Dispute:** on the ledger, choose **Raise dispute on days…**, pick two charged customer days, then **Continue** and give a reason.
   - **Exposure:** the float, financing cost and the containers about to start charging.
   - On any TDM issue, the **Tidemark Evidence Ledger** panel shows the same ledger (in Jira, open the issue's
     *View app actions* menu and choose it the first time).
4. **Customer portal (optional, needs JSM):** in **Setup**, choose your service space and **Connect portal**. Tidemark
   creates one organization per demo customer and adds you to Brightmart's, so the portal shows you Brightmart's
   statement. Open the service space's portal to see it and dispute a day; the dispute appears as a request, and the
   decision you make on the ledger is posted back to it.
5. **Teamwork Graph (optional, needs Rovo):** in Atlassian Administration open **Apps**, your site, **Connected apps**,
   **Tidemark**, **Connections**, find **Tidemark D&D records** and choose **Connect**. Tidemark publishes its records
   immediately; **Setup** shows the result and the ledger shows the Teamwork Graph card. Search for "MRDN-LAX-24117" in
   Rovo once indexing completes.
6. **Daily early warnings:** run automatically each day; **Setup** has **Preview today's warnings** to see them now.

Everything can be removed with **Setup, Remove demo data** (Jira issues are left for you to delete).
