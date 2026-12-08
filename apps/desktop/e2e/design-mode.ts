// Item 156, Design in the preview: the picker script the shell puts in every frame of the app's window, run here through
// addInitScript (which also runs at document start in every frame, like Tauri's `initialization_script_for_all_frames`), on a
// stand-in page served at the preview's address. The cases are run in Chromium (design-mode.spec.ts) and in WebKit, the engine of
// the macOS webview (design-mode-webkit.spec.ts, on a Mac with WebKit installed). What the real WKWebView adds, a
// `tauri://localhost` parent and Tauri's own injection, is in neither.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const SRC = "http://localhost:5373/";
const policy = JSON.parse(readFileSync(new URL("../src/code/designModePolicy.json", import.meta.url), "utf8"));
const script = readFileSync(new URL("../src/code/designModeScript.js", import.meta.url), "utf8")
  .replace("__MANUT_DESIGN_POLICY__", () => JSON.stringify(policy))
  .replace("__MANUT_MASK_SPEC__", () => readFileSync(new URL("../../../packages/mask-secrets/src/secrets.json", import.meta.url), "utf8"));
// a button, and a card holding what a pick must never carry: a textarea's and a select's contents, an input's value, an event
// handler, a data attribute and a hidden token
const PAGE = `<!doctype html><html><body>
<button id="pay" style="margin:40px;width:140px;height:50px" onclick="this.textContent='Page clicked'">Pay now</button>
<div id="card" data-token="hidden-token-value" onmouseover="void 0" style="margin:0 40px;padding:10px;width:280px;height:90px">Card title
<textarea>private textarea contents</textarea><input value="private input"><select><option>private option</option></select></div>
<script>document.querySelector("button").__reactFiber$test = { type: { displayName: "CheckoutButton" }, return: null };</script>
</body></html>`;
const sent = (page: Page) =>
  page.evaluate(() => ((window as any).__manutSessionCalls ?? []).map((c: any) => c.op).filter((op: string) => op === "chat.start" || op === "chat.input").length);
const frameOf = (page: Page) => page.frameLocator('[data-testid="lane-preview-frame"]');
const host = (page: Page) => frameOf(page).locator("#__manut-design-mode-host");
/** Move over, and click, the middle of the page's `selector`, as a person does with the overlay up. */
async function pick(page: Page, selector: string, at: { dx: number; dy: number } = { dx: 20, dy: 20 }) {
  const box = await frameOf(page).locator(selector).boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + at.dx, box!.y + at.dy);
  await page.mouse.click(box!.x + at.dx, box!.y + at.dy);
}

