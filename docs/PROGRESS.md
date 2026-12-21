# Progress log

## 2026-11-29 — Layer 0 ✅ GREEN
**Built**
- npm workspaces: `packages/core`, `ui-shared`, `app`, `app/static`, `harness`. TypeScript strict (+ `noUncheckedIndexedAccess`), project references, Vitest 3, fast-check.
- `packages/core`: placeholder `greet()`; purity test that fails on any `@forge/*`/`@atlaskit/*` import or system-clock read in `core/src`.
- `app/`: manifest (`nodejs24.x`, `jira:issuePanel`, `jira:projectPage`, scope `storage:app`), resolver `hello` that increments a counter in KVS and reads it back.
- `app/static`: two Custom UI surfaces (ledger panel, simulator page), React 18 + Vite 6, ADS tokens, `view.theme.enable()`.
- `harness/`: Vite app with mocked `@forge/bridge` running the real resolver handlers; Playwright suite.

**Gate L0 status**
| Check | Result |
|---|---|
| `npm run typecheck` | ✅ pass |
| `npm test` | ✅ 9 tests, 3 files |
| `npm run build:static` | ✅ both bundles |
| Harness Playwright (`npm run screens`) | ✅ 6/6 (light, dark, error × 2 surfaces) |
| Screenshots in `docs/screens/L0/` | ✅ 6 files |
| `forge lint` | ✅ no issues |
| `forge register` / `deploy` / `install` / `install --upgrade` | ✅ app `eb3ab8df…`, v2 on tidemark-dev (Jira) |
| REST / `forge install list` check | ✅ REST `/myself` 200, JSM `/info` OK; `forge install list` shows Up-to-date |
| `forge logs` shows resolver ran | ✅ `surface=simulator pings=1 module=tidemark-project-page`, then `surface=ledger pings=2 module=tidemark-ledger-panel` (KVS counter persisted across surfaces) |
| Human visual check | ✅ owner opened KAN-1 panel (via the apps ⬡ button) and the Tidemark project tab |
| Tag `layer-0-green` | ✅ |

**Deferred:** Forge SQL vs KVS decision (L3 spike), CLI 16 upgrade (needs Node ≥24.22.1).

