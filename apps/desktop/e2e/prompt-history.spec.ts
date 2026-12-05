// ArrowUp/ArrowDown in a chat's composer recall what the person sent before, in any chat, like a shell: ArrowUp on the
// first line shows the previous one (newest first, caret at the end), ArrowDown on the last line goes newer and past the
// newest gives back the draft. Open pickers keep their arrows; middle lines of a multi-line draft only move the caret
// (Alt+arrow recalls from any line).
// A prompt held in manut's queue joins the history once it is sent; text the app puts in the box ends a walk.
// One history across chats (item 248, src/chat/box/promptLog.ts): a prompt sent in one chat is walked in every other,
// it is still there after a restart, it never passes its cap, and a secret in it is only ever walked masked.
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, openChat } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  // the mock also broadcasts events to this socket: wait for the reply to this request
  const out = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  return out.result;
}
const sent = async () => ((await mock("mock.calls")).calls as { op: string; params: any }[]).filter((c) => c.op === "chat.send").map((c) => c.params.text as string);
const steered = async () => ((await mock("mock.calls")).calls as { op: string; params: any }[]).filter((c) => c.op === "chat.steer").map((c) => c.params.text as string);

test.beforeEach(async ({ page }) => {
  // a prompt typed mid-answer is steered in, as Settings' Add it now does (item 95), so it is history at once
  await page.addInitScript(() => localStorage.setItem("manut.box.followUp", "steer"));
  await mock("mock.reset");
});

async function openFriren(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await openChat(page, "friren");
  await expect(page.getByTestId("header").getByText("Friren", { exact: true })).toBeVisible();
  await expect(page.getByTestId("composer")).toBeEnabled();
  await page.getByTestId("composer").click();
}
async function say(page: Page, text: string) {
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("composer").press("Enter");
  const row = page.getByTestId("bubble-user").filter({ hasText: text }).last();
  await expect(row).toBeVisible();
  // typed while the last answer still runs, it is steered in (or, refused, waits in manut's queue) and is history
  // only once the bot has it
  await expect(row).not.toHaveAttribute("data-held", /.*/, { timeout: 15000 });
}
const caret = (page: Page) => page.getByTestId("composer").evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);

test("ArrowUp recalls the two sent prompts newest first; ArrowDown walks back to the unsent draft", async ({ page }) => {
  await openFriren(page);
  const box = page.getByTestId("composer");
  await say(page, "summarise the OG outage thread");
  await say(page, "list the three causes");
  await box.fill("half typed");

  await box.press("ArrowUp");
  await expect(box).toHaveValue("list the three causes");
  expect(await caret(page)).toEqual([21, 21]);
  await box.press("ArrowUp");
  await expect(box).toHaveValue("summarise the OG outage thread");
  await box.press("ArrowDown");
  await expect(box).toHaveValue("list the three causes");
  await box.press("ArrowDown");
  await expect(box).toHaveValue("half typed");
  await box.press("ArrowDown"); // past the draft: nothing more
  await expect(box).toHaveValue("half typed");

  // an arrow while an input method composes is the IME's, not a recall
  await box.dispatchEvent("keydown", { key: "ArrowUp", isComposing: true, bubbles: true, cancelable: true });
  await expect(box).toHaveValue("half typed");

  // an edited recalled prompt goes out as edited; the history keeps the original
  await box.press("ArrowUp");
  await box.press("End");
  await box.pressSequentially(" again");
  await box.press("Enter");
  const again = page.getByTestId("bubble-user").filter({ hasText: "list the three causes again" });
  await expect(again).toBeVisible();
  // sent, or steered into the turn still running (a message typed mid-answer joins it): the bot has it
  await expect(again).not.toHaveAttribute("data-held", /.*/, { timeout: 15000 });
  await expect.poll(async () => [...(await sent()), ...(await steered())], { timeout: 15000 }).toContain("list the three causes again");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("list the three causes again");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("list the three causes");
});

