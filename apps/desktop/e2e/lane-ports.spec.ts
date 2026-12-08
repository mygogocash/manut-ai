// Item 155: only shell-observed listeners become chips; a silent preview can use its own listener in the existing sandbox.
// These specs use Practice's stand-ins. CI runs them after the lead commits this work.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";
import { showDetails } from "./lane-rows";

const mutations = (page: Page) => page.evaluate(() => JSON.stringify(((window as any).__manutSessionCalls ?? []).filter((c: any) => /^(?:start|write|chat\.(?:start|input|respond|answer))$/.test(c.op))));

const ROOT = "/home/you/code/northlight-portal";
const STAND = "http://localhost:5373/";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(([root, url]) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
    (window as any).__manutMockPreview = { projects: {}, mode: "serve", delay: 600, readError: null, startWait: 60_000, url };
  }, [ROOT, STAND]);
  // openCode presses the app's menu, so the app must be loaded first, as in preview-frame.ts and running.spec.ts.
  await page.goto("/");
  await openCode(page);
});

async function lane(page: Page, text: string) {
  return page.evaluate(async ([cwd, text]) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude"); s.setDraft(id, { cwd }); await s.start(id, text);
    return { id, dir: s.getState().list.find((r: any) => r.id === id).lane.dir, chat: s.chatIdOf(id) };
  }, [ROOT, text]);
}
async function openLane(page: Page, id: string) {
  await page.evaluate(async id => {
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    getStore().actions.openSession(id);
  }, id);
}

test("ports appear on both rows, labels cannot invent ports, and a chip only selects its source", async ({ page }) => {
  const a = await lane(page, "Add a checkout page");
  const b = await lane(page, "Add stock tracking");
  // Starting a lane opens its chat, so return to Code before asserting on the band's row.
  await openCode(page);
  await page.evaluate(({ a, b }) => {
    (window as any).__manutMockPorts.set([
      { kind: "chat", session: a.chat, folder: a.dir, ports: [3000], url: null, config: JSON.stringify({ ports: [{ port: 3000, label: "Web" }, { port: 9999, label: "Not listening" }] }) },
      { kind: "chat", session: b.chat, folder: b.dir, ports: [4000], url: null, config: null },
    ]);
  }, { a, b });
  const band = page.getByTestId(`lane-${a.id}`);
  const menu = page.getByTestId(`menu-lane-${a.id}`);
  // a row's ports are among the lines behind its chevron
  await showDetails(page, a.id);
  await expect(band.getByTestId("lane-port")).toHaveText("3000Web");
  await expect(menu.getByTestId("lane-port")).toHaveText("3000Web");
  await expect(band.locator('[data-port="4000"], [data-port="9999"]')).toHaveCount(0);
  const before = await mutations(page);
  await menu.getByTestId("lane-port").click();
  await expect(menu.getByTestId("menu-lane")).toHaveAttribute("aria-current", "true");
  expect(await mutations(page)).toBe(before);
  await expect(page.getByTestId("lane-preview-frame")).toHaveCount(0);
});

test("a preview that printed no address frames its own listener and refuses other lanes and terminals", async ({ page }) => {
  const a = await lane(page, "Add a checkout page");
  await openLane(page, a.id);
  await page.getByTestId("lane-chip-preview").click();
  await expect(page.getByTestId("lane-preview-start")).toBeVisible();
  await page.evaluate(() => Object.assign((window as any).__manutMockPreview, { mode: "quiet", delay: 10 }));
  await page.route(`${STAND}**`, route => route.fulfill({ contentType: "text/html", body: "<h1>Silent preview</h1>" }));
  await page.getByTestId("lane-preview-start").click();
  await expect.poll(() => page.evaluate(() => (window as any).__manutPreviewCalls.some((c: any) => c.op === "start" && typeof c.id === "number"))).toBe(true);
  const id = await page.evaluate(() => (window as any).__manutPreviewCalls.findLast((c: any) => c.op === "start").id);
  for (const row of [{ kind: "preview", session: id + 1, folder: a.dir }, { kind: "preview", session: id, folder: a.dir + "-other" }, { kind: "pty", session: id, folder: a.dir }]) {
    await page.evaluate(row => (window as any).__manutMockPorts.set([{ ...row, ports: [5373], url: "http://localhost:5373/", config: null }]), row);
    await expect(page.getByTestId("lane-preview-frame")).toHaveCount(0);
  }
  await page.evaluate(({ id, dir }) => (window as any).__manutMockPorts.set([{ kind: "preview", session: id, folder: dir, ports: [5373], url: "http://localhost:5373/", config: null }]), { id, dir: a.dir });
  const frame = page.getByTestId("lane-preview-frame");
  await expect(frame).toHaveAttribute("src", "http://localhost:5373/");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(page.frameLocator('[data-testid="lane-preview-frame"]').getByRole("heading")).toHaveText("Silent preview");
  await page.getByTestId("lane-preview-stop").click();
  await expect(frame).toHaveCount(0);
});
