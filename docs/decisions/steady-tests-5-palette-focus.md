# Steady tests 5: the palette keeps the focus while it is open

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | The command palette takes the focus back to its field whenever a control outside it takes it while it is open (`useKeepFocus`, `palette/keepFocus.ts`), and does not once it is leaving. The Run workflow spec is unchanged. | `workflows.spec.ts:108` timed out twice in CI and 4 of 30 runs locally under 4 workers: the chat box took the focus late, so Escape (heard only by the palette's own dialog) closed nothing and the open palette's backdrop blocked every later click. A modal keeps its focus, so the app was wrong, not the spec. | Claude | `Palette.tsx` (the `useKeepFocus` import at line 9, the `dialog` ref declaration and the `useKeepFocus` call, the `dialogRef` prop passed to the overlay and its declaration with its doc comment in `PaletteViewProps`, which the overlay's dialog `ref` then drops) and `keepFocus.ts` with its test |
