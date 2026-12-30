// The Manut family's faces in the app (item 322: src/ui/Avatar.tsx draws every face from packages/faces), as a person sees
// them. Most of it runs in Practice, the app's own runtime (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts), whose team is the
// redesign's: Manut (`buddy`), Nam, Pim, Ton and Kit. The one face that works runs on the mock bridge, whose manual turn keeps
// Kami working until the test is done.
//
// It checks that each member's face is the logo's figure in the member's own look, saying the state the word beside it says
// (Nam asks before sending, the others are idle, Pause everyone greys them all), that a face fills exactly the box its place
// gives it, that only work moves and stops for Faces move and for reduced motion, and the look editor end to end: a choice
// repaints at once, nothing is kept until Save, Save puts the new face everywhere and keeps it, closing with changes asks once,
// and Manut's own face is never offered for editing.
//
// With FACES_SHOTS set to a folder it also photographs every state at 18, 34 and 56px, still and mid-move, and the look
// editor, in light and dark. Screenshots never go in the repository.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chatOpen, leaveSettings, settingsFromMenu } from "./start";
import { MOCK_PORT } from "./mockPort";

const PORT = Number(process.env.MANUT_PORT || 5307);
const MOCK = MOCK_PORT;
const SHOTS = process.env.FACES_SHOTS;
/** The faces package's source, which the dev server serves, so a picture can draw any state the app has no screen for yet. */
const FACES_SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "packages", "faces", "src", "index.ts");

/** Practice's members and the ground of the look each wears: dressed as the redesign's members who do the same work. */
const TEAM: Record<string, string> = { nam: "#F6D5CB", pim: "#EADCF6", ton: "#F5E8C4", kit: "#D6E2FA" };
/** Manut's ground and ink: the logo's own. */
const MANUT = { ground: "#E3E1DB", ink: "#1F2022" };

test.use({
  timezoneId: "Asia/Bangkok",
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

async function mock(op: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const out = await new Promise<{ result: unknown }>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as { id: string; result: unknown };
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  return out.result;
}

const practice = (page: Page) =>
  page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });

/** Practice's own demo: Nam asks before sending, so Team, Home and Needs you show a member waiting on the person. */
async function namAsks(page: Page): Promise<void> {
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-nam").click();
  // a tile opens the member's own page; Message there opens the chat (item 237l)
  await page.getByTestId("member-message").click();
  await expect(page.getByTestId("who")).toBeVisible();
  await page.getByTestId("composer").fill("/approve");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("menu-needs-count")).toBeVisible({ timeout: 10_000 });
}

const face = (page: Page, row: string, member: string) => page.getByTestId(row).locator(`.ui-av[data-face="${member}"]`);
/** A face's ground: the first thing its drawing fills, under the figure. */
const ground = (f: Locator) => f.locator("svg.mf > g > rect").first();
/** The face moves running on the page, by name, how often and how long. */
const moves = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === "running" && !!((a.effect as KeyframeEffect | null)?.target as Element | null)?.closest(".mf"))
      .map((a) => ({ name: (a as CSSAnimation).animationName, iterations: a.effect!.getTiming().iterations, ms: Number(a.effect!.getTiming().duration) })),
  );

