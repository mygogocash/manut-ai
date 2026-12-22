# UX F01 (#1163): Release-candidate validation evidence

## Decision
Record release-candidate validation evidence at revision `7ee9e8470` (`alpha`) under `docs/ux/m5/1163/` alongside one targeted Playwright recovery and accessibility spec (`apps/desktop/e2e/ux-f01-recovery.spec.ts`), keeping the M0 baseline runner (`docs/ux/m0/1107/baseline/`) unmodified and zero runtime code changed.

## Rationale
- Running the unmodified M0 `#1107` harness against `7ee9e8470` provides an apples-to-apples delta (`A7`, `A21`, `B4` closed; context switches on `first-reply` reduced from `5` to `4`) and transparently documents the `parallel` setup timeout at `paths.mjs:519` caused by fixing `G-23` (stale lanes now report `data-status="stale"` rather than `"not_run"`).
- Mapping all 69 `#1164` journeys in `docs/ux/m5/1163/matrix-69.csv` gives the release owner a single auditable table separating verified synthetic coverage (`68/69` automated `pass`, `1/69` `unverified` due to `#1009` desktop Thai dictionary) from explicit `UNMEASURED`, `UNSUPPORTED`, and native-only release holds (`#109`, `#153`, `#187`, `#190`, `#294`, `#1009`, live Cloudflare secrets).
- `apps/desktop/e2e/ux-f01-recovery.spec.ts` closes the AC 3 recovery gap (dismissing `ReviewDialog`, returning from specialist panel, and toggling `Developer -> Simple -> Developer` while preserving drafts and confirming zero duplicate actions and `checked -> stale`) and verifies AC 1 accessibility (200% text, dark/light themes, reduced motion, keyboard Escape focus retention, and ARIA landmarks).

## Scope limits
Evidence review only. No release action, production deployment, paid service, or real account was touched; owner approval remains separate for every hold item in `docs/ux/m5/1163/README.md`.
