// The card of an ask of Manut or a team member, in a real layout (item 380b; docs/design/redesign/flows/approvals.md, "An approval
// appears" and "Say yes, change it, or not now"): the message in the reading face, six lines and a fade, a main button that only opens what
// is out of sight, the order of Tab, one menu for the rest, and Esc on a waiting turn. src/chat/cards/teamCard.test.tsx checks each rule
// with heights it gives; here the heights, the focus and the keys are the browser's own. The act has the colour that means yes (item 380c),
// which only a page shows at rest, under the pointer and in a person's own theme.
//
// CARDS_SHOTS=<dir> keeps a picture of each state.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import { chatOpen } from "./start";
import { MOCK_PORT } from "./mockPort";
import { tokenColor } from "./tokens";

const SHOTS = process.env.CARDS_SHOTS || "test-results";
const FIRST = "Your order ships tomorrow.";
const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the reply.`).join("\n");

/** One request to the mock bridge over its own websocket. */
async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "ac2") res(msg);
    };
    ws.send(JSON.stringify({ id: "ac2", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}
/** Every answer the page has sent, as its choice and the revision it was for. */
const answers = async () => (await mock("mock.calls")).calls.filter((c: any) => c.op === "approval.respond").map((c: any) => [c.params.choice, c.params.revision]);

/** Kami's chat with one reply waiting in it. */
async function asked(page: Page, words = FIRST) {
  await page.goto("/");
  await chatOpen(page);
  await mock("mock.ask", { bot: "kami", kind: "reply", words });
  const card = page.getByTestId("timeline").getByTestId("card-approval");
  await expect(card).toBeVisible();
  return { card, words: card.getByTestId("card-message-words"), yes: card.locator('[data-choice="once"]'), more: card.getByTestId("card-more") };
}

/** What holds the focus, by its words, or by its name when it is an icon. */
const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.getAttribute("aria-label"));

test.beforeEach(async () => {
  await mock("mock.reset");
});
// the last test leaves its ask waiting: the next spec on this worker starts clean
test.afterAll(async () => {
  await mock("mock.reset");
});

test("a short reply reads as a message in the reading face, and one press of the button that says Send it sends it", async ({ page }) => {
  const { card, words, yes } = await asked(page);
  await expect(words).toHaveText(FIRST);
  await expect(card.getByTestId("card-message-how")).toHaveText("Reply to Mali by email");
  await expect(card.getByTestId("card-command")).toHaveCount(0);
  const faces = await words.evaluate((el) => {
    const probe = document.body.appendChild(document.createElement("span"));
    const of = (name: string) => ((probe.style.fontFamily = `var(${name})`), getComputedStyle(probe).fontFamily);
    const out = { words: getComputedStyle(el).fontFamily, read: of("--font-read"), mono: of("--mono") };
    probe.remove();
    return out;
  });
  expect(faces.words).toBe(faces.read);
  expect(faces.words).not.toBe(faces.mono);
  await page.screenshot({ path: join(SHOTS, "approval-card-short.png") });

  await expect(yes).toHaveText("Send it");
  await yes.click();
  await expect(page.getByTestId("timeline").getByTestId("card-line").filter({ hasText: "Approved" })).toBeVisible();
  expect(await answers()).toEqual([["once", 1]]);
});

test("a long reply is cut at six lines, and no click, double click, held key or number sends it before all of it is shown", async ({ page }) => {
  const { words, yes } = await asked(page, LONG);
  const size = () => words.evaluate((el) => ({ lines: el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight), hidden: el.scrollHeight - el.clientHeight }));
  const cut = await size();
  expect(cut.lines).toBeGreaterThan(5.9);
  expect(cut.lines).toBeLessThan(6.1);
  expect(cut.hidden).toBeGreaterThan(20);
  await expect(yes).toHaveText("Read it all");
  await expect(yes).toHaveAttribute("aria-expanded", "false");
  await page.screenshot({ path: join(SHOTS, "approval-card-long.png") });

  // Enter held down on the button: the first press opens the words and moves the focus into them, where the rest do nothing
  await yes.focus();
  for (let i = 0; i < 12; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(yes).toHaveText("Send it");
  await expect(words).toBeFocused();
  expect((await size()).hidden).toBeLessThanOrEqual(1);
  await page.keyboard.press("Enter");
  expect(await answers()).toEqual([]);
  await page.screenshot({ path: join(SHOTS, "approval-card-long-open.png") });

  // once the button takes a yes again, 2 from the words is that yes
  await expect(yes).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("2");
  await expect.poll(answers).toEqual([["once", 1]]);
});

test("a double click on Read it all sends nothing", async ({ page }) => {
  // One line more than fits: the button moves down by that line when the words open, or stays where it is in a chat that keeps to its
  // end. Near its lower edge, the second click lands on it either way, when it already says Send it.
  const { yes } = await asked(page, Array.from({ length: 7 }, (_, i) => `Line ${i + 1}`).join("\n"));
  await expect(yes).toHaveText("Read it all");
  await yes.evaluate((el) => el.addEventListener("click", () => el.setAttribute("data-clicks", String(Number(el.getAttribute("data-clicks") ?? 0) + 1))));
  const { height } = (await yes.boundingBox())!;
  await yes.dblclick({ position: { x: 14, y: height - 4 } });
  await expect(yes).toHaveText("Send it");
  await expect(yes).toHaveAttribute("data-clicks", "2");
  await expect(yes).not.toHaveAttribute("aria-disabled", "true");
  expect(await answers()).toEqual([]);
});

/** A button as it is drawn: its ground, its words and its edge. */
const drawn = (button: Locator) =>
  button.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { ground: cs.backgroundColor, words: cs.color, edge: cs.borderTopColor };
  });

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the act has the colour that means yes, under the pointer too, and Read it all has not`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
    const { card, yes } = await asked(page, LONG);
    const of = async (ground: string, words: string) => ({ ground: await tokenColor(page, ground), words: await tokenColor(page, words), edge: await tokenColor(page, ground) });
    const black = await of("--aui-primary", "--aui-on-primary");
    const coloured = await of("--aui-yes", "--aui-on-yes");
    expect(coloured).toEqual({ ground: theme === "light" ? "rgb(122, 42, 72)" : "rgb(168, 74, 110)", words: "rgb(255, 255, 255)", edge: theme === "light" ? "rgb(122, 42, 72)" : "rgb(168, 74, 110)" });

    await expect(yes).toHaveText("Read it all");
    await expect.poll(() => drawn(yes)).toEqual(black);
    await yes.click();
    await expect(yes).toHaveText("Send it");
    await expect(yes).not.toHaveAttribute("aria-disabled", "true");
    await page.mouse.move(2, 2);
    await expect.poll(() => drawn(yes)).toEqual(coloured);
    await yes.hover();
    // the hover's fade, and only then what it left
    await expect.poll(() => yes.evaluate((el) => getComputedStyle(el).opacity)).toBe("0.88");
    expect(await drawn(yes)).toEqual(coloured);
    // no other button of the card has it
    for (const b of await card.locator("button").all()) if ((await b.textContent()) !== "Send it") expect((await drawn(b)).ground).not.toBe(coloured.ground);
  });
}

