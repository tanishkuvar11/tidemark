# Architecture decisions and doc-vs-prompt differences

Docs read on 2026-11-29 (developer.atlassian.com/platform/forge, "last updated" dates noted).

## D1. Forge runtime: `nodejs24.x`
Manifest reference (updated 24 Nov 2026) lists `nodejs24.x` as recommended (`nodejs22.x`, `nodejs20.x` also allowed). Local Node is v24.18.0, which matches.

## D2. Package manager: npm workspaces
pnpm isn't installed. npm workspaces are the lowest-risk choice for Forge bundling. Workspaces: `packages/core`, `app`, `ui-shared`, `harness`, `app/static/*`.

## D3. Date library: Luxon
Has first-class IANA zones, ISO parsing with offsets and DST-correct day arithmetic, and works in Node and the browser (the simulator runs core client-side). Core never reads the system clock; `asOf` is always passed in.

## D4. Storage
- L0 spike uses **KVS** (`@forge/kvs`, scope `storage:app`; KVS page updated 25 Nov 2026).
- **Forge SQL** (`@forge/sql`, `migrationRunner.enqueue(...).run()`) is documented without a Preview label, but it needs a `sql` module in the manifest (a major-version change) and the page doesn't explicitly say "GA". **Decision deferred to L3:** spike SQL first; fall back to KVS + custom entities. All access goes through the `Repository` interface, so either works.

## D5. Module shapes confirmed
| Need | Module | Notes |
|---|---|---|
| Evidence Ledger | `jira:issuePanel` | Custom UI = `resource` + `title` + `icon` (+ `resolver.function`). No Preview label. |
| Simulator / Exposure | `jira:projectPage` | Custom UI supports `layout: native\|blank` and sub-`pages`. No Preview label. |
| Early warnings | `scheduledTrigger` | `interval: day`; function `timeoutSeconds` 1–900 (default 55). |
| Portal | `jiraServiceManagement:portalRequestDetail` (and siblings) | `unlicensedAccess: [customer]` lets portal customers see it. Exact key form to be confirmed in L5. |
| Teamwork Graph | `graph:connector` + `@forge/teamwork-graph` | Requires `name`, `icons.light/dark`, `objectTypes`, `datasource.onConnectionChange.function`. Example scopes `write/read/delete:object:jira`. No EAP label on the page (Apr 2026). Detailed in L6. |
| Theming | `view.theme.enable()` from `@forge/bridge` | Plus `@atlaskit/tokens`. |

## D6. Custom UI CSP
All assets are bundled into each `static/<surface>/build` with relative paths (Vite `base: './'`). No CDNs, no `fetch` to external hosts from the UI; everything goes through `invoke`.

## D7. Distribution
Sharing is set in the Developer Console (Distribution → Distribution controls), not the CLI. Apps with licensing enabled can't be shared by link, so **don't enable `app.licensing`**.

