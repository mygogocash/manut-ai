// The Artifacts page and Settings › Artifacts (item 83; src/pages/ArtifactsPage.tsx, src/settings/ArtifactLinksPage.tsx): publishing
// public links is off until the person turns it on, and while it is off the page says so and offers nothing; on, in Practice, Share
// still says why it cannot be used, since a link needs a shop's account on the API. No request reaches an API path either way. The
// page asks for the app's own runtime (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts), as memory-routines.spec.ts does: the suite's server
// is built for the mock bridge. What is published, and the ask before it, are tested against the connected runtime in
// src/runtime/http/artifacts.test.ts.
import { expect, test } from "@playwright/test";
import { openHood, settingsFromMenu, openMore } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

test("publishing links is off until turned on in Settings, and Practice says why Share cannot be used, sending nothing", async ({ page }) => {
  const api: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) api.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/");
  await openMore(page, "artifacts");
  await expect(page.getByTestId("page-artifacts")).toBeVisible();
  await expect(page.getByTestId("art-why")).toHaveAttribute("data-state", "switched_off");
  await expect(page.getByTestId("art-why")).toContainText("Publishing public links is off on this Mac.");
  await expect(page.getByTestId("art-share")).toBeDisabled();

  // the note's button opens Settings › Artifacts, where the switch is off
  await page.getByTestId("art-open-settings").click();
  await expect(page.getByTestId("artifact-links-page")).toBeVisible();
  const toggle = page.getByTestId("art-set-publish");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  // back on the page, Practice has no links: Share stays off and says why
  await page.getByTestId("art-set-open").click();
  await expect(page.getByTestId("art-why")).toHaveAttribute("data-state", "practice");
  await expect(page.getByTestId("art-why")).toContainText("Public links can be made once Manut AI is connected to your workspace.");
  await expect(page.getByTestId("art-share")).toBeDisabled();
  await expect(page.getByTestId("art-share-skills")).toBeDisabled();
  await expect(page.getByTestId("art-ask")).toHaveCount(0);
  expect(api).toEqual([]);
});

