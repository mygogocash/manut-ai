---
paths:
  - "apps/desktop/src/**/*.{ts,tsx}"
  - "apps/web/src/**/*.{ts,tsx}"
  - "apps/phone/src/**/*.{ts,tsx}"
  - "packages/mobile-ui/src/**/*.{ts,tsx}"
---

# Screens: what CodeRabbit flags here

These add to `coderabbit-standard.md` for the desktop, web and phone screens and `packages/mobile-ui`, where most of
CodeRabbit's findings land (apps/desktop alone drew 1,282 of 2,230).

- **Focus goes somewhere on every close.** A dialog, drawer, sheet or inline form records its opener on open and gives
  focus back to it (or to the next enabled control) on every close path: Escape, Cancel, success, failure, and the
  opener's removal. When a state change disables or removes the focused control, move focus first, then change the state.
  A modal traps Tab, makes what is behind it `inert`, and leaves out negative tab stops. Each new dialog gets a
  keyboard-only test (Tab, Shift+Tab, Escape, Enter). 99 findings.
- **Roles match behaviour.** A control that looks like radios, tabs or a switch uses that role and its keys. A status or
  an error change goes to one polite live region, once per change.
- **Workspace switch.** A pending read or write captures its workspace before it starts and compares it before it
  applies. Test with two workspaces: start in the first, switch, finish, and see nothing from it in the second.
- **Sign-out.** Clear the offline copy, the drafts, the rendered lists and the pending writes through the one cleanup
  path, and never render private data after the session ends. A 403 on an owner-only read is an account check, not an
  empty list.
- **Words.** Every new string a person sees goes into every locale dictionary in the same commit; never concatenate
  sentences, use whole strings with placeholders. Never say "shop" on screen; the audience is anyone (item 300). Thai
  copy is the owner's to review, and other languages go through the Codex wording review.
- **Async in components.** An effect that starts async work returns a cleanup that invalidates it. Store the latest
  request's generation in a ref, not in state, so a closure cannot read an old one.
