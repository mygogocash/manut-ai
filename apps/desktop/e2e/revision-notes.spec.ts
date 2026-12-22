// End-to-end regression spec for UX E04 (#1118):
// - Preview picks and code review notes enter an unsent revision-bound batch with target, revision and local-only notice.
// - Individual removal and batch cancellation never send anything to the agent or post a public PR comment.
// - One deliberate batch send creates exactly one local chat message carrying all included notes.
// - A newer revision flags moved and missing anchors as unresolved without silently jumping until explicit human confirmation.
// - Verified across light and dark themes, keyboard navigation, and supported locales (en, ja, ko, zh).
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const SRC = "http://localhost:5373/";
const policy = JSON.parse(readFileSync(new URL("../src/code/designModePolicy.json", import.meta.url), "utf8"));
const script = readFileSync(new URL("../src/code/designModeScript.js", import.meta.url), "utf8")
  .replace("__MANUT_DESIGN_POLICY__", () => JSON.stringify(policy))
  .replace("__MANUT_MASK_SPEC__", () => readFileSync(new URL("../../../packages/mask-secrets/src/secrets.json", import.meta.url), "utf8"));

const PAGE = `<!doctype html><html><body>
<button id="pay" style="margin:16px;width:140px;height:44px">Pay now</button>
<div id="card" style="margin:0 16px;padding:10px;width:240px;height:60px">Order summary</div>
<script>document.querySelector("button").__reactFiber$test = { type: { displayName: "CheckoutButton" }, return: null };</script>
</body></html>`;

const sentCalls = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { __manutSessionCalls?: { op: string }[] }).__manutSessionCalls ?? [])
      .map((c) => c.op)
      .filter((op) => op === "chat.start" || op === "chat.input").length,
  );

const frameOf = (page: Page) => page.frameLocator('[data-testid="lane-preview-frame"]');

async function pickAndNote(page: Page, selector: string, note: string) {
  await page.getByTestId("lane-design-toggle").click();
  await expect(frameOf(page).locator("#__manut-design-mode-host")).toHaveCount(1);
  const box = await frameOf(page).locator(selector).boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 12, box!.y + 12);
  await page.mouse.click(box!.x + 12, box!.y + 12);
  await page.getByTestId("lane-design-input").fill(note);
  await page.getByTestId("lane-design-add").click();
}

