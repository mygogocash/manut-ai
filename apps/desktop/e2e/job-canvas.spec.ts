// The canvas beside the chat (item 325; docs/design/redesign/flows/team.md "Watch a job" and "Stop, do it again, something was wrong,
// replay"; flows/chat.md "Read and use an answer"), in Practice, whose sample shop has jobs (the mock bridge the rest of the suite uses
// has none). What a string render cannot do is here: the draft card under Pim's answer opening the draft beside the chat with the chat
// still there, Esc closing it and the focus going back to the card, the divider holding both sides at 320px by pointer and by keys,
// Stop on a working job, and a job that waits on the owner pointing to Needs you.
// Shots: MANUT_SHOTS=<dir> (canvas-<what>.png).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openHistory } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";

test.use({
  permissions: ["clipboard-read", "clipboard-write"],
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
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
  // Practice is the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts)
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function shot(page: Page, what: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(2, 810);
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(SHOTS, `canvas-${what}.png`), animations: "disabled", caret: "initial" });
}

async function pimChat(page: Page) {
  await page.goto("/");
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-pim").click();
  // a tile opens the member's own page; Message there opens the chat (item 237l)
  await page.getByTestId("member-message").click();
  await expect(page.getByTestId("draft-card")).toBeVisible();
}

/** Opens a job of the sample shop from History, by its title. */
async function openJob(page: Page, title: string) {
  await page.goto("/");
  await openHistory(page);
  await page.getByTestId("history-row").filter({ hasText: title }).first().click();
  await expect(page.getByTestId("canvas-title")).toHaveText(title);
}

const width = async (page: Page, testid: string) => (await page.getByTestId(testid).boundingBox())!.width;

test("a draft card under Pim's answer opens the draft beside the chat, and Esc closes it back to the card", async ({ page }) => {
  await pimChat(page);
  const card = page.getByTestId("draft-card");
  await expect(card).toHaveAccessibleName("Open Pim's draft beside the chat");
  await card.click();
  const canvas = page.getByTestId("canvas");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAccessibleName("Draft, beside the chat");
  await expect(page.getByTestId("canvas-draft")).toContainText("The spring portfolio is almost here");
  await expect(page.getByTestId("canvas-draft-note")).toHaveText("Nothing goes out from here. Anything Pim sends or posts asks you first.");
  // the chat is still there beside it, with its own box, and neither is under 320px
  await expect(page.getByTestId("composer").first()).toBeVisible();
  expect(await width(page, "canvas")).toBeGreaterThanOrEqual(320);
  const stage = (await page.getByTestId("stage").boundingBox())!;
  expect(stage.width - (await width(page, "canvas"))).toBeGreaterThanOrEqual(320);
  await shot(page, "draft-beside-chat");
  // the draft waits for the owner's yes in Needs you: the canvas has no Post of its own, and its one Send is the chat's box, whose words
  // are a question to Pim about the job
  await expect(canvas.getByRole("button", { name: /^Post/ })).toHaveCount(0);
  const sends = await canvas.getByRole("button", { name: /^Send/ }).count();
  expect(sends).toBe(await page.getByTestId("job-ask-box").getByRole("button", { name: /^Send/ }).count());
  await expect(page.getByTestId("canvas-open-needs")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(canvas).toHaveCount(0);
  await expect(card).toBeFocused();
});

test("the divider drags, and moves with the arrow keys, never leaving either side under 320px", async ({ page }) => {
  await pimChat(page);
  await page.getByTestId("draft-card").click();
  const divider = page.getByTestId("canvas-divider");
  const box = (await divider.boundingBox())!;
  // dragged far right, the canvas stops at 320px
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 2000, box.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => width(page, "canvas")).toBe(320);
  // dragged far left, the chat keeps 320px
  const left = (await divider.boundingBox())!;
  await page.mouse.move(left.x + left.width / 2, left.y + 200);
  await page.mouse.down();
  await page.mouse.move(0, left.y + 200, { steps: 4 });
  await page.mouse.up();
  const stage = (await page.getByTestId("stage").boundingBox())!;
  await expect.poll(async () => Math.round(stage.width - (await width(page, "canvas")))).toBe(320);
  // the keys: → narrows by 16px, Enter goes back to half and half
  await divider.focus();
  const before = await width(page, "canvas");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => width(page, "canvas")).toBe(before - 16);
  await page.keyboard.press("Enter");
  await expect.poll(async () => Math.abs((await width(page, "canvas")) - stage.width / 2)).toBeLessThan(2);
});