test.describe("in Practice", () => {
  test.beforeEach(async ({ page }) => practice(page));

  test("each member's face is the logo's figure in their own look, saying what the word beside it says", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await namAsks(page);
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("page-team")).toBeVisible();

    // Nam asks, and Pim is at work on one of Practice's sample jobs (item 381a: a member whose job runs is at work, as Home's At work
    // now says); the others are free
    const now = (m: string) => (m === "nam" ? { s: "ask", word: "Waiting for you" } : m === "pim" ? { s: "work", word: "Working" } : { s: "idle", word: "Free" });
    for (const [m, fill] of Object.entries(TEAM)) {
      const f = face(page, `team-${m}`, m);
      await expect(ground(f)).toHaveAttribute("fill", fill);
      await expect(f.locator("svg.mf")).toHaveAttribute("data-s", now(m).s);
      // a member is the portrait rounded square (30% of 512)
      await expect(f.locator("svg.mf clipPath rect")).toHaveAttribute("rx", "153.6");
      await expect(page.getByTestId(`team-row-${m}`).locator(".k-tag")).toHaveText(now(m).word);
      // the side menu's row says the same of them, with the same face
      await expect(face(page, `menu-member-${m}`, m).locator("svg.mf")).toHaveAttribute("data-s", now(m).s);
    }
    // Manut is drawn with the Manut head silhouette in flat ink on the mark ground
    const manut = face(page, "team-buddy", "buddy");
    await expect(ground(manut)).toHaveAttribute("fill", MANUT.ground);
    await expect(manut.locator("svg.mf")).toHaveAttribute("data-head", "manut");
    await expect(manut.locator(`svg.mf .mf-body path[fill="${MANUT.ink}"]`).first()).toBeVisible();
    // Nam's ask is its hand up, held still
    await expect(face(page, "team-nam", "nam").locator("svg.mf .mf-hr")).toHaveCount(1);

    // Home's Needs-you row and Needs you show Nam asking too; the decorative opening row above the box and a message's face show no state, as no word is beside them
    await page.getByTestId("menu-new").click();
    await expect(page.locator('[data-testid="home-peek"] .ui-av[data-face="nam"] svg.mf')).toHaveAttribute("data-s", "idle");
    await expect(page.locator('[data-testid="home-needs"] .ui-av[data-face="nam"] svg.mf').first()).toHaveAttribute("data-s", "ask");
    await page.getByTestId("menu-needs").click();
    await expect(page.locator('[data-testid="page-needs"] .ui-av[data-face="nam"] svg.mf').first()).toHaveAttribute("data-s", "ask");
    await page.getByTestId("menu-team").click();
    await page.getByTestId("team-nam").click();
    // a tile opens the member's own page; Message there opens the chat (item 237l)
    await page.getByTestId("member-message").click();
    const msgFace = page.locator('[data-testid="bubble-bot"] .ui-av.msg-face').first();
    await expect(ground(msgFace)).toHaveAttribute("fill", TEAM.nam!);
    await expect(msgFace.locator("svg.mf")).toHaveAttribute("data-s", "idle");
    await expect(msgFace).not.toHaveAttribute("data-s", /.+/);

    // Pause everyone greys every face and closes its eye; the word beside each says Paused
    await page.getByTestId("menu-team").click();
    await page.getByTestId("pause-open").click();
    await page.getByTestId("pause-confirm").click();
    for (const [m, fill] of Object.entries(TEAM)) {
      const f = face(page, `team-${m}`, m);
      await expect(f.locator("svg.mf")).toHaveAttribute("data-s", "paused");
      await expect(f.locator("svg.mf > g")).toHaveAttribute("opacity", ".7");
      await expect(ground(f)).not.toHaveAttribute("fill", fill);
      await expect(page.getByTestId(`team-row-${m}`).locator(".k-tag")).toHaveText("Paused");
    }
    await page.getByTestId("pause-resume").click();
    await expect(face(page, "team-ton", "ton").locator("svg.mf")).toHaveAttribute("data-s", "idle");
    await expect(face(page, "team-pim", "pim").locator("svg.mf")).toHaveAttribute("data-s", "work");
  });

  test("a face fills exactly the box its place gives it, and nothing spills past it", async ({ page }) => {
    await page.goto("/");
    await namAsks(page);
    const fit = async (sel: string) => {
      const el = page.locator(sel).first();
      const b = (await el.boundingBox())!;
      const s = (await el.locator("svg.mf").boundingBox())!;
      return [b.width, b.height, s.width, s.height, s.x - b.x, s.y - b.y];
    };
    // Each size is read until it settles: a page that has just opened may still be playing its entrance.
    await expect.poll(() => fit('[data-testid="who"] .ui-av')).toEqual([26, 26, 26, 26, 0, 0]);
    // an answer's face is the kit's md, 32 (item 324, the design system's Message)
    await expect.poll(() => fit('[data-testid="bubble-bot"] .msg-face')).toEqual([32, 32, 32, 32, 0, 0]);
    await page.getByTestId("menu-new").click();
    // a row of Home's lists has the canvas's 40 (item 382c)
    await expect.poll(() => fit('[data-testid="home-needs"] .ui-av[data-face="nam"]')).toEqual([40, 40, 40, 40, 0, 0]);
    await page.getByTestId("menu-team").click();
    // a tile's face is 44, as the team flow draws it (item 327; the row it replaced had 40)
    await expect.poll(() => fit('[data-testid="team-nam"] .ui-av')).toEqual([44, 44, 44, 44, 0, 0]);
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-bot-nam").click();
    await expect.poll(() => fit('[data-testid="settings-nav-bot-nam"] .ui-av')).toEqual([18, 18, 18, 18, 0, 0]);
    await expect.poll(() => fit('[data-testid="avatar-edit"] .ui-av')).toEqual([64, 64, 64, 64, 0, 0]);
  });

  test("the look editor: a choice repaints at once, Save puts the new face everywhere and keeps it, closing with changes asks once", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("menu-team").click();
    const nam = face(page, "team-nam", "nam");
    await expect(ground(nam)).toHaveAttribute("fill", TEAM.nam!);
    // Manut's face is the logo, so its menu offers no Edit look
    await page.getByTestId("team-more-buddy").click();
    await expect(page.getByTestId("team-menu-buddy")).toBeVisible();
    await expect(page.getByTestId("team-menu-look-buddy")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByTestId("team-more-nam").click();
    await page.getByTestId("team-menu-look-nam").click();
    const ed = page.getByTestId("look-editor");
    await expect(ed).toBeVisible();
    await expect(ed).toHaveAccessibleName("Edit Nam's look");
    const preview = page.getByTestId("look-preview");
    await expect(preview).toHaveAttribute("aria-label", "Nam, peach, with a headset");
    // the focus starts on the chosen colour, and the arrows move through the colours as a radio group's do
    await expect(page.getByTestId("look-colour-peach")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("look-colour-sky")).toBeChecked();
    await expect(preview).toHaveAttribute("aria-label", "Nam, sky, with a headset");
    // a click repaints at once, and nothing is saved yet
    await page.getByTestId("look-colour-mint").click();
    await page.getByTestId("look-thing-cap").click();
    await expect(preview).toHaveAttribute("aria-label", "Nam, mint, with a cap");
    await expect(ground(preview)).toHaveAttribute("fill", "#D3EEDD");
    await expect(ground(nam)).toHaveAttribute("fill", TEAM.nam!);

    // Esc with changes asks once; Keep editing keeps every choice
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("look-unsaved")).toContainText("Save your changes to Nam's look?");
    await expect(page.getByTestId("look-keep")).toBeFocused();
    await page.getByTestId("look-keep").click();
    await expect(page.getByTestId("look-unsaved")).toHaveCount(0);
    await expect(preview).toHaveAttribute("aria-label", "Nam, mint, with a cap");

    // ⌘Enter saves from anywhere in the editor; the page says Saved and the new face is on Team, in the chat and in Settings
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(ed).toHaveCount(0);
    await expect(page.getByTestId("team-look-saved")).toHaveText("Saved");
    await expect(ground(nam)).toHaveAttribute("fill", "#D3EEDD");
    await expect(page.getByTestId("team-more-nam")).toBeFocused();
    await page.getByTestId("team-nam").click();
    // a tile opens the member's own page; Message there opens the chat (item 237l)
    await page.getByTestId("member-message").click();
    await expect(ground(page.getByTestId("who").locator(".ui-av"))).toHaveAttribute("fill", "#D3EEDD");
    await settingsFromMenu(page);
    await expect(ground(page.getByTestId("settings-nav-bot-nam").locator(".ui-av"))).toHaveAttribute("fill", "#D3EEDD");

    // kept on this computer: a reload draws it again
    await page.reload();
    await page.getByTestId("menu-team").click();
    await expect(ground(face(page, "team-nam", "nam"))).toHaveAttribute("fill", "#D3EEDD");

    // Cancel with changes asks, and Discard leaves the face as it was
    await page.getByTestId("team-more-nam").click();
    await page.getByTestId("team-menu-look-nam").click();
    await page.getByTestId("look-colour-rose").click();
    await page.getByTestId("look-cancel").click();
    await page.getByTestId("look-discard").click();
    await expect(page.getByTestId("look-editor")).toHaveCount(0);
    await expect(ground(face(page, "team-nam", "nam"))).toHaveAttribute("fill", "#D3EEDD");
  });

  test("a member's Settings page opens the editor too, renames the member there, and says Saved", async ({ page }) => {
    await page.goto("/");
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-bot-pim").click();
    await page.getByTestId("look-edit").click();
    await expect(page.getByTestId("look-editor")).toBeVisible();
    await page.getByTestId("look-colour-aqua").click();
    await page.getByTestId("look-name").fill("Pim Posts");
    await expect(page.getByTestId("look-preview")).toHaveAttribute("aria-label", "Pim Posts, aqua, with a beret");
    await page.getByTestId("look-save").click();
    await expect(page.getByTestId("look-editor")).toHaveCount(0);
    await expect(page.getByTestId("look-saved")).toHaveText("Saved");
    await expect(page.getByTestId("bot-name")).toHaveText("Pim Posts");
    await expect(ground(page.getByTestId("avatar-edit").locator(".ui-av"))).toHaveAttribute("fill", "#DCEFF3");
    await expect(page.getByTestId("look-edit")).toBeFocused();
    // Manut's page offers no Edit look
    await page.getByTestId("settings-nav-bot-buddy").click();
    await expect(page.getByTestId("look-edit")).toHaveCount(0);
  });

  test("an Escape that ends an input method's word in the name leaves the editor as it is; the next Escape asks", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("menu-team").click();
    await page.getByTestId("team-more-nam").click();
    await page.getByTestId("team-menu-look-nam").click();
    const name = page.getByTestId("look-name");
    await name.fill("Nam ไ");
    // the keydown an input method sends for the Escape that drops the word it is composing (a Thai, Japanese or Chinese
    // word): marked composing, it is the input method's, so no question and no closing
    await name.evaluate((e) => e.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", isComposing: true, bubbles: true, cancelable: true })));
    await expect(page.getByTestId("look-editor")).toBeVisible();
    await expect(page.getByTestId("look-unsaved")).toHaveCount(0);
    await expect(name).toHaveValue("Nam ไ");
    // a plain Escape is the person's: with a changed name, it asks once
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("look-unsaved")).toBeVisible();
    await page.getByTestId("look-discard").click();
    await expect(page.getByTestId("look-editor")).toHaveCount(0);
  });

  for (const theme of ["light", "dark"] as const)
    test(`pictures: every state at 18, 34 and 56, still and mid-move, and the look editor (${theme})`, async ({ page }) => {
      test.skip(!SHOTS, "FACES_SHOTS not set");
      mkdirSync(SHOTS!, { recursive: true });
      await page.addInitScript((th) => localStorage.setItem("manut.theme", th), theme);
      await page.goto("/");
      await page.getByTestId("menu-team").click();
      await expect(page.getByTestId("page-team")).toBeVisible();
      await page.setViewportSize({ width: 1180, height: 820 });
      // Every state, each at the three sizes, for Manut, two members and a person, drawn by the package itself into the app's
      // page, so the app's own stylesheets and theme draw them; the dot is set as Avatar sets it below 24px.
      await page.evaluate(
        async ({ src }) => {
          const m = (await import(/* @vite-ignore */ `/@fs${src}`)) as typeof import("../../../packages/faces/src/index");
          const strip = document.createElement("div");
          strip.id = "face-strip";
          strip.style.cssText =
            "position:fixed;inset:0;z-index:9999;overflow:auto;background:var(--bg);color:var(--muted);font:12px var(--font);padding:20px;display:grid;grid-template-columns:max-content;gap:6px;align-content:start";
          const who: [string, import("../../../packages/faces/src/index").FaceLook][] = [
            ["manut", m.MANUT_LOOK],
            ["mali", m.FAMILY.mali!],
            ["kit", m.FAMILY.kit!],
            ["person", m.OWNER_LOOK],
          ];
          // one row a state, its name first, so each state's twelve faces sit side by side
          for (const st of m.FACE_STATES) {
            const cell = document.createElement("div");
            cell.style.cssText = "display:flex;align-items:center;gap:14px;padding:8px 4px";
            const word = document.createElement("span");
            word.style.cssText = "width:48px";
            word.textContent = st;
            cell.appendChild(word);
            for (const [name, look] of who)
              for (const size of [18, 34, 56]) {
                const box = document.createElement("span");
                box.className = `ui-av${look.round ? " round" : ""}${size < 24 && ["ask", "done", "work"].includes(st) ? " dot" : ""}`;
                box.dataset.s = st;
                box.style.cssText = `width:${size}px;height:${size}px`;
                box.innerHTML = m.face(look, st, size, { id: `${st}-${size}-${name}` });
                cell.appendChild(box);
              }
            strip.appendChild(cell);
          }
          document.body.appendChild(strip);
        },
        { src: FACES_SRC },
      );
      const strip = page.locator("#face-strip");
      // still: as reduced motion and Faces move off draw them
      const still = await page.addStyleTag({ content: "#face-strip *{animation:none!important}" });
      await strip.screenshot({ path: join(SHOTS!, `faces-still-${theme}.png`) });
      await still.evaluate((e) => e.remove());
      // mid-move: every move stopped a quarter of a second in, where done's hands are up and join's wave is at its height
      await page.addStyleTag({ content: "#face-strip *{animation-delay:-.25s!important;animation-play-state:paused!important}" });
      await strip.screenshot({ path: join(SHOTS!, `faces-moving-${theme}.png`) });
      await strip.evaluate((e) => e.remove());

      // the look editor, on Nam, with a colour and a thing chosen
      await page.getByTestId("team-more-nam").click();
      await page.getByTestId("team-menu-look-nam").click();
      await page.getByTestId("look-colour-lilac").click();
      await page.getByTestId("look-thing-glasses").click();
      await page.mouse.move(1, 1);
      await page.waitForTimeout(400);
      await page.getByTestId("look-editor").screenshot({ path: join(SHOTS!, `look-editor-${theme}.png`) });
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("look-unsaved")).toBeVisible();
      await page.getByTestId("look-editor").screenshot({ path: join(SHOTS!, `look-editor-unsaved-${theme}.png`) });
    });
});

