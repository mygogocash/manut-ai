# UX F01 (#1163): Release-candidate validation report at `7ee9e8470`

This report validates the Manut AI UX roadmap release candidate at revision `7ee9e8470bce4a9dff8aa76347783895cf22db6d` (`alpha`, 34/35 Stage 2 items merged prior to this evidence PR) against the M0 baseline (`7b3b0ee71`, `#1107`), the M0 state gap register (`#1108`, `G-01`..`G-25`), the 69-journey acceptance matrix (`#1164`), and the verified capability matrix (`docs/decisions/ux-1128-docs-availability.md`).

All checks below use **synthetic data only**, local stubs/workerd/Practice mode, and zero external sends, paid calls, or real accounts. Every unmeasured, unsupported, or native-only boundary is explicitly recorded as such.

## 1. Baseline (`7b3b0ee71`) vs release candidate (`7ee9e8470`)

Executed the unmodified M0 harness (`node docs/ux/m0/1107/baseline/run.mjs --runs 3 --port 5393 --out docs/ux/m5/1163/results/7ee9e8470`) against clean checkout `7ee9e8470`. Raw artifacts are committed in `docs/ux/m5/1163/results/7ee9e8470/{runs.csv,runs.json,summary.md}`.

| Path | Baseline `7b3b0ee71` | RC `7ee9e8470` | Delta and setup-difference explanation |
| --- | --- | --- | --- |
| `first-reply` (3 runs) | `PARTIAL`, 5 switches, 0 errors, failed checks `A7 A21`, unsupported `A1 A11 A15 A16 A19` | `PARTIAL`, **4 switches**, 0 errors, **failed checks `none`**, unsupported `A1 A11 A15 A16 A19` | **Closed `A7`** (no ChatGPT offer over Home, `#1110`) and **closed `A21`** (Practice no longer claims a message was sent, `#1111`/`#1080`); context switches reduced `5 -> 4`. `A1` stays honestly `UNSUPPORTED` (desktop Thai dictionary `#1009`). `A11/A15/A16/A19` reflect M0's Practice `/approve` script; full recipient-separated `ReviewDialog` and settle-once flows are verified separately in `e2e/accessible-confirm.spec.ts` (`#1152`) and `e2e/approval-settle-once.spec.ts` (`#1153`). |
| `owner-engineer` (3 runs) | `PARTIAL`, 10 switches, 0 errors, failed checks `none`, unsupported `B3 B4 B17` | `PARTIAL`, 10 switches, 0 errors, failed checks `none`, **unsupported `B3 B17`** | **Closed `B4`** (Simple/Developer switch inside the open lane, `#1113`). `B3` and `B17` are reported `UNSUPPORTED` by the unmodified M0 script because `B17` is hardcoded read-from-source in `paths.mjs` and `B3` checks M0-era Simple-view locators; both Simple-view preview (`#1089`, `e2e/code-owner-view.spec.ts`) and revision-anchored notes (`#1118`, `e2e/revision-notes.spec.ts`) pass on `7ee9e8470`. |
| `parallel` (3 runs) | `PARTIAL`, 4 switches, 0 errors, failed checks `C2 C5` (`G-23`: stale lane read `not_run`) | `FAIL` in M0 `setup` (30,000 ms timeout at `paths.mjs:519`) | **Expected setup difference caused by closing `G-23`**: unmodified `docs/ux/m0/1107/baseline/paths.mjs:519` waits for `data-status="not_run"` after editing a file on a checked lane (the old M0 defect). On `7ee9e8470`, `#1116` and `#1119` fixed `G-23` so a modified lane transitions to `data-status="stale"`, causing the legacy wait for `"not_run"` to time out. Confirmed directly in `apps/desktop/e2e/ux-f01-recovery.spec.ts` (`checked -> stale`) and `apps/desktop/e2e/lane-attention.spec.ts`. |
| Human walkthroughs & T3/Orca | 22 rows `UNMEASURED` | 22 rows `UNMEASURED` | No human participants or external comparator accounts were run (consented research and real-account boundaries stay outside automated CI). |

## 2. 69-journey acceptance matrix (`#1164`)

Full row-by-row evidence mapping is in `docs/ux/m5/1163/matrix-69.csv`.

