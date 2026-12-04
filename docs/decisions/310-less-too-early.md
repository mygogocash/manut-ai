# Item 310: less offered too early

The lead's UX cross-check of 4 Dec 2026 for the new audience (the owner, 4 Dec: anyone who already uses ChatGPT for work,
and small and medium businesses of any kind; not technical). The owner also chose to keep the developer pages (Code,
Artifacts) always visible in the menu, so they are not touched here.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | The launch's offer to bring over Claude Code and Codex work looks and opens only when the saved profile (`manut.shop`) lists "coding" among its kinds of work. A launch that does not look leaves the offer unmade | The brief: first launch only for someone who picked that they write code, if item 300's flow asks it (it does: its step 2 offers "coding"). Leaving it unmade means nothing is lost: the offer is still there by hand | Claude | `codes` in `shouldLook` (`importPast/offer.ts`) |
| 4 Dec 2026 | The profile is read as plain JSON from storage (`writesCode`), looking only at `kinds`, and not through `onboarding/shop.ts` | Item 300 rewrites that file and the profile's type on its own branch; reading the one field keeps both merges clean. A copy from the old setup, a missing one or unreadable storage reads as "does not write code" | Claude | Import `parseShop` once 300 is on alpha |
| 4 Dec 2026 | Someone who already finished the old setup (no `kinds`) is not offered it on their next launch either | They did not pick coding, and the offer is one tap away on the Code page, in Settings › Code and in History | Claude | Treat a profile with no `kinds` as yes in `writesCode` |
| 4 Dec 2026 | The Code page's own "Bring over Claude Code and Codex work" button (first visit and Settings › Code) and History's "Bring over…" stay as they are | The brief: it stays reachable from Code and from Settings. They are asked for by hand, so they interrupt nobody | Claude | Remove the button in `CodeChoiceView` |
| 4 Dec 2026 | Sharing and access (`remote`) and Machines (`machines`) are the first two pages under "Under the hood", with the same ids, labels, icons and search rows | Only `where` changed in `settings/pages.ts`, so the palette (everyday pages first, then the hood's: the same order as before), Settings search, `openSettings("remote")` from Workflows and the hood opening itself for a deep link all work with no other change | Claude | Set `where: "everyday"` on both entries |
| 4 Dec 2026 | No dictionary key changed | The pages' words are unchanged, and 300 and its siblings change other keys in these files | Claude | None needed |
