// Needs you's states in Chromium (items 362 and 380d; docs/design/redesign/flows/approvals.md, "Needs you"):
// loading skeleton (two cards, never "Nothing needs you" while loading), "Couldn't load what's waiting." with Try again
// above already-held cards (with focus moving to the first card when Try again succeeds), 20 flat vs 21 grouped by
// member with counts, settled as the page is opened, J and K keyboard navigation, and "You answered N today" once the
// person settles an ask, on the page or in its chat.
// Screenshots stay out of the repo (NEEDS_SHOTS dir, else Playwright's ignored test-results).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, needsStill, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = process.env.NEEDS_SHOTS || "test-results";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "ns1") res(msg);
    };
    ws.send(JSON.stringify({ id: "ns1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(1270, 810);
  await page.screenshot({ path: join(SHOTS, name), animations: "disabled", caret: "initial" });
}

async function open(page: Page, theme: "dark" | "light" = "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
  await startDone(page);
}

test.beforeEach(async ({ page }) => {
  await mock("mock.reset");
  await page.addInitScript(() => {
    if (sessionStorage.getItem("needs-states-e2e")) return;
    sessionStorage.setItem("needs-states-e2e", "1");
    localStorage.removeItem("manut.pinned");
    localStorage.removeItem("manut.answers");
    localStorage.setItem("manut.roster", JSON.stringify(["kami", "friren", "default", "omh-tui"]));
  });
});

test("loading: shows two skeleton cards while the start's reads are pending, and never Nothing needs you", async ({ page }) => {
  let releaseBots: (() => void) | null = null;
  await page.routeWebSocket(new RegExp(`127\\.0\\.0\\.1:${MOCK}`), (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.op === "bots.list" && !releaseBots) {
        releaseBots = () => server.send(raw);
        return;
      }
      server.send(raw);
    });
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  await expect(page.locator(".need-skel")).toHaveCount(2);
  await expect(page.getByTestId("needs-empty")).toHaveCount(0);
  await shot(page, "needs-states-loading-dark.png");

  releaseBots!();
  await startDone(page);
  await expect(page.getByTestId("needs-empty")).toBeVisible();
  await expect(page.locator(".need-skel")).toHaveCount(0);
});

test("load error: shows Couldn't load what's waiting above held cards, Try again clears it and moves focus to the first card", async ({ page }) => {
  let failFriren = true;
  await page.routeWebSocket(new RegExp(`127\\.0\\.0\\.1:${MOCK}`), (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.op === "chat.open" && msg.bot === "friren" && failFriren) {
        ws.send(JSON.stringify({ id: msg.id, ok: false, error: { code: "bot_offline", message: "gateway could not start" } }));
        return;
      }
      server.send(raw);
    });
  });

  await open(page, "dark");
  await mock("mock.ask", { bot: "kami", kind: "approval" });
  await page.getByTestId("menu-needs").click();

  const banner = page.getByTestId("needs-load-error");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Couldn't load what's waiting.");
  await expect(page.getByTestId("needs-row")).toHaveCount(1);
  await expect(page.getByTestId("needs-empty")).toHaveCount(0);
  await shot(page, "needs-states-error-dark.png");

  // Retry succeeds: banner disappears and focus moves from the removed Try again button to the first card.
  failFriren = false;
  const retry = page.getByTestId("needs-retry");
  await retry.focus();
  await retry.click();
  await expect(banner).toHaveCount(0);
  await expect(page.getByTestId("needs-row")).toHaveCount(1);
  await expect(page.getByTestId("needs-row").getByTestId("card-approval")).toBeFocused();
});

test("grouping past 20 asks and J/K keyboard navigation", async ({ page }) => {
  await open(page, "dark");
  const emitAsks = (bot: string, n: number, prefix: string) =>
    mock("mock.emit", {
      events: Array.from({ length: n }, (_, i) => ({
        event: "approval.request",
        bot,
        request_id: `${prefix}-${i}`,
        title: `Approve ${prefix} ${i + 1}`,
        command: `echo ${prefix}-${i + 1}`,
        choices: ["once", "deny"],
      })),
    });

  // 20 asks stay a flat list.
  await emitAsks("friren", 12, "f");
  await emitAsks("default", 8, "h");
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("needs-row")).toHaveCount(20);
  await expect(page.getByTestId("needs-group")).toHaveCount(0);

  // J and K move between cards without wrapping.
  const cards = page.getByTestId("needs-row").getByTestId("card-approval");
  await page.keyboard.press("j");
  await expect(cards.nth(0)).toBeFocused();
  await page.keyboard.press("j");
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await expect(cards.nth(0)).toBeFocused();
  await page.keyboard.press("k");
  await expect(cards.nth(0)).toBeFocused();

  // Opening Search (a dialog with an input) keeps J/K as typed text rather than moving cards.
  await page.getByTestId("menu-search").click();
  const paletteInput = page.getByTestId("palette").locator("input");
  await expect(paletteInput).toBeFocused();
  await page.keyboard.type("jk");
  await expect(paletteInput).toHaveValue("jk");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("palette")).toHaveCount(0);

  // A twenty-first ask joins the list while the page is open, and the keyboard user stays on their card: a regroup would take
  // every card away under them.
  const focused = cards.filter({ hasText: "echo f-5" });
  await focused.focus();
  await emitAsks("default", 1, "h-extra");
  await expect(page.getByTestId("needs-row")).toHaveCount(21);
  await expect(page.getByTestId("needs-live")).toHaveText("21 waiting, oldest first");
  const groups = page.getByTestId("needs-group");
  await expect(groups).toHaveCount(0);
  await expect(focused).toBeFocused();

  // Opened again, the page has them under their members, the one with the most first, each with how many wait.
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await page.getByTestId("menu-needs").click();
  await expect(groups).toHaveCount(2);
  await expect(page.getByTestId("needs-row")).toHaveCount(0);
  await expect(groups.nth(0)).toHaveAttribute("aria-label", "Friren, 12 waiting");
  await expect(groups.nth(1)).toHaveAttribute("aria-label", "Hermes, 9 waiting");
  await shot(page, "needs-states-grouped-dark.png");

  // Expanding a group reveals its cards and J walks from the heading into them.
  await groups.nth(0).click();
  await expect(groups.nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("needs-row")).toHaveCount(12);
  await groups.nth(0).focus();
  await page.keyboard.press("j");
  await expect(cards.first()).toBeFocused();
  // Closing it hides the card that has the focus, which goes to the heading. The click is dispatched without moving the focus to the
  // button, as a WebKit click can do.
  await groups.nth(0).dispatchEvent("click");
  await expect(groups.nth(0)).toHaveAttribute("aria-expanded", "false");
  await expect(groups.nth(0)).toBeFocused();
  await expect(page.getByTestId("needs-row")).toHaveCount(0);
});

