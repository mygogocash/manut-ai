// Item 156 uses the same public script as the native all-frames initializer, in a stand-in preview.
// Written for CI. The helper must not run Playwright or open the owner's app.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/baanmali-preorder";
const SRC = "http://localhost:5373/";
const policy = JSON.parse(readFileSync(new URL("../src/code/designModePolicy.json", import.meta.url), "utf8"));
const script = readFileSync(new URL("../src/code/designModeScript.js", import.meta.url), "utf8")
  .replace("__MANUT_DESIGN_POLICY__", () => JSON.stringify(policy))
  .replace("__MANUT_MASK_SPEC__", () => readFileSync(new URL("../../../packages/mask-secrets/src/secrets.json", import.meta.url), "utf8"));
const sent = (page: Page) => page.evaluate(() => JSON.stringify(((window as any).__manutSessionCalls ?? []).filter((c: any) => /^(?:start|write|chat\.(?:start|input|respond|answer))$/.test(c.op))));

test.beforeEach(async ({ page }) => {
  // addInitScript runs at document start in every frame, like the locked Tauri method.
  await page.addInitScript({ content: script });
  await page.addInitScript(([root, url]) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
    (window as any).__manutMockPreview = { projects: {}, mode: "serve", delay: 600, readError: null, startWait: 60_000, url };
  }, [ROOT, SRC]);
  await page.route(`${SRC}**`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><html><body><button id="pay" style="margin:40px;width:140px;height:50px" onclick="this.textContent=\'Page clicked\'">Pay now</button><input value="private input"><script>document.querySelector("button").__reactFiber$test={type:{displayName:"CheckoutButton"},return:null};</script></body></html>' }));
  await page.goto("/"); await openCode(page);
  const id = await page.evaluate(async (cwd) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents(); const id = s.draft("claude"); s.setDraft(id, { cwd }); await s.start(id, "Add a PromptPay QR."); return id as string;
  }, ROOT);
  await page.evaluate(async (id) => {
    const store = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    store.getStore().actions.openSession(id);
  }, id);
  await page.getByTestId("lane-chip-preview").click();
  await page.getByTestId("lane-preview-start").click();
  await expect(page.frameLocator('[data-testid="lane-preview-frame"]').getByRole("button", { name: "Pay now" })).toBeVisible();
});

test("picks through the overlay, adds an unsent note chip and sends only when the person sends", async ({ page }) => {
  const before = await sent(page);
  const frame = page.frameLocator('[data-testid="lane-preview-frame"]');
  await expect(page.locator("#__manut-design-mode-host")).toHaveCount(0);
  await expect(frame.locator("#__manut-design-mode-host")).toHaveCount(0);
  await page.getByTestId("lane-design-toggle").click();
  const button = await frame.getByRole("button", { name: "Pay now" }).boundingBox();
  expect(button).not.toBeNull();
  await page.mouse.move(button!.x + 20, button!.y + 20);
  await page.mouse.click(button!.x + 20, button!.y + 20);
  await expect(page.getByTestId("lane-design-note")).toContainText("button (CheckoutButton): Pay now");
  await expect(frame.getByRole("button", { name: "Pay now" })).toBeVisible();
  await page.getByTestId("lane-design-input").fill("Make this button blue.");
  await page.getByTestId("lane-design-add").click();
  await expect(page.getByTestId("carry-chip")).toContainText("Make this button blue.");
  expect(await sent(page)).toBe(before);
  await page.getByTestId("carry-open").click();
  await expect(page.getByTestId("carry-text")).toContainText('"tag":"button"');
  await expect(page.getByTestId("carry-text")).not.toContainText("private input");
  await page.getByTestId("carry-close").click();
  await page.getByTestId("composer").fill("Please make this change.");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-carry").first()).toContainText("Make this button blue.");
  await expect(page.getByTestId("carry-chip")).toHaveCount(0);
  expect(await sent(page)).not.toBe(before);
});

test("ignores a sibling window, a foreign origin, objects, malformed and oversized messages; reload cancels Design", async ({ page }) => {
  await page.getByTestId("lane-design-toggle").click();
  const payload = { type: policy.selection, tag: "button", text: "forged", attributes: {}, styles: Object.fromEntries(policy.styles.map((k: string) => [k, ""])), component: null };
  await page.evaluate(({ payload, src }) => {
    const frame = document.querySelector<HTMLIFrameElement>('[data-testid="lane-preview-frame"]')!;
    for (const event of [
      { source: window, origin: new URL(src).origin, data: JSON.stringify(payload) },
      { source: frame.contentWindow, origin: "http://localhost:5374", data: JSON.stringify(payload) },
      { source: frame.contentWindow, origin: new URL(src).origin, data: payload },
      { source: frame.contentWindow, origin: new URL(src).origin, data: "{" },
      { source: frame.contentWindow, origin: new URL(src).origin, data: JSON.stringify({ ...payload, text: "x".repeat(201) }) },
    ]) window.dispatchEvent(new MessageEvent("message", event));
  }, { payload, src: SRC });
  await expect(page.getByTestId("lane-design-note")).toHaveCount(0);
  await expect(page.getByTestId("carry-chip")).toHaveCount(0);
  await page.getByTestId("lane-preview-reload").click();
  await expect(page.getByTestId("lane-design-toggle")).toHaveAttribute("aria-pressed", "false");
  await expect(page.frameLocator('[data-testid="lane-preview-frame"]').locator("#__manut-design-mode-host")).toHaveCount(0);
});
