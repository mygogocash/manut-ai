# Item 251f: asking Kit from Home on Connected

The design is `docs/code-editor.md`, "The owner's view of Kit's work (item 251)", open question 3, which the owner answered yes on
3 Dec 2026. The calls below are the ones the row left to the builder.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | A team's Kit always comes first: `askRoute` and `offeredModes` use the Mac's Kit only when the team has none | Practice's Make must be as it was, and the team's Kit is the one the shop pays for and approves through | Claude | Drop the `mac` argument from the two functions in `pages/home.ts` |
| 4 Dec 2026 | The Mac's Kit is the project and agent chosen on Code's first visit, and nothing else; the agent must be one the Code page's own box offers and be signed in | Nothing else on this Mac says which project Kit works in. Reusing `nextAgents` keeps the rule that an agent that does not ask before a tool runs is never offered | Claude | `macKit` in `pages/macKit.ts` |
| 4 Dec 2026 | Make waits for the team to be listed and for the accounts to be read: "signed out" and "not read yet" both withhold it, an agent whose sign-in cannot be read counts as signed in | A lane must never show and then go, nor be offered where the team's Kit is about to appear a moment after start. The first visit and the + menu count an unreadable agent as signed in, so this does too. `signInRead` is added beside `agentSignedOut`, which keeps its meaning | Claude | `signInRead` in `sessions/signedOut.ts` |
| 4 Dec 2026 | "This Mac has the project" means the choice is kept and the app has not found its folder gone | The app does not look folders up on disk for this list; a folder missing for another reason shows when the lane starts | Claude | `useGoneFolders` check in `macKit` |
| 4 Dec 2026 | A lane is started by `startNextLane`, handed into `sendAsk` as a function, and opens in front whichever key sent it | The Code page's box starts lanes the same way, so there is one way to start one. Code reaches `home.ts` back through the chat box, so `home.ts` must not import it. Cmd+Enter's "stay here" belongs to the team's chats | Claude | `StartLane` in `pages/home.ts` |
| 4 Dec 2026 | Send's tooltip names the folder and the agent ("Start a lane in X with Claude Code on this Mac and open it") when the box starts a lane | The person should see that Make runs on their own Mac and plan, not the team's. The four dictionaries have the key `home.sendLane` | Claude | `home.sendLane` and the `lane` prop of `HomeView` |
