# Refactor #6: Break the respond.ts to laneProjection.ts cycle

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Move `AskParts`, `questionParts`, and `questionAnswer` from `apps/desktop/src/windows/laneProjection.ts` into a new leaf module `apps/desktop/src/windows/questionParts.ts` beside `askDisplay.ts`, re-export them from `laneProjection.ts`, and point `apps/desktop/src/chat/cards/respond.ts` at `../../windows/questionParts` | `chat/cards/respond.ts` only needed `questionParts` to check whether a secondary window holds a clarification card, yet importing it from `windows/laneProjection.ts` pulled in a module that imports `ALLOW_LABEL`, `ANSWER_BUTTONS`, `buttonId`, and `CardButton` back from `respond.ts`. Extracting the pure question-shaping helpers into a leaf module (which imports only `i18n`, `lib/secrets`, `state/types`, `windows/protocol`, and `windows/types`) eliminates the cycle with zero behavior change and no init-order risk, while keeping `laneProjection.ts`'s re-exports preserves every existing caller (`windows/laneOwner.ts`, tests). `windows/questionParts.test.ts` locks down both the question rules and a TypeScript AST cycle-regression check | Claude | Move `AskParts`, `questionParts`, `questionAnswer`, `choiceId`, and `questionChoices` back into `apps/desktop/src/windows/laneProjection.ts`, replace the `./questionParts` import and re-export in `laneProjection.ts` with `import { OWN_WORDS } from "./types"` and `export { OWN_WORDS }`, point `apps/desktop/src/chat/cards/respond.ts` back to `../../windows/laneProjection`, and delete `apps/desktop/src/windows/questionParts.ts` and `apps/desktop/src/windows/questionParts.test.ts` |

## Before and after measurements

Measured on `origin/alpha` at `8f77607cc` with `docs/perf-baseline/madgerc.json` (`skipTypeImports: true`) via:

```sh
cp docs/perf-baseline/madgerc.json "$OUT/.madgerc" && cd "$OUT"
pnpm dlx madge --circular --extensions ts,tsx --ts-config "$REPO/apps/desktop/tsconfig.json" --exclude '\.test\.|/e2e/|/test/' "$REPO/apps/desktop/src"
```

Note: `docs/perf-baseline.md` measured 22 cycles before Refactor B2 (PR #732, `52c51324c`) broke the shared `notify`/`power`/`sessions` ring (taking desktop cycles from 22 down to 14). On current `origin/alpha`, the remaining direct `chat/cards/respond.ts > windows/laneProjection.ts` cycle is 1 of the 14 remaining cycles, and removing it brings desktop cycles from 14 to 13.

| Metric | Perf baseline (`45a6cea5b`) | Before on `origin/alpha` (`8f77607cc`) | After (`chore/rf6-break-respond-cycle`) | Delta vs `origin/alpha` |
| --- | ---: | ---: | ---: | ---: |
| Desktop source files scanned | 1,945 | 1,962 | 1,963 | +1 (`windows/questionParts.ts`) |
| Circular dependencies (type-only ignored) | 22 | 14 | 13 | -1 (`chat/cards/respond.ts > windows/laneProjection.ts` removed) |