test("in a person's own theme the act keeps the colour, raised to read on that theme's card, whatever the theme says it is", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("manut.theme", "dark");
    localStorage.setItem("manut.themes", JSON.stringify({ v: 1, themes: [{ id: "mine-greyday1", name: "Grey day", from: "own", dark: { "--main": "#3c3c3c", "--aui-ink": "#ffffff", "--aui-yes": "#00ff00", "--aui-on-yes": "#00ff00" } }] }));
    localStorage.setItem("manut.look", JSON.stringify({ palette: "mine-greyday1" }));
  });
  const { card, yes } = await asked(page);
  await expect(page.locator("html")).toHaveAttribute("data-palette", "mine-greyday1");
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgb(31, 31, 29)");
  await page.mouse.move(2, 2);
  const now = await drawn(yes);
  // neither the brand's own dark value nor the green the theme names: that value moved toward the theme's white text, still a red
  expect(now).toEqual({ ground: await tokenColor(page, "--aui-yes"), words: "rgb(0, 0, 0)", edge: await tokenColor(page, "--aui-yes") });
  const [r, g, b] = now.ground.match(/\d+/g)!.map(Number);
  expect([r > 168, g > 74, b > 110]).toEqual([true, true, true]);
  expect(r).toBeGreaterThan(b);
  expect(b).toBeGreaterThan(g);
  await page.screenshot({ path: join(SHOTS, "approval-card-own-theme.png") });
});

