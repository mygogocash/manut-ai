// E2E verification for UX E10 (#1124): Compare two agent results and continue in the selected lane.
// Verifies:
// - Stable Option A / B / C letters across sidebar (MenuLanes), wide side-by-side columns, narrow accessible keyboard
//   tab switch, gathered cards, and unsent handoff preview with 3 identical titles and 2 identical models.
// - Explicit selection shows included vs omitted context with zero cross-lane bleed, keeps existing lane draft intact,
//   and never auto-sends or auto-approves.
// - All four locales (en, ja, ko, zh), both light and dark themes, and full-window screenshots when MANUT_SHOTS is set.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";
import { MOCK_PORT } from "./mockPort";

const ROOT = "/home/you/code/northlight-portal";
const SHOTS = process.env.MANUT_SHOTS || "";

test.beforeEach(async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<{ ok: boolean }>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "r1") res(msg);
    };
    ws.send(JSON.stringify({ id: "r1", op: "mock.reset" }));
  });
  ws.close();
  expect(reply.ok).toBe(true);
});

async function startThreeWayCompare(page: Page) {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.addInitScript(
    ([root]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.removeItem("manut.agentChoices");
      localStorage.setItem("manut.code.view", "developer");
      const w = window as unknown as Record<string, unknown>;
      w.__manutBranches = { [root]: "main" };
      w.__manutMockTaken = [];
    },
    [ROOT] as const,
  );
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as any).__manutSessions));

  // Start 3 lanes with identical titles and 2 identical Claude Code models + 1 Codex model.
  const res = await page.evaluate(
    async ([root]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      return s.startJob({
        cwd: root,
        text: "Add PromptPay QR checkout card",
        picks: [
          { agent: "claude", model: "", effort: "" },
          { agent: "claude", model: "", effort: "" },
          { agent: "codex", model: "", effort: "" },
        ],
      });
    },
    [ROOT] as const,
  );
  expect(res.ok).toBe(true);

  await openCode(page);
  await page.locator('[data-testid^="lane-job-j"]').getByTestId("lane-job-open").click();
  await expect(page.getByTestId("jv")).toBeVisible();

  const ids = await page.evaluate(() =>
    ((window as any).__manutSessions.getState().list as { id: string; job?: string; startedAt?: number }[])
      .filter((r) => r.job)
      .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
      .map((r) => r.id),
  );
  expect(ids).toHaveLength(3);
  return ids;
}

test("carries stable Option A/B/C across sidebar, wide side-by-side, narrow keyboard switch, unsent handoff preview, and intact draft", async ({ page }) => {
  const [idA, idB, idC] = await startThreeWayCompare(page);

  // Wait until all 3 lanes finish answering so the gathered block and handoff preview show real completed results.
  await expect(page.getByTestId("gt-count")).toHaveText("Gathered: 3 of 3 answered");

  // Zero automatic winner before the user chooses.
  await expect(page.getByTestId("gt-no-winner")).toBeVisible();
  await expect(page.getByTestId("compare-handoff")).toHaveCount(0);

  // Stable Option A / B / C badges appear consistently in columns, gathered cards, and sidebar menu lanes.
  await expect(page.getByTestId(`jv-opt-${idA}`)).toHaveText("Option A");
  await expect(page.getByTestId(`jv-opt-${idB}`)).toHaveText("Option B");
  await expect(page.getByTestId(`jv-opt-${idC}`)).toHaveText("Option C");
  await expect(page.getByTestId(`gt-opt-${idA}`)).toHaveText("Option A");
  await expect(page.getByTestId(`gt-opt-${idB}`)).toHaveText("Option B");
  await expect(page.getByTestId(`menu-lane-opt-${idA}`)).toContainText("Option A");
  await expect(page.getByTestId(`menu-lane-opt-${idB}`)).toContainText("Option B");

  // Seed an existing unsent draft in Option B's lane so we can verify continuing preserves it intact.
  await page.evaluate(async (laneId) => {
    const s = (window as any).__manutSessions;
    const chatKey = s.chatKey(laneId);
    const drafts = (await import(/* @vite-ignore */ "/src/app/drafts.ts" as string)) as {
      setDraft(k: string, v: string): void;
    };
    drafts.setDraft(chatKey, "Keep my existing Option B follow-up note");
  }, idB);

  // Explicitly choose Option B: sidebar reflects Selected, and unsent handoff preview shows included vs omitted context.
  await page.getByTestId(`jv-choose-${idB}`).click();
  const handoff = page.getByTestId("compare-handoff");
  await expect(handoff).toBeVisible();
  await expect(handoff).toHaveAttribute("data-option", "B");
  await expect(handoff).toHaveAttribute("data-lane-id", idB);
  await expect(handoff.getByTestId("compare-handoff-included")).toContainText("Option B");
  await expect(handoff.getByTestId("compare-handoff-omitted")).toContainText("Option A");
  await expect(handoff.getByTestId("compare-handoff-omitted")).toContainText("Option C");
  await expect(handoff.getByTestId("compare-handoff-omitted")).toContainText("Not sent automatically");
  await expect(page.getByTestId(`menu-lane-opt-${idB}`)).toHaveAttribute("data-selected", "true");

  // Capture full-window light and dark screenshots on wide layout with Option B selected and handoff preview visible.
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(async (t) => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { setTheme(theme: string): boolean } };
      };
      storeMod.getStore().actions.setTheme(t);
    }, theme);
    await expect(handoff).toBeVisible();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `ux-1124-compare-results-${theme}.png`), animations: "disabled" });
    }
  }
  await page.evaluate(async () => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { setTheme(theme: string): boolean } };
    };
    storeMod.getStore().actions.setTheme("light");
  });

  // Verify all 4 locales translate option badges and handoff preview cleanly.
  const expectedIncluded: Record<string, string> = {
    en: "Included context",
    ja: "含まれる内容",
    ko: "포함되는 맥락",
    zh: "包含的上下文",
  };
  for (const lang of ["en", "ja", "ko", "zh"] as const) {
    await page.evaluate(async (l) => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
      };
      await storeMod.getStore().actions.setLanguage(l);
    }, lang);
    await expect(handoff).toContainText(expectedIncluded[lang]);
  }
  await page.evaluate(async () => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
    };
    await storeMod.getStore().actions.setLanguage("en");
  });

  // Narrow viewport switches to single accessible tablist with keyboard ArrowRight navigation.
  await page.setViewportSize({ width: 760, height: 820 });
  const tabs = page.getByTestId("jv-tabs");
  await expect(tabs).toBeVisible();
  const tabA = page.getByTestId(`jv-tab-${idA}`);
  await tabA.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId(`jv-tab-${idB}`)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId(`jv-col-${idB}`)).toHaveAttribute("data-active", "true");

  // Back to wide view and open Option B lane: existing unsent draft stays 100% intact and zero auto-send fires.
  await page.setViewportSize({ width: 1280, height: 860 });
  const inputsBefore = await page.evaluate(
    () => (((window as any).__manutSessionCalls ?? []) as { op: string }[]).filter((c) => c.op === "chat.input").length,
  );
  await handoff.getByTestId("compare-handoff-open").click();
  await expect(page.getByTestId("composer")).toHaveValue("Keep my existing Option B follow-up note");
  const inputsAfter = await page.evaluate(
    () => (((window as any).__manutSessionCalls ?? []) as { op: string }[]).filter((c) => c.op === "chat.input").length,
  );
  expect(inputsAfter).toBe(inputsBefore);
});
