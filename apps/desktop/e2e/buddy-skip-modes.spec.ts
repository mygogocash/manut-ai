// Item 356 (the owner, 8 Dec 2026, answering #828: Buddy gets Auto and Bypass too): Buddy's approval menu offers Ask, Plan, Auto and
// Bypass. Bypass opens a card once per chat that names the folder the agent works in and each MCP server connected to the chat;
// Cancel leaves the level as it was; Turn on sets it, the chip takes the warning tone and names it, the chat's header marks it, and
// the chat's next message starts its agent again in Bypass. The same chat asks no second time, another chat asks, and a new chat
// starts in Ask. On the stand-in Claude Code of src/sessions/host.mock.ts.
import { expect, test, type Page } from "@playwright/test";
import { openChat } from "./start";

type Call = { op: string; id?: number; mode?: string; input?: { kind: string; mode?: string; text?: string } };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));
const SHOTS = process.env.MANUT_SHOTS_DIR;
/** A picture for the pull request, when MANUT_SHOTS_DIR names a folder: taken once every animation on the page has finished. */
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${Number(process.env.MANUT_PORT || 5307)}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
  await page.goto("/");
  await openChat(page, "buddy", "Manut");
});

const chip = (page: Page) => page.getByTestId("box-approval");

/** One message answered, so the stand-in agent runs and has said which MCP servers it connected. */
async function answered(page: Page, text: string) {
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("composer").press("Enter");
  // a new process is handed what was said before, which the stand-in echoes whole: the new message ends it
  await expect(page.getByTestId("bubble-bot").last()).toContainText(new RegExp(`You said: [\\s\\S]*${text}`));
  await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 15_000 });
}

test("Bypass asks once per chat by a card naming the folder and the servers, then marks the chip and the header; a new chat starts in Ask", async ({ page }) => {
  await answered(page, "hi");
  await expect(chip(page)).toHaveText("Ask");
  await chip(page).click();
  await expect(page.getByTestId("box-approval-opt")).toHaveText([/^Ask/, /^Plan/, /^Auto/, /^Bypass/]);
  await expect(page.getByTestId("box-approval-menu")).not.toContainText(/Accept edits|dontAsk|danger/i);
  await shot(page, "356-1-menu");

  // the card: focus on Cancel, the folder and the stand-in's connected servers, never computer use or one not connected
  await page.locator(`[data-testid="box-approval-opt"][data-mode="bypassPermissions"]`).click();
  const card = page.getByTestId("skip-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Turn on Bypass for this chat?");
  await expect(page.getByTestId("skip-card-folder")).toHaveText("It works in /home/you/.manut/buddy/chat, and can reach your other files from there.");
  await expect(page.getByTestId("skip-card-servers")).toHaveText("Services connected to this chat through MCP: github and notion. They also act without asking, including to send messages, post or pay.");
  await expect(card).toContainText("Manut's computer use is turned off while Bypass is on.");
  await expect(page.getByTestId("skip-card-cancel")).toBeFocused();
  await shot(page, "356-2-card");

  // Cancel leaves Ask, sends nothing, closes nothing, and gives the focus back to the chip
  await page.getByTestId("skip-card-cancel").click();
  await expect(card).toHaveCount(0);
  await expect(chip(page)).toHaveText("Ask");
  await expect(chip(page)).toBeFocused();
  expect((await calls(page)).filter((c) => c.op === "buddy.close" || (c.op === "buddy.input" && c.input?.kind === "mode"))).toEqual([]);

  // Esc does the same
  await chip(page).click();
  await page.locator(`[data-testid="box-approval-opt"][data-mode="bypassPermissions"]`).click();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(chip(page)).toHaveText("Ask");

  // Turn on: the chip's warning tone and word, and the header's mark
  await chip(page).click();
  await page.locator(`[data-testid="box-approval-opt"][data-mode="bypassPermissions"]`).click();
  await page.getByTestId("skip-card-on").click();
  await expect(chip(page)).toHaveText("Bypass");
  await expect(chip(page)).toHaveAttribute("data-skip", "every-ask");
  await expect(page.getByTestId("chat-skip-mark")).toHaveText("Bypass");
  // the next message starts the agent again in Bypass; no level goes to a running one
  await answered(page, "go on");
  const starts = (await calls(page)).filter((c) => c.op === "buddy.start");
  expect(starts.map((c) => c.mode)).toEqual([undefined, "bypassPermissions"]);
  expect((await calls(page)).filter((c) => c.op === "buddy.input" && c.input?.mode === "bypassPermissions")).toEqual([]);
  await expect(chip(page)).toHaveText("Bypass");
  await shot(page, "356-3-on");

  // the same chat again: no card, the level is set at once
  await chip(page).click();
  await page.locator(`[data-testid="box-approval-opt"][data-mode="default"]`).click();
  await expect(chip(page)).toHaveText("Ask");
  await expect(page.getByTestId("chat-skip-mark")).toHaveCount(0);
  await chip(page).click();
  await page.locator(`[data-testid="box-approval-opt"][data-mode="bypassPermissions"]`).click();
  await expect(card).toHaveCount(0);
  await expect(chip(page)).toHaveText("Bypass");

  // another chat (a new thread of Manut's) starts in Ask, and its Bypass asks by its own card
  await page.evaluate(async () => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { newThread(bot: string): Promise<string | null> } } };
    await store.getStore().actions.newThread("buddy");
  });
  await expect(page.getByTestId("thread-header")).toBeVisible();
  await expect(chip(page)).toHaveText("Ask");
  await chip(page).click();
  await page.locator(`[data-testid="box-approval-opt"][data-mode="bypassPermissions"]`).click();
  await expect(card).toBeVisible();
  await page.getByTestId("skip-card-cancel").click();
  await expect(chip(page)).toHaveText("Ask");
});

test("Auto is set on the running agent, as Plan is, and needs no card", async ({ page }) => {
  await answered(page, "hi");
  await chip(page).click();
  await page.locator(`[data-testid="box-approval-opt"][data-mode="auto"]`).click();
  await expect(page.getByTestId("skip-card")).toHaveCount(0);
  await expect(chip(page)).toHaveText("Auto");
  await expect(chip(page)).not.toHaveAttribute("data-skip", "every-ask");
  expect((await calls(page)).filter((c) => c.op === "buddy.input" && c.input?.kind === "mode").map((c) => c.input?.mode)).toEqual(["auto"]);
});

test("a Bypass start the shell refuses goes back to the level the chat was at, says why, and answers there", async ({ page }) => {
  await answered(page, "hi");
  await page.evaluate(() => void ((window as unknown as { __manutMockNotMain?: boolean }).__manutMockNotMain = true));
  await chip(page).click();
  await page.locator(`[data-testid="box-approval-opt"][data-mode="bypassPermissions"]`).click();
  await page.getByTestId("skip-card-on").click();
  await expect(chip(page)).toHaveText("Bypass");
  await page.getByTestId("composer").fill("go on");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-bot").last()).toContainText("Bypass was not turned on. You can try again. Reason: Bypass is turned on only from this chat's own approval menu in the main window");
  await expect(page.getByTestId("bubble-bot").last()).toContainText("You said:");
  await expect(chip(page)).toHaveText("Ask");
  await expect(page.getByTestId("chat-skip-mark")).toHaveCount(0);
});
