// Item 100b, parts 1 and 2, against the mock host (window.__manutProjectIcons for the icons, window.__manutFolders for folders
// already there, window.__manutRepoAsk for the GitHub ask's answers):
// 1. a project whose folder keeps an icon shows it, only as an image, on its folder header and in Kit's band; one without keeps
//    the folder glyph;
// 2. New project makes the folder (refusing one with files in it, and one outside the home folder) and lists it at once;
// 3. Make it on GitHub too is the ask: the exact command shown whole, private unless public is chosen, Change takes the ask back,
//    Not now makes nothing, and a Yes runs it once;
// 4. the Code room's switch of views waits while the ask is opening or an answer to it is settling (item 328), and says why.
// Shots (MANUT_SHOTS=<dir>): the Code page with an icon, the form and the ask, light and dark.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { codeTab, openCode } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";
const SITE = "/home/you/code/northlight-site";
const APP = "/home/you/code/northlight-app";
const NEW = "/home/you/code/shop-site";
// a project's own icon with a script and a link in it: drawn only as an image, neither may run
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 16 16"><script>window.__iconRan = true</script><a xlink:href="javascript:window.__iconRan=true"><rect width="16" height="16" rx="4" fill="#2f6f4f"/><path d="M4 8h8M8 4v8" stroke="#fff" stroke-width="2"/></a></svg>`;
const ICON = `data:image/svg+xml;base64,${Buffer.from(SVG).toString("base64")}`;

async function setup(page: Page, theme: "dark" | "light" = "light", over: Record<string, unknown> = {}) {
  await page.addInitScript(
    ([theme, site, app, icon, over]) => {
      localStorage.setItem("manut.theme", theme as string);
      // two projects the person added on the Code page, one with its own icon
      localStorage.setItem("manut.term.folders", JSON.stringify({ collapsed: [], order: [site, app], added: [site, app] }));
      const w = window as unknown as Record<string, unknown> & { __opened: string[] };
      w.__manutProjectIcons = { [site as string]: icon };
      w.__manutFolders = { "/home/you/code/full": "full" };
      Object.assign(w, over as Record<string, unknown>);
      w.__opened = [];
      window.open = ((u: string) => {
        w.__opened.push(String(u));
        return null;
      }) as typeof window.open;
    },
    [theme, SITE, APP, ICON, over] as const,
  );
  await page.goto("/");
  await openCode(page);
  // the projects' folders are the Terminals tab's list (item 351)
  await codeTab(page, "terminals");
}

const calls = (page: Page) => page.evaluate(() => (((window as any).__manutSessionCalls ?? []) as any[]).filter((c) => ["project.new", "repo.ask", "repo.settle"].includes(c.op)));
const group = (page: Page, cwd: string) => page.locator(`[data-testid="term-group"][data-cwd="${cwd}"]`);

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled", caret: "initial" });
}

async function makeProject(page: Page, path = "~/code/shop-site") {
  await page.getByTestId("np-open").click();
  await expect(page.getByTestId("np-path")).toHaveValue("~/");
  await page.getByTestId("np-path").fill(path);
  await page.getByTestId("np-make").click();
}

test("a project's own icon shows only as an image, on its folder header and in Kit's band; one without keeps the folder glyph", async ({ page }) => {
  await setup(page);
  const img = group(page, SITE).getByTestId("project-icon");
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute("src", ICON);
  expect(await img.evaluate((e) => e.tagName)).toBe("IMG");
  await codeTab(page, "lanes");
  await expect(page.getByTestId("kit-panel").getByTestId("project-icon")).toHaveAttribute("src", ICON);
  await codeTab(page, "terminals");
  // nothing of the file is in the page: no svg element of its, no script, and its script never ran
  expect(await page.evaluate(() => [...document.querySelectorAll("script")].some((s) => s.textContent?.includes("__iconRan")))).toBe(false);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as any).__iconRan === true)).toBe(false);
  // the folder without an icon keeps its glyph
  await expect(group(page, APP).getByTestId("project-icon")).toHaveCount(0);
  await expect(group(page, APP).locator(".tg-ic svg")).toHaveCount(1);
});

test("New project makes the folder in the home folder, refuses one with files or one outside, and lists it at once", async ({ page }) => {
  await setup(page);
  await makeProject(page, "~/code/full");
  await expect(page.getByTestId("np-why")).toHaveText("That folder has files in it already. Choose a new folder or an empty one.");
  await page.getByTestId("np-path").fill("/srv/shop-site");
  await page.getByTestId("np-make").click();
  await expect(page.getByTestId("np-why")).toHaveText("A new project goes in a new folder inside your home folder.");
  await page.getByTestId("np-path").fill("~/code/shop-site");
  await page.getByTestId("np-make").click();
  await expect(page.getByTestId("np-made")).toHaveText("shop-site is ready: a new folder with git started in it. It is on this page now.");
  await expect(group(page, NEW)).toBeVisible();
  expect(await calls(page)).toEqual([{ op: "project.new", path: NEW }]);
  // Done closes the panel; nothing was asked of GitHub
  await page.getByTestId("np-done").click();
  await expect(page.getByTestId("np-panel")).toHaveCount(0);
});