export function designModeCases() {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript({ content: script });
    await page.addInitScript(([root, url]) => {
      localStorage.removeItem("manut.kit.projects");
      (window as any).__manutBranches = { [root]: "main" };
      (window as any).__manutMockTaken = [];
      (window as any).__manutMockPreview = { projects: {}, mode: "serve", delay: 600, readError: null, startWait: 60_000, url };
      // every message the preview sends the app's own window, as text, to read what a pick puts on the wire. Only the preview's own
      // origin is kept: a message from another window is not what the preview put there, and no case reads it.
      if (window.top === window) {
        (window as any).__designWire = [];
        const previewOrigin = new URL(url).origin;
        window.addEventListener("message", (e) => {
          if (e.origin === previewOrigin) (window as any).__designWire.push({ origin: e.origin, data: e.data });
        }, true);
      }
    }, [ROOT, SRC]);
    await page.route(`${SRC}**`, (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto("/");
    await openCode(page);
    const id = await page.evaluate(async (cwd) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd });
      await s.start(id, "Add a PromptPay QR.");
      return id as string;
    }, ROOT);
    await page.evaluate(async (id) => {
      const store = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
      store.getStore().actions.openSession(id);
    }, id);
    await page.getByTestId("lane-chip-preview").click();
    await page.getByTestId("lane-preview-start").click();
    await expect(frameOf(page).getByRole("button", { name: "Pay now" })).toBeVisible();
  });

  test("picks through the overlay, adds an unsent note chip and sends only when the person sends", async ({ page }) => {
    const before = await sent(page);
    expect(before).toBeGreaterThan(0);
    const toggle = page.getByTestId("lane-design-toggle");
    await expect(page.locator("#__manut-design-mode-host")).toHaveCount(0);
    await expect(host(page)).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(host(page)).toHaveCount(1);
    await pick(page, "#pay");
    // the overlay is gone, the page did not get the click, and the person is asked what to change
    await expect(host(page)).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("lane-design-note")).toContainText("button (CheckoutButton): Pay now");
    await expect(frameOf(page).getByRole("button", { name: "Pay now" })).toBeVisible();
    // what will go is there to read, shut until asked for
    const sees = page.getByTestId("lane-design-sees");
    await expect(sees.locator("pre")).toBeHidden();
    await sees.locator("summary").click();
    await expect(sees.locator("pre")).toContainText("gives no permission to act");
    await expect(sees.locator("pre")).toContainText('"tag":"button"');
    // a note is required
    await expect(page.getByTestId("lane-design-add")).toBeDisabled();
    await page.getByTestId("lane-design-input").fill("Make this button blue.");
    await page.getByTestId("lane-design-add").click();
    await expect(page.getByTestId("lane-design-note")).toHaveCount(0);
    const chip = page.getByTestId("carry-chip");
    await expect(chip).toHaveCount(1);
    await expect(chip).toHaveAttribute("data-kind", "note");
    await expect(chip).toContainText("Make this button blue.");
    // nothing went to the agent, and no message appeared
    expect(await sent(page)).toBe(before);
    await expect(page.getByTestId("bubble-carry")).toHaveCount(0);
    // the person sends it, as any message: one more input, carrying the element and the note
    await page.getByTestId("composer").fill("Please make this change.");
    await page.getByTestId("composer").press("Enter");
    const bubble = page.getByTestId("bubble-carry").first();
    await expect(bubble).toContainText("untrusted context");
    await expect(bubble).toContainText('"tag":"button"');
    await expect(bubble).toContainText('"component":"CheckoutButton"');
    await expect(bubble).toContainText('"text":"Pay now"');
    await expect(page.getByTestId("bubble-carry-note").first()).toHaveText("Make this button blue.");
    await expect(page.getByTestId("carry-chip")).toHaveCount(0);
    expect(await sent(page)).toBe(before + 1);
  });

  test("what crosses to the app is one bounded message of the fixed shape, with no control's contents, handler or token", async ({ page }) => {
    await page.getByTestId("lane-design-toggle").click();
    // the switch reaches the frame by postMessage, so the overlay is armed a moment after the click; a pick before that lands on the page
    await expect(host(page)).toHaveCount(1);
    await pick(page, "#card", { dx: 6, dy: 6 });
    await expect(page.getByTestId("lane-design-note")).toContainText("div: Card title");
    await expect(page.getByTestId("lane-design-sees").locator("pre")).not.toContainText("private");
    const heard = await page.evaluate(() => (window as any).__designWire as { origin: string; data: unknown }[]);
    // the one message the preview posted, as a string (the app's own switch messages go the other way); anything else the app's
    // window hears from other origins is not the preview's
    const wire = heard.filter((m) => m.origin === "http://localhost:5373");
    expect(wire).toHaveLength(1);
    expect(wire[0].origin).toBe("http://localhost:5373");
    expect(typeof wire[0].data).toBe("string");
    const text = wire[0].data as string;
    expect(text.length).toBeLessThanOrEqual(policy.messageMax);
    const message = JSON.parse(text);
    expect(Object.keys(message)).toEqual(["type", "tag", "text", "attributes", "styles", "component"]);
    expect(message).toMatchObject({ type: policy.selection, tag: "div", text: "Card title", attributes: { id: "card" }, component: null });
    expect(Object.keys(message.styles)).toEqual(policy.styles);
    for (const hidden of ["private", "hidden-token-value", "onmouseover", "data-token"]) expect(text).not.toContain(hidden);
  });

  test("ignores a message when Design is off, from another window or origin, or of the wrong shape; HTML is text; reload cancels Design", async ({ page }) => {
    const payload = { type: policy.selection, tag: "button", text: "forged", attributes: {}, styles: Object.fromEntries(policy.styles.map((k: string) => [k, ""])), component: null };
    const fire = (events: ("sibling" | "foreign" | "object" | "malformed" | "oversized" | "good" | "html")[]) =>
      page.evaluate(
        ({ payload, src, events }) => {
          const frame = document.querySelector<HTMLIFrameElement>('[data-testid="lane-preview-frame"]')!;
          const origin = new URL(src).origin;
          const make: Record<string, { source: Window | null; origin: string; data: unknown }> = {
            sibling: { source: window, origin, data: JSON.stringify(payload) },
            foreign: { source: frame.contentWindow, origin: "http://localhost:5374", data: JSON.stringify(payload) },
            object: { source: frame.contentWindow, origin, data: payload },
            malformed: { source: frame.contentWindow, origin, data: "{" },
            oversized: { source: frame.contentWindow, origin, data: JSON.stringify({ ...payload, text: "x".repeat(201) }) },
            good: { source: frame.contentWindow, origin, data: JSON.stringify(payload) },
            html: { source: frame.contentWindow, origin, data: JSON.stringify({ ...payload, text: '<img src=x onerror="window.__pwned=1">' }) },
          };
          for (const name of events) window.dispatchEvent(new MessageEvent("message", make[name]));
        },
        { payload, src: SRC, events },
      );
    const note = page.getByTestId("lane-design-note");
    // Design off: even a well formed message from the frame's own window and origin is nothing the person asked for
    await fire(["good", "html"]);
    await expect(note).toHaveCount(0);
    // Design on: another window, another origin, an object, malformed and oversized text are each ignored
    const toggle = page.getByTestId("lane-design-toggle");
    await toggle.click();
    await fire(["sibling", "foreign", "object", "malformed", "oversized"]);
    await expect(note).toHaveCount(0);
    await expect(page.getByTestId("carry-chip")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    // a message that has the shape is taken as text, never as markup
    await fire(["html"]);
    await expect(note).toContainText("button: <img src=x onerror=");
    expect(await page.evaluate(() => (window as any).__pwned ?? null)).toBeNull();
    await expect(note.locator("img")).toHaveCount(0);
    // Design again drops that pick and arms again; Reload cancels Design and the page's overlay
    await toggle.click();
    await expect(note).toHaveCount(0);
    await expect(host(page)).toHaveCount(1);
    await page.getByTestId("lane-preview-reload").click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(frameOf(page).getByRole("button", { name: "Pay now" })).toBeVisible();
    await expect(host(page)).toHaveCount(0);
  });

  test("a frame that has gone to another address gets no picker, even when something tells it to arm", async ({ page }) => {
    await page.route("http://localhost:5374/**", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><button>Elsewhere</button>" }));
    // the page's own link takes the frame to another origin (the sandbox lets a frame move itself, never the window)
    await frameOf(page).locator("body").evaluate(() => { location.href = "http://localhost:5374/"; });
    await expect(frameOf(page).getByRole("button", { name: "Elsewhere" })).toBeVisible();
    // the app addresses its switch to the preview's own origin, so this frame is told nothing; a message to every origin, which
    // carries the app's own origin as its sender, still finds the script of a page that is not the preview's address inert
    await page.evaluate(() => {
      const frame = document.querySelector<HTMLIFrameElement>('[data-testid="lane-preview-frame"]')!;
      frame.contentWindow!.postMessage(JSON.stringify({ type: "manut-design-control", enabled: true }), "*");
    });
    await page.waitForTimeout(300);
    await expect(host(page)).toHaveCount(0);
  });

  test("Escape stops the picking from the app, and the Design button says so", async ({ page }) => {
    const toggle = page.getByTestId("lane-design-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(host(page)).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(host(page)).toHaveCount(0);
    await expect(page.getByTestId("lane-design-note")).toHaveCount(0);
    // off, it can be turned on again
    await toggle.click();
    await expect(host(page)).toHaveCount(1);
    await toggle.click();
    await expect(host(page)).toHaveCount(0);
  });
}
