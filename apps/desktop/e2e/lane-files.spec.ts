// The real shell's boundary is covered in Rust; this walks the Files and palette UI against the same-shaped mock answers.
import { expect, test, type Page } from "@playwright/test";
const ROOT = "/home/you/code/baanmali-preorder";
const KEY = "sk-FAKE0000000000000000TEST";
async function lane(page: Page): Promise<string> {
  return page.evaluate(async (root) => {
    const sessions = (window as any).__manutSessions;
    await sessions.loadAgents();
    const id = sessions.draft("claude");
    sessions.setDraft(id, { cwd: root });
    await sessions.start(id, "Read the files.");
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    getStore().actions.openSession(id);
    return id;
  }, ROOT);
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ root, key }) => {
    localStorage.removeItem("manut.lane.files.recent");
    localStorage.removeItem("manut.lane.pane");
    localStorage.removeItem("manut.editor");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutLaneFolder = { "*": {
      files: { paths: ["README.md", "logo.png", "src/main.ts", "other.bin"], cut: true },
      contents: {
        "README.md": { path: "README.md", kind: "markdown", content: "# The shop\n\n**Ready**", cut: false },
        "logo.png": { path: "logo.png", kind: "image", content: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", cut: false },
        "src/main.ts": { path: "src/main.ts", kind: "text", content: `token=${key}\n${"line\n".repeat(600)}`, cut: true },
        "other.bin": { path: "other.bin", kind: "binary", content: "", cut: false },
      },
      search: { "--help": { hits: [{ path: "src/main.ts", row: 3, text: `--help ${key}` }], cut: true } },
    } };
  }, { root: ROOT, key: KEY });
  await page.goto("/");
});

test("Files reads masked text, Markdown, raster images and binary names; find treats an option-shaped query as text", async ({ page }) => {
  await lane(page);
  await page.getByTestId("lane-chip-files").click();
  await expect(page.getByTestId("lane-files-cut")).toBeVisible();
  const list = page.getByTestId("lane-files-list");
  await list.getByRole("button", { name: "src/main.ts", exact: true }).click();
  await expect(page.getByTestId("lane-file-text")).toContainText("••••");
  await expect(page.getByTestId("lane-file-text")).not.toContainText(KEY);
  await expect(page.getByTestId("lane-file-cut")).toBeVisible();
  await expect(page.getByTestId("lane-file-view").getByText("Read only", { exact: true })).toBeInViewport();
  await expect(page.getByTestId("lane-file-view").locator("textarea, input, [contenteditable=true]")).toHaveCount(0);
  await page.getByTestId("lane-file-editor").click();
  await expect.poll(() => page.evaluate(() => (window as any).__manutSessionCalls.filter((c: any) => c.op === "editor").at(-1))).toMatchObject({ editor: "vscode", file: "src/main.ts", cwd: expect.stringContaining("/.manut/lanes/") });
  await list.getByRole("button", { name: "README.md", exact: true }).click();
  await expect(page.getByTestId("lane-file-markdown").getByRole("heading", { name: "The shop" })).toBeVisible();
  await list.getByRole("button", { name: "logo.png", exact: true }).click();
  await expect(page.getByTestId("lane-file-image")).toHaveAttribute("src", /^data:image\/png;base64,/);
  await list.getByRole("button", { name: "other.bin", exact: true }).click();
  await expect(page.getByTestId("lane-file-binary")).toContainText("Binary file");
  await page.getByTestId("lane-files-query").fill("--help");
  await page.getByTestId("lane-files-query").press("Enter");
  await expect(page.getByTestId("lane-files-results")).toContainText("src/main.ts:3");
  await expect(page.getByTestId("lane-files-results")).not.toContainText(KEY);
});

test("Quick open uses the palette, keeps recent opens first, reveals a hidden pane and uses a settable key", async ({ page }) => {
  await lane(page);
  await expect(page.getByTestId("lane-chip-files")).toBeVisible();
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await page.keyboard.press(`${mod}+p`);
  const input = page.getByTestId("palette-input");
  await expect(input).toHaveAttribute("aria-label", "Quick open");
  await input.fill("main");
  await expect(page.getByTestId("palette-row")).toHaveText(["src/main.ts"]);
  await input.press("Enter");
  await expect(page.getByTestId("lane-chip-files")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("lane-file-text")).toBeVisible();
  await page.getByTestId("lane-pane-toggle").click();
  await page.keyboard.press(`${mod}+p`);
  await expect(page.getByTestId("palette-row").first()).toHaveText("src/main.ts");
  await input.press("Enter");
  await expect(page.getByTestId("lane-file-text")).toBeVisible();
  await page.evaluate(async () => {
    const { setKeys } = await import(/* @vite-ignore */ "/src/app/keys.ts" as string);
    setKeys("quick-open", [{ meta: /Mac/.test(navigator.platform), ctrl: !/Mac/.test(navigator.platform), alt: true, shift: false, code: "KeyO" }]);
  });
  await page.keyboard.press(`${mod}+Alt+o`);
  await expect(page.getByTestId("palette")).toBeVisible();
  await input.press("Escape");
});