test("answering an ask, on the page or in its chat, shows You answered N today on the all-clear page", async ({ page }) => {
  await open(page, "dark");
  await mock("mock.ask", { bot: "friren", kind: "approval" });
  await page.getByTestId("menu-needs").click();
  await needsStill(page);
  await page.keyboard.press("j");
  await expect(page.getByTestId("needs-row").getByTestId("card-approval")).toBeFocused();
  await page.keyboard.press("2");
  await expect(page.getByTestId("needs-ended").getByTestId("card-line")).toHaveText(/Approved · (?:[^·]+ )?\d{2}:\d{2} · Friren · /);
  await expect(page.getByTestId("needs-empty")).toBeVisible();
  await expect(page.getByTestId("needs-answered")).toHaveText("You answered 1 today.");

  await mock("mock.ask", { bot: "default", kind: "approval" });
  await expect(page.getByTestId("needs-row")).toHaveCount(1);
  await needsStill(page);
  await page.getByTestId("needs-open").click();
  await chatOpen(page, "default");
  await expect(page.getByTestId("timeline").getByTestId("card-approval")).toBeFocused();
  await page.keyboard.press("2");
  await expect(page.getByTestId("timeline").getByTestId("card-approval")).toHaveCount(0);

  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("needs-empty")).toBeVisible();
  await expect(page.getByTestId("needs-ended")).toHaveCount(0);
  await expect(page.getByTestId("needs-answered")).toHaveText("You answered 2 today.");
  await shot(page, "needs-states-answered-dark.png");
});

test("light theme: error banner, grouped list and answered-today state stay readable", async ({ page }) => {
  let failFriren = true;
  await page.routeWebSocket(new RegExp(`127\\.0\\.0\\.1:${MOCK}`), (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.op === "chat.open" && msg.bot === "friren" && failFriren) {
        ws.send(JSON.stringify({ id: msg.id, ok: false, error: { code: "bot_offline", message: "gateway could not start" } }));
        return;
      }
      server.send(raw);
    });
  });

  await open(page, "light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await mock("mock.ask", { bot: "kami", kind: "approval" });
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("needs-load-error")).toBeVisible();
  await shot(page, "needs-states-error-light.png");

  // Recover, answer the ask, check answered-today in light theme.
  failFriren = false;
  await page.getByTestId("needs-retry").click();
  await expect(page.getByTestId("needs-load-error")).toHaveCount(0);
  await needsStill(page);
  await page.getByTestId("needs-open").first().click();
  await chatOpen(page, "kami");
  await expect(page.getByTestId("timeline").getByTestId("card-approval")).toBeFocused();
  await page.keyboard.press("2");
  await expect(page.getByTestId("timeline").getByTestId("card-line")).toHaveText(/Approved/);
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("needs-answered")).toHaveText("You answered 1 today.");
  await shot(page, "needs-states-answered-light.png");

  // Grouped state in light theme.
  await mock("mock.emit", {
    events: [
      ...Array.from({ length: 12 }, (_, i) => ({
        event: "approval.request",
        bot: "friren",
        request_id: `lf-${i}`,
        title: `Light approve ${i + 1}`,
        command: `echo lf-${i + 1}`,
        choices: ["once", "deny"],
      })),
      ...Array.from({ length: 9 }, (_, i) => ({
        event: "approval.request",
        bot: "default",
        request_id: `lh-${i}`,
        title: `Light approve h ${i + 1}`,
        command: `echo lh-${i + 1}`,
        choices: ["once", "deny"],
      })),
    ],
  });
  await expect(page.getByTestId("needs-row")).toHaveCount(21);
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("needs-group")).toHaveCount(2);
  await page.getByTestId("needs-group").first().click();
  await expect(page.getByTestId("needs-row")).toHaveCount(12);
  await shot(page, "needs-states-grouped-light.png");
});
