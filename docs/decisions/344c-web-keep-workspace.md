# Item 344c: `/app/` keeps the active workspace across a reload

Stacked on `docs/left-sweep` (#679). Slice c of item 344.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | The chosen workspace is kept in its own small store (`apps/web/src/app/activeWorkspace.ts`, localStorage key `manut.web.workspace.v1`), not as a seventh key in 335c's preferences. | 335c's document is mirrored by the phone's Swift `PrefsCore`, whose strict decoder refuses unknown keys, and by its tests and a four-way allowlist. The phone has no workspace chooser, so a new shared key would touch the schema, both apps' tests and Swift for a value only the web writes. | Claude | Add `activeWorkspace` to `prefsSchema.ts` and move the call in `OwnerShell.tsx` onto the prefs store. |
| 7 Dec 2026 | The value is one opaque id, checked with the pinned-id pattern (ASCII, up to 80). Anything else read is ignored, and anything else offered is refused. | Nothing but an id (no name, no token, no words) can be stored under the key. | Claude | `isPinnedId` in `activeWorkspace.ts` |
| 7 Dec 2026 | It is written only when a person chooses (never on a read or on opening the page), and Practice mode keeps it in memory with no storage touched. | Matches 335c: a default session and Practice keep `localStorage.length === 0`. | Claude | `createActiveWorkspaceStore` |
| 7 Dec 2026 | A kept id the person is not in (or that has not loaded) falls back to the default workspace and is not erased. Signing out (signed in, then not) erases it. A page that opens signed out leaves it alone. | A slow or failed list read must not lose the choice, and the same person coming back should find it; a sign-out must not leave a trace for the next person on the browser. | Claude | The effect on `signedIn` in `Shell` |
| 7 Dec 2026 | A storage that throws leaves the choice in memory for the visit. | Blocked or full storage must not break the switcher. | Claude | `try` blocks in `activeWorkspace.ts` |