test("a working job shows its steps with Stop, and stopping it strikes the step it cut short", async ({ page }) => {
  await openJob(page, "Replies about project dates");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Working");
  const steps = page.getByTestId("canvas-step");
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(2)).toHaveAttribute("data-state", "current");
  await expect(page.getByTestId("canvas-steps")).toContainText("1 of 3 accepted");
  await expect(page.getByTestId("canvas-live")).toHaveText("Now: 1 of 3 accepted");
  // the job is beside History, which stays the place shown
  await expect(page.getByTestId("history-row").first()).toBeVisible();
  await shot(page, "job-working");

  // a step opens in place to say how long it took and what it cost
  await steps.nth(1).getByRole("button").click();
  await expect(page.getByTestId("canvas-step-more")).toHaveText("Took 18 s · Cost ฿0.45");
  await shot(page, "job-step-open");

  await page.getByTestId("job-stop").click();
  await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
  await expect(page.getByTestId("job-stop-note")).toHaveText("Stopped by you");
  await expect(page.getByTestId("job-stop")).toHaveCount(0);
  await expect(steps.nth(2)).toHaveAttribute("data-state", "stopped");
  // once it ended, the controls that follow it: Something was wrong and Replay (Practice's demo jobs are not done again)
  await expect(page.getByTestId("job-wrong")).toBeVisible();
  await expect(page.getByTestId("canvas-replay")).toBeVisible();
  await expect(page.getByTestId("job-redo")).toHaveCount(0);
  await shot(page, "job-stopped");
});

test("a finished job is Done, and Something was wrong opens its form in the canvas", async ({ page }) => {
  await openJob(page, "Replies about overdue invoices");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Done");
  await expect(page.getByTestId("canvas-step")).toHaveCount(6);
  await expect(page.getByTestId("job-stop")).toHaveCount(0);
  await shot(page, "job-done");
  await page.getByTestId("job-wrong").click();
  await expect(page.getByTestId("job-wrong-text")).toBeFocused();
  await expect(page.getByTestId("job-wrong-send")).toBeDisabled();
  // Esc closes the form first, and only the next Esc closes the canvas
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("job-wrong-panel")).toHaveCount(0);
  await expect(page.getByTestId("canvas")).toBeVisible();
  // the focus is back on the button that opened the form, inside the canvas, so that next Esc is the canvas's
  await expect(page.getByTestId("job-wrong")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("canvas")).toHaveCount(0);
});

test("a job that waits on the owner ends with that wait and points to the request in Needs you", async ({ page }) => {
  await openJob(page, "Spring launch teaser post");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Waiting for you");
  await expect(page.getByTestId("canvas-step").last()).toHaveAttribute("data-state", "waiting");
  await shot(page, "job-waiting");
  await page.getByTestId("canvas-open-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  // the canvas stays beside the page it went to, so the job is still there to read
  await expect(page.getByTestId("canvas")).toBeVisible();
});

test("a narrow window shows the canvas over the chat, full width, closed by its button", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 760 });
  await pimChat(page);
  await page.getByTestId("draft-card").click();
  await expect(page.getByTestId("canvas")).toHaveAttribute("data-over", "true");
  await expect(page.getByTestId("canvas-divider")).toHaveCount(0);
  // the chat under it is out of sight, so it takes no focus until the canvas closes
  const covered = page.getByTestId("stage").locator(".stage-page");
  await expect(covered).toHaveAttribute("inert", "");
  await shot(page, "draft-narrow");
  await page.getByTestId("canvas-close").click();
  await expect(page.getByTestId("canvas")).toHaveCount(0);
  await expect(covered).not.toHaveAttribute("inert", "");
  await expect(page.getByTestId("draft-card")).toBeFocused();
});

// Item 381b: the side menu starts at 260px, the widest that leaves the smallest window (900px, tauri.conf.json) room for the chat and a
// result at their least, 320px each. A menu dragged wider than that has the result over the chat instead, as any narrow room does.
test("in the smallest window a result opens beside the chat with the menu as it starts, and over it with a wider one", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await pimChat(page);
  const wide = (id: string) => page.getByTestId(id).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await expect.poll(() => wide("sidebar")).toBe(260);
  await page.getByTestId("draft-card").click();
  await expect(page.getByTestId("canvas-divider")).toBeVisible();
  await expect(page.getByTestId("canvas")).not.toHaveAttribute("data-over");
  await expect.poll(() => wide("canvas")).toBe(320);
  await expect(page.getByTestId("composer").first()).toBeVisible();

  await page.evaluate(() => localStorage.setItem("manut.side.width", "300"));
  await pimChat(page);
  await expect.poll(() => wide("sidebar")).toBe(300);
  await page.getByTestId("draft-card").click();
  await expect(page.getByTestId("canvas")).toHaveAttribute("data-over", "true");
});