test("Make it on GitHub too asks with the exact command, private unless chosen; Change takes it back, Not now makes nothing, a Yes runs it once", async ({ page }) => {
  await setup(page);
  await makeProject(page);
  await page.getByTestId("np-github").click();
  await expect(page.getByTestId("np-name")).toHaveValue("shop-site");
  await expect(page.getByTestId("np-private")).toBeChecked();
  await page.getByTestId("np-public").check();
  await page.getByTestId("np-ask-button").click();
  const ask = page.getByTestId("np-ask");
  await expect(ask).toHaveAttribute("data-visibility", "public");
  await expect(ask.getByTestId("np-plan")).toHaveText(`gh repo create shop-site --public --source ${NEW} --remote origin`);
  await expect(ask.getByTestId("np-ask-who")).toHaveText("Public: anyone on the internet can see it and copy it.");
  // Change: the ask is taken back and the step shows what it was made from
  await ask.getByTestId("np-change").click();
  await expect(page.getByTestId("np-public")).toBeChecked();
  await page.getByTestId("np-private").check();
  await page.getByTestId("np-ask-button").click();
  await expect(page.getByTestId("np-plan")).toHaveText(`gh repo create shop-site --private --source ${NEW} --remote origin`);
  // Not now: nothing is made, and Make it on GitHub too is still beside the project
  await page.getByTestId("np-no").click();
  await expect(page.getByTestId("np-github")).toBeVisible();
  await page.getByTestId("np-github").click();
  await page.getByTestId("np-ask-button").click();
  await page.getByTestId("np-yes").click();
  await expect(page.getByTestId("np-result")).toHaveAttribute("data-outcome", "created");
  await expect(page.getByTestId("np-result")).toContainText("Made you/shop-site on GitHub. Nothing was pushed.");
  await expect(page.getByTestId("np-yes")).toHaveCount(0);
  const c = await calls(page);
  expect(c.filter((x) => x.op === "repo.ask")).toHaveLength(3);
  expect(c.filter((x) => x.op === "repo.settle")).toEqual([
    { op: "repo.settle", path: NEW, yes: false },
    { op: "repo.settle", path: NEW, yes: true, command: `gh repo create shop-site --private --source ${NEW} --remote origin` },
  ]);
});

test("a GitHub ask the shell refuses says why and asks nothing", async ({ page }) => {
  await setup(page, "light", { __manutRepoAsk: { refuse: "not_signed_in" } });
  await makeProject(page);
  await page.getByTestId("np-github").click();
  await page.getByTestId("np-ask-button").click();
  await expect(page.getByTestId("np-why")).toContainText("gh auth login");
  await expect(page.getByTestId("np-ask")).toHaveCount(0);
  expect((await calls(page)).filter((x) => x.op !== "project.new")).toEqual([]);
});

