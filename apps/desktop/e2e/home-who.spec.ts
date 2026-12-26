// Who gets what is typed on Home (item 382b): the chip in the box's bar and its menu, in the browser of the specs. The walks both engines take are
// home-who.ts's.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openHome, PRACTICE } from "./home-news";
import { chip, menu, notTaken, outOfPlace, row, whoByMouse, wordsThenWho } from "./home-who";
import { chatOpen, homeAsk, homeOpen, pickWho } from "./start";

const SHOTS = process.env.HOME_WHO_SHOTS || "";

test.describe("Practice's team", () => {
  test.use({ storageState: PRACTICE });

  test("words typed first go to the one picked after, from the keyboard alone", async ({ page }) => {
    await openHome(page);
    // the bar comes after the words: the +, then who gets it
    await homeAsk(page).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(chip(page)).toBeFocused();
    await wordsThenWho(page);
  });

  test("and with the mouse", async ({ page }) => {
    await openHome(page);
    await whoByMouse(page);
  });

  test("words that were not taken are said to be so on Home, and are found where Open leads", async ({ page }) => {
    await openHome(page);
    await notTaken(page);
  });

  test("nothing of the bar stands over anything else, and the menu stays in the smallest window, in every language", async ({ page }) => {
    // the smallest window the app has (tauri.conf.json), and a character whose name is as long as one may be
    await page.setViewportSize({ width: 900, height: 600 });
    await openHome(page);
    const name = await page.evaluate(async () => {
      const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { getState(): { shops: { current: string } } } };
      const chars = (await import(/* @vite-ignore */ "/src/runtime/characters.ts" as string)) as {
        draftFromPreset(p: string): object;
        saveCharacter(shop: string, d: object): Promise<{ ok: boolean; character?: { name: string } }>;
      };
      let made: string | undefined;
      for (let n = 80; n > 0 && !made; n -= 1) {
        const r = await chars.saveCharacter(getStore().getState().shops.current, { ...chars.draftFromPreset("sales_closer"), name: "W".repeat(n) });
        made = r.ok ? r.character?.name : undefined;
      }
      return made!;
    });
    for (const lang of ["en", "th", "ja", "ko", "zh"]) {
      await page.evaluate(async (l) => ((await import(/* @vite-ignore */ "/src/i18n/index.ts" as string)) as { setLang(l: string): void }).setLang(l), lang);
      await chip(page).click();
      await expect(menu(page)).toBeVisible();
      await menu(page).evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
      expect(await outOfPlace(page), lang).toEqual([]);
      await row(page, lang === "en" || lang === "ja" || lang === "zh" ? name : "Nam").click();
      await expect(chip(page)).toContainText(lang === "ko" || lang === "th" ? "Nam" : name);
      expect(await outOfPlace(page), lang).toEqual([]);
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: join(SHOTS, `home-who-${lang}.png`), animations: "disabled" });
      }
    }
  });

  test("someone who cannot be asked now is greyed, with the reason still easy to read, and a press leaves the box as it was", async ({ page }) => {
    await openHome(page);
    await page.evaluate(async () => {
      const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { getState(): { bots: { name: string }[] }; dispatch(a: unknown): void };
      };
      const st = getStore();
      st.dispatch({ type: "bots", bots: st.getState().bots.map((b) => (b.name === "nam" ? { ...b, paused: true } : b)) });
    });
    await chip(page).click();
    await expect(row(page, "Nam")).toHaveAccessibleDescription("Paused");
    const faint = (sel: string) =>
      row(page, "Nam").evaluate((el, s) => {
        let o = 1;
        for (let e: Element | null = el.querySelector(s); e && e !== el.parentElement; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
        return o;
      }, sel);
    expect(await faint(".k-mi-line")).toBe(1);
    expect(await faint(".k-mi-two > :first-child")).toBeLessThan(0.5);
    await row(page, "Nam").click({ force: true });
    await expect(chip(page)).toHaveText("To Manut");
  });
});

test("a gateway of the person's own has its own team to pick from, each in a new chat, and no Kit where it has none", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  await page.getByTestId("menu-new").click();
  await homeOpen(page);
  await chip(page).click();
  await expect(row(page, "Friren")).toBeVisible();
  await expect(row(page, "Kit")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await homeAsk(page).fill("Find three papers on batching");
  await pickWho(page, "Friren");
  await homeAsk(page).press("Enter");
  await expect(page.getByTestId("thread-chat")).toBeVisible();
  await expect(page.getByTestId("bubble-user").first()).toContainText("Find three papers on batching");
});
