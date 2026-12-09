# Item dec9b: the wording review of what merged into alpha since #886

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | Skipped the Chinese `phone.chatsPartial` change from 主界面 to a word with 窗. | The dictionary test keeps Chinese free of the characters in its Traditional list, 窗 among them, so the line cannot say it that way. | Claude | `i18n/zh/phone.ts` and the test's list. |
| 9 Dec 2026 | Kept `box.bypassNot` and `ctl.skip.notStarted` as they are, with their reason. | The reason tells the person what to do (for example, that Bypass is turned on only from the chat's approval menu), and three tests and one browser spec quote it. "Bypass" is the name of the mode everywhere else. | Claude | The `box` and `ctl` area files in all four languages, plus those tests. |
| 9 Dec 2026 | Applied `acpreg.yoursByHand` in en, ja, ko and zh. | It says who added the agent and where to remove it, in plain words. | Claude | The `acpreg` area files. |
