// Bots: rename, change the picture, and look through every bot (Settings → All bots / bot page).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chatOpen, homeOpen, settingsFromMenu } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "__shots__");

// 4x2 PNG: wider than tall, so the editor must crop it to a square.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEklEQVR4nGP4z9DwHxkzoAsAAFEhE/F9lUWJAAAAAElFTkSuQmCC",
  "base64",
);

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

const callsOf = async (op: string) =>
  ((await mock("mock.calls")).calls as { op: string; params: Record<string, unknown> }[]).filter((c) => c.op === op);

async function open(page: Page) {
  await page.goto("/");
  await chatOpen(page);
}

async function botPage(page: Page, name = "kami") {
  await settingsFromMenu(page);
  await page.getByTestId(`settings-nav-bot-${name}`).click();
  await expect(page.getByTestId("bot-head")).toBeVisible();
}

test.use({ colorScheme: "dark" });

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("rename: pencil, type, Enter saves; the new name shows everywhere and the profile id stays", async ({ page }) => {
  await open(page);
  await botPage(page);
  await expect(page.getByTestId("bot-name")).toHaveText("Kami");
  await page.getByTestId("rename").click();
  const field = page.getByTestId("rename-input");
  await expect(field).toBeFocused();
  await expect(page.getByText("Only the name shown changes.")).toBeVisible();
  await field.fill("  Kami   the Helper ");
  await field.press("Enter");
  await expect(page.getByTestId("bot-name")).toHaveText("Kami the Helper");
  await expect(page.getByTestId("settings-nav-bot-kami")).toContainText("Kami the Helper");
  await expect(page.locator(".st-row", { hasText: "Internal name" })).toContainText("kami"); // the id is unchanged
  expect((await callsOf("bots.rename")).map((c) => c.params)).toEqual([{ bot: "kami", name: "Kami   the Helper" }]);
  // the Team page names the member by it, as the sidebar's row did (item 327: the name has the tile's first line, and the role its own);
  // the side menu is behind the Settings window (item 326), so the window is closed first
  await page.getByTestId("settings-close").click();
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("team-kami").locator(".tt-name")).toHaveText("Kami the Helper");
  await botPage(page);

  // Escape cancels without a call; empty goes back to the profile's own name
  await page.getByTestId("rename").click();
  await page.getByTestId("rename-input").fill("nope");
  await page.getByTestId("rename-input").press("Escape");
  await expect(page.getByTestId("bot-name")).toHaveText("Kami the Helper");
  await page.getByTestId("rename").click();
  await page.getByTestId("rename-input").fill("");
  await page.getByTestId("rename-save").click();
  await expect(page.getByTestId("bot-name")).toHaveText("Kami");
  expect(await callsOf("bots.rename")).toHaveLength(2);
});

test("rename: a name over 64 characters shows the bridge's reason and keeps editing", async ({ page }) => {
  await open(page);
  await botPage(page);
  await page.getByTestId("rename").click();
  // maxLength stops typing past 64, so send one over the wire the way a paste-race could
  await page.getByTestId("rename-input").evaluate((el: HTMLInputElement) => el.removeAttribute("maxlength"));
  await page.getByTestId("rename-input").fill("x".repeat(70));
  await page.getByTestId("rename-save").click();
  await expect(page.getByRole("alert")).toContainText("too long");
  await expect(page.getByTestId("rename-input")).toBeVisible();
});