**Deploy fixes (2026-11-29):** Forge bundles with webpack + ts-loader using `app/tsconfig.json`, so (1) the project-reference config moved to `app/tsconfig.check.json` and `app/tsconfig.json` is a plain config; (2) relative imports in `app/src` and `packages/core/src` are extensionless (webpack doesn't map `.js` to `.ts`). The workspace TypeScript package `@tidemark/core` bundles fine, which closes risk D13.

**Notes:** the owner created a team-managed Kanban space "My Kanban Space" (key `KAN`) with KAN-1. The `TDM` demo project is still to be created (L4 bootstrap or admin project picker). In the new Jira UI, issue panels open from the apps (⬡) button under the title, and the project page shows as a "Tidemark" tab in the space header.

## 2026-11-29 — Layer 1 ✅ GREEN (pure calculation engine)
**Built** (`packages/core`)
- `model/`: zod schemas for Port, HolidayCalendar, Container (ISO 6346 validated), ContainerEvent (import kinds + export extension points), TariffTier/TierList, ChargeRule (all conventions with defaults), Terms (kind, validity, mode, billing, fx, clauseRefs), Customer, Line, Shipment, Dispute, Payment. Money helpers (`mulDivRound`, `formatMoney`). ISO 6346 check digit.
- `calendar/`: `countDays`, port-local day records (FREE / CHARGEABLE / EXCLUDED_OFFDAY / EXCLUDED_HOLIDAY) with reasons, FULL_DAY and PRORATE_HOURS, DST-aware, explicit `asOf`.
- `engine/`: `calculate` → Ledger with one Receipt per day (tier, rate, amount, events, rule ref, clause ref, explanation sentence), warnings with severity, COMPLETE/PARTIAL confidence. `resolveTerms` with precedence and per-candidate reasons. `explain` builds sentences from structured data only.

**Gate L1**
| Check | Result |
|---|---|
| `npm run typecheck` | ✅ |
| `npm run test:coverage` | ✅ 132 tests, 6 files |
| Golden cases | ✅ 41 hand-calculated (`test/golden/G01–G41.json`), every enum option, tier boundaries, WORKING + holidays, DST, all 6 container types, data-problem cases |
| Property tests (fast-check) | ✅ 7 properties × 100–300 runs: monotonicity, zero within free time, total = Σ receipts, holiday never raises charge, whole-day shift invariance, explanations/rates present, determinism |
| Coverage | ✅ core: 100% lines, 97.3% branches; thresholds enforced (engine/calendar ≥95% lines/functions, ≥90% branches) |
| No Forge imports / no clock reads in core | ✅ `test/purity.test.ts` |
| Tag `layer-1-green` | ✅ |

**Caught during the layer:** an ISO 6346 example written from memory (`TGHU7604307`) was wrong. The hand derivation gives check digit 8; the test was fixed and the derivation added to it.

**Deferred to L2:** AT_ACTUALS mirroring, FX, projections of when free time ends.

## 2026-11-29 — Layer 2 GREEN (gap simulator, attribution, exposure, seed)
**Built** (`packages/core`)
- `gap/compare.ts`: `compareTerms` with both ledgers, per-receipt FX conversion, an exact per-day diff with "why" lines, and AT_ACTUALS mirroring.
- `gap/scenario.ts`: synthetic scenarios and `heatmap` (31x31 default) with worst/best cell, loss share (bp) and the break-even boundary per pickup day. Fast prefix-sum path, proven equal to the engine.
- `gap/attribution.ts`: 7 dimensions, `hybridTerms`, a pure `shapley()`, and `attributeGap` with largest-remainder rounding and human reasons.
- `exposure/`: `exposure` (float, billed, collected, disputed, unrecoverable, aging buckets, financing cost to date and in a window, 90-day projection) and `earlyWarnings` (EXPIRING/CHARGING with per-day cost, recovery and gap).
- `seed/`: deterministic `generateDemo` with 3 fictional lines, 4 fictional customers, 3 real ports (illustrative holidays), 40 shipments, 105 containers covering every state, 48 charges, payments and 16 disputes. Hero shipment `MRDN-NSA-24117 / 3x40HC / Brightmart Retail`.
- Model: `FxRate`/`FxTable`, `ContainerCharge`, `Dispute.amountMinor`. Engine refactor: shared `priceDay` and `makeClassifier`.

**Hero story** (Brightmart x Meridian, Nhava Sheva, 40HC): line Rs 87,500 vs customer Rs 29,000, so the **gap is Rs 58,500**. Breakdown: rates and tiers Rs 31,167 + free days Rs 16,667 + Sunday/holiday counting Rs 10,666 = Rs 58,500 (exact). Hand-checked in `seed.test.ts`.

**Gate L2**
| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run test:coverage` | pass: 192 tests (1 suite skipped: `fixtures/real`, empty) |
| Attribution invariants | pass: efficiency (sum = gap, any unit), dummy, symmetry, glove game, v(N)=0 across random structures |
| Heatmap = engine | pass: property test, 60 random term pairs x 4 cells |
| Performance | pass: 6 types x 961 cells in about 110-120 ms (fails above 450 ms) |
| Seed | pass: schema-valid, deterministic, snapshot fingerprint stable, every state covered, at least 3 warnings in 72 h, hero hand-checked |
| Coverage | pass: core 99.2% lines / 94.3% branches; thresholds for engine, calendar, gap, exposure, seed enforced |
| Tag `layer-2-green` | done |

**Fixed along the way:** three mistakes in my own new tests (-0 vs +0, a test customer that differed in two dimensions, a property using the global terms). No production code had to change for them.

**Deferred to L4:** the "Fix the quote" search (pure core, built with the simulator UI).

## 2026-11-29 — Layer 3 GREEN (persistence and resolvers)
**Built**
- `packages/contracts`: zod input schemas and response types for every resolver, the `Result` envelope and `AppError`.
- `app/src/storage`: `Repository` (typed collections for 12 entities + meta + `openContainerIds` + `clearAll`), `MemoryRepository`, `SqlRepository` (injected client; Forge SQL client and migrations in `forgeSql.ts`), and a shared contract suite with no test framework (runs under Vitest and inside Forge).
- `app/src/service`: bootstrapDemo (idempotent), resetDemo (needs `confirm: true`), getContainerLedger (by container, issue key or shipment), compare (with term overrides), getHeatmapInputs (defaults to the hero; observed dwell), getExposure (current quarter window), listEarlyWarnings, upsertTerms (field errors), raiseDispute (amounts from customer receipts; refuses free days and overlaps), resolveDispute (state machine with history), recordPayment.
- `app/src/resolvers/handlers.ts`: one wrapper for validation, correlation ids, logging and friendly errors; `selfTest`.
- Manifest: `sql` module, lifecycle `trigger`, `webtrigger` (self-test). App version 3.0.0 (major).
- `scripts/selftest.mjs` (`npm run selftest`), `npm run deploy:dev` (guarded).

**Gate L3**
| Check | Result |
|---|---|
| typecheck | pass |
| `npm test` | pass: 235 tests (core 190 + app 45) |
| Contract suite on MemoryRepository | pass: 10/10 |
| Contract suite on Forge SQL (self-test web trigger) | pass: 10/10 + migrations 13/13 |
| Service smoke on Forge SQL | pass: bootstrap 1.9 s, re-bootstrap 1.3 s (idempotent), hero ledger 0.9 s with gap Rs 58,500, heatmap inputs 0.3 s, exposure 0.2 s, warnings 2.0 s |
| `forge logs` | `selfTest PASSED {"backend":"forge-sql","passed":17,"failed":0}`; lifecycle trigger `migrations run` |
| `forge lint` / `forge deploy` / `install --upgrade` | pass (major version approved) |
| Harness Playwright | pass: 6/6 |
| Tag `layer-3-green` | done |

**Caught along the way**
- The contract's failure-message helper crashed on `undefined` (`JSON.stringify(undefined)`). Caught by a test that feeds the suite a deliberately broken repository. Fixed.
- The service smoke check read `containers[0]` instead of the hero container (lists are sorted by id). It failed both locally and in Forge, which confirms parity between backends. Fixed.
- Forge deployed a build with a TypeScript error, so guarded deploys were added (D27).

## 2026-11-29 — Layer 4 (GREEN)
**Built**
- Core: `fixTheQuote`, `normalizeTiers`, `dwellPercentile`.
- App: `JiraPort` (Forge implementation + in-memory fake), demo project and issue bootstrap (bulk, idempotent, project-picker fallback), workflow state (labels + property), setup status, panel context from the Forge runtime.
- UI: Evidence Ledger panel, Gap Simulator (side-by-side terms, live heatmap, scenario ledger, Fix the quote, save), Exposure (KPIs with drill-down, aging bars, early warnings), Setup (first run, project picker, tour, reset).
- Harness: real handlers + fake Jira; 20 Playwright tests (light/dark screens, empty/loading/error, receipt content, Why? sums to the gap, dispute flow, heatmap equals core after an edit, hover/keyboard, Fix the quote, KPI drill-down, first-run load). Screenshots in `docs/screens/L4/` (reviewed; fixes made: hero container first, two-column editor, legend wording, warnings list capped, issue-key wrapping, Setup message lost on reload).

**Gate L4**
| Check | Result |
|---|---|
| typecheck / unit tests | pass: 260 |
| Harness Playwright | pass: 21/21 (responses now round-trip through JSON like Forge) |
| `forge deploy` (development) | pass: v4.x (major for the scope change) |
| Install upgrade (grants new Jira scopes) | done with the owner's OK |
| REST check (read-only): project TDM, issues, labels, properties | pass: 40 issues with label `tidemark` and the `tidemark` property; dd-running 21, dd-ready-to-bill 3, dd-billed 6, dd-disputed 5, dd-settled 5 |
| Human visual check | Gap Simulator matches the reference (97.1% lose, worst Rs 1,16,500, P80 Rs 56,500); Evidence Ledger on TDM-1 matches (hero +Rs 58,500, shipment gap Rs 1,75,500); Exposure matches (float Rs 18,79,300, financing Rs 19,758.30, disputed Rs 82,150, 20 containers at risk) |

**Live fixes found in Jira**
- Load demo data hit Forge's 25 s limit (about 400 serial storage reads while deriving states, plus Jira calls). States are now derived from one load, and issues are linked in batches of 20 by a separate resolver (D34).
- After the timed-out first load, Setup hid the load button, so nothing could finish linking. Setup now offers "Finish linking Jira issues" when shipments are unlinked; it reuses issues already in Jira.
- The ledger failed with "Do not know how to serialize a BigInt": exact Shapley fractions were bigint. They now cross the boundary as decimal strings (D35). The harness and a unit test now check JSON round-trips.

## 2026-11-29/30 — Layer 5 (GREEN)
**Built**
- Core `billing/`: SHA-256 + canonical JSON, versioned hash-chained billing snapshots with verify and day diffs (D37), `customerView` allow-list projection, dispute state machine with receipt-based replies, warning digests with stable ids; Exposure credits accepted disputes; `instantFromLocal` for gate-log times.
- App: billing service (freeze on "ready to bill", history, `recordEvent` re-freezes), portal service (caller's customer from JSM organizations, every shipment authorized, customer views only; disputes raised as JSM requests as the customer), portal setup (organization per customer), `runEarlyWarnings` + daily `scheduledTrigger` (D40); separate portal Forge function and ops handlers that refuse portal accounts (D38).
- UI: JSM portal statement + request page, issue-panel billing card/history, dispute decisions, event correction, Setup cards for the portal and the warnings.
- Test isolation fix: timing budget in its own process (D36).

**Gate L5**
| Check | Result |
|---|---|
| Unit tests: snapshotting, hashing, state machine | pass (core billing 23 tests; SHA-256 against FIPS vectors and node:crypto) |
| Permission test: customer view never has line costs | pass (line-independence, no line-only field, no line total in any portal response, ops handlers refuse portal accounts) |
| Trigger test with fixed asOf | pass (one comment per shipment, property recorded, rerun posts nothing, dry run writes nothing, customer reminder on open request) |
| typecheck / unit tests | pass: 305 + perf |
| Harness Playwright | pass: 32/32 (10 new for L5, incl. no scroll jump after a portal dispute); screenshots in `docs/screens/L5/` |
| `forge lint` | pass (major version approval for the scope change) |
| Deploy + install upgrade (new JSM scopes) | done with the owner's OK: v5, install up to date; live self-test 17/17, migrations 14/14 |
| Service space + portal connected | done: TCS space, 4 organizations attached (REST), owner in Brightmart Retail's |
| REST verification of a dispute request end to end | pass: TCS-1 raised from the real portal by the owner as reporter; description has only customer-side facts (leak check clean); TDM-1 got `dd-disputed` and the internal note |

**Live fixes found in the portal**
- The statement did not render: on the modern help center the portal home is a `help_center` page; added it to `pages`.
- After raising a dispute the page jumped to the top: reloads swapped the content for a placeholder, and the refreshed list re-sorted, so scroll anchoring followed the moved rows. Reloads now refresh in place and rows keep their first order (D42).
- No em dashes in user-visible text (owner's request).

## 2026-11-30/12-01: debug and hardening pass
16 bugs found and fixed, each with a regression test and its own commit (see `docs/DEBUG_REPORT.md`). New: differential oracle, 17 golden cases (58 total), metamorphic and fuzz tests, concurrency and idempotency tests, scale budgets at 2,200 containers, a browser sweep with axe-core and console checks, mutation testing. Deployed; live self-test 19/19 on Forge SQL; Jira matches the seed. Layers 0 to 5 re-tagged `layer-N-green-debugged`.


## 2026-12-02: Layer 6, Teamwork Graph (GREEN)
**Built:** `atlassian:document` records for every shipment and container (metadata only, linked to the Jira issue), published through a `graph:connector` (`@forge/teamwork-graph` 5.4) after linking, on status changes, on connection and on demand; read back in the issue panel; Setup card; outages never break the app (D47).

**Gate L6**
| Check | Result |
|---|---|
| Nothing financial reaches the graph | pass: allowlist test on every demo payload; injected amounts, rates and currency are caught; a failing payload is never sent |
| Idempotency (sync twice, count unchanged) | pass (`app/test/graph.test.ts`) |
| Degrades gracefully (not connected, outage, rejections) | pass |
| Unit / browser tests | 438 / 75 pass |
| Deploy + install upgrade (graph scopes) | done with the owner's OK (v6) |
| Connector connected by the owner | done (Atlassian Administration, Connections) |
| Live write | pass: connection CREATED, 130 of 130 records accepted, 0 rejected (forge logs) |
| Live read back | pass: self-test reads the hero record and 3/3 containers from Teamwork Graph (20/20 checks); search index status NOT_INDEXED right after ingestion (indexing is asynchronous) |

## L7 GREEN (10 Dec 2026)

| Item | Status |
|---|---|
| Robustness: empty states, inline terms validation, 2,200 containers, timeouts, graph/JSM outages | Done. Every screen ready in 0.1 to 0.5 s after the data is stored (harness `scale=big`); listEarlyWarnings 7.0 s to 0.31 s, portalShipments 2.5 s to 0.21 s (exact time-zone caches); bug-017 (silent 30-row cut) fixed with paging |
| Accessibility | Done. Day strips: one tab stop per strip with arrows, Home and End; reasons in labels; tier 2 contrast 3.3 to 5.3:1; axe clean in both themes |
| Security and privacy | Done. `docs/PRIVACY.md`; scopes checked against the OpenAPI specs (D48); not eligible for Runs on Atlassian because of the self-test web trigger (D49) |
| Production deploy | Done (production v2.2.0 plus the first-run fix), own encrypted self-test token |
| Sharing | Done: "Sharing with anyone", Jira; link in `docs/INSTALL_LINK.md`; personal data: No (D50); privacy page published as a Claude artifact |
| Fresh-site install | Done on `tidemark-judge.atlassian.net` (new site, Jira + JSM trial): installed from the link; production self-test 20/20 there |
| First run | Verified live. Found 6 clicks to the hero ledger (Jira needs two clicks to show a new issue panel); fixed with an Evidence Ledger tab on the project page: **4 clicks** (space, Tidemark, Load demo data, Open the ledger). Cold open about 16 s; demo load (40 issues and project TDM) under a minute. The "under a minute" total still needs a person timing it without automation delays |
| Teamwork Graph on the judge site | Not connected: "Rovo is disabled on this site". Tidemark works without it (the graph card hides, Setup explains) |
| Final regression (10 Dec) | typecheck clean; 442 unit and integration + 2 perf; 99 browser (axe clean in both themes); self-test 20/20 on development and on production (tidemark-judge); read-only REST check on tidemark-dev: project TDM, 40 issues with the label and property |
| Codegeist rules | Checked against the 2026 rules (docs/CODEGEIST_RULES.md): eligible for the Teamwork Graph bonus (writes and reads the graph) |
| Not done in L7 | A person timing install to first ledger without automation delays (do it while recording the video); Rovo on tidemark-judge (skipped by choice; the graph is shown on tidemark-dev) |

## L8 (10 Dec 2026): submission package written

| Item | Status |
|---|---|
| `README.md` | Problem, features, Mermaid architecture, modules, Teamwork Graph use, install link, quality numbers (442 unit, 58 golden, 28 property, 99 browser, 96.8% coverage, 93.7% mutation) |
| `docs/SUBMISSION.md` | Devpost fields, technology requirement, Teamwork Graph bonus write-up, judge testing instructions (every UI label checked against the code) |
| `docs/VIDEO_SCRIPT.md` | 4:45 script with exact clicks and a shot list. Uses the demo's real figures (₹1,75,500 absorbed; the spec's ₹66,000 is not a figure the demo produces) |
| `docs/PRESUBMIT.md` | Checklist; deadline 23 Dec 1:30 am IST |
| `docs/CONNECTOR.md` | Connector documentation Atlassian requires (data scope, permissions, sync, deletion, controls) |
| Found while writing | Apps with Teamwork Graph scopes need an organization admin to install (now in the instructions); the dev graph record is still NOT_INDEXED (video has a fallback) |
| Waiting on the human | HUMAN_TODO 14 to 16: share the privacy page, record the video, submit |

## Demo film and final check (22 Dec 2026)

| Item | Status |
|---|---|
| Demo film | `video/tidemark-demo.mp4`, 3:54, 1080p30, -14.1 LUFS, captions and thumbnail made. Not judged by ear yet |
| US dollars and international ports | Deployed to development and production; self-tests 20/20 on both |
| Browser suite | 99/99 on the final version |
| Rules | Checklist in `docs/CODEGEIST_RULES.md` |
| tidemark-judge | Runs the new version but still holds the old demo data (rupees, old ports) until the demo is removed and loaded again |
| Search index | Development graph records still NOT_INDEXED, so the film does not show Rovo search |
| Waiting on the human | Share the privacy page, upload the video, submit |
