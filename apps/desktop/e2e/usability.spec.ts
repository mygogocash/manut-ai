// Usability: notifications while manut is in the background, keyboard shortcuts, the risk line on an
// approval card, and the sidebar's Automations and Plugins rows opening their pages.
import { expect, test, type Page } from "@playwright/test";
import { usePlatform } from "./term-find-helpers";
import { chatOpen, openChat, shortcutsPage, startDone, settingsFromMenu, openMore } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "u1") res(msg);
    };
    ws.send(JSON.stringify({ id: "u1", op, ...params }));
  });
  ws.close();
  return reply.result;
}

/** Replace the Web Notification API with a recorder, and let the test say whether the window is watched. */
async function fakeNotifications(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__notes = [];
    w.__watched = true;
    class FakeNotification {
      static permission = "granted";
      static requestPermission = async () => "granted";
      onclick: null | (() => void) = null;
      constructor(title: string, opts: { body?: string; tag?: string } = {}) {
        w.__notes.push({ title, body: opts.body, tag: opts.tag, n: this });
      }
      close() {}
    }
    w.Notification = FakeNotification;
    Object.defineProperty(document, "visibilityState", { get: () => (w.__watched ? "visible" : "hidden") });
    document.hasFocus = () => w.__watched;
  });
}

const notes = (page: Page) => page.evaluate(() => (window as any).__notes.map((n: any) => ({ title: n.title, body: n.body })));
const watched = (page: Page, v: boolean) => page.evaluate((x) => ((window as any).__watched = x), v);

async function open(page: Page) {
  await usePlatform(page);
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
}

