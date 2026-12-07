# Item 238c2: Watch a channel is not offered on Connected

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | On Connected the Automations page leaves out "New watch" (and never mounts the watch form), instead of showing it with a note that it is not available. | A watch is a Hermes job made through `automations.add`, which Connected refuses, so the form could only end in a refusal. The house rule is to show only what works now, and the page already does the same for helped workspaces. "+ New" (the routine form) stays on both runtimes. | Claude | Remove the `!connected` guards in `Automations.tsx` once a watch has a Connected path. |
| 7 Dec 2026 | The test draws the whole page with `react-dom/server` and a stubbed `runtimeKind`, not the routine form's inner states. | `NewRoutineForm` opens by a click, which a server render cannot make; its reducer and calls are already tested in `routines`. A browser spec for the form is left for a later row. | Claude | `AutomationsConnected.test.tsx` |