## D8. Code style
No spaces around `=`, comparison operators (owner's preference). No Prettier. If ESLint is added later, the spacing rules (`space-infix-ops`, `@stylistic/space-infix-ops`) stay off.

## D9. Custom UI build layout
One Vite workspace (`app/static`) builds each surface with `vite build --mode <surface>` into `app/static/build/<surface>/` (each has its own `index.html`, as Forge requires). Manifest resources point at `static/build/<surface>`. This avoids one npm package per surface.

## D10. Harness runs real resolver code
Resolver logic lives in `app/src/resolvers/handlers.ts` with no Forge imports, behind a `Kv` port. `app/src/index.ts` wires it to `@forge/resolver` + `@forge/kvs`; the harness aliases `@forge/bridge` to `harness/src/mockBridge.ts`, which calls the same handlers against `MemoryKv`. The harness supports `?surface=`, `?theme=light|dark` and `?state=loading|error`.

## D11. ADS theming (`@atlaskit/tokens` 20.x)
Tokens 20 has no `@atlaskit/tokens/css` entry. In Jira, `view.theme.enable()` loads the host theme. In the harness, the mock calls `setGlobalTheme` from `@atlaskit/tokens/set-global-theme`. The manifest allows `permissions.content.styles: unsafe-inline` for Atlaskit's runtime styles.

## D12. Forge CLI version pinned to 14.2.0 for now
`@forge/cli@16` requires Node `^24.22.1` (local is 24.18.0), so v14.2.0 is installed. Upgrading Node to ≥24.22.1 lets us move to CLI 16 (HUMAN_TODO). CLI usage analytics are turned off (`forge settings set usage-analytics false`).

## D13. Bundling a TypeScript workspace package (resolved)
`@tidemark/core` exposes `src/index.ts` directly. The Forge bundler must transpile it from `node_modules` (symlinked workspace). This is checked at the first `forge deploy`. If it fails, core gets a `tsc` build step to `dist/` with `exports` pointing there.

**Resolved 2026-11-29:** the first `forge deploy` bundled `@tidemark/core` from source. Rules: `app/tsconfig.json` stays a plain (non-composite) config for Forge's ts-loader; relative imports in Forge-bundled code are extensionless.

## D14. Money representation
Amounts are JS `number`s holding integer minor units, checked with `Number.isSafeInteger` (2^53 paise is about ₹90 trillion). Products that could overflow (pro-rating, and later financing cost) go through `mulDivRound`, which multiplies in `bigint` and rounds half away from zero. Display formatting (`formatMoney`) is hand-written, not `Intl`, so Node and every browser print the same string (INR uses Indian grouping).

## D15. Container types are extensible
`ContainerType` is any `NNXX` code (`20GP`, `40FR`, …). `KNOWN_CONTAINER_TYPES` lists the six common ones. A type with no tariff isn't an error: its chargeable days become `UNPRICED` and the ledger gets a warning.

## D16. Engine semantics that the prompt left open
- **PRORATE_HOURS** runs in local-day steps from the start instant, so DST days are 23h/25h, and the last step is charged pro rata. With NEXT_DAY_COUNTS the clock starts at the next local midnight.
- **An end at exactly local midnight** doesn't touch that date (FULL_DAY).
- **Events after `asOf`** are ignored (info warning), so replaying history at any `asOf` is consistent.
- **Out-of-order events** (end before start) charge nothing for that clock, with a `warn` warning and PARTIAL confidence. This is safer for dispute-proof billing than guessing.
- **Duplicate events:** the earliest is used, with a `warn` warning.
- **Warnings** have `severity`: `info` (expected, e.g. still running) or `warn` (data problem). Confidence is PARTIAL if there is any `warn`.
- **AT_ACTUALS** terms produce no charges of their own. Mirroring the line ledger happens in L2 `compareTerms`.
- **Terms validation** (zod): tiers are contiguous with only the last one open-ended; the first tier covers the first chargeable day; COMBINED can't be mixed with split rules; one currency per Terms.
- **Terms resolution precedence:** contract for this port > contract for all ports > port tariff > default. Ties go to the latest `validFrom`, then the lowest id. Every candidate gets a "why".

## D17. Golden cases are generated from hand-written Python
`packages/core/test/golden/build_cases.py` holds the hand-calculated expectations and arithmetic and writes `G*.json`. The engine is never used to produce expected values.

## D18. Gap comparison converts per receipt
`compareTerms` converts every receipt into the comparison currency on its own (FX date: the receipt date for `EVENT_DATE`, the asOf date for `INVOICE_DATE`). So the totals are exactly the sum of the days, and the gap is exactly the sum of the per-day gaps. FX rates are integer fractions (`num/den`, e.g. 8325/100) with exponent-aware conversion and one rounding (`mulDivRound`). A missing rate produces `FX_RATE_MISSING` and PARTIAL confidence, never an exception. AT_ACTUALS customer ledgers mirror the line ledger with relabelled receipts.

## D19. Heatmap fast path, proven exact
The heatmap doesn't call `calculate` 2x961 times. Each FULL_DAY rule is priced once per clock start as **prefix sums over integer day numbers** (Hinnant civil-day arithmetic, no Luxon in the loop), so each cell costs O(rules). PRORATE rules use countDays step curves. The free/chargeable/excluded state machine (`makeClassifier`) and pricing (`priceDay`) are **shared** with the engine, so the two paths can't drift apart. A property test checks heatmap cells against `compareTerms` on random term pairs (split/combined/at-actuals, WORKING, NEXT_DAY, PRORATE). Benchmark: 6 container types x 961 cells takes about 110-120 ms in Node. The test fails above 450 ms (3x the 150 ms baseline).

## D20. Attribution dimensions and value function
Seven dimensions: `freeDays`, `tiers` (tier tables + currency), `dayCounting` (counting mode, weekly off-days, exclusions after free time), `dayBoundaries` (first-day convention + part days; the prompt's list didn't name `partialDay`, so it's grouped here), `tierNumbering`, `structure` (combined vs split vs at-actuals), `fx`.
- v(S) = gap with dimensions S switched from customer to line values (`hybridTerms`). With all switched, the hybrid prices exactly like the line (v(N)=0, asserted at runtime and property-tested).
- When structures differ, a rule with no counterpart keeps its own values.
- Only differing dimensions are players: identical ones are Shapley dummies with exactly 0, so skipping them is exact and cuts evaluations to 2^k.
- Shapley values are computed exactly as bigint fractions over k!, then rounded by largest remainder to **whole major units (rupees) when the gap is a whole number of them**, otherwise to minor units.

## D21. Exposure conventions
Cost of capital is in **basis points** (integers; 1200 = 12%), not a float percent. Financing cost = sum of float x days x bp / (365 x 10000): float is piecewise constant between payment dates, unit-days are summed in bigint, with one half-up rounding per charge. Aging is days since the first line payment for charges that still have float. The projection assumes customers pay the undisputed billed balance on the due date (invoice + credit days); disputed amounts stay outstanding. `ContainerCharge` was added to the model as the money view of a container, and `Dispute` gained `amountMinor`/`raisedAt`.

## D22. Demo dataset clock
`generateDemo({ seed, asOf })` places everything relative to `asOf`. The default demo clock is **2026-12-15 09:00 IST**, so judges, the video and the tests see identical numbers. The hero discharge is snapped to a Monday, so its weekday pattern holds for any `asOf` (tested). Re-anchoring to "today" is possible later; holidays are fixed dates, so non-hero numbers can shift slightly.

## D23. Early warnings
Running clocks are projected by recalculating at `asOf + horizon`. EXPIRING = the first chargeable day falls within the horizon; CHARGING = already past free time. Each warning carries the line's per-day cost, the customer's per-day recovery on the same date, and the per-day gap.

## D24. Storage: Forge SQL (decided in L3)
Docs read 2026-11-29: the `sql` module (`engine: mysql`) is MySQL-compatible on TiDB, with one statement per call, no foreign keys, no documented transactions, JSON columns discouraged (use TEXT), SELECT timeout 5 s, request size 1 MiB, response size 4 MiB, 150 DML statements/s. Adding the module is a major version upgrade, approved with `forge deploy --approve MAJOR_VERSION_RULE`. Design:
- One table per entity: `(ns, id)` primary key, indexed filter columns, full zod object as `payload MEDIUMTEXT`, plus a `tm_meta` key/value table.
- **Namespaces (`ns`)** isolate live data (`live`) from the self-test (`selftest`). Every statement filters by `ns`.
- Upserts are batched multi-row `INSERT ... ON DUPLICATE KEY UPDATE` (at most 200 rows and about 700 KB per statement). With no transactions, idempotent upserts mean a retried bootstrap converges.
- Lists are paged (500 rows); `IN (...)` lists are chunked.
- Migrations: idempotent `CREATE TABLE IF NOT EXISTS` through `migrationRunner`, run by the `avi:forge:installed/upgraded:app` trigger and also lazily, once per runtime instance, before every resolver call (`ensureSchema`). The lifecycle trigger only fires on major upgrades.

## D25. Resolver contract
- Every resolver input is a zod schema in `@tidemark/contracts` (a new workspace shared by the app and the UI).
- Every resolver returns `Result<T>`: `{ ok: true, data, correlationId }` or `{ ok: false, error: { code, message, fieldErrors?, correlationId } }`.
- Expected failures (`VALIDATION`, `NOT_FOUND`, `CONFLICT`, `FORBIDDEN`) carry friendly messages. Anything unexpected becomes `INTERNAL` with a reference id, and the stack trace is logged with the same correlation id, never sent to the UI.
- The UI helper `call()` unwraps the envelope and throws `ResolverError`.

## D26. Self-test without a human
A token-protected **web trigger** (`tidemark-selftest`; secret in the encrypted Forge variable `SELFTEST_TOKEN`; header `x-tidemark-selftest`) runs, on real Forge SQL in the `selftest` namespace:
1. the repository contract suite;
2. a migrations check;
3. a service smoke test: full demo load, idempotent reload, hero ledger (gap Rs 58,500), heatmap inputs, exposure and early warnings, each timed.

The URL and token live in the git-ignored `.env.selftest.local`; run it with `npm run selftest`. Without the token the trigger returns 403. It never touches the `live` namespace (also enforced in code).

## D27. Guarded deploys
Forge's bundler transpiles without typechecking, and it deployed a build with a TypeScript error during L3. Use `npm run deploy:dev`: it runs typecheck, all tests and the static build before `forge deploy`.

## D28. Business "now"
Services use the demo clock (`meta.demo.asOf`) when demo data is loaded, otherwise the wall clock. Core never reads a clock. Terms are resolved per container from its discharge date.

## D29. Jira integration (L4)
Endpoints and scopes were confirmed from Atlassian's published OpenAPI spec for Jira v3 (the HTML reference pages render client-side and could not be fetched):
- `POST /rest/api/3/project` (create project) needs `manage:jira-configuration`. Body: `key`, `name`, `leadAccountId`, `projectTypeKey: software`, `projectTemplateKey: com.pyxis.greenhopper.jira:gh-simplified-kanban-classic`.
- `POST /rest/api/3/issue/bulk` creates **up to 50 issues** per call, with `properties` on each (scope `write:jira-work`). All 40 demo shipments go in one call.
- `POST /rest/api/3/search/jql` (enhanced search, `nextPageToken`) with `properties: ['tidemark']` finds existing Tidemark issues (`read:jira-work`).
- Labels via `PUT /issue/{key}` `update.labels`, issue properties via `PUT /issue/{key}/properties/tidemark`, comments via `POST /issue/{key}/comment` (ADF body); all `write:jira-work`.

Manifest scopes: `storage:app`, `read:jira-work`, `write:jira-work`, `manage:jira-configuration`. The last one is broad (Jira admin). It is only used to create the TDM demo project with one click. If it is missing or refused, Setup falls back to "pick an existing project". This should be revisited in L7 (minimum scopes): it could be dropped if judges are asked to create the project themselves.
Identity: bootstrap runs **as the user** who clicked "Load demo data" (they own the project they create). Background work in L5 will run as the app.
Idempotency: issues carry the label `tidemark` and the property `tidemark = { shipmentId, state }`. Re-running bootstrap finds them by JQL and creates only the missing ones.

## D30. Workflow state without custom workflows
Ops to billing states (RUNNING, READY_TO_BILL, BILLED, DISPUTED, SETTLED) are stored in app storage on the issue link, mirrored to Jira as a label (`dd-running`, `dd-ready-to-bill`, ...; Jira labels cannot contain spaces) and to the `tidemark` issue property (with the previous state). The panel shows a status lozenge ("D&D: Ready to bill"). Changing Jira workflow schemes programmatically is out of scope. The initial state is derived from the data (open clock, then open dispute, then unbilled, then uncollected, then settled).

## D31. Data-viz palette (validated with the dataviz skill's validator)
- **Heatmap:** diverging, loss (warm) to neutral midpoint to customer pays more (cool), interpolated in OKLab. Poles light `#AE2E24`/`#1558BC`, dark `#F15B50`/`#4688EC`: all checks pass (lightness band, chroma, CVD ΔE ≥ 23, normal ΔE ≥ 30, contrast ≥ 3:1). The midpoint follows the theme. A floor keeps the smallest non-zero gaps distinguishable from exactly zero. Secondary encodings: break-even contour, exact amounts in tooltips and the scenario ledger, keyboard access.
- **Day cells:** an ordinal tier ramp (sequential, monotonic lightness; light `#F5A962`→`#E06C00`→`#AE2E24`, dark `#8F4500`→`#E2711A`→`#FBB47A`). Three warm hues cannot meet the categorical ΔE ≥ 15 floor inside the lightness band (validator runs logged in L4), so the tier digit is printed in every cell, plus a legend and the receipt drawer. Excluded days are hatched, unpriced days dashed: colour is never the only signal.
- **Aging bars:** a 5-step sequential blue ramp, reversed for dark, with a legend and amounts on hover.
- All other colours are ADS tokens (`var(--ds-*)`); the host theme is applied with `view.theme.enable()`.

## D32. Tier normalisation and Fix the quote
`normalizeTiers` drops tiers that lie entirely inside free days (they are never charged), so free days and rates are independent knobs, and pricing is identical (tested). This changed the hero split to free days Rs 27,167 / rates Rs 20,667 / Sunday counting Rs 10,666 (same Rs 58,500 total). Fix the quote searches single knobs as a commercial manager would quote them: fewer free days on every clock, a % on every rate, matching the line on one dimension, one tier's rate, or counting conventions. Closing fixes are ranked by size of change, then partial fixes by the share of the gap they close. The target cell is the P80 of the customer's observed dwell (nearest rank).

## D33. Surfaces
Two Custom UI resources: `ledger` (issue panel) and `project` (project page with tabs Simulator / Exposure / Setup; first run opens Setup). Hand-built components on ADS tokens rather than `@atlaskit/*` React components, to keep bundles small (about 115-130 KB gzipped) and avoid the extra CSP needs of runtime styling. The panel finds its shipment from the **server-side** Forge context (`context.extension.issue.key`), never from the client payload.

## D34. Demo linking in batches
Forge resolvers have a fixed 25 s limit (custom timeouts are only for consumer and scheduled functions). `bootstrapDemo` writes the data and ensures the project; `linkDemoIssues` links or creates up to 20 issues per call, and the UI loops with a progress line. Each batch first looks for existing issues (JQL on the `tidemark` label plus the issue property) so a run that was cut off never duplicates issues. Workflow states are derived from one load of the data, not per shipment.

## D35. Resolver responses are plain JSON
Forge serializes resolver results as JSON, so responses must not carry bigint, Map, Date or class instances. Core keeps exact bigint arithmetic internally; contracts convert at the edge (`toWireAttribution` sends Shapley fractions as decimal strings). The harness round-trips every response through JSON and a unit test asserts it for every read resolver.

## D36. Timing budgets run in their own process
The heatmap benchmark (450 ms budget for 6×961 cells; about 150 ms alone) failed inside the full run at 740-970 ms while the algorithm was unchanged: the parallel test burst and coverage instrumentation distorted wall time, and even CPU time on a hot laptop. It moved to a `perf` vitest project that `npm test` runs after `core` and `app` in a separate `vitest run`; the budget did not change. Coverage runs leave it out (instrumented code is not timed).

## D37. Billing snapshots
"Mark ready to bill" freezes the customer-side ledger of the shipment (days, tiers, rates, amounts per container; not explanations or the clock, so re-rendering never changes it). Each version stores `contentHash = sha256(canonicalJson(content))` and `hash = sha256({version, prevHash, contentHash})`, a hash chain: editing any earlier version is detected by `verifySnapshots`. Freezing unchanged content creates nothing. Correcting an event on a frozen shipment freezes the next version and returns a day-level diff. SHA-256 is implemented in plain TypeScript (tested against FIPS vectors and node:crypto) so core stays pure and works in the browser.

## D38. Portal security boundary
Portal modules (`portalSubheader`, `portalRequestDetail`) use a separate Forge function (`portal-resolver`) that defines only the four portal handlers. Ops handlers also refuse calls whose Forge `accountType` is customer, unlicensed or anonymous. Portal handlers find the caller's customer from their JSM organizations (asApp `GET /rest/servicedeskapi/organization?accountId=`), never from the payload, check every shipment against it (same "not on your account" answer for missing and foreign ids), and return only `customerView` projections built from an allow-list of customer-ledger fields. Tests prove the view is identical whatever the line charges, that no line-only field or line total appears in any portal response, and that every ops handler refuses portal accounts.

## D39. Disputes through JSM
A portal dispute is recorded first, then raised as a JSM request **as the customer** (asUser; customers may call asUser), so it appears under "My requests" and replies notify them. Ops sees an internal comment on the shipment issue. Decisions use the core state machine; rejections quote the customer-side receipt of each disputed day; the reply is posted as a public request comment as the app. If JSM refuses, the dispute stays recorded and the customer is told. Accepted disputes become credits in Exposure (disputed → unrecoverable); rejected ones are owed again. The Jira label moves to `dd-disputed` while any dispute is open and back to `dd-billed` when none is.

## D40. Daily early warnings
A `scheduledTrigger` (interval `day`, function timeout 300 s) runs `runEarlyWarnings` as the app: one comment per shipment issue for warnings not posted before. Posted warning ids (`container:scope:firstChargeableDay`) live in the issue property `tidemark-warnings` (and app storage as a fallback), so reruns never repeat a warning. The Forge docs list no portal-notification API, so the customer reminder goes as a public comment on the customer's open portal request for that shipment when there is one, and always appears in the portal statement. Reminders only mention days the customer pays (A27).

## D41. Disputes need an invoiced charge
Running containers have no `ContainerCharge` yet. A portal dispute on such a container is refused with "still running; you can dispute once invoiced", and the portal response lists `disputableContainerIds` so the UI says so up front.

## D42. Refresh in place
`useResolver().reload()` keeps showing the current data while the same query refreshes (`refreshing` flag); only a first load or a different query shows a placeholder. Jira and the portal size the iframe to its content, so a placeholder collapses the page and jumps it to the top. The portal statement also keeps the row order of its first load, because re-sorting after a refresh made the browser's scroll anchoring move the page.

## D43. Atomic claims for racing requests
Forge runs invocations in parallel, so read-then-write checks race (bugs 011 to 013). `Repository.claim(keys, owner)` is atomic: in Forge SQL one `INSERT ... ON DUPLICATE KEY UPDATE` on `tm_claims` (primary key `(ns, k)`), then a read-back; a claimer that finds any key owned by someone else deletes its own keys and fails. Disputes claim each day, a decision claims the move out of the current status, a terms save claims the move from its revision. Claims are taken just before the write and returned if it fails; decided disputes free their days.

## D44. Batched reads
Reads that cover many containers use `Collection.listIn(column, values)` (one query per 500 values) instead of one query per container (bugs 009, 010). Column names in filters are type-checked. Query budgets at 2,200 containers are unit-tested.

## D45. The engine validates its own input
`calculate` never throws: an invalid as-of or time zone gives an empty ledger with a warning; a rule with impossible numbers or unknown settings is skipped with `INVALID_RULE` (shared `ruleProblem`, also used by the heatmap). Rates are capped at 1e11 minor units in the engine and the schema so totals stay exact integers.

## D46. Optimistic concurrency for terms
Terms carry a `revision`. A save that names its base revision must match the stored one, and only one save can move on from each revision. Saves without a revision (imports) remain last-write-wins.

## D47. Teamwork Graph: what is published and why (L6)
Docs read 2026-12-02: the `graph:connector` module reference (no Preview banner), the connector object operations and object types, relationships, rate limits, and the Teamwork Graph changelog; shapes confirmed against `@forge/teamwork-graph` 5.4 types (they differ from the docs in two places: `associations.set` is an array with `lastUpdatedAt`, and document categories are uppercase).
- **Object type:** `atlassian:document`. One per shipment ("D&D record · BL …") and one per container (parented to its shipment). Documents are indexed by Rovo Search and Chat and, unlike work items, can be associated with Jira issues (`associationType: 'issueIdOrKeys'`).
- **Only metadata:** bill of lading, customer, line, port, vessel, container numbers and types, D&D status, and links to the Jira issue. The connector terms forbid storing financial data regulated by law or industry rules, and amounts, rates, contract terms and invoices are commercially sensitive, so they stay in app storage. `GRAPH_ALLOWED_PATHS` plus `graphPayloadProblems` enforce this; a payload that fails is never sent.
- **Permissions:** `ATLASSIAN_WORKSPACE` principals (everyone on the site); `replicatesPermissions: false`, `syncFidelity: upsert`.
- **Sync:** after the demo is linked to Jira, on every status change, on the connector's CREATED/UPDATED event, and on demand ("Publish now"). Upserts keyed by external id (`tidemark-shipment-…`, `tidemark-container-…`), so a second sync changes nothing. "Remove demo data" deletes them; Atlassian deletes them itself when the connection is removed.
- **Read back:** `getObjectByExternalId` and `getObjectIndexStatusByExternalId` for the issue panel's Teamwork Graph card. The general read API (curated and persisted Cypher queries) is Preview and new apps cannot run raw Cypher, so a "related work" view is left for later.
- **Failure:** every graph call is best effort; an outage or rejected objects are reported in Setup and logged, never break the ledger, workflow or demo load.
- **Scopes:** `write:object:jira`, `read:object:jira`, `delete:object:jira` (a major version; install upgrade needed).

## D48. Minimum scopes (L7)

Checked every REST call Tidemark makes against Atlassian's published OpenAPI specifications (`swagger-v3.v3.json`
for Jira, `swagger.v3.json` for JSM), using the `x-atlassian-oauth2-scopes` field for each operation (the rendered
doc pages came back empty to automated fetches).

- Every classic scope in the manifest is the one the spec lists as **Current** for those operations. `serverInfo`
  needs none.
- `POST /rest/api/3/project` needs `manage:jira-configuration` (Current). The only narrower option is the granular
  `write:project:jira` + `read:project:jira`, which is still **Beta**.
- **Decision: keep `manage:jira-configuration`.** It is used only by the one-click demo project. Dropping it would put
  40 demo issues into a judge's existing project instead of a separate `TDM` one, and Beta scopes can change before
  the deadline. If the call is refused, Setup already falls back to "use an existing project". Revisit after
  Codegeist: once `write:project:jira` is Current, switch to it.
- The Teamwork Graph scopes are required by the `graph:connector` module.
- The JSM scopes match the operations exactly; `manage:servicedesk-customer` is the only scope for organization calls.

## D49. Keep the self-test web trigger; not eligible for Runs on Atlassian (L7)

`forge eligibility` (CLI 14.2.0, 3 Dec 2026): "App is using a webtrigger module that can egress data". The only web
trigger is the token-protected self-test (D36). It is how the contract suite runs on real Forge SQL and how the
Teamwork Graph write and read-back were verified, so it stays for Codegeist. The badge is for Marketplace listings
and is not a Codegeist requirement. Before a Marketplace listing: move the self-test to a separate app or a
development-only branch of the manifest, then re-run `forge eligibility`.

## D50. Store no Atlassian account IDs (L7)

The sharing form asks "Does your app store personal data?" (Yes if the app stores user references such as account
IDs). Tidemark wrote two: `raisedByAccountId` on portal disputes and `createdBy` on billing snapshots. Nothing read
either back. JSM already records the reporter of each dispute request, and the snapshot hash never covered
`createdBy`. Both writes are removed, so the honest answer is **No**. The schema still accepts the old field so
earlier rows parse. Test: `l5.test.ts` D50 (no caller account ID in any table or setting after a full portal
dispute, decision and billing snapshot). Expected-value change: the billing snapshot no longer has
`createdBy: 'acc-admin'`.

## D51. Evidence Ledger tab on the project page (L7)

On a fresh site Jira hides a new issue panel until the user picks it from the issue's app actions, so the hero
story took 6 clicks. The project page now has an Evidence Ledger tab showing the demo's hero shipment (the same
ledger component, called with `shipmentId`), and the tour's step 2 opens it: 4 clicks from opening a space. The
issue panel stays the everyday entry point for real shipments.