test.describe("on the mock bridge, with Kami at work", () => {
  test.beforeEach(async () => {
    await mock("mock.reset");
    await mock("mock.manual", { bot: "kami" });
  });
  // A worker's bridge outlives this file, so the turn left running here would be the next file's Kami.
  test.afterAll(async () => {
    await mock("mock.reset");
  });

  test("only work moves, a 1 s bob for as long as the work lasts; Faces move off or reduced motion stands it still", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("menu-team").click();
    await page.getByTestId("team-kami").click();
    // a tile opens the member's own page; Message there opens the chat (item 237l)
    await page.getByTestId("member-message").click();
    await chatOpen(page);
    await page.getByTestId("composer").fill("Refactor the gateway retry code");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("stop")).toBeVisible();
    await page.getByTestId("menu-team").click();
    const kami = face(page, "team-kami", "kami");
    await expect(kami.locator("svg.mf")).toHaveAttribute("data-s", "work");
    await expect(page.getByTestId("team-row-kami").locator(".k-tag")).toHaveText("Working");
    // the one face move on the page is the work bob, looping while the work lasts, on Kami's tile and on Kami's row in the side menu
    // (item 381a); the faces at rest stand still
    const bob = { name: "mf-type", iterations: Infinity, ms: 1000 };
    await expect(face(page, "menu-member-kami", "kami").locator("svg.mf")).toHaveAttribute("data-s", "work");
    await expect.poll(() => moves(page)).toEqual([bob, bob]);

    // Faces move off (Settings › Appearance): the face stands on its still drawing, the laptop still there. Settings is one window over
    // the app (item 326), so the menu is reached again by closing it, as a person does, and the switch says Saved by its own row.
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-appearance").click();
    const sw = page.getByTestId("faces-move");
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await expect(sw.locator("xpath=ancestor::div[contains(@class,'st-row')][1]").getByTestId("row-save")).toHaveText("Saved");
    await expect(page.locator("html")).toHaveAttribute("data-faces", "still");
    await leaveSettings(page);
    await page.getByTestId("menu-team").click();
    await expect(kami.locator("svg.mf")).toHaveAttribute("data-s", "work");
    await expect.poll(() => moves(page)).toEqual([]);

    // back on, it moves again
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-appearance").click();
    await page.getByTestId("faces-move").click();
    await leaveSettings(page);
    await page.getByTestId("menu-team").click();
    await expect.poll(() => moves(page)).toEqual([bob, bob]);

    // the system's reduced motion, turned on while the app is open, stands it still at once, and the switch says why it is off
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => moves(page)).toEqual([]);
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-appearance").click();
    await expect(page.getByTestId("faces-move")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("faces-move")).toBeDisabled();
    await expect(page.getByTestId("faces-hint")).toHaveText("Off while your computer is set to reduce motion");

    // the person's own choice is kept: turned off with no reduced motion, it is off again after a reload
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(page.getByTestId("faces-move")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("faces-move").click();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-faces", "still");
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-appearance").click();
    await expect(page.getByTestId("faces-move")).toHaveAttribute("aria-checked", "false");
  });
});

