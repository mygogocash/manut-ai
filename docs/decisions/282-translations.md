# Item 282: lane review, Viewed and project-command words in ko, ja and zh

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | Translated the other 53 English `lane.*` copies (sync, pane, fork, from-a-branch, board, design, the merged step). `lane.who`, the tabs "Diff" and "Files" and `lane.preview.why.other` stay as they are. `laneReviewWords.test.ts` now covers every `lane.*` key and checks that each placeholder survives. | The row asks for the English copies left in `lane.ts`; one test over the whole prefix catches a new English line too. "Ask" stays English in the fork note as `ctl.mode.ask` keeps it. | Claude | Edit the dictionaries and the allow-list in the test |
| 4 Dec 2026 | Translated the 51 `lane.pane.diff.*`, `lane.scripts.*` and `lane.kept.why.scripts` words. Left the other English copies in `lane.ts` (sync, fork, from-a-branch, board, design) for a later item. | The row names review, Viewed and project commands only; the rest is a separate slice. | Claude | Revert `src/i18n/{ko,ja,zh}/lane.ts` |
| 4 Dec 2026 | "exit {code}" stays English in the three languages, as `lane.preview.ended` and `gate.stopped` already have it. | `i18n.test.ts` bans 종료 코드, 終了コード and 退出码; one term everywhere. | Claude | Change the three lines and the ban |
| 4 Dec 2026 | The tab word "Diff" and `lane.pane.diff.place` ("{n} of {total}") were left as they are or kept to numbers; scopes use 변경 / 変更 / 更改, never 差分 or 差异. | The banned list in `i18n.test.ts`. | Claude | Edit the dictionaries |
| 4 Dec 2026 | "Teardown" is 정리 / ティアダウン / 清理 and "setup" 준비 / セットアップ / 设置. | Plain words for shop owners; ja keeps the loan words developers know. | Claude | Edit the dictionaries |
