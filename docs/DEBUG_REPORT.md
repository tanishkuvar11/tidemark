# Tidemark debug and hardening pass

Adversarial QA pass over every built layer (L0 to L5), run 2026-11-30 to 2026-12-01 against the project specification. No new features were built; every bug got a failing test first, a root-cause fix, and its own commit (`fix(bug-NNN)`).

## Summary

- **Layers tested:** L0 (platform), L1 (engine, calendar), L2 (gap, attribution, exposure, seed), L3 (storage, resolvers), L4 (Jira, UI), L5 (billing snapshots, disputes, portal, warnings). L6 to L8 are not built.
- **Iterations:** 2 full passes. Pass 1 covered Phases 0 to 3 and found bugs 001 to 013. Pass 2 re-ran every gate from a clean state, then Phase 4 (browser sweep) and Phase 5, and found bugs 014 to 016. A final clean run of every gate found nothing new.
- **Bugs found and fixed:** 16. **Remaining:** none known. Accepted risks are listed below.
- **Live:** fixes deployed to the development environment; live self-test 19/19 on Forge SQL (including the new claim and batched-read contract cases); Jira matches the seed exactly (40 issues, 40 unique shipments, one state label each).

## Codebase map

| Area | Contents |
|---|---|
| `packages/core/src` (pure, no Forge) | `model/` (zod schemas, money, FX, ISO 6346), `calendar/` (zoned time, day counting), `engine/` (calculate, price, explain, resolveTerms), `gap/` (compareTerms, heatmap, Shapley attribution, Fix the quote), `exposure/` (float, financing, early warnings), `billing/` (SHA-256, customer view, snapshots, disputes, warning digests), `seed/` (deterministic demo) |
| `packages/contracts/src` | Resolver inputs (zod) and response types |
| `app/src` | `index.ts` (Forge entry: resolver, portal resolver, triggers), `resolvers/handlers.ts` (28 resolvers), `service/` (services, billing, portal, warnings), `storage/` (Repository, memory, Forge SQL, contract suite), `jira/` (port, Forge REST adapter) |
| `app/static/src` | Surfaces: `ledger` (issue panel), `project` (Gap Simulator, Exposure, Setup), `portal` (JSM statement and request page) |
| Manifest modules | jira:issuePanel, jira:projectPage, jiraServiceManagement:portalSubheader, jiraServiceManagement:portalRequestDetail, scheduledTrigger (daily), trigger (lifecycle), webtrigger (self-test), sql |
| Resolvers | hello, bootstrapDemo, resetDemo, setupStatus, listJiraProjects, linkDemoIssues, setWorkflowState, freezeSnapshot, listSnapshots, recordEvent, runEarlyWarnings, portalSetupStatus, portalSetup, portalContext, portalShipments, portalLedger, portalRaiseDispute, getContainerLedger, compare, getHeatmapInputs, getExposure, listEarlyWarnings, upsertTerms, raiseDispute, resolveDispute, recordPayment, selfTest |
| Tests | `packages/core/test` (unit, golden, property, oracle, metamorphic, mutation-driven), `packages/core/perf`, `app/test` (services, storage contract, Jira adapter, fuzzing, concurrency, idempotency, scale), `app/perf`, `harness/e2e` (Playwright: L4, L5, debug sweep), `fixtures/real` (expert cases) |

## Phase 0: gates from a clean state

Build outputs removed (never `.env.local` or `fixtures/real/`), fresh `npm ci`, then every gate: typecheck, unit tests, coverage thresholds, static build, `forge lint`, harness Playwright, live contract suite. **All passed.** The spec has no ESLint gate (only `forge lint`).

Tests that could not fail:

| Finding | Action |
|---|---|
| A browser test titled "mark ready to bill updates the state chip" skipped itself when no shipment qualified and never clicked the button | Rewritten; it exposed **bug-001** |
| `fixtures/real` only checked that expert files parse | **bug-002** |
| Coverage measured `packages/core` only; app services and the Forge REST adapter were unmeasured | **bug-003** |
| 11 tests asserted only by throwing (contract cases, schema checks) | Made explicit; `expect.requireAssertions` is now on for every project, so an assertion-free test fails |
| One seed snapshot (`seed.test.ts.snap`) | Reviewed: a dataset fingerprint, intentional |

