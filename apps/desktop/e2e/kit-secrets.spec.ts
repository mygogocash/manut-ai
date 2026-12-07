// Item 293b, in a browser: Kit needing a secret mid-turn, asked for in the chat, and Move it out for a key found in Kit's code. There
// is no shell here, so the keychain is the stand-in that keeps names only (code/previewVault.ts) and the move is the stand-in that
// shows a made-up masked line (code/secretMove.ts). The stand-in coding agent writes a change that reads the shop ID (`/kit shop`)
// or one that holds a plainly fake key (`/kit key`).
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/baanmali-preorder";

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

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("manut.kit.projects"));
  await page.goto("/");
  await openCode(page);
});

test("a secret Kit's change reads is asked for in the chat, kept in the keychain, and never shown", async ({ page }) => {
  await startIn(page, "/kit shop");
  await expect(page.getByText("The QR code reads the shop ID from PROMPTPAY_SHOP_ID.")).toBeVisible();
  const card = page.getByTestId("secret-need");
  await expect(card).toContainText("Kit's change reads PROMPTPAY_SHOP_ID. Add its value to keep it in this Mac's keychain.");
  await expect(card).toContainText("Kit never sees it, and nothing is sent to Kit.");
  const input = card.getByTestId("secret-need-input");
  await expect(input).toHaveAttribute("type", "password");
  await page.screenshot({ path: "test-results/kit-secrets-need.png" });
  const sentBefore = await page.evaluate(() => ((window as any).__manutSessionCalls ?? []).filter((c: { op: string }) => c.op === "chat.input").length);
  await input.fill("made-up-1234");
  await card.getByTestId("secret-need-save").click();
  await expect(page.getByTestId("secret-need")).toHaveCount(0);
  // nothing went to Kit, and the value is nowhere on the page
  expect(await page.evaluate(() => ((window as any).__manutSessionCalls ?? []).filter((c: { op: string }) => c.op === "chat.input").length)).toBe(sentBefore);
  expect(await page.evaluate(() => document.body.innerText)).not.toContain("made-up-1234");
  // the Code page's row reads it as kept: one keychain item for the project
  await openCode(page);
  await expect(page.getByTestId("kit-sample-kept")).toContainText("The preview runs with your value for PROMPTPAY_SHOP_ID, kept in this Mac's keychain.");
});

test("Not now puts the ask off in the chat, and the Code page still offers it", async ({ page }) => {
  await startIn(page, "/kit shop");
  await page.getByTestId("secret-need-later").click();
  await expect(page.getByTestId("secret-need")).toHaveCount(0);
  await openCode(page);
  await expect(page.getByTestId("kit-sample")).toHaveCount(1);
});

test("Move it out asks with the file and the variable, settles once, and the key is never shown", async ({ page }) => {
  await startIn(page, "/kit key");
  await expect(page.getByText("I put the PromptPay key in src/config.ts.")).toBeVisible();
  await openCode(page);
  const note = page.getByTestId("kit-key");
  await note.getByTestId("kit-move-start").click();
  const ask = note.getByTestId("kit-move-ask");
  await expect(ask.getByTestId("kit-move-question")).toHaveText("Move the key in src/config.ts, line 1, into this Mac's keychain as STRIPE_KEY?");
  await expect(ask.getByTestId("kit-move-after")).toHaveText('const stripeKey = (process.env.STRIPE_KEY ?? "");');
  // a new name is a new ask, naming the new variable
  await ask.getByTestId("kit-move-name").fill("PROMPTPAY_KEY");
  await ask.getByTestId("kit-move-rename").click();
  await expect(note.getByTestId("kit-move-question")).toHaveText("Move the key in src/config.ts, line 1, into this Mac's keychain as PROMPTPAY_KEY?");
  await page.screenshot({ path: "test-results/kit-secrets-move.png" });
  await note.getByTestId("kit-move-yes").click();
  await expect(note.getByTestId("kit-move-done")).toContainText("Moved to this Mac's keychain as PROMPTPAY_KEY.");
  await expect(note.getByTestId("kit-move-ask")).toHaveCount(0);
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).not.toContain("sk-FAKE0000000000000000TEST");
  expect(text).not.toContain("ghp_A1b2");
});

test("Cancel takes Move it out's ask back and moves nothing", async ({ page }) => {
  await startIn(page, "/kit key");
  await openCode(page);
  const note = page.getByTestId("kit-key");
  await note.getByTestId("kit-move-start").click();
  await note.getByTestId("kit-move-cancel").click();
  await expect(note.getByTestId("kit-move-ask")).toHaveCount(0);
  await expect(note.getByTestId("kit-move-done")).toHaveCount(0);
  await expect(note.getByTestId("kit-move-start")).toBeVisible();
});
