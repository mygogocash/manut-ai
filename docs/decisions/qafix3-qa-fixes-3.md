# Item qafix3: QA fixes, round 3, the mobile shell's leftover findings

From `/tmp/lead-cc/qa/qa-ios.md` and `qa-webshell.md`, checked in Practice mode on an iPhone-size web shell on 6 Dec 2026.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | A page that is not one of the tabs highlights no tab: Needs you, when not pinned, returns no tab (`tabOfView` returns `null`). Workspaces and Your machines still sit under More, since More opens them and Back returns to it. | Needs you was drawn as Home, which it is not. Highlighting nothing is honest; the drawer still marks the page. | Claude | `tabOfView` in `apps/web/src/app/OwnerShell.tsx` |
| 6 Dec 2026 | The Mac's status lines, the connection panel and the update plan share one padded card class (`machine-telemetry`); Update all is a button in a chips row like Pair a machine. | The lines sat flush on the border; Update all was alone in a full-width bordered box. | Claude | `apps/web/src/app/mac/machines.css` |
| 6 Dec 2026 | The free-text ask card's Send answer is full width, as the sheet's actions are. | Same weight for the same kind of action. | Claude | `QuestionCard` in `packages/mobile-ui/src/asks/AskCards.tsx` |
| 6 Dec 2026 | The Manut name pill sits 4px below the face instead of overlapping it by 8px. | The overlap hid half the face. | Claude | `.pc-head[data-companion] .pc-head-pill` in `packages/mobile-ui/src/chat/chat.css` |
| 6 Dec 2026 | Not changed: the Home deck list already has `aria-labelledby` its heading and `tabindex=0` (a scrolling region must be keyboard reachable), and More is already the bento hub with icons and a badge. | Both findings no longer happen on this tree. | Claude | none |
