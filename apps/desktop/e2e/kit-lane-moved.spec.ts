// "The main branch moved" on a lane's own row (src/code/MainMoved.tsx, Lanes.tsx; the design canvas's StatesCodeDev board): each
// lane records the branch it was made from (`lane.base`), which the shell's `session_main_moved` takes as `base`, so the row of each
// lane whose own base moved has the mark (item 353: a one-line row, whose menu has Let Kit merge), and the full note, with Let Kit merge
// and Show me both, is in the open lane, once (src/code/LaneMovedBox.tsx). There is no shell
// in a browser, so the mock host answers what git would say for the canvas's project (src/code/mockMoved.ts), read in the lane's
// own folder (a worktree of the project, on the lane's branch: `__manutBranches`) against the base the page names. The lane runs as a
// chat, as the canvas's Code board draws it, so the spec starts it through the sessions store, as kit-lanes.spec.ts does.
// kit-preview-moved.spec.ts keeps the project's own note, for a folder no lane's row covers.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";

type Call = { op: string; id?: number; cwd?: string; base?: string; show?: string[]; input?: { kind: string; text?: string } };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));

/** A Claude Code session in the project, running as a chat, started with `first`. */
async function startIn(page: Page, first: string): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [ROOT, first],
  );
}
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
const lane = (page: Page, id: string) => page.getByTestId(`lane-${id}`);

/** The lane's full note: the list's row has only a mark, so the lane is opened, where its box is drawn once. */
async function openBox(page: Page, id: string) {
  await lane(page, id).getByTestId("lane-open").click();
  return page.getByTestId("lane-moved-box").getByTestId("kit-moved");
}

/** The branch the folder is on before a lane is made from it: the lane's base. */
async function startFrom(page: Page, base: string) {
  await page.addInitScript(([root, b]) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: b };
    (window as any).__manutMockTaken = [];
  }, [ROOT, base]);
  await page.goto("/");
}

test("main changed while Kit worked: the note is on the lane's own row, read in its own folder for the branch it was made from, and not under the dial", async ({ page }) => {
  await startFrom(page, "main");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  // the list's row has the mark, and no box: the project's own note stands down while a row covers the folder's branch
  await expect(lane(page, id).getByTestId("lane-moved")).toHaveAttribute("aria-label", "main changed while Kit worked");
  await expect(page.getByTestId("kit-moved")).toHaveCount(0);
  const note = await openBox(page, id);
  await expect(note.getByTestId("kit-moved-line")).toHaveText("main changed while Kit worked. 1 file needs both changes.");
  await expect(note.getByTestId("kit-moved-files")).toHaveText("src/checkout.tsx");
  await expect(note.getByTestId("kit-moved-merge")).toHaveText("Let Kit merge");
  await expect(note.getByTestId("kit-moved-show")).toHaveText("Show me both");
  // one note on the page, in the open lane, and none under the dial
  await expect(page.getByTestId("kit-moved")).toHaveCount(1);
  // read for the lane's own base, which the lane recorded when it was made, in the lane's own folder
  await expect.poll(async () => (await calls(page)).some((c) => c.op === "main.moved" && c.base === "main")).toBe(true);
  expect((await calls(page)).filter((c) => c.op === "main.moved").every((c) => c.base === "main" && c.cwd === "/home/you/.manut/lanes/northlight-portal/add-promptpay-qr-checkout")).toBe(true);
});

test("a lane made from another branch is read for that branch, and says so", async ({ page }) => {
  await startFrom(page, "develop");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await expect(lane(page, id).getByTestId("lane-moved")).toHaveAttribute("aria-label", "develop changed while Kit worked");
  const note = await openBox(page, id);
  await expect(note.getByTestId("kit-moved-line")).toHaveText("develop changed while Kit worked. 1 file needs both changes.");
  await note.getByTestId("kit-moved-show").click();
  await expect(note.getByTestId("kit-moved-theirs")).toContainText("What develop changed");
  await expect.poll(async () => (await calls(page)).some((c) => c.op === "main.moved" && c.base === "develop")).toBe(true);
});

