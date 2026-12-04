// Item 167k: the app's history is a list of places, never actions to replay. These browser flows use the stand-in agent.
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, openCode } from "./start";
import { usePlatform } from "./term-find-helpers";
import { motionDone } from "./motion";

async function setup(page: Page, theme: "light" | "dark" = "light") {
  await usePlatform(page);
  await page.addInitScript((theme) => {
    localStorage.removeItem("manut.keys");
    localStorage.setItem("manut.theme", theme);
    (window as any).__manutBranches = { "/home/you/code/baanmali-preorder": "main" };
  }, theme);
  await page.goto("/");
  await chatOpen(page);
  return (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))) ? "Meta" : "Control";
}

async function startLane(page: Page, title: string, ask = false): Promise<string> {
  return page.evaluate(async ({ title, ask }) => {
    const sessions = (window as any).__manutSessions;
    await sessions.loadAgents();
    const id = sessions.draft("claude");
    sessions.setDraft(id, { cwd: "/home/you/code/baanmali-preorder" });
    await sessions.start(id, title);
    await sessions.send(id, ask ? "/kit install" : "/kit pass");
    return id as string;
  }, { title, ask });
}

const current = (page: Page) => page.evaluate(async () => {
  const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
  const { ui } = getStore().getState();
  return { view: ui.view as string, session: ui.session as string | null };
});
// The chat box normally takes focus when a lane opens. Navigation keys belong to it while the person is typing there.
async function move(page: Page, mod: string, step: -1 | 1) {
  await page.getByTestId("menu-code").focus();
  await page.keyboard.press(`${mod}+${step === -1 ? "BracketLeft" : "BracketRight"}`);
}
const lane = (page: Page, id: string) => page.getByTestId(`menu-lane-${id}`).getByTestId("menu-lane");
const inputs = (page: Page) => page.evaluate(() => ((window as any).__manutSessionCalls ?? []).filter((c: { op: string }) => c.op === "chat.input"));

for (const theme of ["light", "dark"] as const) test(`back and forward through pages and lanes, with an unanswered ask (${theme})`, async ({ page }, info) => {
  const mod = await setup(page, theme);
  const a = await startLane(page, "Checkout QR");
  const b = await startLane(page, "Thai dates", true);
  await page.getByTestId("menu-home").click();
  await openCode(page);
  await lane(page, a).click();
  await lane(page, b).click();
  await expect(page.getByTestId("card-approval")).toBeVisible();
  const before = await inputs(page);
  await page.getByTestId("menu-history").click();
  await expect(page.getByTestId("page-history")).toBeVisible();
  await move(page, mod, -1);
  await expect(lane(page, b)).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("card-approval")).toBeVisible();
  await expect(page.getByTestId("card-approval").locator("button")).toHaveText(["Not now", "Approve", "Always allow in this project"]);
  await motionDone(page);
  await page.screenshot({ path: info.outputPath(`back-forward-lane-${theme}.png`), animations: "disabled" });
  await move(page, mod, -1);
  await expect(lane(page, a)).toHaveAttribute("aria-current", "true");
  await move(page, mod, -1);
  await expect(page.getByTestId("page-code")).toBeVisible();
  await move(page, mod, -1);
  await expect(page.getByTestId("page-home")).toBeVisible();
  await move(page, mod, 1);
  await expect(page.getByTestId("page-code")).toBeVisible();
  await move(page, mod, 1);
  await expect(lane(page, a)).toHaveAttribute("aria-current", "true");
  await move(page, mod, 1);
  await expect(lane(page, b)).toHaveAttribute("aria-current", "true");
  await move(page, mod, 1);
  await expect(page.getByTestId("page-history")).toBeVisible();
  await move(page, mod, 1);
  await expect(page.getByTestId("page-history")).toBeVisible();
  // A new visit after Back cuts off History in front of us, as a browser does.
  await move(page, mod, -1);
  await page.getByTestId("menu-team").click();
  await move(page, mod, 1);
  await expect(page.getByTestId("page-team")).toBeVisible();
  expect(await inputs(page)).toEqual(before);
  await expect(page.getByTestId("menu-needs-count")).toHaveText("1");
  await move(page, mod, -1);
  await expect(page.getByTestId("card-approval")).toBeVisible();
  await page.keyboard.press(`${mod}+/`);
  await page.getByTestId("keysheet-input").fill("go");
  await expect(page.getByTestId("keysheet-group-go").locator('[data-row="key:nav-back"]')).toBeVisible();
  await motionDone(page);
  await page.screenshot({ path: info.outputPath(`back-forward-keys-${theme}.png`), animations: "disabled" });
});

test("the first place and a fresh page load have no history to go back to", async ({ page }) => {
  const mod = await setup(page);
  await move(page, mod, -1);
  await chatOpen(page);
  await openCode(page);
  await page.getByTestId("menu-team").click();
  await page.reload();
  await chatOpen(page);
  await move(page, mod, -1);
  await move(page, mod, 1);
  await chatOpen(page);
});

test("text fields, the code pane and a real xterm keep both keys", async ({ page }) => {
  const mod = await setup(page);
  await page.getByTestId("menu-home").click();
  await openCode(page);
  const id = await startLane(page, "Checkout QR");
  const before = await current(page);
  const box = page.getByTestId("composer");
  await box.fill("Leave these words here");
  await box.focus();
  await page.keyboard.press(`${mod}+BracketLeft`);
  await page.keyboard.press(`${mod}+BracketRight`);
  expect(await current(page)).toEqual(before);
  await expect(box).toHaveValue("Leave these words here");
  const pane = page.getByTestId("lane-pane");
  await pane.evaluate((el) => { el.setAttribute("tabindex", "0"); (el as HTMLElement).focus(); });
  await page.keyboard.press(`${mod}+BracketLeft`);
  await page.keyboard.press(`${mod}+BracketRight`);
  expect(await current(page)).toEqual(before);
  await page.keyboard.press("Control+Backquote");
  const term = page.getByTestId("termpanel").locator(".xterm-helper-textarea").first();
  await expect(term).toBeAttached();
  await term.focus();
  await page.keyboard.press(`${mod}+BracketLeft`);
  await page.keyboard.press(`${mod}+BracketRight`);
  expect(await current(page)).toEqual(before);
  await move(page, mod, -1);
  await expect(page.getByTestId("page-code")).toBeVisible();
  await move(page, mod, 1);
  await expect(lane(page, id)).toHaveAttribute("aria-current", "true");
});
