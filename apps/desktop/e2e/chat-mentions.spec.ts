// The `@` list in a chat with a box (item 324; the flow's "Mention a teammate"): a face and what each member is doing; a paused member
// greyed with Paused, whose pick offers Resume everyone first (or Mention anyway), by the keys and by the mouse. Manut's chat on the
// in-process runtime, whose lead keeps answering while Pause everyone holds the rest (src/runtime/mock/host.ts).
// CHAT_MENTION_SHOTS=<dir> keeps a picture of the list and the offer.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openChat } from "./start";

const SHOTS = process.env.CHAT_MENTION_SHOTS;
// CHAT_MENTION_THEME=dark takes the same pictures in dark
const THEME = process.env.CHAT_MENTION_THEME === "dark" ? "dark" : "light";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ colorScheme: THEME });
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
  await page.goto("/");
  await openChat(page, "buddy", "Manut");
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // the list arrives with a short rise: the picture is of it at rest
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SHOTS, `${name}-${THEME}.png`) });
}

/** Pause everyone from the Team page, as a person does, and back to Manut's chat. */
async function pauseTeam(page: Page) {
  await page.getByTestId("menu-team").click();
  await page.getByTestId("pause-open").click();
  await page.getByTestId("pause-confirm").click();
  await expect(page.getByTestId("pause-resume")).toBeVisible();
  await openChat(page, "buddy", "Manut");
}

const composer = (page: Page) => page.getByTestId("composer");

test("the list shows a face and what each member is doing, and Enter still puts the name in", async ({ page }) => {
  await composer(page).fill("ask @");
  const rows = page.getByTestId("mention-option");
  await expect(rows).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    const row = rows.nth(i);
    // a face, drawn by the same Avatar as everywhere, and a word for the state
    await expect(row.locator(".mn-face")).toBeVisible();
    await expect(row.getByTestId("mention-state")).not.toHaveText("");
    await expect(row).not.toHaveClass(/\bpaused\b/);
  }
  // the first match is highlighted, and the keys move it
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  await composer(page).press("ArrowDown");
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
  await shot(page, "list");
  await composer(page).press("ArrowUp");
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("ask @nam ");
  await expect(page.getByTestId("mention-picker")).toHaveCount(0);
});

test("a paused member is greyed with Paused, and picking them offers Resume everyone first", async ({ page }) => {
  await pauseTeam(page);
  await composer(page).fill("ask @");
  const rows = page.getByTestId("mention-option");
  await expect(rows).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    await expect(rows.nth(i)).toHaveClass(/\bpaused\b/);
    await expect(rows.nth(i).getByTestId("mention-state")).toHaveText("Paused");
  }
  await shot(page, "paused");
  // Enter on one does not put the name in: the offer takes the list's place, naming who is paused
  await composer(page).press("Enter");
  const offer = page.getByTestId("mention-offer");
  await expect(offer).toBeVisible();
  await expect(offer).toContainText("is paused");
  await expect(composer(page)).toHaveValue("ask @");
  await expect(page.getByTestId("mention-resume")).toHaveText("Resume everyone");
  await expect(page.getByTestId("mention-anyway")).toHaveText("Mention anyway");
  await shot(page, "offer");
  // Esc goes back to the list; the box keeps the focus and its words throughout
  await composer(page).press("Escape");
  await expect(page.getByTestId("mention-picker")).toBeVisible();
  await expect(composer(page)).toHaveValue("ask @");
  await expect(composer(page)).toBeFocused();
});

