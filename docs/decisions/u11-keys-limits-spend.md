# U11: Keys, spending limits, local models, and separate spend UI

| Field | Value |
|---|---|
| Date | 2026-12-30 |
| Status | Proposed |
| By | U11 |
| Files | `apps/desktop/src/settings/{BuddyAiPage.tsx,OwnKeyLimits.tsx,OneKeyBox.tsx,LocalModelsSection.tsx,KeyTryoutCard.tsx,keysU11.css}`, `apps/desktop/src/chat/keyBox/{FreeGeminiPiiCard.tsx,KeyPasteGuard.tsx,NoAiSetupButton.tsx}`, `apps/desktop/src/chat/keyLimit/{KeyLimitStopCard.tsx,keyLimitState.ts}`, `apps/desktop/src/i18n/{en,th,ja,ko,zh}/bai.ts` |

## Decisions

1. **Service-paid spend and own-key spend stay strictly separate.**
   - `BuddyAiView` keeps Manut AI's hosted allowance (`bai-by-feature`, `bai-by-member`) separate from `OwnKeySpendList` (`bai-spend-by-key`) with an explicit notice (`bai.spend.separateNote`) that the two ledgers are never summed.
   - Failed usage reads display an honest unread state (`data-state="unknown"`), never zero.

2. **Custom own-key caps accept baht strings with integer-only parsing.**
   - `OwnKeyLimits.tsx` parses baht inputs (`50`, `50.00`, `15.5`, `1,000.25`, `฿50.00`) into whole integer satang via `BigInt` digit arithmetic (`parseBahtToSatang`), rejecting negative values, >2 decimals, malformed grouping, or values above `MAX_CAP_SATANG`, and formats stored satang back with integer division (`formatSatangAsBahtInput`). No floating-point currency math is used.
   - Rust cap enforcement (`own_key/store.rs`, `own_key/limits.rs`) is untouched.

3. **Approval-style chat guard cards with structured facts above actions.**
   - `FreeGeminiPiiCard`, `KeyPasteGuard`, and `KeyLimitStopCard` show a clear title, structured `<dl>` facts (what would go, destination / where keys belong / why it stopped / honest counting), and plain action buttons without approval shortcuts or green submit tints.
   - `KeyPasteGuard` remains free of owner-store and stylesheet imports so secondary windows (`LaneView`) stay within their strict reachability boundary.
   - `KeyLimitStopCard` accepts an optional `estimatedRemainingSatang` positive integer and falls back safely to `฿50` (`BUMP_TODAY_SATANG`) when absent or invalid; Wait only closes the notice and never claims an automatic resume at 00:05 or mentions LINE.

4. **Shared UI-kit components and semantic tokens only.**
   - Settings cards and status indicators use `@manut/ui-kit` `<Tag>` and `<EmptyState>`, with a dedicated semantic stylesheet (`keysU11.css`) using design-token radii, type-scale variables, and static (zero-motion) progress bars for money caps.
   - Existing `Free <-> Paid` `NotSure` pre-write fail-closed defaults, S9 consent gates, and local-model CVE-2026-7482 / LAN warnings remain intact.