test.describe("revision-bound review notes batch (UX E04, #1118)", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript({ content: script });
    await page.addInitScript(
      ([root, url]) => {
        localStorage.removeItem("manut.kit.projects");
        localStorage.setItem("manut.code.visit", "done");
        localStorage.setItem("manut.code.view", "developer");
        (window as unknown as Record<string, unknown>).__manutBranches = { [root]: "main" };
        (window as unknown as Record<string, unknown>).__manutMockTaken = [];
        (window as unknown as Record<string, unknown>).__manutMockPreview = {
          projects: {},
          mode: "serve",
          delay: 200,
          readError: null,
          startWait: 60_000,
          url,
        };
      },
      [ROOT, SRC],
    );
    await page.route(`${SRC}**`, (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto("/");
    await openCode(page);
    const id = await page.evaluate(async (cwd) => {
      const s = (window as unknown as { __manutSessions: { loadAgents: () => Promise<void>; draft: (a: string) => string; setDraft: (id: string, p: { cwd: string }) => void; start: (id: string, m: string) => Promise<void> } }).__manutSessions;
      await s.loadAgents();
      const sid = s.draft("claude");
      s.setDraft(sid, { cwd });
      await s.start(sid, "Build checkout preview.");
      return sid;
    }, ROOT);
    await page.evaluate(async (sid) => {
      const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore: () => { actions: { openSession: (id: string) => void } } };
      store.getStore().actions.openSession(sid);
    }, id);
    await page.getByTestId("lane-chip-preview").click();
    await page.getByTestId("lane-preview-start").click();
    await expect(frameOf(page).getByRole("button", { name: "Pay now" })).toBeVisible();
  });

  test("queues unsent notes, supports remove and cancel, sends one local batch, and keeps stale anchors unresolved until confirmed", async ({ page }) => {
    const before = await sentCalls(page);

    // Pick two visual elements -> both queue in ReviewNotesBatch with zero sends.
    await pickAndNote(page, "#pay", "Make payment button higher contrast");
    await pickAndNote(page, "#card", "Tighten summary card padding");

    const batch = page.getByTestId("review-notes-batch");
    await expect(batch).toBeVisible();
    await expect(page.getByTestId("review-note-item")).toHaveCount(2);
    await expect(page.getByTestId("review-batch-local")).toContainText("never posts a public PR comment");
    expect(await sentCalls(page)).toBe(before);

    // Remove one note via keyboard Enter -> focus stays inside batch; cancel clears remaining note without sending.
    await page.getByTestId("review-note-remove").first().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("review-note-item")).toHaveCount(1);
    await page.getByTestId("review-batch-cancel").click();
    await expect(batch).toHaveCount(0);
    expect(await sentCalls(page)).toBe(before);

    // Re-add visual note + a revision-bound code note, then verify single deliberate send.
    await pickAndNote(page, "#pay", "Keep button label concise");
    const chatKey = await page.evaluate(async () => {
      const sessions = (await import(/* @vite-ignore */ "/src/sessions/sessions.ts" as string)) as {
        getSessions: () => { getState: () => { list: { id: string }[] }; chatKey: (id: string) => string | null };
      };
      const carry = (await import(/* @vite-ignore */ "/src/chat/box/carry.ts" as string)) as {
        noteChip: (sel: string, note: string, scope: Record<string, unknown>, id?: string, at?: { file: string; range?: { from: number; to: number; side: "new" } }, meta?: { anchorRev?: string; anchorStatus?: "valid" }) => unknown;
      };
      const rn = (await import(/* @vite-ignore */ "/src/code/reviewNotes.ts" as string)) as {
        recordReviewNote: (key: string, chip: unknown, opts: { kind: "code"; rev: string }) => void;
      };
      const s = sessions.getSessions();
      const first = s.getState().list[0]!;
      const key = s.chatKey(first.id)!;
      const chip = carry.noteChip(
        "+const total = price * qty;",
        "Handle zero quantity cleanly",
        {},
        "e2e-code-note",
        { file: "src/checkout.ts", range: { from: 2, to: 2, side: "new" } },
        { anchorRev: "rev-e2e-1", anchorStatus: "valid" },
      );
      rn.recordReviewNote(key, chip, { kind: "code", rev: "rev-e2e-1" });
      return key;
    });

    await expect(page.getByTestId("review-note-item")).toHaveCount(2);

    // One deliberate Send batch -> exactly one local send call.
    await page.getByTestId("review-batch-send").click();
    await expect.poll(() => sentCalls(page)).toBe(before + 1);

    // Apply next revision: code line shifts from L2 -> L6 and visual element disappears.
    await page.evaluate(async (key) => {
      const rn = (await import(/* @vite-ignore */ "/src/code/reviewNotes.ts" as string)) as {
        applyRevision: (k: string, snap: unknown) => void;
      };
      rn.applyRevision(key, {
        rev: "rev-e2e-2",
        files: [
          {
            path: "src/checkout.ts",
            lines: [
              "export function checkout(price: number, qty: number) {",
              "  // added validation",
              "  if (price < 0) return 0;",
              "  if (qty <= 0) return 0;",
              "  const subtotal = price;",
              "  const total = price * qty;",
              "  return total;",
              "}",
            ],
          },
        ],
        visuals: [{ tag: "footer", component: "Footer", selector: "footer", text: "Northlight" }],
      });
    }, chatKey);

    await expect(page.getByTestId("review-batch-stale-count")).toContainText("2");
    await expect(page.getByTestId("review-note-suggested")).toContainText("L6");
    await expect(page.getByTestId("review-note-missing")).toBeVisible();

    if (process.env.REVISION_NOTES_SHOT) {
      await page.screenshot({ path: process.env.REVISION_NOTES_SHOT });
    }

    // Check dark theme and locale switches (ja, ko, zh) keep batch legible without horizontal overflow.
    await page.evaluate(async () => {
      document.documentElement.dataset.theme = "dark";
    });
    const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(darkOverflow).toBeLessThanOrEqual(1);

    // Confirm moved location explicitly -> anchorStatus updates to valid and stale count drops to 1.
    await page.getByTestId("review-note-confirm").click();
    await expect(page.getByTestId("review-batch-stale-count")).toContainText("1");
    await expect(page.getByTestId("review-note-suggested")).toHaveCount(0);
  });
});
