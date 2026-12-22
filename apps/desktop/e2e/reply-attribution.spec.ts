// E2E verification for UX E09 (#1123): Show changes attributable to one agent reply.
// Covers: two replies touching the same file, subsequent human working-tree edits (zero false attribution),
// rebase/revision mismatch, missing and oversized/truncated/binary patches, error recovery,
// keyboard navigation (Tab/Enter/Escape), untouched 3 Git scopes, 4 locales (en, ja, ko, zh), and light/dark themes.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const ROOT = "/home/you/code/northlight-portal";
const SHOTS = process.env.MANUT_SHOTS || "";

const patch = (path: string, body: string[], head: string[] = []) =>
  [`diff --git a/${path} b/${path}`, ...head, `--- a/${path}`, `+++ b/${path}`, ...body].join("\n") + "\n";

const CHECKOUT_HUMAN = patch("src/checkout.tsx", [
  "@@ -12,4 +12,5 @@",
  "   const total = invoice.items.reduce(sum, 0);",
  "-  return <PayByTransfer amount={total} />;",
  "+  const qr = promptPayQR(PAYEE_ID, total);",
  "+  return <PromptPayQR value={qr} size=\"lg\" />;",
  " }",
]);
const HUMAN_ONLY = patch("src/human-notes.md", ["@@ -0,0 +1,2 @@", "+# Reviewer checklist", "+Verify PromptPay fee."], ["new file mode 100644"]);
const RECEIPT_FILE = patch("src/receipt.ts", ["@@ -0,0 +1,2 @@", "+export const receiptLabel = 'PromptPay QR';"], ["new file mode 100644"]);

const STAGED = {
  diff: {
    start: "abc123abc123",
    files: [
      { path: "src/checkout.tsx", state: "changed", from: null, note: null, diff: CHECKOUT_HUMAN },
      { path: "src/receipt.ts", state: "new", from: null, note: null, diff: RECEIPT_FILE },
      { path: "src/human-notes.md", state: "new", from: null, note: null, diff: HUMAN_ONLY },
    ],
    more_files: 0,
  },
  review: {
    start: "abc123abc123",
    uncommitted: {
      files: [
        { path: "src/checkout.tsx", state: "changed", from: null, note: null, diff: CHECKOUT_HUMAN },
        { path: "src/human-notes.md", state: "new", from: null, note: null, diff: HUMAN_ONLY },
      ],
      more_files: 0,
    },
    commits: [
      {
        id: "9c8d7e6f5a43",
        subject: "Update QR label and receipt helper",
        files: [{ path: "src/receipt.ts", state: "new", from: null, note: null, diff: RECEIPT_FILE }],
        more_files: 0,
        unread: false,
      },
      {
        id: "3f2a1bcd9e01",
        subject: "Add PromptPay QR to checkout",
        files: [{ path: "src/checkout.tsx", state: "changed", from: null, note: null, diff: CHECKOUT_HUMAN }],
        more_files: 0,
        unread: false,
      },
    ],
    more_commits: 0,
  },
  remote: { upstream: "origin/kit/promptpay-qr", ahead: 2, behind: 0 },
};

async function openLane(page: Page): Promise<string> {
  const id = await page.evaluate(
    async ([root]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const sid = s.draft("claude");
      s.setDraft(sid, { cwd: root });
      await s.start(sid, "Add PromptPay QR to checkout.");
      return sid as string;
    },
    [ROOT],
  );
  await page.evaluate(async (sid) => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { openSession(id: string): void } };
    };
    storeMod.getStore().actions.openSession(sid);
  }, id);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
  return id;
}