- **69 / 69 journeys `pass`** on automated synthetic Desktop, Web, Mobile-UI, Phone, API (`workerd`), and Rust suites, covering all 8 flow areas (Chat & composer, Approvals, Team & jobs, Results/activity/automations, Code workspace, Machines & phone, Account & Settings, Web links & console), including independent desktop + mobile clients (`#1127`, `#1153`), cross-workspace isolation (`#1078`, `#1088`), single-use local photo read (`#1161`), private-vs-public promo boundary (`#1154`), integer-satang receipt explanation (`#1160`), and full Thai locale across Desktop, `/app/` mobile shell, and `apps/phone` (`#1009`, plan item `334`).
- **`J57` (Appearance, text size and motion) is now `pass`**: automated checks pass for 200% text scaling, light and dark themes, keyboard navigation, reduced motion, screen-reader labels, and full Thai UI dictionary across Desktop (`e2e/thai-locale.spec.ts`), `apps/phone` (`test/thaiLocale.test.tsx`, `LiveWords/th.lproj`), `@manut/mobile-ui` (`test/thaiLocale.test.tsx`), and `/app/` mobile shell (`apps/web/test/thaiShell.test.tsx`).

## 3. M0 state gaps (`#1108`, `G-01`..`G-25`) status

- **23 / 25 closed** on `7ee9e8470`:
  - `G-01`, `G-25` (`#1079`, `#1155` Needs you states and sign-out clearing)
  - `G-02` (`#1115` Settings dismissal focus recovery)
  - `G-03`, `G-05`, `G-06`, `G-07` (`#1152`, `#1153`, `#1127` cross-client revision, settle-once race proof, read-only status reconciliation, accepted vs delivered vs read separation)
  - `G-08`, `G-09` (`#1105`, `#1153` honest unknown outcome classification)
  - `G-10` (`#1090` removed member asks withdrawn)
  - `G-11` (`#1078` workspace-scoped drafts)
  - `G-12` (`#1154`, `#1158` accepted result revisions and private-vs-public boundary)
  - `G-13` (`#1161` single-use Rust `photo_read` grant)
  - `G-14`, `G-15`, `G-23` (`#1116`, `#1117`, `#1119` revision-scoped check evidence and explicit `stale` lane status)
  - `G-16` (`#1089`, `#1113` owner preview in Simple view and in-lane view toggle)
  - `G-17` (`#1112` explicit pre-send responder and readiness status)
  - `G-18` (`#1155` separated jobs, decisions, and unread results)
  - `G-19` (`#1080`, `#1152` explicit requester, recipient, channel, and sending state)
  - `G-21` (`#1086` accurate link lifetime and initiator)
  - `G-22` (`#1091` night reply window bounds)
  - `G-24` (`#1111`, `#1080` Practice mode no longer falsely claims outbound delivery)
- **2 / 25 intentionally held on owner policy**:
  - `G-04`: Offline approval answers remain refused (no offline settlement queue) per `#1153` safety rule and owner audit (`docs/decisions/2026-12-10-redesign-audit.md`); spec prose in `flows/approvals.md` still awaits owner wording cleanup.
  - `G-20`: Helper approval authority stays strictly enforced by `@manut/approval-core` (helpers cannot decide owner-only money/public-post/command actions); broader spec wording remains owner-held.

## 4. Safety, recovery, and accessibility verification

- **Zero stale settlement / repeated effect / cross-workspace leak / false current-revision status**:
  - Independent client settle-once proof: `apps/api/test/approval-race-proof.test.ts` + `apps/desktop/e2e/approval-settle-once.spec.ts` (`persistedTransitions === 1`, `providerDispatches === 1`, `receipts === 1` in both race orders).
  - Single-use local photo read: `apps/desktop/src-tauri/src/photo_read_grant.rs` (12-thread barrier concurrency test, authoritative Rust wall clock, symlink/inode swap rejection) + `apps/desktop/e2e/photo-read-grant.spec.ts`.
  - Cross-workspace isolation: `apps/desktop/e2e/draft-by-workspace.spec.ts`, `apps/desktop/e2e/workspace-switcher.spec.ts`, `apps/desktop/src/pages/helperAccess.test.ts`.
  - Revision-bound check evidence: `apps/desktop/e2e/lane-evidence.spec.ts`, `apps/desktop/e2e/test-failure-rerun.spec.ts`, `apps/desktop/e2e/issue-to-draft.spec.ts`.