test.describe("on the mock bridge, in a shop of their own and one they help at", () => {
  const OWNED = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
  const HELPED = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" };
  test.beforeEach(async () => {
    await mock("mock.reset");
    await mock("mock.shops", { shops: [OWNED, HELPED], current: OWNED.id });
  });
  // A worker's bridge outlives this file. A spec that starts with no shops (quiet-sweep, whose person owns Northlight Studio) would
  // find the person a helper at it, as the tests here leave them, and its Team page would not show Pause everyone.
  test.afterAll(async () => {
    await mock("mock.reset");
  });

  test("a shop where they become a helper while the editor holds changes still asks before the changes go", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("menu-team").click();
    await page.getByTestId("team-more-kami").click();
    await page.getByTestId("team-menu-look-kami").click();
    const ed = page.getByTestId("look-editor");
    await expect(ed).toBeVisible();
    // Kami wears mint, the third free colour on this team, so rose is a change
    await page.getByTestId("look-colour-rose").click();
    await expect(page.getByTestId("look-preview")).toHaveAttribute("aria-label", "Kami, rose");
    // the shop is read again, and the person is now a helper there: the same shop, so the page stays (a switch to another
    // shop opens its chat instead), nothing can be chosen and Save waits, but the change they made is still theirs to keep
    // or let go
    await mock("mock.shops", { shops: [{ ...OWNED, role: "helper" }, HELPED], current: OWNED.id });
    await mock("mock.emit", { events: [{ event: "shops.update", bot: "kami" }] });
    await expect(page.getByTestId("look-why-helper")).toHaveText("Helpers can't edit looks.");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("look-unsaved")).toBeVisible();
    // the question's Save waits as the editor's does, and says why
    await expect(page.getByTestId("look-unsaved-save")).toBeDisabled();
    await expect(page.getByTestId("look-unsaved-save")).toHaveAccessibleDescription("Helpers can't edit looks.");
    // Keep editing gives the focus back to Close, the one thing to press here
    await page.getByTestId("look-keep").click();
    await expect(page.getByTestId("look-unsaved")).toHaveCount(0);
    await expect(page.getByTestId("look-close")).toBeFocused();
    // Close asks too, and Discard lets the change go
    await page.getByTestId("look-close").click();
    await expect(page.getByTestId("look-unsaved")).toBeVisible();
    await page.getByTestId("look-discard").click();
    await expect(ed).toHaveCount(0);
  });

  test("made a helper while the editor asks, from a member's Settings page: the focus stays on Keep editing, and goes back to Edit look only as the editor goes", async ({ page }) => {
    await page.goto("/");
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-bot-kami").click();
    await page.getByTestId("look-edit").click();
    await expect(page.getByTestId("look-editor")).toBeVisible();
    await page.getByTestId("look-colour-rose").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("look-keep")).toBeFocused();
    // Edit look, which opened the editor, is still on the page behind it: the change of role must not hand the focus to it
    await mock("mock.shops", { shops: [{ ...OWNED, role: "helper" }, HELPED], current: OWNED.id });
    await mock("mock.emit", { events: [{ event: "shops.update", bot: "kami" }] });
    await expect(page.getByTestId("look-why-helper")).toBeVisible();
    await expect(page.getByTestId("look-keep")).toBeFocused();
    // so a stray Enter keeps the change, and the focus goes to Close, the one thing left to press
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("look-unsaved")).toHaveCount(0);
    await expect(page.getByTestId("look-close")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("look-unsaved")).toBeVisible();
    await page.getByTestId("look-discard").click();
    await expect(page.getByTestId("look-editor")).toHaveCount(0);
    await expect(page.getByTestId("look-edit")).toBeFocused();
  });
});