// Item 328 (CodeRabbit on #476): the Simple view draws no New project, so a change of view would take the panel away. It cannot safely
// go while GitHub's ask is opening (the request's id is known only when the shell has answered, so nothing could take it back) or an
// answer to it is settling (the result is shown in that panel only), so the page holds the switch and the switch says why. Closing the
// panel would end the hold, so the top bar's New project button and the panel's Cancel wait too. The mock shell is held at each point
// (`__manutRepoAsk.hold`) until the spec lets go (`__manutRepoRelease`).
test("the view cannot change while GitHub's ask is opening or an answer to it is settling, and the switch says why", async ({ page }) => {
  await setup(page, "light", { __manutRepoAsk: { hold: "ask" } });
  const simple = page.getByTestId("code-view-simple");
  const developer = page.getByTestId("code-view-developer");
  const release = () => page.evaluate(() => (window as unknown as { __manutRepoRelease: () => void }).__manutRepoRelease());
  const reason = "New project is still working with GitHub. You can change the view when it is done.";
  const closeReason = "New project is still working with GitHub. You can close it when it is done.";
  // the top bar's own button, which the done step's "open the link" button shares a test id with
  const toggle = page.locator('[data-testid="np-open"][aria-expanded]');
  await makeProject(page);
  await page.getByTestId("np-github").click();
  // nothing is under way yet: the switch is the one it always is
  await expect(simple).not.toHaveAttribute("aria-disabled", "true");
  await expect(simple).toHaveAttribute("title", /^Kit's work in plain words/);

  // the ask is opening and the shell has not answered: the switch is held, says why, and chooses nothing
  await page.getByTestId("np-ask-button").click();
  await expect(page.getByTestId("np-ask-button")).toHaveAttribute("aria-busy", "true");
  await expect(simple).toHaveAttribute("aria-disabled", "true");
  await expect(simple).toHaveAttribute("title", reason);
  await expect(simple).toHaveAttribute("aria-describedby", "code-view-hold");
  await expect(page.locator("#code-view-hold")).toHaveText(reason);
  // the other ways to close the panel would end the hold while the shell still works (CodeRabbit on #476): the top bar's button says why
  // and refuses the press, and the panel's Cancel waits, as the No beside a working Yes does
  await expect(toggle).toHaveAttribute("aria-disabled", "true");
  await expect(toggle).toHaveAttribute("title", closeReason);
  await expect(page.getByTestId("np-cancel")).toBeDisabled();
  await toggle.click({ force: true });
  await expect(page.getByTestId("np-repo")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  // held and still focusable: the option the person is on stays in the tab order, and a press or an arrow changes nothing
  await expect(developer).not.toHaveAttribute("disabled", /.*/);
  await simple.click({ force: true });
  await developer.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(developer).toBeFocused();
  await expect(developer).toHaveAttribute("aria-checked", "true");
  await expect(simple).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("np-repo")).toBeVisible();

  // the shell answers: the ask is there to be answered, and nothing holds the switch while it waits for the person
  await release();
  await expect(page.getByTestId("np-ask")).toBeVisible();
  await expect(simple).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#code-view-hold")).toHaveCount(0);
  await expect(toggle).not.toHaveAttribute("aria-disabled", "true");

  // the person says Yes and the shell is settling it: held again until the result is shown, in the panel
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__manutRepoAsk = { hold: "settle" };
  });
  await page.getByTestId("np-yes").click();
  await expect(page.getByTestId("np-yes")).toHaveAttribute("aria-busy", "true");
  await expect(simple).toHaveAttribute("aria-disabled", "true");
  await expect(simple).toHaveAttribute("title", reason);
  await simple.click({ force: true });
  await expect(developer).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toHaveAttribute("aria-disabled", "true");
  await expect(toggle).toHaveAttribute("title", closeReason);
  await toggle.click({ force: true });
  await expect(page.getByTestId("np-ask")).toBeVisible();
  await release();
  await expect(page.getByTestId("np-result")).toHaveAttribute("data-outcome", "created");

  // the result was shown where it belongs, the switch is free, and a change of view takes the finished panel away as it always did
  await expect(simple).not.toHaveAttribute("aria-disabled", "true");
  await expect(toggle).not.toHaveAttribute("aria-disabled", "true");
  await simple.click();
  await expect(simple).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("np-panel")).toHaveCount(0);
  // the shell was asked once and settled once: holding the switch added no call
  const c = await calls(page);
  expect(c.filter((x) => x.op === "repo.ask")).toHaveLength(1);
  expect(c.filter((x) => x.op === "repo.settle")).toEqual([{ op: "repo.settle", path: NEW, yes: true, command: `gh repo create shop-site --private --source ${NEW} --remote origin` }]);
});

test.describe("shots", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  for (const theme of ["light", "dark"] as const)
    test(`new project ${theme}`, async ({ page }) => {
      await setup(page, theme);
      await page.mouse.move(2, 2);
      await shot(page, `np-icons-${theme}`);
      await page.getByTestId("np-open").click();
      await page.getByTestId("np-path").fill("~/code/shop-site");
      await shot(page, `np-form-${theme}`);
      await page.getByTestId("np-make").click();
      await page.getByTestId("np-github").click();
      await shot(page, `np-repo-${theme}`);
      await page.getByTestId("np-ask-button").click();
      await expect(page.getByTestId("np-ask")).toBeVisible();
      await shot(page, `np-ask-${theme}`);
      await page.getByTestId("np-yes").click();
      await expect(page.getByTestId("np-result")).toBeVisible();
      await shot(page, `np-done-${theme}`);
    });
});

// Item 258, part 2: an existing project opened from GitHub, against the mock host (window.__manutCloneFails names a repository git
// cannot reach; window.__manutCloneHold, a promise, holds the clone so the running state can be seen).
const cloneCalls = (page: Page) => page.evaluate(() => (((window as any).__manutSessionCalls ?? []) as any[]).filter((c) => c.op === "project.clone"));