## Bug table

| Bug | Layer | Severity | Symptom | Root cause | Fix commit | Regression test |
|---|---|---|---|---|---|---|
| 001 | L5 | high | "Mark ready to bill" could never be clicked; billing snapshots could not be made from the ledger | Button required state RUNNING and no running clocks, but RUNNING is derived exactly when clocks run; closed shipments derive to READY_TO_BILL | b69219c, f79b133 | `app/test/l5.test.ts` bug-001; `harness/e2e/l4.spec.ts` bug-001 |
| 002 | test | medium | Expert real cases would never be checked against the engine | Suite only parsed the files | c5ae336 | `golden.test.ts` bug-002 |
| 003 | test | medium | App code and the Jira/JSM REST adapter untested and unmeasured | Coverage include list was core only | 8d95a46 | `app/test/forgeJira.test.ts`; app thresholds in `vitest.config.ts` |
| 004 | L1 | high | Engine threw on a bad as-of time or time zone; NaN, fractional or negative numbers produced NaN totals | `calculate` treated these as programmer errors; rules were not checked | f634186 | `engine.test.ts` bug-004 |
| 005 | L2 | medium | Loss map showed NaN cells for an invalid rate | Heatmap priced rules directly, skipping the engine's checks | 9f3b460 | `gap.test.ts` bug-005 |
| 006 | L4 | medium | Problems in the customer's terms changed the gap with no explanation | Ledger showed only line-side warnings | 8b29751 | `harness/e2e/l5.spec.ts` bug-006 |
| 007 | L2 | high | Exposure added INR paise and USD cents and showed the total as rupees | No reporting currency; the note saying so was never displayed | 50476eb | `exposure.test.ts` bug-007; `l5.spec.ts` bug-007 |
| 008 | L4 | medium | One failing "Why?" breakdown would make the whole Evidence Ledger fail | `attributeGap` ran uncaught inside every ledger read | 83f7631 | `app/test/resilience.test.ts` |
| 009 | L4/L5 | critical | At about 2,200 containers the Exposure tab and "Post now" exceeded Forge's 25 s limit (1,199 queries, ~31 s) | One events query per container; each running clock calculated twice | 28a5b0d | `app/test/stress.test.ts`, `app/perf/stress.perf.test.ts`, `earlyWarnings.equiv.test.ts` |
| 010 | L5 | critical | At the same scale the customer portal statement timed out (5,238 queries, ~97 s) | Views built per shipment and per container, computing the line side the customer never sees | fd2ec25 | `stress.test.ts` (budgets and equivalence) |
| 011 | L5 | high | Two simultaneous disputes on the same day both succeeded (5 of 6 in parallel), double counting the disputed amount | Read-then-write overlap check | 13e8332 | `app/test/concurrency.test.ts` bug-011 |
| 012 | L5 | high | Simultaneous decisions on one dispute all succeeded; the customer could get both "accepted" and "rejected" | Read-then-write status check | 13e8332 | `concurrency.test.ts` bug-012 |
| 013 | L4 | medium | Two people saving the same terms: one change silently lost | Whole-document last write wins | affa927 | `concurrency.test.ts` bug-013; `l4.spec.ts` bug-013 |
| 014 | L4 | medium | Accessibility (axe, critical): heatmap declared `role="grid"` without rows or cells | Wrong ARIA role for a keyboard-driven chart | 734a54e | `harness/e2e/debug.spec.ts` sweep |
| 015 | L4 | low | React key warning on every simulator render (risk of the wrong cell updating) | Key on the inner input, not the mapped `<td>` | 6aa6042 | `debug.spec.ts` console checks |
| 016 | L4 | low | Exposure showed a stale build note ("Layer 5 adds customer notifications") | Text not updated after L5 | 6197c4e | `phase2.test.ts` bug-016 |
| 017 | L4 | medium | Exposure drill-down showed only the first 30 containers with no hint that more existed; early warnings and the portal statement rendered every row (1,000+ at scale) | Fixed `slice(0, 30)`, no paging | (L7) | `l7.spec.ts` bug-017 |
| 018 | L6 | medium | "Remove demo data" also cleared Tidemark's stored portal and Teamwork Graph connection, so after loading the demo again the graph was not published until an admin reconnected the connector | `resetDemo` called `clearAll()`, which drops the settings along with the data | "Demo in US dollars" commit, 21 Dec | `l5.test.ts` bug-018 |

