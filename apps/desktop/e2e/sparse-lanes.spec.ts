// Item 164: the per-project list applies to new lanes only. Rust tests exercise real git and its full-checkout fallback;
// the browser host records what Settings passes to a new lane and stands in for a masked git refusal.
import { expect, test } from "@playwright/test";
import { openCode, openSettings } from "./start";
import { showDetails } from "./lane-rows";

const SHOP = "/home/you/code/northlight-portal";
const OTHER = "/home/you/code/other";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(([shop, other]) => {
    // Seed only once so a reload proves the choices survived on this Mac.
    if (!sessionStorage.getItem("sparse-seeded")) {
      localStorage.setItem("manut.kit.projects", JSON.stringify({ [shop]: {}, [other]: {} }));
      localStorage.removeItem("manut.worktrees.projects");
      sessionStorage.setItem("sparse-seeded", "1");
    }
    (window as any).__manutBranches = { [shop]: "main", [other]: "main" };
    (window as any).__manutMockTaken = [];
    (window as any).__manutSparseError = { [shop]: "unsupported sparse-checkout credential=••••" };
  }, [SHOP, OTHER]);
  await page.goto("/");
});

test("add, refusal with why, remove, project isolation, persistence and a new lane's one fallback line", async ({ page }) => {
  await openSettings(page, "worktrees");
  const project = page.getByTestId("worktrees-project-pick");
  await project.selectOption(SHOP);
  const folders = page.getByTestId("worktrees-sparse");
  const input = folders.getByTestId("worktrees-sparse-folder");
  const add = folders.getByTestId("worktrees-sparse-add");
  await expect(folders).toContainText("New lanes check out the whole repository.");
  for (const [path, why] of [["/outside", "Use a relative folder"], ["apps/../web", "cannot contain a .. path segment"], ["--help", "cannot start with a hyphen"], ["apps\nweb", "cannot contain control characters"]]) {
    await input.fill(path);
    await expect(folders.getByRole("alert")).toContainText(why);
    await expect(add).toBeDisabled();
    await input.press("Enter");
    await expect(folders.getByRole("listitem")).toHaveCount(0);
  }
  for (const path of ["apps/web", "packages/shared"]) {
    await input.fill(path);
    await add.click();
  }
  await expect(folders.getByRole("listitem")).toHaveCount(2);
  await project.selectOption(OTHER);
  await expect(folders.getByRole("listitem")).toHaveCount(0);
  await input.fill("other/source");
  await add.click();
  await page.reload();
  await openSettings(page, "worktrees");
  await project.selectOption(SHOP);
  await expect(folders.getByRole("listitem")).toHaveCount(2);
  await folders.getByRole("button", { name: "Remove packages/shared from new lanes", exact: true }).click();
  const id = await page.evaluate(async (cwd) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd });
    await s.start(id, "Sparse checkout trial");
    return id as string;
  }, SHOP);
  await openCode(page);
  const row = page.getByTestId(`lane-${id}`);
  // the fallback line is among the lines behind the row's chevron
  await showDetails(page, id);
  await expect(row.getByTestId("lane-sparse-fallback")).toHaveCount(1);
  await expect(row.getByTestId("lane-sparse-fallback")).toHaveText("Whole checkout: git refused the chosen folders. unsupported sparse-checkout credential=••••");
  const call = await page.evaluate(() => (window as any).__manutSessionCalls.find((c: any) => c.op === "lane.worktree"));
  expect(call.sparse).toEqual(["apps/web"]);
  await openSettings(page, "worktrees");
  await project.selectOption(SHOP);
  await folders.getByRole("button", { name: "Remove apps/web from new lanes", exact: true }).click();
  await expect(folders).toContainText("New lanes check out the whole repository.");
  await project.selectOption(OTHER);
  await expect(folders.getByRole("listitem")).toHaveText(["other/source Remove"]);
  const lane = await page.evaluate((i) => (window as any).__manutSessions.getState().list.find((r: any) => r.id === i).lane, id);
  expect(lane.sparseError).toBe("unsupported sparse-checkout credential=••••");
});
