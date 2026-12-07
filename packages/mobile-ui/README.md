# @manut/mobile-ui

The shared mobile views (item 335b, Gate G3 in `docs/decisions/2026-12-05-mobile-redesign.md`): one copy of the screens a
phone shows, for the iPhone app (`apps/phone`) and the owner's web app at `/app/` (`apps/web/app/index.html`). Item 336
builds the new shell on top of it. Today it holds what was already shared or about to be, moved without a change to how
anything looks or acts.

## What lives here

| Path | What it is |
| --- | --- |
| `src/frame/` (the `@manut/mobile-ui/frame` entry) | The phone's chat-first frame (item 330, `docs/design/redesign/flows/machines.md`): `PhoneFrame.tsx` (what opens first, the top bar, the pages, the sheet's rules), `ChatPage.tsx` (one chat with its states, asks, working line, Stop and the locked box), `AskSheet.tsx` (an approval as a bottom sheet: closing is never an answer), `Drawer.tsx`, `Pages.tsx` (Manut's greeting, Needs you, the notes on a Mac that is away, More), `model.ts` (the rules without the drawing), `hooks.ts` (the clock, the keyboard's inset, the tablet, one finger's swipe), `askHaptics.ts` (the haptic a Mac's reply to an answered ask earns), `Face.tsx` and `icons.tsx`, and `frame.css` (the kit's variables only). Its own entry, so the web's `/app/`, which draws none of it, never takes its stylesheet or the faces |
| `src/shell/` (the `@manut/mobile-ui/shell` entry) | The mobile shell (item 336, `docs/decisions/336-mobile-shell.md`): `MobileShell.tsx` (the round floating buttons, the title, the top right's slot, the Practice pill, the page's pill slot, the tab bar of Home, Manut and More with up to two pinned tabs, the keyboard's tuck, the tablet's sidebar inert under a modal, and Back), `ShellDrawer.tsx` (a drawer of plain rows, for the web), `model.ts` (the tabs, the back stack, the tuck) and `shell.css`. The phone's frame mounts it; the web's `/app/` mounts it behind `VITE_MOBILE_SHELL=1` |
| `src/chat/` | The chat screen's own parts (item 338, `docs/decisions/338-mobile-chat.md`; item 343's `Attach.tsx`, the composer's + sheet for one text file, and its rules in `attachRules.ts`): `ChatTitle.tsx` (the floating title: Manut's rounded-square face and pill for the companion, a task chat's title), `Composer.tsx` (the 48pt pill and send button), `model.ts` (which chat is the companion, bubbled or full-width answers, and the honest receipts: Sending, Queued, Didn't send, never Seen) and `chat.css`. `ChatPage.tsx` draws them; the shell's `float` gives the page its one scroll-under blur (`.ps-blur`) and the top's height as `--ps-top-h` |
| `src/more/` (item 339) | More's bento grid (`MoreHub.tsx`), its gear and Search pill slots (`MoreChrome.tsx`), the pin rules (`pins.ts`) and `usePrefs`; `more.css`. The drawer's pins, dots and swipe are in `src/frame/Drawer.tsx`. `src/prefsSchema.ts` (the `@manut/mobile-ui/prefs` entry) is item 335c's preferences schema and store, moved here so both hosts import one copy |
| `src/settings/` (exported from the `shell` entry) | Settings, an iOS page sheet (`.pf-modal-sheet`, the only sheet that slides), and Search, a full-screen overlay over the keyboard (item 340, `docs/decisions/340-mobile-settings.md`): `SettingsSheet.tsx`, `SearchOverlay.tsx`, `model.ts` (the host's `HostSettings`, the prefs, the masked search), `words.ts` and `settings.css` |
| `src/controls/` (exported from the `shell` entry) | Scheduled and Customize (item 344a, `docs/decisions/344a-live-controls.md`): `ScheduledPage.tsx` (routines, pause and resume, the night reply allowance with its sentence first, Remove with its three-step ask), `CustomizePage.tsx` (what Manut remembers: remember, "It's true", correct, and the three-step Forget), `model.ts` (the `ScheduledApi` and `CustomizeApi` a host hands in, and `Done`), `words.ts` (`ControlsWords`) and `controls.css`. Each page reads its own list when it opens (`list()`, a GET, with no button: the web adapters send it as one), and every change, and every step of Forget or Remove, is sent only from a button the person pressed; closing or leaving sends nothing. Remove is the three steps Forget is: Remove opens the ask naming the routine, only Remove it answers yes, and only then does the host remove, with that yes. The web gives them through `/v1/web/*` (`apps/web/src/app/controls.ts`); the phone gives none until it can sign in. Item 344b (`docs/decisions/344b-sites-data.md`) adds `SitesPage.tsx` (saved sign-ins, machines, Google Sheets), `DataPage.tsx` (export, the three-step chat deletion, the typed-name account deletion and its unchanged retry), `PasswordField.tsx` (a password that lives only in the browser's own field, read and emptied at once by `takePassword`) and `dataWords.ts` (`SitesWords`, `DataWords`); the web gives them through `apps/web/src/app/sites.ts` |
| `src/screens/home/` | Home (item 337, `docs/decisions/337-mobile-home.md`): `HomeScreen.tsx` (greeting, the stationary Needs you card, the swipeable deck), `HomeComposer` (the 48pt pill), `model.ts` (greeting, deck from a function per source), `sources.ts` (the Mac sources) and `PhoneHome.tsx` (the phone frame's feed) |
| `src/voiceui/` | Voice in the screens (item 346b, `docs/decisions/346b-voice-wire.md`): `useVoice.tsx` (`useMic`, the dictation into a box; `useVoiceMode`, voice mode on one conversation; both ask the one consent question first and obey the ask rule), `useCall.ts` (Call's flag turned into voice mode on a chat), `VoiceUi.tsx` (the microphone button, the line with its Stop, the consent card), `words.ts` (English words) |
| `src/asks/AskCards.tsx` | The ask cards a Mac's chat shows: `ApprovalCard` (Allow once and No), `QuestionCard`, `SettledAsk`, `CommandBox`, `NoteBanner` and `answerOf`. Each answers only through the `MacRemote` it is handed, which the Mac settles through approval-core |
| `src/mac/` | `useMachines` (the one list of Macs a screen draws from), `Notify` (the notifications switch) and `MachineWork.tsx` (send a message, start a chat, revoke a device, a picture in a reply) |
| `src/strings/mac.ts` | `MacStrings` and `macEn`, every word of the Mac pages, with the management, preview, simulator and file words |
| `src/strings/frame.ts` | The frame's word keys (`FrameWords`), `MobileStrings` (what the views read of a host's table) and `fill`. The frame's words themselves stay in the desktop's four dictionaries (`apps/desktop/src/i18n/<lang>/phone.ts`) and the host hands them over |
| `src/host.tsx` | `MobileHost`, `MobileHostProvider` and `useMobileHost`: what the views need from the platform. Today that is the Your Mac page (`YourMac`), which the iPhone app gives from the web's tab (`apps/phone/src/host.tsx`), for the shell (item 336) the pinned tabs (`pinnedTabs`, none by default) and one starting place (`start`, a chat to open with its sheet up), the platform's voice (`voice`, item 346a: `@manut/voice`'s engines, or none where it cannot listen), and `cloud` (item 341c), the transport to Manut AI's cloud (null in practice and with no API). Item 335c's preferences store adds its own field; `haptics` (optional, item 347b) is what the frame calls after an ask is settled or a page is reached, and the web's host gives none |
| `src/voice/webSpeech.ts` (the `@manut/mobile-ui/voice` entry) | The web's voice engine for `/app/` (item 346a): the browser's `SpeechRecognition` and `speechSynthesis` behind `@manut/voice`'s interfaces, every language read as leaving the device, and none where the browser cannot listen. Its own entry, so a page that shows no microphone takes none of it |
| `src/offline/` | The sealed offline copy, the page's side (item 345, `docs/decisions/345-offline-cache.md`): `model.ts` (the `OfflineStore` a platform gives as `MobileHost.offline`, `entriesOf` and `viewOf`, which keep and read back only the fields the offline page draws, `keepRead`, `scopeOf`) and `OfflineStorage.tsx`, Settings › Storage on More (memory only by default, the switch, the size, Clear) and the copy read-only, where an ask is never answerable. Its words are `src/strings/offline.ts`; the account card's sign-out deletes the copy |
| `src/cloud/` | The cloud client (item 341c): `client.ts` (`cloudClient`, the `CloudTransport` interface and the web's `webTransport`; the phone's is `apps/phone/src/api.ts` `phoneTransport`) and `CloudAccount.tsx`, the account card the frame draws beside the Your Mac page (email-code sign-in, the workspaces, Sign out). Its words are `src/strings/cloud.ts` |
| `src/cloud/` reads (item 341e) | The workspace's reads over the same client: `companion.ts` and `asks.ts` (lifted from `/app/`, which keeps them as adapters), `reads.ts` (the thread, page and feed readers, `endsSession`), `useWorkspaceReads.ts` (the hook the frame reads with, its `keepRead` fields and the settle-once decision), `CloudPages.tsx` (the Manut tab, a cloud task chat with its reply box, Home's feed card with Show earlier updates and a tap through to the place a post opens; item 341g, `docs/decisions/341g-phone-reads-rest.md`) and `cloud.css`. Its words are `src/strings/cloudReads.ts`; the feed's are the desktop's `mfeed`, handed over as `MobileWords.feed` |

The web app imports the cards, forms, words and `useMachines` back from this package (`apps/web/src/app/mac/MachineWork.tsx`
still names the work forms). Item rfd2 moved the rest of what the phone drew from the web app here: the Your Mac tab and its
panels, Practice mode's pretend Mac (`src/mac/`), and the app's string table (`src/strings/app.ts`, `appEn`), so the phone imports
nothing from `apps/web` (`docs/decisions/rfd2-phone-off-web.md`). The generic pieces the moved code drew from went to the packages for
them: the shop calendar's clock and `whenText` to `@manut/format`, and the brand mark, three icons, `Pulse`, `Notice` and the
touch sizes to `@manut/ui-kit`, since the web's link pages draw them too.

## The boundary

`test/boundaries.test.ts` reads the files on disk and holds:

- `src/` imports only React and its declared `@manut/*` dependencies (`package.json`): never an app, never a relative path
  climbing out of the package;
- nothing here loads a `fonts.css`: each host loads its fonts under its own Content Security Policy;
- the web's standalone link pages (`/approve/`, `/delete/`, `/join/`) and every module they import never reach this
  package, so a link opened from LINE stays small;
- `apps/desktop` imports nothing from it;
- the iPhone app reaches into the web and desktop apps only at the places `docs/decisions/335b-mobile-ui.md` lists.

A change here runs CI's type check, the packages job, the web job (with the phone's tests) and Web on phones, and none
of the desktop's jobs (`.github/scripts/changed-areas.mjs`).

## The stylesheet rules

Read these before you write a `.css` file here (item 336's shell, first). `test/shellCss.test.ts` walks `src/` for every
`.css` file, so a new one is held to all of them the day it lands, with no list to add it to. A failure names the file, the
rule's number and the rule that broke.

0. **Flat rules.** No rule is nested in another (no `&`, no at-rule inside a rule): the test's reader sees only the outer block, so
   a nested one would pass unchecked.
1. **No colour literal.** No hex, `rgb()`, `rgba()`, `hsl()` (or `hwb`, `lab`, `oklch`, `color-mix`) and no named colour. Only
   `transparent` and `currentColor`. Colours, scrims and shadows are the kit's tokens: `--glass-scrim`, `--sh`, `--line`.
2. **Only tokens that exist.** Every `var(--x)` is defined in `@manut/ui-kit` (`app.css`, `motion.css`, `type-scale.css`,
   `controls.css`) or in the same stylesheet. `--pf-kb` is the one set at run time (by `src/frame/hooks.ts`). A renamed kit
   token fails here.
3. **The kit's motion.** No `@keyframes`. Every `animation` and `transition` reads a `--tr-*`, `--anim-*` or `--move-*`
   token (or is `none` or a zero time); no time written out, and the sheet defines no token of those names itself.
4. **The ask sheet never moves.** A rule whose selector names `.pf-sheet` (the `AskSheet`, and `.pf-sheet-*`) sets no `transform`,
   `translate`, `transition` or `animation`, so an approval's buttons never shift under a thumb. A sheet that slides is
   `.pf-modal-sheet`, and only by `var(--tr-slide)`.
5. **Touch targets.** Every rule for a `button`, `a`, `input`, `select`, `textarea`, `[role=button]` or a class in the test's
   `TOUCH_CLASSES` (`.k-btn`, `.ui-ib`, `.pf-row`, `.pf-card`, `.pf-pill`, `.pf-round`, and the chat's `.pc-composer`, `.pc-input`, `.pc-send`, `.pc-again`) sets `height` or `min-height` of 44px or
   more (or the kit's `--touch` token), or sits under another rule for the same target that does. The ask sheet's buttons
   and the composer's (`.pf-pill`, `.pf-round`, `.pf-send`, `.pf-box`) are 48px or more. A class that is a button in your
   markup and is not in `TOUCH_CLASSES` is not seen: add it there.
6. **Safe areas.** `env(safe-area-inset-top|right|bottom|left)` are each used, where the frame meets that edge.
7. **The keyboard.** A box pinned to the bottom edge (`position: fixed` or `absolute` with `bottom`, and no `top` or `inset`)
   reads `var(--pf-kb)`. The frame's footer reads it through `--pf-safe-b`.
8. **Type.** No `font-size` of 9px to 17px written as a literal: use `var(--fs-*)`, which is the size times `--ui-scale`.
   Every `line-height` is 1.45 or more (Thai's tall vowels and tone marks), or `inherit`.
9. **Fallbacks.** A rule that uses `backdrop-filter`, `--glass-bg` or `--glass-border` has a rule with the same selector under
   `@media (prefers-reduced-transparency: reduce)` giving an opaque `background` (and `backdrop-filter: none` if it blurs).
   `--glass-scrim` is a dimming veil and stays see-through. Every `transition` and `animation` ends under
   `@media (prefers-reduced-motion: reduce)`: the kit's `motion.css` block does it for all of them, and the test fails if that
   block changes.

The reader is `parseCss` from `packages/ui-kit/test/cssRules.ts`, shared, with no CSS parsing dependency. It reads plain CSS
with no nesting outside an at-rule. Each check is also run on a small bad stylesheet in the test, so it is shown to catch
what it claims to.

## Commands

```sh
pnpm --filter @manut/mobile-ui test
pnpm --filter @manut/mobile-ui typecheck
```

The tests run in jsdom with the web app's setup. The frame's tests read the desktop's English `phone` words and the
desktop's `tokens.css` as data (`test/words.ts`, `test/shellCss.test.ts`); only `src/` is held to the boundary.