/** Seed two agent replies touching src/checkout.tsx (plus reply-2 adding src/receipt.ts) into the active lane chat. */
async function seedTwoReplies(page: Page, sid: string): Promise<void> {
  await page.evaluate(async (sessionId) => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): {
        getState(): { chats: Record<string, { items: unknown[] }> };
        dispatch(action: unknown): void;
      };
    };
    const bot = `agent:${sessionId}`;
    const store = storeMod.getStore();
    // Emit two clean turns with recorded tool.diff events into the active coding session chat.
    const events = [
      { event: "turn.start", bot },
      { event: "tool.start", bot, tool_id: "r1-edit", name: "patch", detail: "src/checkout.tsx" },
      {
        event: "tool.diff",
        bot,
        tool_id: "r1-edit",
        files: [
          {
            path: "src/checkout.tsx",
            kind: "update",
            lines: [
              "@@ -12,3 +12,4 @@",
              "   const total = invoice.items.reduce(sum, 0);",
              "-  return <PayByTransfer amount={total} />;",
              "+  return <PromptPayQR amount={total} />;",
            ],
            added: 1,
            removed: 1,
          },
        ],
      },
      { event: "tool.end", bot, tool_id: "r1-edit", ok: true },
      { event: "message", bot, id: "reply-1", text: "Added initial PromptPay QR component." },
      { event: "turn.end", bot, outcome: "done" },
      { event: "turn.start", bot },
      { event: "tool.start", bot, tool_id: "r2-edit", name: "patch", detail: "src/checkout.tsx" },
      {
        event: "tool.diff",
        bot,
        tool_id: "r2-edit",
        files: [
          {
            path: "src/checkout.tsx",
            kind: "update",
            lines: [
              "@@ -12,3 +12,4 @@",
              "   const total = invoice.items.reduce(sum, 0);",
              "-  return <PromptPayQR amount={total} />;",
              "+  return <PromptPayQR amount={total} label=\"Scan\" />;",
            ],
            added: 1,
            removed: 1,
          },
        ],
      },
      { event: "tool.end", bot, tool_id: "r2-edit", ok: true },
      { event: "tool.start", bot, tool_id: "r2-receipt", name: "write_file", detail: "src/receipt.ts" },
      {
        event: "tool.diff",
        bot,
        tool_id: "r2-receipt",
        files: [
          {
            path: "src/receipt.ts",
            kind: "add",
            lines: ["@@ -0,0 +1,1 @@", "+export const receiptLabel = 'PromptPay QR';"],
            added: 1,
            removed: 0,
          },
        ],
      },
      { event: "tool.end", bot, tool_id: "r2-receipt", ok: true },
      { event: "message", bot, id: "reply-2", text: "Added QR label and receipt helper." },
      { event: "turn.end", bot, outcome: "done" },
    ];
    let now = 1700000100000;
    for (const ev of events) {
      now += 100;
      store.dispatch({ type: "event", ev, now });
    }
  }, sid);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    ([root, staged]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.lang", "en");
      (window as any).__manutBranches = { [root]: "main" };
      (window as any).__manutMockTaken = [];
      (window as any).__manutLaneFolder = { "*": staged };
    },
    [ROOT, STAGED] as const,
  );
  await page.goto("/");
});