Infrastructure added by the fixes: `Repository.listIn` (one query per chunk, on memory and Forge SQL), `Repository.claim/release` (atomic claims; Forge SQL table `tm_claims`), terms `revision` (optimistic concurrency), `ruleProblem` (shared rule validation). All are in the storage contract, which the live self-test also runs on Forge SQL.

### Expected values changed

| Test | Before | After | Why |
|---|---|---|---|
| `engine.test.ts` "throws only for programmer errors" | Expected RangeError | Expects an empty ledger with INVALID_AS_OF / INVALID_TIME_ZONE | The spec requires the engine never to throw (bug-004) |
| `exposure.test.ts` mixed currencies | `currency` null, totals summed | `currency` 'INR', other currency listed separately | Amounts in different currencies must not be added (bug-007) |
| `jira.test.ts` workflow label test | Marked a shipment with containers still out ready to bill | Marks a closed shipment ready, then billed | Marking with clocks running is now refused (bug-001) |
| `repository.test.ts` table and delete counts | entities + 1 | entities + 2 | New `tm_claims` table (bug-011) |
| Golden G02 explanation | "free — day 2 of 4" | "free, day 2 of 4" | No em dashes in user-facing text (owner's request) |

## Phase 1: engine and calendar

- **Differential oracle** (`test/oracle/`): a naive day-by-day implementation using `Intl`, sharing no code with `src/engine` or `src/calendar` (enforced by a test). 3,000 random cases plus 60 stays of 400 to 700 days, biased to midnight times, DST changes (Europe, US), month and year ends and 29 Feb 2028: **no disagreement.** It caught two planted bugs (an end at midnight counted; an off-by-one in free time) after 538 and 171 cases. A mix check proves the cases exercise chargeable, free, excluded, unpriced, part, DST-length and running days.
- **17 new hand-worked golden cases** (G42 to G58): midnight plus and minus one second, a UTC end on the next local date, all events on one day, as-of before discharge, free days beyond the stay, a one-day tier, free time made only of holidays and a Sunday, a holiday on the first chargeable day (both settings) and on a tier boundary, year end and 29 Feb 2028 under both conventions, a 401-day stay, and Rotterdam's DST fall-back with pro-rating. All matched first time.
- **Metamorphic relations:** COMBINED equals DEMURRAGE plus DETENTION where mathematically equivalent; doubling rates doubles every full-day charge; a tier after the stay changes nothing; relabelling the container changes nothing; as-of a year after the return changes nothing.
- **Receipts:** 1,000 random cases (over 10,000 receipts): chargeable days carry a tier and rate with an exact amount; free and excluded days are 0; explanations name the day and rate; clause references appear exactly when supplied; receipts, charges and ledger always add up.
- **Bad input:** NaN, negative, fractional, infinite and oversized numbers, unknown enums, empty strings, invalid dates and zones: never a throw, NaN or negative amount (bug-004). Rates are capped at 1e11 minor units (₹100 crore a day), so any ledger total stays an exact integer.
- **Mutation testing (Stryker, engine and calendar):** first run 81.4% (target 85%). Tests were added for the real gaps (warning texts, day counters, receipt fields, reasons, clause choice, validity boundaries, tie-breaks, epoch-day arithmetic 1600 to 2500). Final score: **93.7%** (calendar 94.8%, engine 93.2%; explain.ts 100%). The remaining survivors are equivalent mutants (for example a default that is always overwritten, an `{ zone: 'UTC' }` option on date-only strings, a `num===den` shortcut that gives the same amount) or wording-only changes in branches covered elsewhere.

## Phase 2: gap, attribution, exposure, seed

- Shapley attribution matches brute-force enumeration of every ordering exactly (bigint rationals) on random term pairs; sums to the gap after largest-remainder rounding; identical terms give nothing; symmetric; stable; never throws.
- Heatmap equals the engine on 50 random cells of the full 31×31 grid, in Nhava Sheva and in Rotterdam (DST); core uses no Node-only API (test).
- Fix the quote: every closing suggestion really closes the gap at the target, ranking is as documented, and it finishes for every demo customer, line and port.
- Exposure: aging buckets add up to the float in total and per customer; disputes are counted once; financing cost checked by hand on three cases including the half-up boundary; currencies (bug-007).
- Early warnings: the exact horizon boundary, already charging, no events.
- Seed: deterministic (deep-equal), every entity passes its schema, every container id has a valid ISO 6346 check digit, no real carrier, retailer or terminal operator name in the seed, UI or docs.

## Phase 3: storage and resolvers

- Contract suite: identical results on memory and Forge SQL (live self-test 19/19).
- Idempotency: three loads, then reset and load: identical entity and Jira issue counts; a load failing after the 1st, 3rd, 6th or 9th write is completed by the next load.
- Fuzzing: every resolver × 15 malformed payloads × 3 contexts (over 500 calls): always a structured error, never an internal error, a stack trace or a file path; stored data unchanged; no prototype pollution.
- Concurrency: bugs 011 to 013.
- Scale: about 2,200 containers (bugs 009, 010). Query budgets are unit-tested; time budgets run alone in `perf-app`.
- Security: customer-facing responses never contain line costs, line terms or margins (asserted on the JSON in `l5.test.ts`); ops resolvers refuse portal account types.

## Phase 4: browser sweep (`harness/e2e/debug.spec.ts`)

Every surface (ledger, ledger with billing history, Gap Simulator, Exposure, Setup, portal statement, portal request) × light and dark × 1024 px and 1440 px, plus empty, loading and error states on every surface. Screenshots in `docs/screens/debug/`, all reviewed by eye. Checks: no horizontal overflow, axe-core with no serious or critical violations, no console errors or React warnings, no "NaN", "undefined" or "[object Object]" on screen. Also: ledger totals equal the engine on 20 random shipments, a receipt's gap, Exposure KPIs, and 8 heatmap cells; keyboard use of day strips; invalid simulator edits; 20 edits in under 2 seconds.

## Phase 5: Layer 5

Snapshot hashes change when and only when content changes; illegal dispute transitions are refused; running the daily trigger twice for the same as-of posts nothing twice; portal payloads carry no line-side data. All covered by `billing.test.ts` and `l5.test.ts`, plus the new concurrency tests.

## Metrics

| | Before | After |
|---|---|---|
| Unit tests | 305 | 424 (+ 2 timing checks) |
| Browser tests | 32 | 73 |
| Golden cases | 41 | 58 |
| Property-based tests | 14 | 26 |
| Oracle cases per run | 0 | 3,060 (+ 1,000 receipt and 1,500 mix samples) |
| Coverage (core, lines) | 99.4% | see `npm run test:coverage` (thresholds enforced) |
| Coverage (app) | not measured | services, resolvers, storage, Jira adapter enforced (90% lines) |
| Mutation score, engine + calendar | not measured | 81.4% first run; **93.7% final** (877 killed, 3 timeouts, 59 survived; every file 91% or more) |
| axe serious/critical violations | not measured | 0 (after bug-014) |
| Console errors and React warnings | not measured | 0 (after bug-015) |

## Spec ambiguities

Added to `docs/DOMAIN_ASSUMPTIONS.md` (A31 to A35), marked NEEDS EXPERT CONFIRMATION: exposure reporting currency, the maximum daily rate, rules with impossible numbers, simultaneous terms edits, and disputing a day again after a decision.

## Remaining risks, ranked

1. **Real JSM customers have not used the portal.** Tested with the owner's account in Brightmart's organization; a portal-only customer account is not yet tried (HUMAN_TODO 8).
2. **Forge timings are estimates.** The scale budgets assume 2 × local compute + 15 ms per query; the live site has only the 40-shipment demo.
3. **Mutation testing runs with fewer random cases** (`TM_FAST`) so it finishes in reasonable time; full runs use the full counts.
4. **Test container ids** in a few fixtures (MSKU, CSQU, TGHU) are real owner codes; they never reach a screen.
5. **Saves without a revision** (imports, scripts) still overwrite; the UI always sends one (A34).

## Human actions

None required for this pass. HUMAN_TODO item 8 (a portal-only test customer) remains optional.
