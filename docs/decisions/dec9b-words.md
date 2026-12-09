# Item dec9b: the wording review of what merged into alpha since #886

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | Kept the Chinese `phone.chatsPartial` as 主界面, not 窗口. The test's list of Traditional characters held 窗, which is the same in both scripts (Traditional 視窗 is Simplified 视窗), so the lead took 窗 out of the list; but every Chinese line for main's window says 主界面 (`second.*`), and one line alone would break one vocabulary. | Moving them all to 主窗口 at once is a vocabulary call for a later wording pass. | Claude (lead) | `i18n.test.ts`'s list, and the zh lines. |
| 9 Dec 2026 | Kept `box.bypassNot` and `ctl.skip.notStarted` as they are, with their reason. | The reason tells the person what to do (for example, that Bypass is turned on only from the chat's approval menu), and three tests and one browser spec quote it. "Bypass" is the name of the mode everywhere else. | Claude | The `box` and `ctl` area files in all four languages, plus those tests. |
| 9 Dec 2026 | Applied `acpreg.yoursByHand` in en, ja, ko and zh. | It says who added the agent and where to remove it, in plain words. | Claude | The `acpreg` area files. |