test("leaving the chat mid-walk keeps the unsent draft, not the prompt on show", async ({ page }) => {
  await openFriren(page);
  const box = page.getByTestId("composer");
  await say(page, "an earlier prompt");
  await box.fill("my unsent draft");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("an earlier prompt");
  await openChat(page, "kami");
  await openChat(page, "friren");
  await expect(page.getByTestId("composer")).toHaveValue("my unsent draft");
});

test("an open $ skill picker keeps ArrowUp/ArrowDown for its highlight", async ({ page }) => {
  await openFriren(page);
  const box = page.getByTestId("composer");
  await say(page, "an earlier prompt");
  await box.pressSequentially("fix this $pl");
  const opts = page.getByTestId("skill-option");
  await expect(opts).toHaveCount(2);
  await expect(opts.first()).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowDown");
  await expect(opts.nth(1)).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowUp");
  await expect(opts.first()).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveValue("fix this $pl");
});

test("arrows on the middle line of a multi-line draft only move the caret", async ({ page }) => {
  await openFriren(page);
  const box = page.getByTestId("composer");
  await say(page, "an earlier prompt");
  const draft = "line one\nline two\nline three";
  await box.fill(draft);
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(13, 13)); // inside "line two"
  await box.press("ArrowUp");
  await expect(box).toHaveValue(draft);
  expect((await caret(page))[0]).toBeLessThan(9); // moved to line one
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(13, 13));
  await box.press("ArrowDown");
  await expect(box).toHaveValue(draft);
  expect((await caret(page))[0]).toBeGreaterThan(17); // moved to line three
  // from the first line the same key recalls
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
  await box.press("ArrowUp");
  await expect(box).toHaveValue("an earlier prompt");
  await box.press("ArrowDown");
  await expect(box).toHaveValue(draft);
});

test("Alt+ArrowUp/Down recall from any line of a multi-line draft", async ({ page }) => {
  await openFriren(page);
  const box = page.getByTestId("composer");
  await say(page, "an earlier prompt");
  const draft = "line one\nline two\nline three";
  await box.fill(draft);
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(13, 13)); // inside "line two"
  await box.press("Alt+ArrowUp");
  await expect(box).toHaveValue("an earlier prompt");
  await box.press("Alt+ArrowDown");
  await expect(box).toHaveValue(draft);
});

test("a held prompt is not recalled until it is sent; text the app puts in the box ends the walk", async ({ page }) => {
  await mock("mock.manual", { bot: "kami" });
  // Hermes refuses the steer: what is typed mid-answer waits in manut's queue
  await mock("mock.steerMode", { bot: "kami", mode: "reject" });
  await page.goto("/");
  await chatOpen(page);
  const box = page.getByTestId("composer");
  const held = (text: string) => page.locator("[data-testid=bubble-user][data-held]", { hasText: text });
  await say(page, "Refactor the gateway retry code");
  await expect(page.getByTestId("stop")).toBeVisible();
  await box.fill("and add a test for it");
  await box.press("Enter");
  await expect(held("and add a test for it")).toBeVisible();

  // the held row waits in manut's queue: ArrowUp skips it
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Refactor the gateway retry code");
  // its ↓ puts it in the box (store ui.draft) mid-walk: that text is the draft now, an arrow never swaps it away
  await held("and add a test for it").getByTestId("queue-edit").click();
  const injected = "and add a test for it\nRefactor the gateway retry code";
  await expect(box).toHaveValue(injected);
  await box.press("ArrowDown");
  await expect(box).toHaveValue(injected);
  // The box takes its caret to the end on the next frame after text the app put in it (the draft effect in
  // chat/parts/Composer.tsx). A fill made before that frame selects all and has the selection collapsed under it, so it
  // appends to the injected text instead of replacing it: wait the frame out.
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

  // once sent, it is history
  await box.fill("also keep the old timeout");
  await box.press("Enter");
  await expect(held("also keep the old timeout")).toBeVisible();
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Refactor the gateway retry code");
  await box.fill("");
  await mock("mock.endTurn", { bot: "kami", outcome: "done" });
  await expect.poll(sent, { timeout: 15000 }).toContain("also keep the old timeout");
  await expect(held("also keep the old timeout")).toHaveCount(0);
  await box.press("ArrowUp");
  await expect(box).toHaveValue("also keep the old timeout");
});