// Item 237q: the page lists what the sample team made, of every kind; a chip filters it; an item opens beside the list with Copy,
// Open chat and Share…; Share… opens the publish ask showing what would be published, whose Yes Practice keeps off; and no request
// reaches an API path.
test("lists what the team made, filters it, opens one beside the list, copies it, opens its chat, and Share… asks first", async ({ page, context }) => {
  const api: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) api.push(`${r.method()} ${r.url()}`);
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => localStorage.setItem("manut.artifacts", JSON.stringify({ publish: true })));
  await page.goto("/");
  await openMore(page, "artifacts");
  const list = page.getByTestId("made-list");
  await expect(list).toBeVisible();
  for (const kind of ["post", "page", "sheet", "file"]) await expect(list.locator(`[data-kind="${kind}"]`).first()).toBeVisible();
  await expect(page.getByTestId("made-missing")).toHaveCount(0);

  // a chip filters the list to one kind, and the chips are a radio group
  await page.locator('[data-testid="made-chip"][data-chip="sheet"]').click();
  await expect(page.locator('[data-testid="made-chip"][data-chip="sheet"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("made-item")).toHaveCount(1);
  await expect(page.getByTestId("made-item")).toHaveAttribute("data-kind", "sheet");
  // the sheet opens beside the list as a table, and Copy puts its rows on the clipboard
  await page.getByTestId("made-item").click();
  await expect(page.getByTestId("made-canvas")).toBeVisible();
  await expect(page.getByTestId("made-body")).toContainText("Brand kit");
  await page.getByTestId("made-copy").click();
  await expect(page.getByTestId("made-copy")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Package\tWhat it has\tPrice (฿)\nLogo\t3 ideas, 2 rounds of changes\t18,500");
  // Esc closes the canvas and gives focus back to the item's row
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("made-canvas")).toHaveCount(0);
  await expect(page.getByTestId("made-item")).toBeFocused();

  // back to all, by keyboard, then the post: Share… opens the publish ask with exactly its words, Practice keeps its Yes off
  await page.locator('[data-testid="made-chip"][data-chip="sheet"]').focus();
  await page.keyboard.press("Home");
  await page.locator('[data-testid="made-chip"][data-chip="post"]').click();
  await page.locator('[data-testid="made-chip"][data-chip="all"]').click();
  await expect(page.locator('[data-testid="made-chip"][data-chip="all"]')).toHaveAttribute("aria-checked", "true");
  await page.locator('[data-testid="made-item"][data-kind="post"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("made-canvas")).toContainText("The spring portfolio is almost here.");
  await page.getByTestId("made-share").click();
  const ask = page.getByTestId("art-ask");
  await expect(ask).toHaveAttribute("data-kind", "share");
  await expect(ask).toContainText("Publish “Spring launch teaser post” as a public link?");
  await expect(page.getByTestId("art-ask-practice")).toBeVisible();
  await expect(page.getByTestId("art-ask-yes")).toBeDisabled();
  await page.getByTestId("art-ask-no").click();
  await expect(ask).toHaveCount(0);
  // focus goes back to the Share… that opened the ask
  await expect(page.getByTestId("made-share")).toBeFocused();

  // Open chat goes to Pim's chat with the job beside it
  await page.getByTestId("made-chat").click();
  await expect(page.getByTestId("canvas-title")).toHaveText("Spring launch teaser post");
  await expect(page.getByTestId("composer").first()).toBeVisible();
  expect(api).toEqual([]);
});

// CodeRabbit on #863: a filter that hides the row an open item came from leaves Close, and Esc, a place to give the focus to; Copy's
// feedback belongs to the item it was pressed on; and what happens on the list is said through one polite region.
test("closing an item whose row the filter hides keeps the focus on the list, and a late Copy never shows on another item", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("manut.artifacts", JSON.stringify({ publish: true }));
    // a clipboard whose write the test finishes when it chooses
    const held: (() => void)[] = [];
    (window as unknown as { __release: () => void }).__release = () => held.splice(0).forEach((f) => f());
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => new Promise<void>((res) => held.push(res)) }, configurable: true });
  });
  await page.goto("/");
  await openMore(page, "artifacts");
  const row = (kind: string) => page.locator(`[data-testid="made-item"][data-kind="${kind}"]`).first();
  const onBody = () => page.evaluate(() => document.activeElement === document.body || document.activeElement === null);

  // Copy on the post, then open the sheet before the copy lands: the sheet must not say Copied for what the clipboard does not hold
  await row("post").click();
  await page.getByTestId("made-copy").click();
  await page.locator('[data-testid="made-chip"][data-chip="sheet"]').click();
  await row("sheet").click();
  await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
  await expect(page.getByTestId("made-canvas")).toHaveAttribute("data-id", /.+/);
  await expect(page.getByTestId("made-copy")).toHaveText("Copy");
  await expect(page.getByTestId("made-live")).toHaveText("");

  // the post's canvas, then a filter that hides its row, then Close: the focus goes to a row that is still there
  await page.locator('[data-testid="made-chip"][data-chip="all"]').click();
  await row("post").click();
  await page.locator('[data-testid="made-chip"][data-chip="sheet"]').click();
  await expect(page.locator('[data-testid="made-item"][data-kind="post"]')).toHaveCount(0);
  await page.getByTestId("made-close").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("made-canvas")).toHaveCount(0);
  expect(await onBody()).toBe(false);
  await expect(page.getByTestId("made-item").first()).toBeFocused();

  // Copy that lands on its own item is said once, in the polite region
  await row("sheet").click();
  await page.getByTestId("made-copy").click();
  await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
  await expect(page.getByTestId("made-copy")).toHaveText("Copied");
  await expect(page.getByTestId("made-live")).toHaveText("Copied");
  await expect(page.getByTestId("made-live")).toHaveAttribute("aria-live", "polite");
});

