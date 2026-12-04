# Item 281: the look's leftovers

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | Slice 1 is the type floor only. The segmented switch, the job progress bar and the picture-and-measure pass are left for later slices. | The row is size M and the floor touches 33 stylesheets; a coherent slice that stands alone is better than three half-done parts. | Claude | `docs/plan.md` row 281 stays open for the rest. |
| 4 Dec 2026 | Every `font-size` and `font` shorthand under 12px is raised to 12px, not retired. | 12px is the scale's floor (`docs/design-audit.md`, "Type"); a uniform raise keeps each rule's meaning and is one easy line to revert. Some 10 to 11px rows are now a little denser; the picture pass in a later slice should look. | Claude | Revert the commit; lower `FLOOR` in `theme/typeFloor.test.ts`. |
| 4 Dec 2026 | A face's initial and forehead mark (`ui/face.css`) keep their sizes. | They are drawn to fit a 14 to 20px tile and scale with it; 12px would not fit the smallest face. | Claude | Remove the entry from `EXEMPT` in `theme/typeFloor.test.ts`. |
| 4 Dec 2026 | The 8px dot marks (`.act-ic` in a step, `.pl-box`, `.nav-count`) grew with their text: dot box 8 to 12px, plan box 12 to 14px, count 12 to 14px. | A box smaller than its glyph would clip it. | Claude | Revert those three rules. |
| 4 Dec 2026 | `theme/typeFloor.test.ts` fails on any px size under 12 in any stylesheet, reading the CSS with `theme/cssRules.ts`. | A floor that is only written in a doc was crossed 207 times. | Claude | Delete the test. |
