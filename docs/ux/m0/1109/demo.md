# Demonstration: a kit control and the shared editor, in both themes

Part of the [reuse matrix](README.md) (item uxu01, GitHub #1109). #1109 asks to "demonstrate an existing kit control and the shared editor in both themes".

**Revision:** `7b3b0ee71f3c14c26f3da0b813add099923a7df3` (the inspected revision in the README). **Machine:** macOS, Node v26.14.0, pnpm 12.23.0,
Playwright 1.65.1 with its bundled Chromium.

**What these runs are.** The results below are automated checks `[A]` of one browser engine at this revision; the exceptions are the `INFO` lines, which record what the
editor does and judge nothing, and the contrast ratios, which are arithmetic on the printed colours. No person used the controls, and no phone,
screen reader or Thai input method was involved, so nothing here says how a person would find them. Nothing from the private study folder is used: the
pictures show the repository's own fixtures and a Thai sample line that is already public in the GitHub tickets.

## 1. An existing kit control: the kit's controls in light and dark

**What it is.** `apps/desktop/e2e/kit.html` is the kit's own gallery. It draws the kit's real controls through the real stylesheets
(`packages/ui-kit/controls.css`, `motion.css`, `app.css`) in six states, in light and in dark; its rows come from `apps/desktop/e2e/kit-gallery.tsx`.
`apps/desktop/e2e/kit-gallery.spec.ts` checks what only a browser shows. `packages/ui-kit/README.md` (lines 63 to 65) names both and says `KIT_SHOTS=<dir>`
keeps the pictures. This item adds nothing to them.

**Reproduce** (from the repository root, after `pnpm install`; the two ports are examples and any free pair works; the folder must be outside the repository):

```sh
cd apps/desktop
MANUT_PORT=5461 MANUT_MOCK_PORT=5462 KIT_SHOTS=<an empty folder outside the repository> \
  pnpm --config.verify-deps-before-run=false exec playwright test e2e/kit-gallery.spec.ts --workers=1 --reporter=list
```

**Result `[A]`: PASS, 8 passed in 6.2 s, exit 0.** The eight tests are:

1. `draws every control in every state from the stylesheet, in light`
2. `draws every control in every state from the stylesheet, in dark`
3. `rings a control for the keyboard only`
4. `keeps a held button's look under the pointer, disabled or busy, in every kind`
5. `keeps a toast 4 seconds and one with Undo 8, and stops a toast's time while the pointer is on it`
6. `shows no skeleton for a fast load, the Loading move after 0.2s, and a slow line after ten seconds`
7. `with reduced motion, stands the skeleton still as plain blocks`
8. `opens the menu from the keyboard on its first item, and Escape gives the trigger its focus back`

The spec also keeps `kit-light.png` and `kit-dark.png` (the whole page, 1240 by 2588) in `KIT_SHOTS`. The two pictures here are a crop of those, from the
`Switch` row to the `Link` row, made with `sips --cropToHeightWidth 458 1240 --cropOffset 709 0` and nothing else. The columns are, left to right, **Default,
Hover, Focus, Pressed, Disabled, Loading** (the headings sit above the crop). "n/a" marks a state a control cannot be in. Light:

![The kit's switch, checkbox, chip, segmented control, menu item, tab and link in six states, light theme](evidence/kit-controls-light.png)

Dark:

![The same rows in the dark theme](evidence/kit-controls-dark.png)

**What to look at, from the pictures and the spec.**

* *Focus* shows a ring around each control in the crop. Test 3 checks the ring is drawn for the keyboard only, not for a pointer press.
* *Disabled* dims the control (the kit README says 45 percent); the menu item, the second tab and the link are drawn dimmed in the same place.
* *Loading* shows only on the switch here, as a small ring beside it; the other rows say "n/a".
* The same rows read in both themes; the kit's unit test `packages/ui-kit/test/contrast.test.ts` holds text to 4.5 to 1 on the fills it sits on, and it passed
  in the kit's run (14 files, 136 tests, PASS `[A]`; command in the README's checks).
* The spec's reduced-motion test (7) is for the skeleton only. The spinner and the busy ring were not run with reduced motion `[N]`.

**Not measured `[N]`.** The nine state patterns drawn lower on the same page (Empty, Loading, Error, Offline, No permission, Partial, Success, Waiting for you,
Paused) are not asserted by the spec, and their pictures are not included here. A gallery on the desktop is not a phone: touch behaviour and a screen reader
were not run.

**By hand.** The kit README says to open `/e2e/kit.html?theme=light` (or `?theme=dark`) on the desktop's dev server.

## 2. The shared editor in light and dark

**What it is.** `@manut/code-editor` (`packages/code-editor/src/index.tsx`, default export) is the one CodeMirror editor. The desktop uses it in
`apps/desktop/src/code/CodeMirrorFile.tsx`, and the phone and web use it through `packages/mobile-ui/src/mac/Files.tsx`. The web app's existing fixture
`apps/web/e2e/machine-files.html` and `apps/web/e2e/machine-files.tsx` (which defines a pretend file, `src/cart.ts`, and a pretend client named "Practice Mini")
draw the real Files card and the real editor, so no server, account or file of anyone's is involved. The fixture's own spec is `apps/web/e2e/machine-files.spec.ts`.

**Why a script and not a spec.** CI runs the specs under the desktop's and the web's `e2e` folders (the desktop's in eight shards of whole spec files), and this
item adds no test to the product's default run. `docs/ux/m0/1109/demo/capture-editor.mjs` is a plain Node script that drives the fixture with Playwright's API. It finds Playwright in
`apps/web`, where it is already installed, so nothing is added to any manifest.

**Reproduce** (from the repository root; port 5481 is an example, and `--strictPort` makes the server refuse a busy port):

```sh
# Terminal 1: the web app's dev server.
cd apps/web
pnpm --config.verify-deps-before-run=false exec vite --host 127.0.0.1 --port 5481 --strictPort

# Terminal 2: the capture. --out is required; use a folder outside the repository.
node docs/ux/m0/1109/demo/capture-editor.mjs --base http://127.0.0.1:5481 --out <an empty folder outside the repository>
```

Stop the server afterwards. For each of light and dark the script opens a 430 by 720 page with reduced motion on and service workers blocked (the two settings
`apps/web/playwright.config.ts` uses), sets `data-t` on `<html>` (the kit draws dark through `.r[data-t="dark"]` in `packages/ui-kit/app.css`; the apps set that
attribute on their root element, for example `apps/web/src/App.tsx` line 128, and this fixture does not), clicks "Show files" and `src/cart.ts`, finds the textbox named "File source", reads its ARIA attributes, adds a line break and the Thai
sample comment, reads the colours, takes the picture, presses Tab, then Escape and Tab, and records what Backspace does to a Thai word.

**Result `[A]`: PASS, exit 0.** Output of the run at this revision:

```text
PASS [light] editor is a labelled multiline textbox :: {"role":"textbox","label":"File source","multiline":"true","readonly":null,"editable":"true"}
INFO [light] editor exposes no read-only flag today (aria-readonly absent, contenteditable true) :: {"role":"textbox","label":"File source","multiline":"true","readonly":null,"editable":"true"}
PASS [light] Thai sample text is in the document unchanged :: code points typed 22
PASS [light] host card says the file is not saved yet :: Not saved on Practice Mini
PASS [light] tokens are drawn in more than one colour :: {"editorBackground":"rgb(255, 255, 255)","text":"rgb(17, 17, 16)","spanColours":3}
PASS [light] Tab indents and keeps focus in the editor (a keyboard trap without the escape) :: focus stayed true, text changed true
PASS [light] Escape then Tab moves focus out of the editor :: focus is now button "Save"
INFO [light] code points left on the line after each Backspace from U+0E01 U+0E34 U+0E19: e01 e34 | e01 | (empty line)
PASS [dark] editor is a labelled multiline textbox :: {"role":"textbox","label":"File source","multiline":"true","readonly":null,"editable":"true"}
INFO [dark] editor exposes no read-only flag today (aria-readonly absent, contenteditable true) :: {"role":"textbox","label":"File source","multiline":"true","readonly":null,"editable":"true"}
PASS [dark] Thai sample text is in the document unchanged :: code points typed 22
PASS [dark] host card says the file is not saved yet :: Not saved on Practice Mini
PASS [dark] tokens are drawn in more than one colour :: {"editorBackground":"rgb(31, 31, 29)","text":"rgb(243, 242, 238)","spanColours":3}
PASS [dark] Tab indents and keeps focus in the editor (a keyboard trap without the escape) :: focus stayed true, text changed true
PASS [dark] Escape then Tab moves focus out of the editor :: focus is now button "Save"
INFO [dark] code points left on the line after each Backspace from U+0E01 U+0E34 U+0E19: e01 e34 | e01 | (empty line)
PASS [both] light and dark editors have different backgrounds :: rgb(255, 255, 255) vs rgb(31, 31, 29)
RESULT PASS
```

Light:

![The shared editor in the web Files card, light theme: a TypeScript line, a Thai comment line, the focus ring and the host's Not saved line](evidence/editor-light.png)

Dark:

![The same editor in the dark theme](evidence/editor-dark.png)

**What the output says.**

* Both themes: the editor is a multiline textbox named "File source", the host reports "Not saved on Practice Mini" after the edit, and keywords are tinted
  (three text colours). The editor background is `rgb(255, 255, 255)` in light and `rgb(31, 31, 29)` in dark, and the body text is `rgb(17, 17, 16)` and
  `rgb(243, 242, 238)`. Computed from those printed colours with the WCAG relative-luminance formula, the body text reads 18.9 to 1 in light and 14.7 to 1 in
  dark. That is the body text only; the token colours, the line numbers and the focus ring were not measured `[N]`.
* Thai: the 22-code-point sample comment arrived unchanged. The Backspace lines are recorded, not judged: from the three code points of กิน (U+0E01, U+0E34,
  U+0E19), each Backspace removed one code point (น, then the vowel mark ิ, then ก), so the vowel mark was deleted on its own and not together with its
  consonant. Whether that suits a Thai typist was not decided here.
* Keyboard: Tab indents and keeps focus in the editor (the package binds `indentWithTab`, `packages/code-editor/src/index.tsx` line 71), and Escape then Tab
  moves focus out, to the host's "Save" button. The installed `@codemirror/view` 6.44.2 makes Escape start a two-second tab-focus mode, and the installed
  `@codemirror/commands` 6.11.2 binds Ctrl-m (Shift-Alt-m on a Mac) to a persistent toggle in its `defaultKeymap`, which the package includes; both were read
  from the installed source. The toggle key was not run: a synthetic Shift-Alt-m from Playwright is not a real Option key press on a Mac, so a run would prove
  nothing either way, and the key is **not** confirmed `[N]`. No text in the editor
  package, the Files card or the fixture tells a keyboard user about either (a text search found none `[A]`).
* The `INFO` line on read-only: the editor exposes no read-only flag today. That is why the viewers (R37, R38) cannot use it and the matrix proposes a
  read-only mode (R40).

**Not measured `[N]`.** A real Thai input method: `insertText` sends the finished characters, as a finished composition does, and is not a composition. A real
phone, a screen reader, the desktop's `file-editor.spec.ts`, large files, line focus and the editor in the desktop window.

**Housekeeping.** The runs wrote only to the folders named by `KIT_SHOTS` and `--out`, and the four pictures in `evidence/` are copies of their output
(the kit pictures are the crop described above). Both dev servers were stopped afterwards.
