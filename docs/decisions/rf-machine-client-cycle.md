# Refactor: Break remote.ts to move.ts cycle in machine-client

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Replace `import type { MacRemote } from "./remote"` in `packages/machine-client/src/move.ts` with minimal structural interfaces `MoveRemoteView` and `MoveRemote` declared in `move.ts`, and update `moveRoadOf`, `mayMove`, `reasonOf`, `step`, `remoteSource`, and `remoteTarget` to accept `MoveRemote`. Leave `packages/machine-client/src/remote.ts` untouched. | `packages/machine-client` was the last package across all 25 `packages/*` with a circular import in `madge` (full TypeScript graph: `remote.ts > move.ts`, where `remote.ts` imports `MOVE_REQUESTS` and `MOVE_SLOW_MS` at runtime and `move.ts` imported `MacRemote` as a type). Every other feature module in `packages/machine-client/src/` (`files.ts`, `search.ts`, `work.ts`, `simulators.ts`, `terminal.ts`, `preview.ts`, `sendFile.ts`) sits strictly below `remote.ts` with no back-edge. Typing `move.ts`'s helpers against the four members they actually read (`view`, `may`, `moveOpen`, `moveAsk`) matches that layering, requires zero changes to `remote.ts`, keeps every caller passing `MacRemote` source- and runtime-compatible (`MacRemote` satisfies `MoveRemote` structurally), and cuts circular imports across all `packages/*` to 0 in both full-graph and `skipTypeImports: true` `madge` runs. | Claude | Restore `import type { MacRemote } from "./remote"` in `packages/machine-client/src/move.ts`, change the `MoveRemote` parameter annotations on `moveRoadOf`, `mayMove`, `reasonOf`, `step`, `remoteSource`, and `remoteTarget` back to `MacRemote`, restore `remote.view.operation.note` in `reasonOf`, delete `MoveRemoteView` and `MoveRemote` from `packages/machine-client/src/move.ts`, and delete `packages/machine-client/test/cycles.test.ts`. |
| 7 Dec 2026 | Add `packages/machine-client/test/cycles.test.ts` to check the full TypeScript import graph under `packages/machine-client/src/` (including `import type`, `export ... from`, and dynamic `import()`) via Vitest's `import.meta.glob` raw loader and a lexical token scanner, plus a compile-time `expectTypeOf<MacRemote>().toExtend<MoveRemote>()` guard. | Prevents any future runtime or type-only cycle from returning to `@manut/machine-client` without adding `@types/node` or any new dependency to `packages/machine-client/package.json`, and fails `tsc --noEmit` immediately if `MacRemote` ever drifts from `MoveRemote`. | Claude | Delete `packages/machine-client/test/cycles.test.ts`. |

## Measured circular imports (madge)

Measured across `packages/machine-client/src` (23 files) and all 25 packages under `packages/*/src`:

| Scope and mode | Before | After |
| --- | ---: | ---: |
| `packages/machine-client/src` (full TypeScript graph, no `.madgerc`) | 1 (`remote.ts > move.ts`) | 0 |
| `packages/machine-client/src` (`docs/perf-baseline/madgerc.json`, `skipTypeImports: true`) | 0 | 0 |
| All 25 `packages/*/src` combined (full TypeScript graph) | 1 | 0 |
| All 25 `packages/*/src` combined (`skipTypeImports: true`) | 0 | 0 |
