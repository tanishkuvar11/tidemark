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
