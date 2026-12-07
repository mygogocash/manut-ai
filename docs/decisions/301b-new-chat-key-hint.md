# Item 301b: the New chat key hint follows the person's own keys

A review finding of #438 (#479): after a person had saved New session on Cmd+N, the New chat hint still showed Cmd+N,
though pressing it started a New session (`shortcutFor` lets a saved key win over a new default).

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | One rule, `givesWay` in `app/keys.ts`, says when a default of New chat or New session gives way to a key another action had saved. `shortcutFor` (`hitOwn`) and `keyShown` both use it, so the hint is the first key that acts, and none when every key of the action gave way | Two copies of the rule would drift again; the hint must never offer a key that does something else | Claude | Inline `givesWay` back into `shortcuts.ts` and take the filter out of `keyShown` |
| 7 Dec 2026 | The rule stays limited to `new-chat` and `new-session`, the only actions whose key press already yields | Other actions take the first match in order, and a hint for them would then disagree with the press | Claude | Widen the action check in `givesWay` together with `shortcutFor` |
| 7 Dec 2026 | No new words and no new control: Settings and the key sheet still list every key an action has, as before | The finding is about the hint only | Claude | None needed |
