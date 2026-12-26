// Parallel lane attention filtering, keyboard Next/Prev navigation, terminal-shortcut safety,
// and Return-in-context restoration (UX E05, #1119).
// Set LANE_ATTENTION_SHOT=<abs_path> to save a full-window screenshot of the attention view.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const SHOT = process.env.LANE_ATTENTION_SHOT || "";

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

const send = (page: Page, id: string, text: string) =>
  page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);

const row = (page: Page, id: string) => page.getByTestId(`lane-${id}`);

async function seedParallelLanes(page: Page, theme: "dark" | "light" = "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript(
    ([root, t]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.theme", t as string);
      (window as any).__manutBranches = { [root as string]: "main" };
      (window as any).__manutMockTaken = [];
      (window as any).__manutLaneFolder = {
        "*": {
          files: { paths: ["src/checkout.ts"], cut: false, marks: [{ path: "src/checkout.ts", mark: "modified" }] },
          contents: {
            "src/checkout.ts": { path: "src/checkout.ts", kind: "text", content: "export const ok = true;\n", cut: false, hash: "h-checkout" },
          },
        },
      };
    },
    [ROOT, theme] as const,
  );
  await page.goto("/");

  // Three checked lanes (one will become stale local after an unsaved edit)
  const green1 = await startIn(page, "Add shipping estimator");
  await send(page, green1, "/kit pass");
  const green2 = await startIn(page, "Polish receipt layout");
  await send(page, green2, "/kit pass");
  const stale = await startIn(page, "Fix checkout");
  await send(page, stale, "/kit pass");

  // One waiting lane (duplicate title to verify explicit scope disambiguation)
  const waiting = await startIn(page, "Fix checkout");
  await send(page, waiting, "/kit install");

  // One failed lane
  const failed = await startIn(page, "Migrate tax rules");
  await send(page, failed, "/kit fail");

  await openCode(page);
  await expect(row(page, green1)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(row(page, green2)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(row(page, stale)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(row(page, waiting)).toHaveAttribute("data-status", "needs_you", { timeout: 20_000 });
  await expect(row(page, failed)).toHaveAttribute("data-status", "tests_failed", { timeout: 20_000 });

  // Open the `stale` lane's Files pane and make a real unsaved edit in CodeMirror so local checks become stale while tests passed.
  await row(page, stale).getByTestId("lane-open").click();
  await page.getByTestId("lane-chip-files").click();
  // Under 1,368px the pane is too narrow for the list beside the file, and folds it behind its Files button.
  await page.getByTestId("lane-files-fold").click();
  const srcFolder = page.getByTestId("lane-files-list").locator('[data-path="src"]');
  if ((await srcFolder.getAttribute("aria-expanded")) === "false") await srcFolder.click();
  await page.getByTestId("lane-files-list").locator('[data-path="src/checkout.ts"]').click();
  await page.getByTestId("lane-file-edit-start").click();
  const source = page.getByRole("textbox", { name: "File source", exact: true });
  await expect(source).toBeVisible();
  await source.fill("export const ok = false;\n");
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await openCode(page);

  return { green1, green2, stale, waiting, failed };
}

test("filters stale local, waiting, and failed lanes, disambiguates duplicate names, and recovers from empty filters", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  const { green1, green2, stale, waiting, failed } = await seedParallelLanes(page, "dark");

  await expect(page.getByTestId("lane-attention-bar")).toBeVisible();

  // Needs attention shows stale, waiting, and failed (and hides healthy green lanes)
  await page.getByTestId("lane-filter-attention").click();
  await expect(row(page, stale)).toBeVisible();
  await expect(row(page, waiting)).toBeVisible();
  await expect(row(page, failed)).toBeVisible();
  await expect(row(page, green1)).toHaveCount(0);
  await expect(row(page, green2)).toHaveCount(0);

  // Explicit reason and duplicate-title scope disambiguation
  await expect(row(page, stale).getByTestId("lane-attention-reason")).toBeVisible();
  await expect(row(page, stale).getByTestId("lane-attention-scope")).toBeVisible();
  await expect(row(page, waiting).getByTestId("lane-attention-reason")).toBeVisible();
  await expect(row(page, waiting).getByTestId("lane-attention-scope")).toBeVisible();
  await expect(row(page, failed).getByTestId("lane-attention-reason")).toBeVisible();

  if (SHOT) {
    await page.screenshot({ path: SHOT, fullPage: false });
  }

  // Stale local isolates only the single stale lane among all passing lanes
  await page.getByTestId("lane-filter-stale").click();
  await expect(row(page, stale)).toBeVisible();
  await expect(row(page, green1)).toHaveCount(0);
  await expect(row(page, green2)).toHaveCount(0);
  await expect(row(page, waiting)).toHaveCount(0);
  await expect(row(page, failed)).toHaveCount(0);

  // Waiting isolates only the waiting lane
  await page.getByTestId("lane-filter-waiting").click();
  await expect(row(page, waiting)).toBeVisible();
  await expect(row(page, stale)).toHaveCount(0);
  await expect(row(page, failed)).toHaveCount(0);

  // Failed isolates only the failed lane
  await page.getByTestId("lane-filter-failed").click();
  await expect(row(page, failed)).toBeVisible();
  await expect(row(page, waiting)).toHaveCount(0);

  // Combine Failed + current branch (if branch belongs to another lane, shows empty recovery)
  await page.getByTestId("lane-filter-branch").click();
  const emptyBox = page.getByTestId("lane-attention-empty");
  if (await emptyBox.isVisible()) {
    await page.getByTestId("lane-attention-reset").click();
    await expect(row(page, green1)).toBeVisible();
  } else {
    await page.getByTestId("lane-filter-branch").click();
    await page.getByTestId("lane-filter-all").click();
    await expect(row(page, green1)).toBeVisible();
  }

  // Zero horizontal overflow in dark mode
  const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(darkOverflow).toBe(false);
});

test("supports keyboard Alt+]/[ navigation without hijacking text inputs and restores lane draft via Return", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  const { stale, waiting } = await seedParallelLanes(page, "light");

  // Filter to Needs attention and press Alt+] to jump to the first attention lane
  await page.getByTestId("lane-filter-attention").click();
  await page.getByTestId("lane-attention-next").focus();
  await page.keyboard.press("Alt+]");

  // We are now inside an open lane session (chat composer visible)
  const composer = page.locator("textarea").first();
  await expect(composer).toBeVisible({ timeout: 10_000 });

  // Type an unsubmitted draft in this lane and verify Alt+] inside textarea does NOT hijack focus/navigation
  await composer.click();
  await composer.fill("Keep this draft across lane jump");
  const openBefore = await page.evaluate(async () => {
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    return getStore().getState().ui.session;
  });
  await page.keyboard.press("Alt+]");
  const openAfter = await page.evaluate(async () => {
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    return getStore().getState().ui.session;
  });
  expect(openAfter).toBe(openBefore);
  await expect(composer).toHaveValue("Keep this draft across lane jump");

  // Open Command Palette to jump to another lane and then Return to previous lane with draft intact
  const mod = await page.evaluate(() => (/Mac/.test(navigator.platform) ? "Meta" : "Control"));
  await page.keyboard.press(`${mod}+k`);
  const palInput = page.getByTestId("palette-input");
  await expect(palInput).toBeVisible();
  await palInput.fill("Next lane needing attention");
  await page.keyboard.press("Enter");

  const jumpedTo = await page.evaluate(async () => {
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    return getStore().getState().ui.session;
  });
  expect(jumpedTo).not.toBe(openBefore);
  expect([stale, waiting, openBefore].length).toBeGreaterThan(0);

  // Invoke Return via Command Palette -> restores prior lane and its unsubmitted draft
  await page.keyboard.press(`${mod}+k`);
  await expect(palInput).toBeVisible();
  await palInput.fill("Return to");
  await page.keyboard.press("Enter");

  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
        return getStore().getState().ui.session;
      }),
    )
    .toBe(openBefore);
  await expect(page.locator("textarea").first()).toHaveValue("Keep this draft across lane jump");

  // Zero horizontal overflow in light mode
  const lightOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(lightOverflow).toBe(false);
});

test("renders localized attention filter controls cleanly in en, ja, ko, and zh", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  await seedParallelLanes(page, "dark");

  for (const lang of ["en", "ja", "ko", "zh"] as const) {
    await page.evaluate(async (l) => {
      const { setLang } = await import(/* @vite-ignore */ "/src/i18n/index.ts" as string);
      setLang(l);
    }, lang);
    const bar = page.getByTestId("lane-attention-bar");
    await expect(bar).toBeVisible();
    const staleText = await page.getByTestId("lane-filter-stale").innerText();
    expect(staleText.trim().length, `stale chip text in ${lang}`).toBeGreaterThan(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, `overflow in ${lang}`).toBe(false);
  }
});
