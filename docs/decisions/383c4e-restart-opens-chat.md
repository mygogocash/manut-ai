# Item 383c4e: a restart opens the chat the person was in

The fifth part of item 383c4 (`docs/design/team-first/README.md`, section 4), after [383c4d](383c4d-the-chat-header.md). Paths are under `apps/desktop/src/`.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 27 Dec 2026 | `ResumeSnap` (`app/resume.ts`) adds optional `thread?: string`, saved only when `view === "chat"` and `bot` is set, and omitted in every other view and in older snapshots. Own-chat drafts (`fold:<bot>:<thread>`) for listed members are also kept in `buildResume` and `forBots` | Every ask from Home is now a chat of its own (item 383c4b), so losing the open chat and its unsent draft on an update or restart broke continuity. Keeping the field optional keeps older snapshots valid without bumping `RESUME_VERSION` | Gemini Neon | `thread` and `ownChatDraftFor` in `app/resume.ts` and `app/resumeBoot.ts` |
| 27 Dec 2026 | In `init` (`state/createStore.ts`), when a saved `thread` is present, the app waits for `first`'s thread list and `shops.list` while holding Home on screen, then opens the saved chat only if the user did not navigate away, `shops.loaded` is true with `(back.shop ?? null) === state.shops.current`, the thread is still listed, and `thread.open` does not answer `thread_not_found`. Otherwise it stays on Home | Prevents opening a thread id in a different workspace, prevents flashing Manut's main chat when the saved chat is gone (as in Practice after a restart), and never overrides a click made during startup | Gemini Neon | `wantThread` branch in `init` (`state/createStore.ts`) |

Not verified: the browser reload walk runs over a stand-in for the service. Nobody has restarted the packaged desktop app against the live service with it yet.
