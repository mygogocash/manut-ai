# snapstep: the skills stop asking for the dictionary snapshot item 128 dropped

Helpers on items 358 and 360 (11 Dec 2026) reported that `src/i18n/snapshot.test.ts` and `UPDATE_I18N_SNAPSHOT` do not
exist, as decisions 146, 147 and 153f had found before them. Item 128 added them to pin the four dictionaries while it
split them into area files, and dropped them the same day once the split was proven (cc26d09bc, 26 Nov 2026). The helper
and lead-merge skills and the wording review's template still asked for the step, so each helper spent turns looking for
it.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 11 Dec 2026 | Corrected: the snapshot existed and was dropped on 26 Nov (cc26d09bc), where the first version of this file and of the skills' words said it never landed. | The lead checked with `git log -- <path>`, whose history simplification hides a side branch that added and removed a path; `git log --full-history` finds it. Item 359's helper named the commit. | Claude | This row |
| 11 Dec 2026 | The three skill passages that ask for the dictionary snapshot now say there is none; the tests that check the four dictionaries are named instead (`i18n.test.ts`, `areas.test.ts`). | A step that cannot be run costs every helper turns, and a guarantee the docs give must be one the code keeps (rule 10 of the CodeRabbit standard). | Claude | Adding the snapshot (item 128's plan) and its step back |