/** Opens a job from History without loading the page again, so what Practice changed this session stays. */
async function reopenJob(page: Page, title: string) {
  await openHistory(page);
  await page.getByTestId("history-row").filter({ hasText: title }).first().click();
  await expect(page.getByTestId("canvas-title")).toHaveText(title);
}

// Item 237o: what a job offers after it fails, stops part-way or is cancelled. Practice stages a job whose send failed and sent
// nothing; nothing tries it again by itself, and a retry of its send asks again, in a new request, before anything goes.
test("a failed job offers Try this step again and Skip, and its retried send asks again before it goes", async ({ page }) => {
  await openJob(page, "Deposit reminder to Kla");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Needs a look");
  await expect(page.getByTestId("job-timeline")).toContainText("Failed");
  await expect(page.getByTestId("canvas-step").last()).toHaveAttribute("data-state", "failed");
  await expect(page.getByTestId("job-next-retry")).toBeVisible();
  await expect(page.getByTestId("job-next-skip")).toBeVisible();
  await expect(page.getByTestId("job-next-restart")).toHaveCount(0);
  await shot(page, "job-failed");

  await page.getByTestId("job-next-retry").click();
  await expect(page.getByTestId("job-next-status")).toHaveText("Trying that step again. If it sends anything, it asks you first, and the question appears in Needs you.");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Waiting for you");
  await expect(page.getByTestId("canvas-open-needs")).toBeVisible();
  await expect(page.getByTestId("job-next-retry")).toHaveCount(0);
  await shot(page, "job-retry-asks");

  // the request is Nam's, in Nam's chat, and only the owner's yes sends it
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-nam").click();
  // a tile opens the member's own page; Message there opens the chat (item 237l)
  await page.getByTestId("member-message").click();
  const card = page.getByTestId("timeline").getByTestId("card-approval").filter({ hasText: "Send again: Deposit reminder to Kla" });
  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: "Send it", exact: true }).click();
  await reopenJob(page, "Deposit reminder to Kla");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Done");
  await expect(page.getByTestId("job-recipients")).toContainText("Delivered");
});

test("Skip leaves the failed step undone, and the job says Partly done", async ({ page }) => {
  await openJob(page, "Deposit reminder to Kla");
  await page.getByTestId("job-next-skip").click();
  await expect(page.getByTestId("job-next-status")).toHaveText("Skipped. That step was not done, so the job now shows Partly done.");
  await expect(page.getByTestId("job-next-status")).toBeFocused();
  await expect(page.getByTestId("job-timeline")).toContainText("Partly done");
  await expect(page.getByTestId("canvas-step").last()).toHaveAttribute("data-state", "skipped");
  // the step reads its state first, and the status above has already said it once, so the live region does not say it again
  await expect(page.getByTestId("canvas-step").last().locator(".vh")).toHaveText("Skipped: the email server refused it, nothing was sent");
  // nothing was sent, and there is nothing left to try
  await expect(page.getByTestId("job-recipients")).toContainText("Not delivered");
  await expect(page.getByTestId("job-next-retry")).toHaveCount(0);
  // and that is not a road that is missing, so the canvas does not say one is
  await expect(page.getByTestId("job-next-none")).toHaveCount(0);
  await shot(page, "job-skipped");
});

test("a stopped job offers Start it again, a new run that asks before it sends", async ({ page }) => {
  await openJob(page, "Replies about project dates");
  await page.getByTestId("job-stop").click();
  await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
  await expect(page.getByTestId("job-next-retry")).toHaveCount(0);
  await page.getByTestId("job-next-restart").click();
  await expect(page.getByTestId("job-next-status")).toContainText("Started again as a new run. This run is kept as it was.");
  // the stopped run stays as it was
  await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
  await page.getByTestId("job-next-open").click();
  await expect(page.getByTestId("canvas-tag")).toHaveText("Waiting for you");
  await expect(page.getByTestId("canvas-open-needs")).toBeVisible();
  await shot(page, "job-restarted");
});

