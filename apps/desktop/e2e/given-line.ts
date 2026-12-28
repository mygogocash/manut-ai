// The line where a request in a chat was given to a member of the team (item 383c3a), as given-line.spec.ts walks it in Chromium and
// given-line-webkit.spec.ts in WebKit, the engine of the macOS window. What is checked here needs a browser that lays text out, hides by CSS
// and moves the focus, and the app around the chat: where the lines end in each language, the canvas and the way back from it, the member's
// page and the way back from that, and a Stop that goes out once the person has left the chat. What the line says of each stage, and when it
// reads again, is src/chat/given/'s own tests'.
//
// No runtime in the browser gives a request out, so the line is put in the chat through the store, as a conversation read back has it. The job is
// one of Practice's own, which goes on until it is stopped.
import { expect, type Page } from "@playwright/test";
import { inLanguage, LANGS, type Lang } from "./home-news";
import { homeOpen, startDone } from "./start";

/** Practice's own job of Nam's that is under way. */
const JOB = "weekend-replies";

type Store = {
  getStore(): {
    dispatch(a: unknown): void;
    getState(): { shops: { current: string | null }; bots: { name: string; display_name: string }[] };
    actions: { newThread(bot: string): Promise<string | null> };
  };
};
declare global {
  interface Window {
    __given?: { store: Store };
  }
}

/** Opens a chat of its own with Manut, in which a request was given to Nam, and gives the chat's id. */
export async function openGiven(page: Page): Promise<string> {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
  await page.goto("/");
  await homeOpen(page);
  await startDone(page);
  const thread = await page.evaluate(async (job) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as Store;
    window.__given = { store };
    const s = store.getStore();
    const id = (await s.actions.newThread("buddy"))!;
    const ts = Date.now() / 1000;
    s.dispatch({
      type: "chat.opened",
      bot: `fold:buddy:${id}`,
      now: Date.now(),
      res: {
        session_id: id,
        running: false,
        model: "",
        provider: "",
        reasoning: "",
        messages: [
          { id: "asked", role: "user", text: "Reply to the customer who waits", ts },
          { id: "given", role: "assistant", text: "", ts: ts + 1, job: { id: job, draft: false }, given: { kind: "reply", member: "nam" } },
        ],
      },
    });
    return id;
  }, JOB);
  await expect(page.getByTestId("thread-chat")).toHaveAttribute("data-thread", thread);
  await expect(says(page)).toHaveText("Nam is working on it");
  return thread;
}

const says = (page: Page) => page.getByTestId("given-says");
const way = (page: Page) => page.getByTestId("given-way");
const stop = (page: Page) => page.getByTestId("given-stop");

async function conn(page: Page, status: "open" | "closed"): Promise<void> {
  await page.evaluate((s) => window.__given!.store.getStore().dispatch({ type: "conn", status: s }), status);
}

/** Watch opens the job beside the chat, where Stop and the steps are, so the line's own buttons go; closing it brings them back, with the
 *  keyboard on the one that was pressed. */
export async function watchAndBack(page: Page): Promise<void> {
  await expect(way(page)).toHaveAccessibleName("Watch Nam is working on it");
  await way(page).focus();
  await page.keyboard.press("Enter");
  const canvas = page.getByTestId("canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await expect(way(page)).toBeHidden();
  await expect(stop(page)).toBeHidden();
  await expect(says(page)).toBeVisible();
  await page.getByTestId("canvas-close").focus();
  await page.keyboard.press("Enter");
  await expect(canvas).toHaveCount(0);
  await expect(way(page)).toBeVisible();
  await expect(stop(page)).toBeVisible();
  await expect(way(page)).toBeFocused();
}

/** The name opens the member's page, and its way back comes to this chat and this line, though the chat is no member's main one. */
export async function memberAndBack(page: Page, thread: string): Promise<void> {
  await page.getByTestId("given-who").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "nam");
  await expect(page.getByTestId("member-back")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("thread-chat")).toHaveAttribute("data-thread", thread);
  await expect(page.getByTestId("given-line")).toBeInViewport();
  await expect(page.getByTestId("given-who")).toBeFocused();
}

