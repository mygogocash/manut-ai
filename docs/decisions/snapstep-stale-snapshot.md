# snapstep: the skills stop asking for a dictionary snapshot that never existed

Helpers on items 358 and 360 (11 Dec 2026) reported that `src/i18n/snapshot.test.ts` and `UPDATE_I18N_SNAPSHOT` do not
exist, as decisions 146, 147 and 153f had found before them; alpha's history never added either. The helper and lead-merge
skills and the wording review's template still asked for the step, so each helper spent turns looking for it.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 11 Dec 2026 | The three skill passages that ask for the dictionary snapshot now say there is none; the tests that check the four dictionaries are named instead (`i18n.test.ts`, `areas.test.ts`). | A step that cannot be run costs every helper turns, and a guarantee the docs give must be one the code keeps (rule 10 of the CodeRabbit standard). | Claude | Adding the snapshot (item 128's plan) and its step back |