async function send(page: Page, text: string) {
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("composer").press("Enter");
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("a background answer and an approval raise notifications; a watched chat raises none", async ({ page }) => {
  await fakeNotifications(page);
  await open(page);

  // watching the chat: the answer arrives, nothing pops up
  await send(page, "check the 502s");
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "keep-alive" }).first()).toBeVisible({ timeout: 10_000 });
  expect(await notes(page)).toEqual([]);

  // in the background: the answer notifies with the bot's name and a plain gist
  await watched(page, false);
  await send(page, "check the 502s again");
  await expect.poll(() => notes(page), { timeout: 10_000 }).toEqual([
    expect.objectContaining({ title: "Kami", body: expect.stringMatching(/keep-alive/) }),
  ]);
  const body = (await notes(page))[0].body as string;
  expect(body).not.toMatch(/[`*#]/);

  // an approval waiting in the background notifies too, naming who asks and the command (notify-rules: "<member> needs you")
  await send(page, "/approve clean the build");
  await expect.poll(async () => (await notes(page)).map((n: any) => n.title), { timeout: 10_000 }).toContain(
    "Kami needs you",
  );
  expect((await notes(page)).find((n: any) => n.title === "Kami needs you").body).toBe("rm -rf ./build");
});

test("Notify me can be turned off in Settings and stays off", async ({ page }) => {
  await fakeNotifications(page);
  await open(page);
  await settingsFromMenu(page);
  const seg = page.getByTestId("notify-seg");
  await expect(seg).toHaveAttribute("aria-checked", "true");
  await seg.click();
  await page.reload();
  await startDone(page);
  await settingsFromMenu(page);
  await expect(page.getByTestId("notify-seg")).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: "Close settings" }).click();

  await watched(page, false);
  await send(page, "check the 502s");
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "keep-alive" }).first()).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(300);
  expect(await notes(page)).toEqual([]);
});

test("shortcuts: Mod+2 opens the second bot, Mod+K opens the palette, Mod+. toggles Details, Mod+, opens Settings", async ({ page }) => {
  await open(page);
  // the page picks Cmd or Ctrl from navigator.platform, so press the one it expects
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const key = mac ? "Meta" : "Control";

  await page.keyboard.press(`${key}+2`);
  await chatOpen(page, "friren");
  await page.keyboard.press(`${key}+1`);
  await chatOpen(page);

  // Mod+K opens the command palette with its field focused (the menu's Search does the same); Esc closes it
  await page.keyboard.press(`${key}+k`);
  await expect(page.getByTestId("palette-input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("palette")).toHaveCount(0);

  const details = page.getByTestId("details");
  await page.keyboard.press(`${key}+.`);
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBe(300);
  await page.keyboard.press(`${key}+.`);
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBeLessThan(2);

  await page.keyboard.press(`${key}+,`);
  await expect(page.getByTestId("settings-view")).toBeVisible();
  // the keys are on Settings' Shortcuts page (item 99), each of New chat's two keys its own
  await shortcutsPage(page);
  await expect(page.getByTestId("shortcuts-page")).toContainText(mac ? "⌘K" : "Ctrl+K");
  // item 301: ⌘N is a new chat with Manut and ⌘⇧N a new session (the Code page's), with no ⌘T
  await expect(page.getByTestId("keys-new-chat").getByTestId("keys-now")).toHaveText(mac ? ["⌘N", "⇧⌘O"] : ["Ctrl+N", "Ctrl+Shift+O"]);
  await expect(page.getByTestId("keys-new-session").getByTestId("keys-now")).toHaveText(mac ? ["⇧⌘N"] : ["Ctrl+Shift+N"]);
  // no Ctrl+T new-tab key off macOS (Ctrl+Tab, the pane step, is another key)
  if (!mac) await expect(page.getByTestId("shortcuts-page")).not.toContainText(/Ctrl\+T(?![a-z])/);
  await page.keyboard.press(`${key}+,`);
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
});

test("Esc stops a running answer, but not while the search field has focus", async ({ page }) => {
  await open(page);
  // a turn that runs until it is stopped: the scripted answer ends by itself after 2.5 seconds, which a loaded CI shard
  // spent on the way to History and back (26 Nov 2026), so the answer had ended before the test looked for its stop button
  await mock("mock.manual", { bot: "kami" });
  await send(page, "check the 502s");
  await expect(page.getByTestId("stop")).toBeVisible();
  // Esc inside the search field only clears the search: the palette's last row opens History with its field focused, and
  // the answer goes on running there; back in the chat it is still running, with its stop button
  await page.getByTestId("menu-search").click();
  await page.getByTestId("palette-input").fill("a");
  await page.getByTestId("palette-row").last().click();
  await page.getByRole("searchbox", { name: "Search history" }).focus();
  await page.keyboard.press("Escape");
  expect((await mock("mock.calls")).calls.filter((c: any) => c.op === "chat.interrupt")).toEqual([]);
  await openChat(page, "kami");
  await expect(page.getByTestId("stop")).toBeVisible();
  // anywhere else it stops the turn
  await page.getByTestId("timeline").click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await mock("mock.calls")).calls.filter((c: any) => c.op === "chat.interrupt").length).toBe(1);
});

test("Esc closes an open character card while an answer runs without stopping it, and a second Esc stops the answer (item 383c4a)", async ({ page }) => {
  await mock("mock.shops", { shops: [{ id: "shop-a", name: "Shop A", owner: "Fon", role: "owner" }], current: "shop-a" });
  await open(page);
  await openChat(page, "default");
  // Save and activate a character for the default member so the header shows the character pill.
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/runtime/characters.ts" as string)) as {
      draftFromPreset(p: string): object;
      saveCharacter(shop: string, d: object): Promise<{ ok: boolean; character?: { id: string } }>;
      setActiveCharacterId(shop: string, id: string): void;
    };
    const saved = await mod.saveCharacter("shop-a", { ...mod.draftFromPreset("sales_closer"), name: "Fah" });
    if (!saved.ok || !saved.character) throw new Error("saveCharacter failed");
    mod.setActiveCharacterId("shop-a", saved.character.id);
  });
  const badge = page.getByTestId("header").getByTestId("head-char-badge");
  await expect(badge).toHaveText("Fah");
  await mock("mock.manual", { bot: "default" });
  await send(page, "check sales");
  await expect(page.getByTestId("stop")).toBeVisible();

  const interrupts = async () => (await mock("mock.calls")).calls.filter((c: any) => c.op === "chat.interrupt").length;
  // Open the character card by click (focus stays outside the dialog), then press Escape: only the card closes.
  await badge.click();
  await expect(page.getByTestId("char-inspector")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("char-inspector")).toHaveCount(0);
  await expect(badge).toBeFocused();
  await expect(page.getByTestId("stop")).toBeVisible();
  expect(await interrupts()).toBe(0);

  // A second Escape stops the running answer.
  await page.keyboard.press("Escape");
  await expect.poll(interrupts).toBe(1);
});

test("Esc leaves a turn alone while it waits on an ask: the ask stays open with focus on its first button, and Stop ends the turn (item 357)", async ({ page }) => {
  await open(page);
  await send(page, "/approve clean the build");
  const card = page.getByTestId("card-approval");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("stop")).toBeVisible();
  const interrupts = async () => (await mock("mock.calls")).calls.filter((c: any) => c.op === "chat.interrupt").length;
  await page.getByTestId("composer").focus();
  await page.keyboard.press("Escape");
  await expect(card.getByRole("button", { name: "Not now", exact: true })).toBeFocused();
  await expect(page.getByTestId("pin-move-live")).toHaveText(/is waiting for your answer$/);
  await expect(card).toBeVisible();
  await expect(page.getByTestId("stop")).toBeVisible();
  expect(await interrupts()).toBe(0);
  // the Stop button still ends the turn
  await page.getByTestId("stop").click();
  await expect.poll(interrupts).toBe(1);
});

test("a risky command gets a warning line; the buttons stay the same", async ({ page }) => {
  await open(page);
  await send(page, "/approve clean the build");
  const card = page.getByTestId("card-approval");
  await expect(card).toBeVisible();
  await expect(card.getByTestId("card-risk")).toHaveText(/Deletes files and folders/);
  await expect(card).toHaveClass(/\brisky\b/);
  const order = await card.getByRole("button").allTextContents();
  expect(order.slice(0, 3)).toEqual(["Not now", "Approve", "Allow for the rest of this chat"]);
});

test("Automations and Plugins are pages now, not Soon", async ({ page }) => {
  await open(page);
  // the two entries are on the Customize page (the sidebar's foot buttons left with the sidebar); the page they open
  // replaces that one, so the entry is not checked for aria-current after the click
  for (const [id, page_] of [["automations", "automations"], ["plugins", "plugins"]] as const) {
    await openMore(page, "customize");
    const b = page.getByTestId(`nav-${id}`);
    await expect(b).toBeEnabled();
    await expect(b).not.toContainText("Soon");
    await b.click();
    await expect(page.getByTestId(page_)).toBeVisible();
  }
});

test("the bot's face sits beside its bubbles, once per run of bot messages", async ({ page }) => {
  await page.goto("/");
  const bot = page.getByTestId("bubble-bot").first();
  await expect(bot.locator(".ui-av.msg-face")).toBeVisible();
  // a reply right after another bot bubble keeps the indent but hides the face
  const faces = page.locator('[data-testid="bubble-bot"] .ui-av.msg-face:not(.blank)');
  expect(await faces.count()).toBeGreaterThan(0);
  // the thread is the Chat board's column (item 85f): 696px in a wide window, so no line of an answer is wider
  await page.setViewportSize({ width: 1440, height: 900 });
  const w = await page.locator(".thread > *").first().evaluate((e) => e.getBoundingClientRect().width);
  expect(w).toBe(696);
});


test("the activity line and the approval card start at the bot bubbles' text column", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await send(page, "/approve clean the build");
  await expect(page.getByTestId("card-approval")).toBeVisible();
  const left = (sel: string) => page.locator(sel).last().evaluate((e) => Math.round(e.getBoundingClientRect().left));
  const text = await left('[data-testid="bubble-bot"] .b');
  const face = await left('[data-testid="bubble-bot"] .ui-av.msg-face');
  expect(text - face).toBe(42); // face 32px (the kit's md, item 324) + gap 10px
  expect(await left('[data-testid="card-approval"]')).toBe(text);
  expect(await left('[data-testid="activity"]')).toBe(text);
});

test("at 900px the header fits: the name ellipsizes, the model is in the box, the panel overlays the chat", async ({ page }) => {
  // a long model id and a long name, set before the page opens the chat
  await mock("chat.set_model", { bot: "kami", model: "anthropic/claude-opus-5-5-extended-thinking-preview" });
  await page.setViewportSize({ width: 900, height: 700 });
  await open(page);
  // long enough to need an ellipsis now that no model shares the header (item 85f): the mock's 64 characters, Hangul
  // for width
  await mock("bots.rename", { bot: "kami", name: "Kami the very long bot name 그리고 끝없이 이어지는 아주 아주 긴 이름을 가진 우리 가게의 봇" });
  await expect(page.getByTestId("who")).toContainText("very long bot name");
  const timelineBefore = await page.getByTestId("timeline").evaluate((e) => e.getBoundingClientRect().width);
  await page.getByTestId("who").click();
  await expect(page.getByTestId("details")).toHaveAttribute("aria-hidden", "false");
  // the panel slides in: measure once two reads 80 ms apart agree and it is on screen (a fixed wait raced the slide)
  await expect
    .poll(async () => {
      const a = (await page.getByTestId("details").boundingBox())?.x ?? -1;
      await page.waitForTimeout(80);
      const b = (await page.getByTestId("details").boundingBox())?.x ?? -2;
      return Math.abs(a - b) < 0.5 && b < 900;
    })
    .toBe(true);
  const m = await page.evaluate(() => {
    const r = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const head = r('[data-testid="header"]');
    const kids = [...document.querySelectorAll('[data-testid="header"] *')].map((e) => e.getBoundingClientRect());
    const details = r('[data-testid="details"]');
    const label = document.querySelector('[data-testid="model-label"]') as HTMLElement;
    return {
      headRight: head.right,
      maxRight: Math.max(...kids.filter((k) => k.width > 0).map((k) => k.right)),
      who: r('[data-testid="who"]').width,
      timeline: r('[data-testid="timeline"]').width,
      detailsLeft: details.left,
      detailsPos: getComputedStyle(document.querySelector('[data-testid="details"]')!).position,
      labelTitle: label.title,
    };
  });
  expect(m.maxRight).toBeLessThanOrEqual(m.headRight + 0.5);
  expect(m.who).toBeGreaterThanOrEqual(119);
  expect(m.detailsPos).toBe("absolute");
  expect(m.timeline).toBe(timelineBefore); // the chat keeps its width under the panel
  expect(m.detailsLeft).toBeLessThan(900);
  expect(m.labelTitle).toBe("anthropic/claude-opus-5-5-extended-thinking-preview");
  const title = page.locator('[data-testid="who"] .head-title');
  expect(await title.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true); // ellipsized, not clipped to 9px
  // the panel's tabs are reachable: nothing from the header lies over them
  const tab = page.getByRole("tab").first();
  if (await tab.count()) await tab.click({ trial: true });
});

test("a short bot name keeps its natural width; at 1280 the panel still sits beside the chat", async ({ page }) => {
  await open(page);
  const who = await page.getByTestId("who").evaluate((e) => e.getBoundingClientRect().width);
  expect(who).toBeLessThan(120);
  await page.getByTestId("who").click();
  await expect(page.getByTestId("details")).toHaveAttribute("aria-hidden", "false");
  expect(await page.getByTestId("details").evaluate((e) => getComputedStyle(e).position)).not.toBe("absolute");
});