test("Tab walks the act, Change, Not now and More choices, and an arriving card takes no focus", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  await page.getByTestId("composer").focus();
  await mock("mock.ask", { bot: "kami", kind: "reply" });
  const card = page.getByTestId("timeline").getByTestId("card-approval");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("composer")).toBeFocused();
  await card.focus();
  for (const name of ["Send it", "Change", "Not now", "More choices"]) {
    await page.keyboard.press("Tab");
    expect(await focused(page)).toBe(name);
  }
  // Enter on the card itself answers nothing
  await card.focus();
  await page.keyboard.press("Enter");
  expect(await answers()).toEqual([]);
});

test("the menu works by keyboard: Esc closes it and not the turn, a number in it answers nothing, and Review gives the focus back", async ({ page }) => {
  const { card, more } = await asked(page);
  const menu = page.getByTestId("card-more-menu");
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("menuitem")).toHaveText(["Review", "Allow for the rest of this chat"]);
  await expect(card.getByTestId("card-review")).toBeFocused();
  // all of it is on the screen
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: join(SHOTS, "approval-card-menu.png") });
  await page.keyboard.press("2");
  await page.keyboard.press("ArrowDown");
  expect(await focused(page)).toBe("Allow for the rest of this chat");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(page.getByTestId("stop")).toBeVisible();
  await expect(card).toBeVisible();

  await page.keyboard.press("Enter");
  await expect(card.getByTestId("card-review")).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("review-dialog");
  await expect(dialog.getByTestId("review-words")).toHaveText(FIRST);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  expect((await mock("mock.calls")).calls.filter((c: any) => c.op === "chat.interrupt" || c.op === "approval.respond")).toEqual([]);

  // Allow for the rest of this chat, from the menu
  await page.keyboard.press("ArrowUp");
  expect(await focused(page)).toBe("Allow for the rest of this chat");
  await page.keyboard.press("Enter");
  await expect.poll(answers).toEqual([["session", 1]]);
});

test("Esc on a waiting turn lands on the card and not on its yes, so Enter after it sends nothing", async ({ page }) => {
  const { card } = await asked(page);
  await page.getByTestId("composer").focus();
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  await expect(page.getByTestId("stop")).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await answers()).toEqual([]);
  await expect(card).toBeVisible();
});

test("words that stop fitting when the window narrows are cut again, and the button says so before it is pressed", async ({ page }) => {
  // Six lines, each about 300px: they fit the card at 1280 (some 430px) and take two lines each at 640 (some 200px), far enough from both
  // edges that the machine's own fonts do not matter. The app's window stops at 900; its panels narrow the chat as this does.
  const { words, yes } = await asked(page, Array.from({ length: 6 }, (_, i) => `${i + 1}. A line that is about as long as this one is.`).join("\n"));
  await expect(yes).toHaveText("Send it");
  await page.setViewportSize({ width: 640, height: 700 });
  await expect(yes).toHaveText("Read it all");
  await yes.click();
  await expect(yes).toHaveText("Send it");
  expect(await words.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  expect(await answers()).toEqual([]);
});