test("Open a project from GitHub: the folder follows the name, a wrong address is told, and a clone lists the project", async ({ page }) => {
  await setup(page);
  await page.getByTestId("np-open").click();
  await page.getByTestId("np-from-github").click();
  await expect(page.getByTestId("np-clone-go")).toBeDisabled();
  await page.getByTestId("np-clone-url").fill("https://gitlab.com/you/shop-site");
  await expect(page.getByTestId("np-clone-go")).toBeDisabled();
  await page.getByTestId("np-clone-url").fill("https://github.com/you/shop-site.git");
  await expect(page.getByTestId("np-path")).toHaveValue("~/shop-site");
  await page.getByTestId("np-path").fill("~/code/shop-site");
  await page.getByTestId("np-clone-go").click();
  await expect(page.getByTestId("np-cloned")).toContainText("shop-site is cloned from GitHub");
  await expect(group(page, NEW)).toBeVisible();
  expect(await cloneCalls(page)).toEqual([{ op: "project.clone", path: NEW, name: "you/shop-site" }]);
  await shot(page, "np-cloned");
  await page.getByTestId("np-done").click();
  await expect(page.getByTestId("np-panel")).toHaveCount(0);
});

test("a clone shows that it is running, and a failure says why in words and keeps the form to try again", async ({ page }) => {
  await setup(page, "light", { __manutCloneFails: ["you/private-one"] });
  await page.evaluate(() => {
    (window as any).__manutCloneHold = new Promise<void>((go) => ((window as any).__manutCloneGo = go));
  });
  await page.getByTestId("np-open").click();
  await page.getByTestId("np-from-github").click();
  await page.getByTestId("np-clone-url").fill("you/private-one");
  await page.getByTestId("np-clone-go").click();
  await expect(page.getByTestId("np-clone-wait")).toContainText("Cloning private-one from GitHub");
  await shot(page, "np-cloning");
  await page.evaluate(() => (window as any).__manutCloneGo());
  await expect(page.getByTestId("np-why")).toHaveText("Git could not clone it: fatal: repository not found");
  await expect(page.getByTestId("np-clone-url")).toHaveValue("you/private-one");
  await expect(page.getByTestId("np-clone-go")).toBeEnabled();
  // nothing was listed for the failed try
  await expect(group(page, "/home/you/private-one")).toHaveCount(0);
  // the way back to a new folder is still there
  await page.getByTestId("np-from-folder").click();
  await expect(page.getByTestId("np-make")).toBeVisible();
});

// Item 258b: picking a repository from the signed-in gh list and watching git's streamed percentage progress bar.
test("Open a project from GitHub: lists the person's repositories, filters them, and clones with percentage progress", async ({ page }) => {
  await setup(page, "light", {
    __manutGithubRepos: {
      state: "ready",
      repos: [
        { full_name: "you/web-store", description: "Online storefront", private: true, updated_at: "2026-12-07T00:00:00Z" },
        { full_name: "you/ledger-api", description: "Accounting service", private: false, updated_at: "2026-12-06T00:00:00Z" },
      ],
      error: "",
    },
  });
  await page.evaluate(() => {
    (window as any).__manutCloneHold = new Promise<void>((go) => ((window as any).__manutCloneGo = go));
  });
  await page.getByTestId("np-open").click();
  await page.getByTestId("np-from-github").click();
  await expect(page.getByTestId("np-repos-list")).toBeVisible();
  await expect(page.getByTestId("np-repo-item")).toHaveCount(2);

  await page.getByTestId("np-repos-filter").fill("accounting");
  await expect(page.getByTestId("np-repo-item")).toHaveCount(1);
  await page.getByTestId("np-repo-item").first().click();
  await expect(page.getByTestId("np-clone-url")).toHaveValue("you/ledger-api");
  await expect(page.getByTestId("np-path")).toHaveValue("~/ledger-api");

  await page.getByTestId("np-clone-go").click();
  await expect(page.getByTestId("np-clone-wait")).toBeVisible();

  await page.evaluate(() => (window as any).__manutCloneEmit?.({ stage: "receiving", percent: 42 }));
  await expect(page.getByTestId("np-clone-bar")).toHaveAttribute("aria-valuenow", "42");
  await expect(page.getByTestId("np-clone-wait")).toContainText("Receiving objects (42%)");

  await page.evaluate(() => (window as any).__manutCloneEmit?.({ stage: "resolving", percent: 88 }));
  await expect(page.getByTestId("np-clone-bar")).toHaveAttribute("aria-valuenow", "88");
  await expect(page.getByTestId("np-clone-wait")).toContainText("Resolving deltas (88%)");

  await page.evaluate(() => (window as any).__manutCloneGo());
  await expect(page.getByTestId("np-cloned")).toContainText("ledger-api is cloned from GitHub");
  await expect(group(page, "/home/you/ledger-api")).toBeVisible();
});