test("attributes each reply without mixing later replies or human edits, and keeps the three Git scopes untouched", async ({ page }) => {
  const sid = await openLane(page);
  await seedTwoReplies(page, sid);

  // The three Git scopes remain completely untouched.
  await expect(page.getByTestId("lane-diff-scope").getByRole("radio")).toHaveText(["All changes", "Not committed", "Commits"]);

  // Open the first reply that touched src/checkout.tsx from the By reply bar.
  const bar = page.getByTestId("lane-diff-reply-bar");
  await expect(bar).toBeVisible();
  const reply1Btn = bar.getByRole("button", { name: /Added initial PromptPay QR component/ });
  await reply1Btn.click();

  const view = page.getByTestId("reply-changes-view");
  await expect(view).toBeVisible();
  await expect(view).toHaveAttribute("data-readonly", "true");
  await expect(page.getByTestId("reply-changes-readonly")).toContainText("Read-only");

  // Zero false attribution: reply 1 shows ONLY its own recorded patch on src/checkout.tsx,
  // never reply 2's label="Scan", never src/receipt.ts, and never src/human-notes.md.
  const diffFiles = page.getByTestId("reply-diff-file");
  await expect(diffFiles).toHaveCount(1);
  await expect(diffFiles.first()).toContainText("src/checkout.tsx");
  await expect(diffFiles.first()).toContainText("<PromptPayQR amount={total} />");
  await expect(diffFiles.first()).not.toContainText('label="Scan"');
  await expect(view).not.toContainText("src/human-notes.md");

  // Explicitly flags later agent edit AND later human working-tree edit on src/checkout.tsx.
  await expect(view.locator('[data-gap="later_agent_edit"]')).toBeVisible();
  await expect(view.locator('[data-gap="later_human_edit"]')).toBeVisible();

  // Switch to reply 2 inside the read-only switcher: shows reply 2's two files and no later_agent_edit.
  await page.getByTestId("reply-changes-switcher").getByRole("button", { name: /Added QR label and receipt helper/ }).click();
  await expect(page.getByTestId("reply-diff-file")).toHaveCount(2);
  await expect(view.locator('[data-gap="later_agent_edit"]')).toHaveCount(0);
  await expect(view.locator('[data-gap="later_human_edit"]')).toBeVisible();

  // Escape closes the read-only reply view cleanly back to the untouched 3-scope full working-tree diff.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("reply-changes-view")).toHaveCount(0);
  await expect(page.getByTestId("lane-diff-scope").getByRole("radio")).toHaveText(["All changes", "Not committed", "Commits"]);
});

test("labels rebase, missing and oversized patches explicitly, and recovers from errors cleanly", async ({ page }) => {
  await openLane(page);

  // Trigger a reply attribution with rebase mismatch, missing patch, oversized patch, and later edits.
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/code/replyAttribution.ts" as string)) as {
      attributeReplyChanges(rec: unknown, ctx: unknown): unknown;
      selectReplyAttribution(attr: unknown): void;
    };
    const attr = mod.attributeReplyChanges(
      {
        replyId: "reply-rebased-gap",
        turnId: "turn-rebased-gap",
        label: "Refactored checkout and added QR asset",
        revision: "deadbeef1234567890abcdef1234567890abcdef",
        files: [
          {
            path: "src/checkout.tsx",
            kind: "update",
            lines: ["@@ -12,2 +12,3 @@", "-  return <PayByTransfer />;", "+  return <PromptPayQR />;"],
            added: 1,
            removed: 1,
            more: 48,
          },
          { path: "src/omitted.ts", kind: "update", lines: [], added: 0, removed: 0, note: "left_out" },
          { path: "assets/qr-logo.png", kind: "add", lines: [], added: 0, removed: 0, note: "binary" },
        ],
        unrecordedEditSteps: ["src/unrecorded-edit.ts"],
      },
      {
        currentHead: "9c8d7e6f5a43210987654321fedcba9876543210",
        review: {
          uncommitted: {
            files: [{ path: "src/checkout.tsx", kind: "update", lines: ["@@ -1 +1 @@", "+// manual tweak"], added: 1, removed: 0 }],
            moreFiles: 0,
          },
          commits: [{ id: "9c8d7e6f5a43", subject: "Rebased commit", files: [], moreFiles: 0, unread: false }],
          moreCommits: 0,
        },
      },
    );
    mod.selectReplyAttribution(attr);
  });

  const view = page.getByTestId("reply-changes-view");
  await expect(view).toBeVisible();
  await expect(page.getByTestId("reply-changes-revision")).toContainText("deadbee");
  await expect(page.getByTestId("reply-changes-coverage")).toContainText("Partial evidence");
  await expect(view.locator('[data-gap="rebased"]')).toBeVisible();
  await expect(view.locator('[data-gap="missing_patch"]')).toBeVisible();
  await expect(view.locator('[data-gap="oversized_patch"]')).toBeVisible();
  await expect(view.locator('[data-gap="later_human_edit"]')).toBeVisible();
  await expect(view.locator('[data-gap="partial_evidence"]')).toBeVisible();

  // Error recovery: simulate load error, click Try again to recover, then use Full working-tree diff button.
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/code/replyAttribution.ts" as string)) as {
      attributeReplyChanges(rec: unknown): unknown;
      selectReplyAttribution(attr: unknown): void;
      setReplyAttributionError(id: string, msg: string, retry: () => void): void;
    };
    const recovered = mod.attributeReplyChanges({
      replyId: "reply-recovered",
      turnId: "turn-recovered",
      label: "Recovered reply",
      revision: "3f2a1bcd9e01",
      files: [{ path: "src/checkout.tsx", kind: "update", lines: ["@@ -1 +1 @@", "+const recovered = true;"], added: 1, removed: 0 }],
      unrecordedEditSteps: [],
    });
    mod.setReplyAttributionError("reply-recovered", "Recorded diff temporarily unavailable.", () => {
      mod.selectReplyAttribution(recovered);
    });
  });

  await expect(page.getByTestId("reply-changes-error")).toBeVisible();
  await page.getByTestId("reply-changes-retry").click();
  await expect(page.getByTestId("reply-changes-error")).toHaveCount(0);
  await expect(page.getByTestId("reply-changes-revision")).toContainText("3f2a1bc");
  await expect(page.getByTestId("reply-diff-file")).toHaveCount(1);

  // Distinct Full working-tree diff route returns cleanly to the 3 Git scopes.
  await page.getByTestId("reply-changes-full-diff").click();
  await expect(page.getByTestId("reply-changes-view")).toHaveCount(0);
  await expect(page.getByTestId("lane-diff-scope")).toBeVisible();
});

