# Implementation Status

**Last updated:** 2026-11-29  
**Current phase:** Phase 0 + Phase 1 + Phase 2 + Phase 3

## Completed

- **Phase 0 & 1 (House, Navigation, Runtime, Garden View)**
  - Modular monolith (`packages/contracts`, `packages/presets`, `apps/server`, `apps/web`).
  - `garden_home_v1` (24 × 20 m, 0.5 m grid, 5 bedrooms, hallway, living/TV room, kitchen/dining, entry terrace, outdoor garden, doorway gaps, multi-part furniture, wall decorations, and 5 valid spawns).
  - 10 Hz `SimulationRuntime`, `SimulationClock`, serialized `CommandQueue`, `OccupancyGrid`, 4-neighbor A* pathfinder, interaction-point resolution, mid-walk replanning (`PATH_REPLANNED`), personal-space separation, REST API, WebSocket gateway, and Three.js Garden View with sliced transparent chibi billboards and HTML-projected speech bubbles.
- **Phase 2 (Independent Minds, Actions, Providers & Profile UI)**
  - Normalized agent needs (`energy`, `social`, `stimulation`, `comfort`), bounded server-side perception (`houseRoster`, `untidyItems`), generic candidate utility, and validated action handlers (`WAIT`, `MOVE_TO`, `INSPECT`, `OBSERVE`, `REST`, `OPEN`, `CLOSE`, `DISPLACE`, `CLEAN_UP`, `COMMUNICATE`).
  - TV movie genre & countdown timer, CCTV status, character speech flavors, async `DecisionScheduler`, `LocalDecisionProvider`, live `OpenAIDecisionProvider` (`gpt-4o-mini`), `BudgetGuard`, Chat Log tab, and inline profile editor.
- **Phase 3 (Configurable World, GLB Asset Registry, Weather/Rules & Safe Flood)**
  - Asset registry & validated binary `.glb` upload/serving (`apps/server/src/assets/glb-validator.ts`), rejecting malformed headers, oversized files (`> 20 MiB`), external/traversal URIs, and deletion of in-use assets (`409`).
  - Editable entities (`POST`/`PATCH`/`DELETE /api/v1/worlds/:worldId/entities`) with `configVersion` conflict checks (`409`), `navVersion` rebuilds, and automatic route replanning.
  - Typed `RuleEngine` (`apps/server/src/simulation/events/rule-engine.ts`) with allowlisted fields/operators/effects, `delaySimMinutes`, `cooldownSimMinutes`, seeded `probability`, deduplication, non-mutating rule preview, and `storm_open_fragile_window_damage` default rule.
  - Weather (`clear`, `rain`, `storm`) and `FLOOD_ZONE` / `CLEAR_FLOOD` with mandatory non-lethal safety invariant (`apps/server/src/simulation/safety/relocation.ts`): relocates stranded agents to safe indoor cells (`SAFETY_RELOCATION`) and atomically rejects floods that would block all safe zones (`400`).
  - Frontend updates: `GLTFLoader` + 3D Monas primitive, rain/storm particles, shallow flood water planes, weather/flood toolbar, and `World` tab (Add Monas, Upload `.glb`, edit/delete object, rule preview/toggle, scheduled effects).
  - MySQL migration `003_phase3_assets_rules.sql` applied and seeded.

## Verification

| Check | Result | Notes |
|---|---|---|
| `npm run build` | PASS | Built `contracts`, `presets`, `server`, and `web` (`vite build`) |
| `npm run typecheck` | PASS | `tsc --noEmit` passed across all 4 workspaces |
| `npm test` | PASS | 6 test files, 20 tests passed (`navigation`, `runtime`, `social`, `api`, `phase2`, `phase3`) |
| `npm run db:migrate` / `db:seed` / `doctor` | PASS | MySQL 8.4 healthy; 3 migrations applied, 1 world and 5 agent profiles seeded |
| Live `gpt-4o-mini` | PASS | Verified `HTTP 200` and multi-hour 5x live runs with `0` failures and `0` fallbacks |

## Deferred (Phases 4–5)

- Scoped episodic/social memory acquisition, tagged retrieval, evidence-linked beliefs (Vivianne storm-learning scenario + counterfactual).
- Garden Studio analytics/memory/decision inspector pages and JSON/NDJSON run export.
- Phase 5 interview polish and final handoff checklist.