test("Mention anyway puts the name in, by the arrows and Enter or by a click, and the team stays paused", async ({ page }) => {
  await pauseTeam(page);
  await composer(page).fill("ask @");
  await composer(page).press("Enter");
  await expect(page.getByTestId("mention-offer")).toBeVisible();
  // the arrows move the choice to Mention anyway, which Enter then takes
  await composer(page).press("ArrowDown");
  await expect(page.getByTestId("mention-anyway")).toHaveClass(/\bon\b/);
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("ask @nam ");
  await expect(page.getByTestId("mention-offer")).toHaveCount(0);
  // by a click as well
  await composer(page).fill("and @");
  await composer(page).press("Enter");
  await page.getByTestId("mention-anyway").click();
  await expect(composer(page)).toHaveValue("and @nam ");
  // nothing resumed: the list still greys them
  await composer(page).fill("then @");
  await expect(page.getByTestId("mention-option").first()).toHaveClass(/\bpaused\b/);
});

test("Resume everyone brings the team back and then puts the name in", async ({ page }) => {
  await pauseTeam(page);
  await composer(page).fill("ask @");
  await composer(page).press("Enter");
  await page.getByTestId("mention-resume").click();
  await expect(composer(page)).toHaveValue("ask @nam ");
  await expect(page.getByTestId("mention-offer")).toHaveCount(0);
  // the members are no longer paused, in the list and on the Team page
  await composer(page).fill("then @");
  await expect(page.getByTestId("mention-option")).toHaveCount(4);
  await expect(page.getByTestId("mention-option").locator("xpath=self::*[contains(@class,'paused')]")).toHaveCount(0);
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("pause-open")).toBeVisible();
});

test("Add a member takes the lone @ out for good: it is not back when the person returns from My team", async ({ page }) => {
  // a team of one, so the list has nobody to offer and its one row says where to add a member
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { getState(): { bots: { name: string }[] }; dispatch(a: unknown): void };
    };
    const store = mod.getStore();
    store.dispatch({ type: "bots", bots: store.getState().bots.filter((b) => b.name === "buddy") });
  });
  await composer(page).fill("Hello @");
  await expect(page.getByTestId("mention-option")).toHaveCount(0);
  await expect(page.getByTestId("mention-add")).toBeVisible();
  await page.getByTestId("mention-add").click();
  // My team opens and the box goes with the chat; its words were written as the draft before it did, without the @
  await expect(page.getByTestId("composer")).toHaveCount(0);
  await openChat(page, "buddy", "Manut");
  await expect(composer(page)).toHaveValue("Hello ");
  await expect(page.getByTestId("mention-add")).toHaveCount(0);
});

test("on a team of one, a name typed after @ is the person's words: no Add a member row, and Enter sends them", async ({ page }) => {
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { getState(): { bots: { name: string }[] }; dispatch(a: unknown): void };
    };
    const store = mod.getStore();
    store.dispatch({ type: "bots", bots: store.getState().bots.filter((b) => b.name === "buddy") });
  });
  // a lone @ still offers the row
  await composer(page).fill("Send this to @");
  await expect(page.getByTestId("mention-add")).toBeVisible();
  // a name after it is not a member the box knows, and the row goes
  await composer(page).fill("Send this to @alice");
  await expect(page.getByTestId("mention-add")).toHaveCount(0);
  // nor with the caret just after the @, inside the name
  await composer(page).evaluate((el: HTMLTextAreaElement) => {
    const at = el.value.indexOf("@") + 1;
    el.setSelectionRange(at, at);
    el.dispatchEvent(new Event("select", { bubbles: true }));
  });
  await composer(page).press("ArrowRight");
  await composer(page).press("ArrowLeft");
  await expect(page.getByTestId("mention-add")).toHaveCount(0);
  await composer(page).press("End");
  await composer(page).press("Enter");
  await expect(page.getByTestId("bubble-user").last()).toContainText("Send this to @alice");
  await expect(composer(page)).toHaveValue("");
});

test("typing on drops the offer, and the box keeps what was typed", async ({ page }) => {
  await pauseTeam(page);
  await composer(page).fill("ask @");
  await composer(page).press("Enter");
  await expect(page.getByTestId("mention-offer")).toBeVisible();
  await composer(page).press("x");
  await expect(page.getByTestId("mention-offer")).toHaveCount(0);
  await expect(composer(page)).toHaveValue("ask @x");
});