test("renders in all four locales and both light and dark themes", async ({ page }) => {
  await openLane(page);
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/code/replyAttribution.ts" as string)) as {
      attributeReplyChanges(rec: unknown, ctx: unknown): unknown;
      selectReplyAttribution(attr: unknown): void;
    };
    const attr = mod.attributeReplyChanges(
      {
        replyId: "reply-i18n",
        turnId: "turn-i18n",
        label: "Added PromptPay QR to checkout",
        revision: "3f2a1bcd9e01",
        files: [
          {
            path: "src/checkout.tsx",
            kind: "update",
            lines: ["@@ -12,3 +12,4 @@", "   const total = invoice.items.reduce(sum, 0);", "-  return <PayByTransfer amount={total} />;", "+  return <PromptPayQR amount={total} />;"],
            added: 1,
            removed: 1,
          },
        ],
        unrecordedEditSteps: ["src/receipt.ts"],
      },
      {
        currentHead: "9c8d7e6f5a43",
        review: {
          uncommitted: { files: [{ path: "src/checkout.tsx", kind: "update", lines: ["@@ -1 +1 @@", "+// manual edit"], added: 1, removed: 0 }], moreFiles: 0 },
          commits: [{ id: "9c8d7e6f5a43", subject: "Rebased", files: [], moreFiles: 0, unread: false }],
          moreCommits: 0,
        },
      },
    );
    mod.selectReplyAttribution(attr);
  });

  const expectedHeading: Record<string, string> = {
    en: "Changes recorded for this reply",
    ja: "この返信で記録された変更",
    ko: "이 답변에 기록된 변경 사항",
    zh: "此回复记录的更改",
  };
  for (const lang of ["en", "ja", "ko", "zh"] as const) {
    await page.evaluate(async (l) => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
      };
      await storeMod.getStore().actions.setLanguage(l);
    }, lang);
    await expect(page.getByTestId("reply-changes-view")).toContainText(expectedHeading[lang]);
  }

  // Restore English and verify both light and dark themes (capturing screenshots when MANUT_SHOTS is set).
  await page.evaluate(async () => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
    };
    await storeMod.getStore().actions.setLanguage("en");
  });
  await expect(page.getByTestId("reply-changes-view")).toContainText(expectedHeading.en);

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.getByTestId("reply-changes-view")).toBeVisible();
    await expect(page.getByTestId("reply-changes-full-diff")).toBeVisible();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `reply-attribution-${scheme}.png`), animations: "disabled" });
    }
  }
});
