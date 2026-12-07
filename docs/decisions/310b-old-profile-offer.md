# Item 310b: the old-profile import

The owner, 6 Dec 2026 ("yes to all", `docs/decisions/2026-12-06-owner-answers.md`): the import is offered once, and data
comes over only on the person's yes, never automatic. It answers the open question in item 310's decisions: someone who
finished the old setup was never offered Bring over on a launch, since no field told an old setup from a new one that
picked nothing.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | The offer is Bring over's own (item 101e), not a second dialog: a launch looks and opens it for an old profile as it does for someone who picked "Write code" | Bring over already starts with nothing picked, adds nothing until the confirmation, and any close counts as the offer made, which is exactly "once, only on a yes". A second path would be a second way round | Claude | Drop `old` from `shouldLook` |
| 6 Dec 2026 | The marker of an old profile is a stored `manut.shop` that is an object with no `does` list (`isOldProfile`) | The setup before item 329 never wrote `does`; `cleanShop` always writes it, an empty list for a skipped row, so the marker never matches a new person. This is the marker item 310 said the owner would have to pick. A missing copy or one that cannot be read is not old: they are a new person, or have not set up | Claude | `isOldProfile` in `importPast/offer.ts` |
| 6 Dec 2026 | The look is read-only and runs on a launch, but nothing is copied before the person picks folders and confirms; a close, Not now or Escape copies nothing and counts the offer as made, so it is not shown again | The owner's rule. The look only counts folders and conversations on this Mac; `addFolder` and the record are written only by the confirmation's Bring over | Claude | `offerOnLaunch`, `ImportPast.tsx` `close` and `bring` |
| 6 Dec 2026 | A look that finds nothing new counts the offer as made, and a failed look is tried on the next launch | Unchanged from 101e: an old profile with no Claude Code or Codex work is not asked, and is not looked at again | Claude | None needed |
| 6 Dec 2026 | The branch stacks on item 310's (#463), which holds `shouldLook`'s `codes` and `writesCode` | The change is one more way into the same function; built on alpha it would conflict with 310 at once | Claude | Rebase on alpha after #463 merges |
| 6 Dec 2026 | The first-launch ChatGPT step of row 311 is not added here | It is the owner's next row once this lands: this item adds the rule it waits for, not the step | Claude | Add the step in its own item |
| 6 Dec 2026 | No dictionary key changed | The offer's words are Bring over's, unchanged, and none says "shop" | Claude | None needed |