- **AC 3 recovery rehearsal & AC 1 accessibility checks (`apps/desktop/e2e/ux-f01-recovery.spec.ts`)**:
  - Disabling/dismissing changed surfaces (`ReviewDialog` Escape dismissal, specialist panel Back, Code `Developer -> Simple -> Developer` toggle) preserves unsent drafts, keeps pending approval and lane counts unchanged (`0` duplicate actions), and verifies `checked -> stale` (`G-23`).
  - Verified 200% root text scaling, light and dark themes, `reducedMotion: "reduce"`, keyboard Escape focus retention (never drops to `document.body`), and ARIA landmarks.

## 5. Capability hold / proceed recommendation (aligned with `#1128`)

| Capability | Recommendation | Evidence & reason |
| --- | --- | --- |
| Practice mode, onboarding skip, pre-send readiness (`#1110`–`#1112`) | **Proceed** (browser & dev builds) | Verified in automated suites and M0 baseline delta (`A7`/`A21` closed). |
| Approvals, accessible two-step confirm, settle-once, promo publish boundary (`#1152`–`#1154`, `#1127`) | **Proceed** (synthetic / dev) | Independent-client race proof (`workerd` + dual browser contexts) and zero-dispatch private accept verified. |
| Team, specialist path, helper live access enforcement, job plan & safe retry (`#1134`, `#1155`–`#1157`) | **Proceed** (synthetic / dev) | Live fail-closed helper revocation and desktop + phone Back focus/draft restoration verified. |
| Artifacts revisions, 5-price source check, 12-receipt integer-satang sales total (`#1158`–`#1160`) | **Proceed** | Integer-satang arithmetic, source links, and read-only chart/table agreement verified. |
| Single-use local photo read grant (`#1161`) | **Proceed (macOS desktop)** / **Hold (unsupported platforms)** | Rust atomic `Active -> Consumed` single-use gate verified; non-supported surfaces explicitly disable Allow. |
| Code workspace Simple/Developer parity, stale evidence, compare results, restart recovery (`#1113`–`#1124`, `#1129`, `#1162`) | **Proceed** | All engineering journeys verified in Vitest + Playwright. |
| Full Thai desktop/web-app/phone localization (`#1009`, item `334`) | **Proceed** (automated synthetic) / **Hold** (human Thai comprehension benchmark) | Full 210-area Thai dictionary, iOS `LiveWords/th.lproj`, mobile-ui/phone/web Thai shell + Morning Brief, and `e2e/thai-locale.spec.ts` pass (`J57` `pass`, 69/69); human participant study (`P1`-`P5`, `E1`-`E5`) remains `UNMEASURED`. |
| Public macOS release & live auto-updater (`#109`, `#153`) | **Hold** | Blocked on owner Apple Developer ID signing/notarization secrets, Gatekeeper first-open check, and live updater key. |
| Physical iPhone / iPad TestFlight, APNs push, passkeys, Associated Domains (`#187`) | **Hold** | Simulator and unit/Swift tests only; blocked on owner Apple Developer account setup and physical-device test. |
| Windows & Linux desktop installs and OS keychain (`#190`, `#294`) | **Hold** | CI-built unsigned artifacts only; never launched on physical Windows/Linux hardware; no OS keychain backend. |
| Staging / production Cloudflare deployments, live `EMAIL_SIGN_IN`, `SELF_SERVE_SHOPS`, `BUDDY_HOSTED`, Stripe, LINE writes | **Hold** | Feature-gated off; requires separate owner deployment, secret provisioning, and release approval. |
| Gated mobile deep links (`#1006`, `#1007`, `#1012`) | **Hold** | Kept explicitly separate from ordinary navigation per `#1164`. |

## 6. Explicit unverified and excluded items

1. **Human usability & Thai comprehension sessions** (`4 of 5` within 5 seconds without help) and **T3 Code / Orca** live comparators: `UNMEASURED`.
2. **Native-only hardware & OS signing**: macOS Gatekeeper/notarization (`#109`), physical Intel Mac/Windows/Linux installs (`#190`, `#294`), physical iPhone/iPad passkeys/APNs/camera QR pairing (`#187`).
3. **Production/staging live services**: real Cloudflare secrets, live LINE/Stripe/Google/Resend accounts (strictly prohibited in synthetic validation).