test("Show me both works from the open lane's box: the two sides of the file, read for the lane's base, shut again by the same button", async ({ page }) => {
  await startFrom(page, "main");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  const note = await openBox(page, id);
  // nothing is read until it is asked for
  expect((await calls(page)).filter((c) => c.op === "main.moved").every((c) => (c.show ?? []).length === 0)).toBe(true);
  await note.getByTestId("kit-moved-show").click();
  await expect(note.getByTestId("kit-moved-show")).toHaveText("Hide both");
  await expect(note.getByTestId("kit-moved-pair")).toHaveCount(1);
  await expect(note.getByTestId("kit-moved-theirs")).toContainText("const total = invoice.items.reduce(sum, 0) + vat(invoice);");
  await expect(note.getByTestId("kit-moved-ours")).toContainText("const qr = promptPayQR(PAYEE_ID, total);");
  expect((await calls(page)).some((c) => c.op === "main.moved" && c.base === "main" && (c.show ?? []).includes("src/checkout.tsx"))).toBe(true);
  await note.getByTestId("kit-moved-show").click();
  await expect(note.getByTestId("kit-moved-both")).toHaveCount(0);
  await expect(note.getByTestId("kit-moved-show")).toHaveText("Show me both");
});

test("Let Kit merge goes to the lane of the row it was pressed on, not to the project's newest lane", async ({ page }) => {
  await startFrom(page, "main");
  // two lanes at once, each in its own folder on its own branch, both made from main: each row reads its own folder
  const a = await startIn(page, "Thai date format");
  await send(page, a, "/kit slow");
  const b = await startIn(page, "Fix invoice sync with Xero");
  await openCode(page);
  await expect(lane(page, a).getByTestId("lane-branch")).toHaveText("kit/thai-date-format");
  await expect(lane(page, b).getByTestId("lane-branch")).toHaveText("kit/fix-invoice-sync-xero");
  await expect(lane(page, a)).toHaveAttribute("data-status", "checked", { timeout: 10_000 });
  await expect(lane(page, a).getByTestId("lane-moved")).toBeVisible();
  await expect(lane(page, b).getByTestId("lane-moved")).toBeVisible();

  // Let Kit merge is in the row's menu, run by the keyboard's Enter on the entry
  await lane(page, a).getByTestId("row-more").click();
  await page.getByTestId("lane-merge-main").click();
  // the ask is the first lane's own message, and the session opens in the main column
  await expect.poll(async () => (await calls(page)).some((c) => c.op === "chat.input" && (c.input?.text ?? "").includes("Merge main into kit/thai-date-format."))).toBe(true);
  const starts = (await calls(page)).filter((c) => c.op === "chat.start");
  const ask = (await calls(page)).find((c) => c.op === "chat.input" && (c.input?.text ?? "").includes("Merge main into kit/thai-date-format."))!;
  expect(starts).toHaveLength(2);
  expect(ask.id, "the first lane's chat, not the newest").toBe(starts[0].id);
  await expect(page.getByTestId("session-chat")).toContainText("Merge main into kit/thai-date-format.");
});

test("the note goes away from the row when main is where the lane left it", async ({ page }) => {
  await startFrom(page, "main");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await expect(lane(page, id).getByTestId("lane-moved")).toBeVisible();
  // the window is looked at again, and git has nothing to say
  await page.evaluate(() => {
    (window as any).__manutMoved = {};
    window.dispatchEvent(new Event("focus"));
  });
  await expect(lane(page, id).getByTestId("lane-moved")).toHaveCount(0);
  await lane(page, id).getByTestId("row-more").click();
  await expect(page.getByTestId("lane-merge-main")).toHaveCount(0);
  await expect(page.getByTestId("kit-moved")).toHaveCount(0);
});

test("the words on the row are in the person's language", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ko"));
  await startFrom(page, "main");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await expect(lane(page, id).getByTestId("lane-moved")).toHaveAttribute("aria-label", "Kit이 작업하는 동안 main이(가) 바뀌었습니다");
  const note = await openBox(page, id);
  await expect(note.getByTestId("kit-moved-merge")).toHaveText("Kit이 병합하게 하기");
  await expect(note.getByTestId("kit-moved-show")).toHaveText("양쪽 다 보기");
});