## D52. The demo is in US dollars (21 Dec)

Codegeist is an international competition, so the demo data, the video and the submission use USD. The seed tariffs
are now US cents: every demo amount is exactly the old rupee amount divided by 100 (hero shipment $2,625 paid, $870
recoverable, $1,755 absorbed; hero container $585). Dates, containers, events and rules are unchanged. The engine was
already currency-neutral and its rupee test cases stay as they are. Screens now show the currency of the terms instead
of a fixed rupee sign, and Fix the quote suggests whole dollars (whole 50-rupee steps for INR terms).

Expected-value changes: demo-derived amounts in `seed`, `billing`, `fix`, `l5`, `resilience`, `resolvers` and the
Playwright specs, each divided by 100. The Shapley parts of the hero container are $272, $207 and $106 because they
round to whole dollars. The mixed-currency tests use EUR as the foreign currency.

## D53. International demo ports (22 Dec)

The demo ports are now Los Angeles (USLAX), Rotterdam (NLRTM) and Singapore (SGSIN), each with its own time zone and
public holidays (illustrative). The demo clock is Tue 15 Dec 2026, 09:00 in Los Angeles. The hero shipment
(MRDN-LAX-24117) keeps its dates and every amount: Veterans Day (Wed 11 Nov) falls inside the customer's free days, so
the working-day count is the same as before. The simulator now starts its scenarios at 09:30 in the chosen port's own
time zone. Expected-value changes: port codes and names, the demo clock, and the dataset fingerprint.
