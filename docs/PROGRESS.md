# Progress log

## 2026-11-29 — Layer 0 (in progress; gate blocked on Forge login)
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
| `forge lint` | ⏳ blocked: not logged in |
| `forge register` / `deploy` / `install` | ⏳ blocked: login + dev site |
| REST / `forge install list` check | ⏳ blocked: `.env.local` |
| `forge logs` shows resolver ran | ⏳ blocked |
| Tag `layer-0-green` | ⏳ not yet |

**Deferred:** Forge SQL vs KVS decision (L3 spike), CLI 16 upgrade (needs Node ≥24.22.1).
