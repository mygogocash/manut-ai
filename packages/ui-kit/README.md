# @manut/ui-kit

The approved design's tokens and controls (item 321), in one copy that every app draws from: React 19 components, one
stylesheet, and our own SVG icons. No UI library.

The spec is `docs/design/redesign/`: `design-system/tokens.json` and its components for each control's look, and
`flows/states.html` for the board every control follows ("Every control, every state", the nine state patterns, the
timing and what a screen reader hears). Where the two disagree on a look, the board wins, as it says itself. Where the
spec and the app's code disagree on behaviour, the code wins. Each such call is a row in
`docs/decisions/321-redesign-tokens.md`.

## What is in it

| Export | What it is |
| --- | --- |
| `tokens.json`, `app.css` | The design colours in light and dark (text at 4.5 to 1 or more), the colour that means yes (`--aui-yes`: the desktop's approval card draws the button that sends, posts or pays with it, and nothing else may), mobile glass and OLED surface tokens, the kit's names (`--aui-*`, `--hov`, `--soft`, `--rad*`), and the brand mark and face colours (reconciled with `@manut/faces`) |
| `type-scale.css` | The shared `--ui-scale` and `--fs-11` through `--fs-17` typography scale (`small`, `medium`, `large`, `largest`), imported automatically by `app.css` and desktop `tokens.css` |
| `motion.css` | The Motion board's curves (`--aui-ease`, `--ease-plain`), timings, keyframes, `.mo-*` classes (`.mo-fade`, `--rise-by`), shared kit button Press rules, hidden-window pause and `prefers-reduced-motion` |
| `controls.css` | Every control's look in every state: pointer-only hover (`@media (hover: hover)`), focus (a 2px ring for the keyboard only), pressed, disabled (45%) and busy |
| `Button` | `primary`, `secondary`, `quiet`, `danger`, `icon` and `send`; `busy` keeps its width, and `why` says why it can't be pressed (the button stays one element as the reason comes and goes, so a focused one keeps its focus) |
| `Field` | A label above, the box, and one line under it for help or the error (shown once the field is left); counts near a `limit` |
| `Switch`, `Checkbox` | The 44 by 28 on and off switch, and the 18px checkbox |
| `Chip`, `Segmented`, `Tag` | A choice or a filter; the one segmented switch (`Modes`, item 281b) with arrow keys; a state in a word and a dot |
| `Menu` | A menu button: verbs, Delete last after a line, and the keys of the WAI-ARIA menu button. An item can carry `data-` attributes of its own (`data`), so a host finds it by the same name in a menu as on a button |
| `useToasts`, `ToastShelf` | A note for 4s, or 8s with Undo or one next step (`action`: a quiet button that does it and closes the note), that stops its time while it is hovered or focused; `say` is what a screen reader hears when the host makes the sentence |
| `Banner` | A state that lasts (`info`, `warn`, `bad`, `ok`), said once to a screen reader |
| `EmptyState`, `Skeleton` | Nothing yet, with one way to start; the shape of what is coming after 0.2s, "Loading" said after 1s, a line after 10s |
| `Tabs`, `TabPanel`, `TextLink` | Tabs with roving focus; words that go somewhere |
| `Popover`, `Spinner`, `IconButton`, `Modes`, `useLeaving`, `prefersReducedMotion` | The desktop's primitives, moved here unchanged |

The controls draw with `k-` classes: `.k-btn` (with `.k-primary`, `.k-quiet` or `.k-danger`), `.ui-ib.k-icon` and
`.ui-ib.k-send`, `.k-field` and its box `.k-in`, `.k-switch`, `.k-check`, `.k-chip`, `.k-seg`, `.k-tag`, `.k-menu` and
its items `.k-mi`, `.k-toast`, `.k-banner`, `.k-empty`, `.k-skel`, `.k-tabs` and `.k-tab`, and `.k-link`. The moved
primitives keep their `ui-` names (`.ui-pop`, `.ui-spin`, `.ui-ib`, `.ui-modes` and `.ui-mode`).

## What the host provides

`controls.css` draws only with variables, so a host loads, before it:

- the tokens: `app.css` here (which imports `type-scale.css`), or a sheet that defines the same names (the desktop's `src/theme/tokens.css`, which imports `@manut/ui-kit/type-scale.css`);
- the moves of `docs/motion.md`: `@manut/ui-kit/motion.css` directly (or the desktop's `src/theme/motion.css`, which imports it and appends desktop-only Press selectors);
- optionally `--spin`, the busy spinner's colour, which falls back to the info blue.

The desktop imports `@manut/ui-kit/controls.css` in `src/ui/index.ts`, just before its own `ui.css`.

## Words

A control says a few words of its own: what is left near a field's limit, the limit, Undo, a toast's spoken note,
Loading and the slow line. They are English unless the host hands its own over:

```tsx
<KitWordsProvider words={kitWords()}>{app}</KitWordsProvider>
```

The desktop's `kitWords()` (`apps/desktop/src/ui/kitWords.ts`) builds them from its dictionaries in en, ja, ko and zh.
Every other word (labels, reasons, busy verbs) comes in through props, already in the reader's language.

## Checks

- `pnpm --filter @manut/ui-kit test`: each control's behaviour and keys; `test/contrast.test.ts` holds every text
  colour to 4.5 to 1 on the fills it sits on; `test/controls.test.ts` checks that every class a control uses is
  drawn, with its ring and its disabled look, and that the danger button's white reads 4.5 to 1.
- `apps/desktop/e2e/kit.html` is the gallery: the board's matrix drawn by this stylesheet in light and dark, and the
  nine state patterns with the flow's English and Thai. Open `/e2e/kit.html?theme=light` on the desktop's dev server.
  `e2e/kit-gallery.spec.ts` checks what only a browser shows, and `KIT_SHOTS=<dir>` keeps its pictures.
