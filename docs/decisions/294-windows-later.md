# Item 294: Windows and Android wait

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | Row 294 (a Windows machine or a Windows runner in CI) moves from waiting on the owner to later, and row 244 (Android) stays later with the reason noted. Nothing already built for Windows or Android is removed: the Windows installer still builds as CI files, and 277's machine status still names Android's tools when a machine has them | The owner, 4 Dec 2026: "i don't need Windows machine yet and android phone yet as they are not our priority". The Mac app and the iPhone app come first, so the owner's list should not ask for a Windows machine | The owner, recorded by the lead | Set row 294 back to `owner` in `docs/plan.md` and run `backlog.py` |
