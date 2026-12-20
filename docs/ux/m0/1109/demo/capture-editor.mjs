// Draws the shared CodeMirror editor (packages/code-editor) in light and dark for docs/ux/m0/1109/demo.md, and prints
// what a browser shows about it, so the demo can be repeated by anyone with the repository and no private files.
//
// It drives the web app's existing phone fixture (apps/web/e2e/machine-files.html: the real Files card and the real
// editor over a pretend client) through Playwright's own API. It is not a Playwright spec and lives here on purpose:
// CI runs the specs under the desktop's and the web's e2e folders, and this ticket adds no test to the product's
// default run. Nothing here reads the private study folder, and nothing is sent anywhere but to the local server.
//
// Usage (the server is started first, see demo.md):
//   node docs/ux/m0/1109/demo/capture-editor.mjs --base http://127.0.0.1:5471 --out <directory for the pictures>
//
// Every line it prints is an automated check of this one browser engine at this one revision. It says nothing about
// how a person on a phone, or a person using a Thai input method, would find the editor.
import { createRequire } from "node:module";
import { lstatSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../../..");
// Playwright is installed for the web app, so it is resolved from there and not added anywhere.
const { chromium } = createRequire(join(REPO, "apps/web/package.json"))("@playwright/test");

const SAMPLE_THAI = "// นัดคุณเมย์ 17.30 น."; // Sample text that is already public in the GitHub tickets.
const VIEWPORT = { width: 430, height: 720 }; // A phone-width page, where the editor is the tightest.
// Every wait in the run (a page load, a click, an element appearing) stops after this long and the run fails with
// Playwright's own message, so a server that never answers cannot leave the script hanging.
const WAIT_MS = 15_000;

function argument(name, fallback) {
  const at = process.argv.indexOf(name);
  if (at === -1) return fallback;
  const value = process.argv[at + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
  return value;
}

const base = argument("--base", "http://127.0.0.1:5471");
const outArgument = argument("--out", "");
if (!outArgument) throw new Error("--out <directory> is required, so the pictures never land in the repository by accident");
const out = resolve(outArgument);
// A symlinked or foreign folder could send the pictures somewhere nobody chose, so it is refused before anything is
// written, as the repository's scripts rule asks. Only the last component is looked at; a link higher up is the caller's own.
try {
  const here = lstatSync(out);
  if (here.isSymbolicLink()) throw new Error("--out must not be a symlink");
  if (!here.isDirectory()) throw new Error("--out must be a folder");
  if (typeof process.getuid === "function" && here.uid !== process.getuid()) throw new Error("--out must be owned by the user running the script");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
mkdirSync(out, { recursive: true });

let failed = 0;
// A line that records what the editor does today without saying it should: it can never fail, so it is not a PASS.
function info(scheme, name, detail) {
  console.log(`INFO [${scheme}] ${name} :: ${detail}`);
}
function check(scheme, name, passed, detail) {
  if (!passed) failed += 1;
  console.log(`${passed ? "PASS" : "FAIL"} [${scheme}] ${name}${detail === undefined ? "" : ` :: ${detail}`}`);
}

const browser = await chromium.launch();
try {
  const background = {};
  for (const scheme of ["light", "dark"]) {
    // Reduced motion and no service worker are what the web app's own specs use, so a box is read where it settles.
    const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: scheme, reducedMotion: "reduce", serviceWorkers: "block" });
    context.setDefaultTimeout(WAIT_MS);
    context.setDefaultNavigationTimeout(WAIT_MS);
    const page = await context.newPage();
    await page.goto(`${base}/e2e/machine-files.html`);
    // The kit draws dark through `.r[data-t="dark"]` (packages/ui-kit/app.css), which the app's own start-up sets; this
    // fixture has no start-up, so the attribute is set here, after the same value is given to the media query.
    await page.evaluate((value) => document.documentElement.setAttribute("data-t", value), scheme);
    await page.getByRole("button", { name: "Show files", exact: true }).click();
    await page.getByRole("button", { name: "src/cart.ts", exact: true }).click();
    const editor = page.getByRole("textbox", { name: "File source" });
    await editor.waitFor({ state: "visible" });

    // The name, role and multiline flag a screen reader is given, and the absence of a read-only flag.
    const aria = await editor.evaluate((el) => ({
      role: el.getAttribute("role"), label: el.getAttribute("aria-label"), multiline: el.getAttribute("aria-multiline"),
      readonly: el.getAttribute("aria-readonly"), editable: el.getAttribute("contenteditable"),
    }));
    check(scheme, "editor is a labelled multiline textbox", aria.role === "textbox" && aria.label === "File source" && aria.multiline === "true", JSON.stringify(aria));
    info(scheme, "editor exposes no read-only flag today (aria-readonly absent, contenteditable true)", JSON.stringify(aria));

    // Typing: the line break comes from the key, the Thai text from insertText, which sends the characters the way a
    // finished composition does. This is NOT a Thai input method run; see "not measured" in demo.md.
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText(SAMPLE_THAI);
    const typed = await editor.innerText();
    check(scheme, "Thai sample text is in the document unchanged", typed.includes(SAMPLE_THAI), `code points typed ${Array.from(SAMPLE_THAI).length}`);
    await page.getByTestId("machine-file-unsaved").waitFor({ state: "visible" });
    const unsaved = (await page.getByTestId("machine-file-unsaved").innerText()).trim();
    check(scheme, "host card says the file is not saved yet", /not saved/i.test(unsaved), unsaved);

    // The editor's own colours come from the app's variables, so light and dark must differ and keywords must be tinted.
    const colours = await page.evaluate(() => {
      const root = document.querySelector(".cm-editor");
      const content = document.querySelector(".cm-content");
      const rootStyle = getComputedStyle(root);
      const spans = Array.from(document.querySelectorAll(".cm-line span")).map((s) => getComputedStyle(s).color);
      return { editorBackground: rootStyle.backgroundColor, text: getComputedStyle(content).color, spanColours: Array.from(new Set(spans)).length };
    });
    background[scheme] = colours.editorBackground;
    check(scheme, "tokens are drawn in more than one colour", colours.spanColours >= 2, JSON.stringify(colours));

    await page.screenshot({ path: join(out, `editor-${scheme}.png`) });

    // The keyboard: Tab is bound to indentation (indentWithTab), so it must stay in the editor. The installed
    // @codemirror/view treats Escape as a two-second tab-focus mode, after which Tab must leave; the persistent toggle
    // (Ctrl-m, Shift-Alt-m on a Mac) is read from source in demo.md, because a synthetic Option key press is not a
    // real one on a Mac and so proves nothing either way.
    const insideEditor = () => page.evaluate(() => Boolean(document.activeElement?.closest(".cm-content")));
    const before = await editor.innerText();
    await page.keyboard.press("Tab");
    const stayed = await insideEditor();
    const grew = (await editor.innerText()) !== before;
    check(scheme, "Tab indents and keeps focus in the editor (a keyboard trap without the escape)", stayed && grew, `focus stayed ${stayed}, text changed ${grew}`);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    const left = !(await insideEditor());
    const where = await page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}${a.getAttribute("aria-label") ? ` "${a.getAttribute("aria-label")}"` : ""}${a.textContent ? ` "${a.textContent.trim().slice(0, 24)}"` : ""}` : "none"; });
    check(scheme, "Escape then Tab moves focus out of the editor", left, `focus is now ${where}`);

    // Thai marks: one Backspace after a consonant with a vowel mark removes how much? CodeMirror deletes by grapheme
    // cluster, so this records what a Thai typist would see, without calling it right or wrong.
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("กิน");
    const steps = [];
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press("Backspace");
      const lines = (await editor.innerText()).split("\n");
      steps.push(Array.from(lines[lines.length - 1] ?? "").map((c) => c.codePointAt(0).toString(16)).join(" ") || "(empty line)");
    }
    console.log(`INFO [${scheme}] code points left on the line after each Backspace from U+0E01 U+0E34 U+0E19: ${steps.join(" | ")}`);
    await context.close();
  }
  check("both", "light and dark editors have different backgrounds", background.light !== background.dark, `${background.light} vs ${background.dark}`);
} finally {
  await browser.close();
}
console.log(failed === 0 ? "RESULT PASS" : `RESULT FAIL (${failed})`);
process.exitCode = failed === 0 ? 0 : 1;