test("picture: choose a file, it is cropped square and shows on every avatar; reset brings the face back", async ({ page }) => {
  await open(page);
  await botPage(page);
  await expect(page.getByTestId("avatar-reset")).toHaveCount(0);
  await page.getByTestId("avatar-file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });

  // Settings' own list draws the member's avatar beside the page (the sidebar's row did before)
  const own = page.getByTestId("settings-nav-bot-kami").locator(".ui-av");
  await expect(own).toHaveAttribute("data-own", "1");
  await expect(page.getByTestId("avatar-edit").locator(".ui-av")).toHaveAttribute("data-own", "1");
  // the picture takes the drawn face's place in the same rounded square (item 322), and a state's dot still sits over it
  await expect(own.locator("img.ui-av-pic")).toHaveAttribute("src", /^data:image\/png;base64,/);
  expect(await own.locator("img.ui-av-pic").evaluate((e) => getComputedStyle(e).borderRadius)).toBe("22.5%");
  await expect(own.locator("svg.mf")).toHaveCount(0);
  const sent = (await callsOf("bots.set_avatar"))[0].params as { bot: string; data: string };
  expect(sent.bot).toBe("kami");
  expect(sent.data.startsWith("data:image/png;base64,")).toBe(true);
  const size = await page.evaluate(async (src) => {
    const i = new Image();
    i.src = src;
    await i.decode();
    return [i.naturalWidth, i.naturalHeight];
  }, sent.data);
  expect(size).toEqual([256, 256]);
  await expect(page.getByTestId("bot-head")).toBeVisible();

  await page.getByTestId("avatar-reset").click();
  await expect(own).not.toHaveAttribute("data-own", "1");
  await expect(own.locator("svg.mf")).toHaveCount(1);
  await expect(own.locator("img.ui-av-pic")).toHaveCount(0);
  await expect(page.getByTestId("avatar-reset")).toHaveCount(0);
  expect((await callsOf("bots.set_avatar")).at(-1)!.params).toEqual({ bot: "kami", clear: true });
});

test("picture: a file that is not an image is refused before anything is sent", async ({ page }) => {
  await open(page);
  await botPage(page);
  await page.getByTestId("avatar-file").setInputFiles({ name: "x.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await expect(page.getByTestId("avatar-error")).toHaveText("Use a PNG, JPEG or WebP picture");
  expect(await callsOf("bots.set_avatar")).toEqual([]);
});

test("bot page: what the bot has done (sessions per place, skills, routines)", async ({ page }) => {
  await open(page);
  await botPage(page);
  const facts = page.getByTestId("bot-facts");
  await expect(facts).toContainText("141");
  await expect(facts).toContainText("chats elsewhere");
  await expect(facts).toContainText("134");
  await expect(facts).toContainText("skills");
  await expect(facts).toContainText("2routines");
  const places = page.getByTestId("bot-places");
  await expect(places).toContainText("Slack78");
  await expect(places).toContainText("Discord48");
  await expect(places).toContainText("Cron15");
  await expect(places).toContainText("since");
  await page.getByTestId("bot-open-chat").click();
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
  await chatOpen(page);
});

test("All bots: a card per bot with status, model and places; search filters; a card opens the bot", async ({ page }) => {
  await open(page);
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-bots").click();
  const grid = page.getByTestId("bots-grid");
  // kami, friren, Hermes and OMH TUI (the mention target)
  await expect(grid.locator(".bot-card")).toHaveCount(4);
  await expect(page.getByTestId("settings-nav-bots")).toContainText("4");
  const kami = page.getByTestId("bot-card-kami");
  await expect(kami).toContainText("Kami");
  await expect(kami).toContainText("Working");
  await expect(kami).toContainText("Opus 5.5");
  await expect(kami).toContainText("78");
  await expect(page.getByTestId("bot-card-default")).toContainText("Connected");

  await page.getByTestId("bots-search").fill("research");
  await expect(grid.locator(".bot-card")).toHaveCount(1);
  await expect(page.getByTestId("bot-card-friren")).toBeVisible();
  await page.getByTestId("bots-search").fill("zzz");
  await expect(grid).toContainText("No team member matches");
  await page.getByTestId("bots-search").fill("");

  await kami.click();
  await expect(page.getByTestId("bot-name")).toHaveText("Kami");
});

test("Details panel Edit opens that bot's page", async ({ page }) => {
  await open(page);
  await page.getByTestId("who").click();
  await page.getByTestId("details-edit").click();
  await expect(page.getByTestId("settings-view")).toBeVisible();
  await expect(page.getByTestId("bot-name")).toHaveText("Kami");
});

test("Manut's own page and card in Practice read its id as manut, never as the wire id buddy (item 320)", async ({ page }) => {
  // The app's own runtime, as Practice runs it, where Manut is the lead. Its id is an identifier that item 320b renames, so the three
  // places that print a member's id (the page's Internal name, the rename field and its hint, the card) read it as manut meanwhile.
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.resume");
  });
  await page.goto("/");
  await homeOpen(page);
  await botPage(page, "buddy");
  await expect(page.getByTestId("bot-name")).toHaveText("Manut");
  await expect(page.locator(".st-row", { hasText: "Internal name" })).toContainText("manut");
  await page.getByTestId("rename").click();
  await expect(page.getByTestId("rename-input")).toHaveAttribute("placeholder", "manut");
  await expect(page.getByText("Only the name shown changes.")).toContainText("Its ID stays manut");
  await page.getByTestId("rename-input").press("Escape");
  await expect(page.getByTestId("settings-view")).not.toContainText(/buddy/i);
  // the card has no id beside the name when the two are the same word
  await page.getByTestId("settings-nav-bots").click();
  const card = page.getByTestId("bot-card-buddy");
  await expect(card).toContainText("Manut");
  await expect(card).not.toContainText(/buddy/i);
  await expect(card.locator("code")).toHaveCount(0);
});

test("screenshots: All bots and a bot page with its own picture, dark and light", async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.setViewportSize({ width: 1200, height: 760 });
  await open(page);
  await botPage(page);
  // any square-able PNG: the app's mark is an SVG since the fork
  const picture = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "media", "chart.png"));
  await page.getByTestId("avatar-file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: picture });
  await expect(page.getByTestId("settings-nav-bot-kami").locator(".ui-av")).toHaveAttribute("data-own", "1");
  await page.screenshot({ path: join(SHOTS, "bots-page-dark.png") });
  await page.getByTestId("settings-nav-bots").click();
  await expect(page.getByTestId("bot-card-kami").locator(".bc-place")).toHaveCount(3);
  await page.screenshot({ path: join(SHOTS, "bots-all-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByTestId("settings-nav-appearance").click();
  await page.getByTestId("theme-seg").getByRole("radio", { name: "Light" }).click();
  await page.getByTestId("settings-nav-bots").click();
  await expect(page.getByTestId("bot-card-kami").locator(".bc-place")).toHaveCount(3);
  await page.screenshot({ path: join(SHOTS, "bots-all-light.png") });
});