const HISTORY_KEY = "manut.box.history";
/** A made-up token in the shape the app's masker takes for a GitHub one; never a real one. */
const FAKE_TOKEN = `ghp_${"aB3".repeat(12)}`;
const saved = (page: Page): Promise<{ text: string; at: number }[]> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]"), HISTORY_KEY);

test("ArrowUp walks what was sent in any chat, newest first, and the history is still there after a restart", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page); // Kami
  await say(page, "check the shift rota");
  await openChat(page, "friren");
  await say(page, "summarise the OG outage thread");

  // a chat that never heard either of them
  await openChat(page, "default");
  const box = page.getByTestId("composer");
  await expect(box).toBeEnabled();
  await box.click();
  await box.press("ArrowUp");
  await expect(box).toHaveValue("summarise the OG outage thread");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("check the shift rota");
  // this chat's own older prompts (Hermes has some of its own in the mock) follow what the other chats sent
  await box.press("ArrowUp");
  await expect(box).not.toHaveValue("check the shift rota");
  await expect(box).not.toHaveValue("summarise the OG outage thread");
  await expect(box).not.toHaveValue("");
  await box.press("ArrowDown");
  await expect(box).toHaveValue("check the shift rota");
  await box.press("ArrowDown");
  await expect(box).toHaveValue("summarise the OG outage thread");
  await box.press("ArrowDown"); // past the newest: the empty box it began as
  await expect(box).toHaveValue("");

  // it lives on this computer, so a restart keeps it
  await page.reload();
  await chatOpen(page, "default"); // the app comes back on the chat that was open
  await expect(page.getByTestId("composer")).toBeEnabled();
  await page.getByTestId("composer").click();
  await page.getByTestId("composer").press("ArrowUp");
  await expect(page.getByTestId("composer")).toHaveValue("summarise the OG outage thread");
  await page.getByTestId("composer").press("ArrowUp");
  await expect(page.getByTestId("composer")).toHaveValue("check the shift rota");
});

test("a secret in a prompt is walked masked in every chat, the one it was typed in too, and never saved raw", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  const box = page.getByTestId("composer");
  await box.fill(`deploy with ${FAKE_TOKEN} now`);
  await box.press("Enter");
  await expect(page.getByTestId("bubble-user").filter({ hasText: "deploy with" }).last()).toBeVisible();
  // saved masked: the words stay, the token does not
  await expect.poll(async () => (await saved(page)).map((e) => e.text).join("\n")).toContain("deploy with");
  expect(JSON.stringify(await saved(page))).not.toContain(FAKE_TOKEN);

  await box.press("ArrowUp");
  const here = await box.inputValue();
  expect(here).toContain("deploy with");
  expect(here).not.toContain(FAKE_TOKEN);

  await openChat(page, "friren");
  await page.getByTestId("composer").click();
  await page.getByTestId("composer").press("ArrowUp");
  const there = await page.getByTestId("composer").inputValue();
  expect(there).toContain("deploy with");
  expect(there).not.toContain(FAKE_TOKEN);
});

test("the history never passes its cap: with it full, the oldest prompt is the first to go", async ({ page }) => {
  // more than any cap: the list is cut to it as it is read, so this also holds for a list saved by a version with a larger one
  await page.addInitScript(
    ([key, count]) => {
      if (!localStorage.getItem(key as string)) localStorage.setItem(key as string, JSON.stringify(Array.from({ length: count as number }, (_, n) => ({ text: `seed ${n}`, at: n }))));
    },
    [HISTORY_KEY, 400] as const,
  );
  await page.goto("/");
  await chatOpen(page);
  const max = await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/chat/box/promptLog.ts" as string)) as { HISTORY_MAX: number }).HISTORY_MAX);
  await say(page, "the newest one");
  await expect.poll(async () => (await saved(page)).at(-1)?.text).toBe("the newest one");
  const kept = await saved(page);
  expect(kept).toHaveLength(max);
  // the 400 seeds were cut to the newest `max - 1`, and the new one went on the end
  expect(kept[0].text).toBe(`seed ${400 - (max - 1)}`);
});