// Item 261: Settings › MCP and Skills lists Gemini CLI's and Grok's servers and skills from the shell's list (stood in for here by
// `__manutAgentConfig`, whose entries carry what the real one must not send: a command, an environment value, a header, a path).
// Names, sources and states reach the page and nothing else, and the page has no button that changes a server or a skill.
test("Settings › MCP and Skills lists Gemini CLI's and Grok's servers and skills with their state, names only, and changes nothing", async ({ page }, testInfo) => {
  const SECRET = "sk-SECRET-never-on-the-page";
  await page.addInitScript((secret) => {
    (window as unknown as { __manutAgentConfig: unknown }).__manutAgentConfig = [
      { agent: "claude", found: true, servers: [{ name: "github", from: "home", state: "on" }], skills: [] },
      { agent: "codex", found: false, servers: [], skills: [] },
      {
        agent: "gemini",
        found: true,
        servers: [
          { name: "u-alpha", from: "home", state: "ask", command: secret, env: { KEY: secret } },
          { name: "p-one", from: "project", state: "ask", url: `https://x.example/?k=${secret}` },
          { name: "u-gamma", from: "home", state: "off", headers: { Authorization: secret } },
        ],
        skills: [
          { name: "alpha-skill", from: "home", state: "on", path: `/Users/me/${secret}` },
          { name: "off-skill", from: "home", state: "off" },
          { name: "p-skill", from: "project", state: "ask" },
        ],
      },
      { agent: "grok", found: true, servers: [{ name: "g-http", from: "home", state: "on", headers: { Authorization: secret } }], skills: [{ name: "agents-skill", from: "home", state: "on" }] },
    ];
  }, SECRET);
  await page.goto("/");
  await settingsFromMenu(page);
  await openHood(page);
  await page.getByTestId("settings-nav-mcp").click();

  const gemini = page.getByTestId("mcp-agent-gemini");
  await expect(gemini).toContainText("Gemini CLI");
  await expect(page.getByTestId("mcp-state-gemini-u-alpha")).toHaveText("Waits for your yes");
  await expect(page.getByTestId("mcp-state-gemini-u-gamma")).toHaveText("Turned off");
  await expect(page.getByTestId("mcp-skill-state-gemini-off-skill")).toHaveText("Turned off");
  await expect(page.getByTestId("mcp-skill-state-gemini-p-skill")).toHaveText("Waits for your yes");
  await expect(page.getByTestId("mcp-skill-state-gemini-alpha-skill")).toHaveCount(0);
  await expect(page.getByTestId("mcp-trust-gemini")).toContainText("Gemini CLI uses nothing from a folder it does not trust");
  await expect(page.getByTestId("mcp-unlisted-gemini")).toContainText("extensions");
  await expect(gemini).toContainText("gemini mcp disable");

  const grok = page.getByTestId("mcp-agent-grok");
  await expect(grok).toContainText("Grok");
  await expect(page.getByTestId("mcp-state-grok-g-http")).toHaveText("On");
  await expect(page.getByTestId("mcp-trust-grok")).toHaveCount(0);
  await expect(grok).toContainText("grok mcp remove");

  // Codex is not on this computer, and says so
  await expect(page.getByTestId("mcp-agent-codex")).toContainText("Codex is not on this computer.");
  // no button in any agent's section: the page changes no server and no skill
  for (const id of ["claude", "codex", "gemini", "grok"]) await expect(page.getByTestId(`mcp-agent-${id}`).getByRole("button")).toHaveCount(0);
  // a command, a value, a header and a path never reached the page
  await expect(page.getByTestId("mcp-page")).not.toContainText(SECRET);
  // the page is taller than the window and scrolls inside it, so a picture of it needs a window that holds it all
  await page.setViewportSize({ width: 1280, height: 2600 });
  await page.getByTestId("mcp-page").screenshot({ path: testInfo.outputPath("mcp-agents.png") });
});

