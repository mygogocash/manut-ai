# UX C03: Follow a specialist from a signed reply to the team (#1157)

## Context
Owners want to follow who is working on a task from a signed specialist reply in Manut's conversation directly to the linked job, specialist team panel, and source thread without managing a separate inbox for each specialist.

## Before and after
- **Before**: A job-backed reply in chat showed only a `JobCard` (`See the steps` or draft card). Following the specialist who signed the reply required leaving the thread manually, finding them in My team, and losing scroll position and focus on return. Mid-session reassignment, removal, or helper access changes on the member panel lacked explicit history labels, question actor attribution, and live fail-closed stripping.
- **After**:
  - **Connected path (`apps/desktop/src/pages/specialistPath.ts`)**: Captures the workspace-scoped origin (`sourceChat`, `messageId`, `jobId`, `signedMemberId`, `scrollTop`, `draftText`, `returnFocusSelector`, `draftGen`) capped at `MAX_SPECIALIST_ORIGINS = 20` and cleared on sign-out (`onDraftGen`) and workspace switch (`onShopMoved`).
  - **Signed reply link (`apps/desktop/src/chat/parts/Bubble.tsx`)**: Renders a keyboard-focusable `Signed by <name> · View specialist` link beside `JobCard` on finished job-backed replies, disambiguating specialists with identical or similar display names (`Nok · Customer replies` vs `Nok S. · Books and receipts`). Pressing Back restores the exact message (`jumpTo`), scroll offset, unsent composer draft (`drafts.ts`), and keyboard focus back onto the signed-reply button.
  - **Team and member panel (`apps/desktop/src/pages/TeamPage.tsx`, `MemberPage.tsx`, `memberJobs.ts`)**: Displays role, current work, last update, lead contact (`Main conversation: Manut`), linked job, source thread link, accurate history labels for paused, team-paused, removed, and reassigned specialists (zero automatic reassignment), and unanswered questions naming who can act (`You can answer`, `Only <owner> can answer`, `Outside your hours. Only <owner> can act now.`).
  - **Live helper access enforcement**: Reuses `#1134`'s `helperAccess.ts` (`deriveStoreAccessSnapshot`, `detectAccessTransition`, `recordNotice`, `canActOnApproval`, `useCachedHelperPlace`) and `AccessChangedNotice.tsx` so restricted helpers see only permitted tasks and mid-session permission refreshes immediately strip invalid actions and unavailable details.
  - **Phone parity (`packages/mobile-ui/src/cloud/ManutThread.tsx`, `PhoneFrame.tsx`)**: Surfaces signed replies in the persistent `ManutThread` via `SpecialistFollowProvider` (leaving `ManutThread` mounted so composer drafts remain intact), opens an in-frame specialist panel with 44pt touch targets and live helper-role restriction, and restores exact scroll position, message, draft, and focus on Back or Escape.

## Scope limits preserved
- No automatic reassignment.
- No additional helper rights or owner controls for helpers.
- No second agent inbox: Manut stays the main conversation.
- Synthetic fixtures only.

## Translations and platforms
- Added 4-locale strings (`en`, `ja`, `ko`, `zh`) in `apps/desktop/src/i18n/{en,ja,ko,zh}/member.ts`.
- Supported surfaces: Desktop webview/Tauri app and shared `@manut/mobile-ui` phone frame (`ManutThread` + `PhoneFrame`). Standalone web approval links (`/approve/`, `/delete/`, `/join/`) do not render the team panel and remain isolated per `packages/mobile-ui/test/boundaries.test.ts`.