test("Something was wrong's quick picks fill its words, which stay the owner's to change", async ({ page }) => {
  await openJob(page, "Replies about overdue invoices");
  await page.getByTestId("job-wrong").click();
  await expect(page.getByTestId("job-wrong-picks").getByRole("button")).toHaveText(["The tone", "Wrong facts", "Shouldn't have done it"]);
  await page.getByTestId("job-wrong-pick-tone").click();
  const box = page.getByTestId("job-wrong-text");
  await expect(box).toHaveValue("The tone was not right.");
  await expect(box).toBeFocused();
  await page.keyboard.type(" Too formal for Ploy.");
  await expect(box).toHaveValue("The tone was not right. Too formal for Ploy.");
  // a second pick keeps what was typed
  await page.getByTestId("job-wrong-pick-facts").click();
  await expect(box).toHaveValue("The tone was not right. Too formal for Ploy.\nSome of the facts were wrong.");
  await expect(page.getByTestId("job-wrong-send")).toBeEnabled();
  await shot(page, "job-wrong-picks");
});

test("a working job draws its later steps hollow, each turns solid as the job reaches it, and none remain once it ends (item 325c)", async ({ page }) => {
  await openJob(page, "Captions for the portfolio page");
  const steps = page.getByTestId("canvas-step");
  const planned = page.locator('[data-testid="canvas-step"][data-state="planned"]');
  // the one running step, then three hollow steps Practice says it will take next
  await expect(steps).toHaveCount(4);
  await expect(planned).toHaveCount(3);
  await expect(planned.first()).toContainText("Pick the best caption for each photo");
  await shot(page, "job-planned");

  // Practice takes the first one after a few seconds: it turns solid (current) and the earlier step is done
  await expect(planned).toHaveCount(2, { timeout: 15_000 });
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(1)).toContainText("Pick the best caption for each photo");
  await expect(steps.nth(1)).toHaveAttribute("data-state", "current");
  await expect(steps.nth(0)).toHaveAttribute("data-state", "done");

  // stopping it ends the job, and an ended job draws no later steps
  await page.getByTestId("job-stop").click();
  await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
  await expect(planned).toHaveCount(0);
  await expect(steps).toHaveCount(2);
});

test("turning a finished task into a draft routine previews safely, saves as Draft, and requires 3 checks to turn on (#1126)", async ({ page }) => {
  await openJob(page, "Daily invoice summary");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Done");
  // Eligible finished job without a repeat rule offers Turn into routine.
  const trigger = page.getByTestId("job-again");
  await expect(trigger).toHaveText("Turn into routine");
  await trigger.click();

  await expect(page.getByTestId("job-again-panel")).toBeVisible();
  await expect(page.getByTestId("routine-draft-preview-who")).toHaveText("Ton");
  await expect(page.getByTestId("routine-draft-next-run")).toHaveCount(3);
  await expect(page.getByTestId("routine-draft-promise")).toHaveText("Nothing runs until you turn it on.");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByTestId("routine-draft-preview").scrollIntoViewIfNeeded();
  await shot(page, "routine-draft-preview-dark");

  // Save as draft (no checklist needed before saving).
  await page.getByTestId("routine-draft-save").click();
  await expect(page.getByTestId("routine-draft-confirm")).toBeVisible();
  const turnOn = page.getByTestId("routine-draft-turn-on");
  await expect(turnOn).toBeDisabled();

  // Two of three checks leaves Turn it on disabled; light theme screenshot too.
  await page.getByTestId("routine-draft-check-who").check();
  await page.getByTestId("routine-draft-check-when").check();
  await expect(turnOn).toBeDisabled();
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByTestId("routine-draft-confirm").scrollIntoViewIfNeeded();
  await shot(page, "routine-draft-confirm-light");

  // Checking the third box enables Turn it on, and turning it on activates the routine.
  await page.getByTestId("routine-draft-check-asks").check();
  await expect(turnOn).toBeEnabled();
  await turnOn.click();
  await expect(page.getByTestId("routine-draft-status")).toHaveText("Routine turned on.");
  await expect(page.getByTestId("routine-draft-open-automations")).toBeVisible();

  // Open in Automations shows the routine there.
  await page.getByTestId("routine-draft-open-automations").click();
  await expect(page.getByTestId("automations")).toBeVisible();
  await expect(page.getByTestId("auto-list")).toContainText("Send me yesterday's invoices every morning.");
});