test("sharing skills is a second switch, off by default, and Install skills from a link waits for it and fetches nothing", async ({ page }) => {
  // The browser host reads no agent files; an empty list stands in for the shell's, so Settings › MCP and Skills draws its lists.
  await page.addInitScript(() => {
    (window as unknown as { __manutAgentConfig: unknown }).__manutAgentConfig = [];
  });
  const sent: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\/|evil\.example|\/a\//.test(r.url())) sent.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/");
  await settingsFromMenu(page);
  await openHood(page); // item 85h: Artifacts, MCP and Skills are under "Under the hood", closed in this spec's storage
  await page.getByTestId("settings-nav-artifacts").click();
  await expect(page.getByTestId("art-set-publish")).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("art-set-skills")).toHaveAttribute("aria-checked", "false");

  // while it is off, the install section says so and has no field for a link
  await page.getByTestId("settings-nav-mcp").click();
  await expect(page.getByTestId("skl-install")).toHaveAttribute("data-step", "off");
  await expect(page.getByTestId("skl-install-off")).toContainText("Installing skills from a link is off on this Mac.");
  await expect(page.getByTestId("skl-install-link")).toHaveCount(0);

  // its button opens Settings › Artifacts; turning skills on leaves pages off
  await page.getByTestId("skl-install-settings").click();
  await expect(page.getByTestId("artifact-links-page")).toBeVisible();
  await page.getByTestId("art-set-skills").click();
  await expect(page.getByTestId("art-set-skills")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("art-set-publish")).toHaveAttribute("aria-checked", "false");

  // on, a link can be pasted; a browser has no shell to read it with, so it says so and nothing is fetched (a link on another
  // host is refused unfetched by the page and the shell: src/settings/mcp/installLink.test.ts, src-tauri/src/skill_links.rs)
  await page.getByTestId("settings-nav-mcp").click();
  await expect(page.getByTestId("skl-install")).toHaveAttribute("data-step", "link");
  await page.getByTestId("skl-install-link").fill(`https://evil.example/a/${"S".repeat(43)}.${"k".repeat(32)}`);
  await page.getByTestId("skl-install-read").click();
  await expect(page.getByTestId("skl-install-error")).toContainText("Skills can be shared or installed only in the Manut AI app on this Mac.");
  await expect(page.getByTestId("skl-install-ask")).toHaveCount(0);
  expect(sent).toEqual([]);
});

// gap-share-chat: Settings › Sharing lists nothing and says where to turn sharing on while both switches are off; Allow sharing chats
// by link sits beside the artifacts' switch, off; turned on, Practice keeps no chat on the API, so the page says why it cannot read
// the links. No request reaches an API path either way. What is shared, the ask before it and the list are tested against the
// connected runtime in src/runtime/http/chatLinks.test.ts and in src/settings/SharingPage.test.tsx.
test("Settings › Sharing says where to turn sharing on, and the chats' switch is off beside the artifacts' one, sending nothing", async ({ page }) => {
  const api: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) api.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/");
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-sharing").click();
  await expect(page.getByTestId("sharing-page")).toBeVisible();
  await expect(page.getByTestId("sharing-off")).toContainText("Sharing chats and artifacts by link is off. Turn it on in Settings › Artifacts.");
  await expect(page.getByTestId("sharing-list")).toHaveCount(0);

  await page.getByTestId("sharing-settings").click();
  await expect(page.getByTestId("artifact-links-page")).toBeVisible();
  const chats = page.getByTestId("art-set-chats");
  await expect(chats).toHaveAttribute("aria-checked", "false");
  await chats.click();
  await expect(chats).toHaveAttribute("aria-checked", "true");

  await page.getByTestId("settings-nav-sharing").click();
  await expect(page.getByTestId("sharing-off")).toHaveCount(0);
  await expect(page.getByTestId("sharing-error")).toContainText("Public links can be made only once Manut AI is connected to your workspace.");
  expect(api).toEqual([]);
});