/** A Stop pressed with no connection is kept, and goes out once that is back, wherever in the app the person is by then. */
export async function stopFromAfar(page: Page, thread: string): Promise<void> {
  await conn(page, "closed");
  await stop(page).click();
  await expect(page.getByTestId("given-stop-note")).toContainText("Stop is kept and will be sent the moment you're back.");
  await page.getByTestId("menu-new").click();
  await homeOpen(page);
  await conn(page, "open");
  const stage = () =>
    page.evaluate(async (job) => {
      const { actions } = window.__given!.store.getStore() as unknown as { actions: { missionJobs(): Promise<{ jobs: { id: string; stage: string }[] }> } };
      return (await actions.missionJobs()).jobs.find((j) => j.id === job)?.stage;
    }, JOB);
  await expect.poll(stage).toBe("cancelled");
  await page.evaluate((id) => (window.__given!.store.getStore() as unknown as { actions: { openThread(b: string, t: string): Promise<unknown> } }).actions.openThread("buddy", id), thread);
  await expect(says(page)).toHaveText("Stopped");
  await expect(stop(page)).toHaveCount(0);
}

/** Goes over every width from a narrow column to the widest, in every language and with a Stop that is kept, and gives what no reader would
 *  want: a face parted from its name, something wider than the column, words under a button or squeezed by one, or a sentence out of line with
 *  the face beside it. */
export async function badLines(page: Page): Promise<string[]> {
  const wrong: string[] = [];
  const said = new Set<string>();
  // the longest first word a member may be given stays with the face
  await page.evaluate(() => {
    const s = window.__given!.store.getStore();
    s.dispatch({ type: "bots", bots: s.getState().bots.map((b) => (b.name === "nam" ? { ...b, display_name: "Wilhelmina-Alexandra Na Ayutthaya" } : b)) });
  });
  for (const kept of [false, true]) {
    if (kept) {
      await inLanguage(page, "en");
      await conn(page, "closed");
      await stop(page).click();
      await expect(page.getByTestId("given-unqueue")).toBeVisible();
      await expect(says(page)).toHaveText("Can't see what Wilhelmina-Alexandra Na Ayutthaya is doing right now");
    }
    for (const lang of Object.keys(LANGS) as Lang[]) {
      await inLanguage(page, lang);
      said.add(`${await page.getByTestId("given-to").textContent()} ${await says(page).textContent()}`);
      const here = await page.evaluate(() => {
        const line = document.querySelector<HTMLElement>(".gv")!;
        const bad = new Set<string>();
        const box = (el: Element) => el.getBoundingClientRect();
        for (let width = 280; width <= 760; width += 4) {
          line.style.width = `${width}px`;
          for (const held of line.querySelectorAll(".gv-named")) if (held.getClientRects().length > 1) bad.add(`a face is parted from ${held.textContent}`);
          for (const el of line.querySelectorAll("*")) if (box(el).width > 0 && box(el).right > box(line).right + 0.5) bad.add(`${el.className || el.tagName} stands out at ${width}`);
          const words = box(line.querySelector(".gv-words")!);
          const buttons = line.querySelector<HTMLElement>(".gv-acts")!;
          const acts = box(buttons);
          if (acts.top < words.bottom - 0.5 && acts.left < words.right) bad.add(`the buttons lie over the words at ${width}`);
          // the buttons take a line of their own before they take the sentence's
          buttons.style.display = "none";
          const alone = box(line.querySelector(".gv-words")!).height;
          buttons.style.display = "";
          if (words.height > alone + 0.5) bad.add(`the buttons squeeze the sentence at ${width}`);
          // the first line of the sentence, wherever it ends, beside the middle of the face
          const text = document.createRange();
          text.selectNodeContents(line.querySelector(".gv-says")!);
          const first = text.getClientRects()[0];
          const face = box(line.querySelector(".gv-now > .ui-av")!);
          if (acts.top < words.bottom && Math.abs((first.top + first.bottom) / 2 - (face.top + face.bottom) / 2) > 2 && words.height < face.height) bad.add(`the sentence is out of line with the face at ${width}`);
        }
        line.style.width = "";
        return [...bad];
      });
      wrong.push(...here.map((what) => `${lang}${kept ? ", kept" : ""}: ${what}`));
    }
  }
  await inLanguage(page, "en");
  // each language was read, at work and once nobody could see the work, and not one of them ten times
  expect(said.size).toBe(Object.keys(LANGS).length * 2);
  return wrong;
}
