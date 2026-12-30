// The Artifacts page and Settings › Library (item 83; src/pages/ArtifactsPage.tsx, src/settings/ArtifactLinksPage.tsx): publishing
// public links is off until the person turns it on, and while it is off the page says so and offers nothing; on, in Practice, Share
// still says why it cannot be used, since a link needs a shop's account on the API. No request reaches an API path either way. The
// page asks for the app's own runtime (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts), as memory-routines.spec.ts does: the suite's server
// is built for the mock bridge. What is published, and the ask before it, are tested against the connected runtime in
// src/runtime/http/artifacts.test.ts.
import { expect, test } from "@playwright/test";
import { openHood, openMenuPage, settingsFromMenu } from "./start";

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
  await openMenuPage(page, "artifacts");
  await expect(page.getByTestId("page-artifacts")).toBeVisible();
  await expect(page.getByTestId("art-why")).toHaveAttribute("data-state", "switched_off");
  await expect(page.getByTestId("art-why")).toContainText("Publishing public links is off on this Mac.");
  await expect(page.getByTestId("art-share")).toBeDisabled();

  // the note's button opens Settings › Library, where the switch is off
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
  await openMenuPage(page, "artifacts");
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
  // First Esc steps out to the panel root while keeping it open; second Esc closes the canvas and restores focus to the row
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("made-canvas")).toBeFocused();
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
  await expect(page.getByTestId("art-ask-source")).toContainText("From “Spring launch teaser post” · version of");
  await expect(page.getByTestId("made-link-mark")).toHaveCount(0);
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

// Item 381b: Library's row in the side menu, and the people who made something above the kinds. One person's chip keeps their work, on
// top of the kind; the arrows move along the row; where the two leave nothing, Show all undoes both and the focus goes on to the list.
test("shows one person's work, with the kind on top, and Show all undoes both", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-artifacts").click();
  await expect(page.getByTestId("page-artifacts")).toBeVisible();
  const person = (who: string) => page.locator(`[data-testid="made-person"][data-who="${who}"]`);
  const kind = (chip: string) => page.locator(`[data-testid="made-chip"][data-chip="${chip}"]`);
  const rows = page.getByTestId("made-item");
  // Everyone, then who made something, in My team's order: Nam and Kit have made nothing here
  await expect(page.getByTestId("made-person")).toHaveText(["Everyone", "Pim", "Ton"]);
  const all = await rows.count();
  await person("ton").click();
  await expect(person("ton")).toHaveAttribute("aria-checked", "true");
  await expect(rows.locator(".l2")).toHaveText([/^Ton · /, /^Ton · /]);
  await kind("sheet").click();
  await expect(rows).toHaveCount(1);
  // the arrow moves the choice and the focus: Pim has made no sheet, which is said of both choices
  await person("ton").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(person("pim")).toBeFocused();
  await expect(person("pim")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("made-nomatch")).toContainText("Nothing by Pim in Sheets.");
  await page.getByTestId("made-showall").focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(all);
  await expect(person("")).toHaveAttribute("aria-checked", "true");
  await expect(kind("all")).toHaveAttribute("aria-checked", "true");
  await expect(rows.first()).toBeFocused();
});

// Item 381b: the wider side menu leaves a list beside an open item 268px in the smallest window (900px, tauri.conf.json), too little for a
// title, a maker and two tags on one line. The tags stand below the words, so who made it and when still read on one line.
test("beside an open item, in the smallest window, a row's tags stand below its words and never over them", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 860 });
  await page.goto("/");
  await page.getByTestId("menu-artifacts").click();
  const rows = page.getByTestId("made-item");
  await rows.nth(2).click();
  await expect(page.getByTestId("made-canvas")).toBeVisible();
  const boxes = await rows.evaluateAll((els) =>
    els.map((el) => {
      const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
      const tags = [...el.querySelectorAll('[data-testid="made-unread"], [data-testid="made-tag"]')].map((tag) => tag.getBoundingClientRect());
      return { title: box(".made-title").width, by: box(".made-by"), top: Math.min(...tags.map((r) => r.top)), right: Math.max(...tags.map((r) => r.right)), row: el.getBoundingClientRect().right };
    }),
  );
  expect(boxes).toHaveLength(5);
  for (const b of boxes) {
    expect(b.title).toBeGreaterThanOrEqual(170);
    // one line of 13px words beside a 16px face
    expect(b.by.height).toBeLessThan(24);
    expect(b.top).toBeGreaterThanOrEqual(b.by.bottom);
    expect(b.right).toBeLessThanOrEqual(b.row);
  }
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
  await openMenuPage(page, "artifacts");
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

  // its button opens Settings › Library; turning skills on leaves pages off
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
  await expect(page.getByTestId("sharing-off")).toContainText("Sharing chats and files by link is off. Turn it on in Settings › Library.");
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

// UX #1132b: connected Artifacts page over a stubbed shell, tested in both dark and light themes:
// row marks with count in accessible name, Shared section on the open item (changed-since boundary, Who can open it,
// Until you stop it, Open/Copy/Stop sharing), share ask source line, pre-1132a unsourced note linking to Settings › Sharing,
// Esc returning focus to that row's Stop sharing button, and stopping link A leaving link B untouched (2 -> 1).
type StubMode = "owner" | "helper" | "failed";

async function stubConnectedArtifacts(page: import("@playwright/test").Page, opts: { theme: "dark" | "light"; mode: StubMode }) {
  const fixedNow = new Date("2026-12-21T07:30:00Z");
  await page.clock.setFixedTime(fixedNow);
  await page.addInitScript(
    ({ theme, mode, nowMs }: { theme: "dark" | "light"; mode: StubMode; nowMs: number }) => {
      localStorage.setItem("manut.theme", theme);
      localStorage.setItem("manut.artifacts", JSON.stringify({ publish: true }));
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const iso = (ms: number) => new Date(ms).toISOString();
      const shop = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
      const role = mode === "helper" ? "helper" : "owner";
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const cache = new Map<string, string>();
      const itemAtMs = nowMs - 60_000;
      const madeItems = [
        {
          id: "made-page-1",
          kind: "page",
          name: "Spring launch page",
          member: "pim",
          taskId: "task-1",
          createdAt: itemAtMs,
          body: { format: "markdown", text: "# Spring launch\nFresh arrivals this weekend." },
        },
        {
          id: "made-sheet-1",
          kind: "sheet",
          name: "Weekend prices",
          member: "ton",
          taskId: "task-2",
          createdAt: nowMs - 120_000,
          body: { format: "rows", rows: [["Item", "Price"], ["Tea", "45"]] },
        },
      ];
      let artifacts = [
        {
          id: "art-a",
          title: "Spring launch page",
          kind: "markdown",
          bytes: 1280,
          createdAt: itemAtMs - 300_000,
          url: "https://links.example/a/art-a.k",
          source: { made: "made-page-1", at: itemAtMs - 300_000 },
        },
        {
          id: "art-b",
          title: "Spring launch page",
          kind: "markdown",
          bytes: 1536,
          createdAt: itemAtMs,
          url: "https://links.example/a/art-b.k",
          source: { made: "made-page-1", at: itemAtMs },
        },
        {
          id: "art-legacy",
          title: "Old seasonal menu",
          kind: "html",
          bytes: 900,
          createdAt: nowMs - 86_400_000,
          url: "https://links.example/a/art-legacy.k",
        },
      ];
      let apprSeq = 0;
      const openReqs = new Map<string, { id: string; artifactId: string }>();
      let cbSeq = 0;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++cbSeq,
        invoke: async (cmd: string, args: { url?: string; method?: string; key?: string; text?: string; body?: string | null }) => {
          if (cmd === "windows_bootstrap") {
            return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
          }
          if (cmd === "api_session_read") {
            return JSON.stringify({
              v: 1,
              origin: "https://dev.manut.xyz",
              tenant: "apple:owner-1",
              deviceId: "device-1",
              accessToken: "access-1",
              refreshToken: "refresh-1",
              accessExpiresAt: nowMs + 3_600_000,
              signedInAt: nowMs,
            });
          }
          if (cmd === "shop_cache_write") return void cache.set(String(args.key), String(args.text));
          if (cmd === "shop_cache_read") return cache.get(String(args.key)) ?? null;
          if (cmd !== "api_request") return null;
          const url = new URL(String(args.url));
          const key = `${args.method} ${url.pathname}`;
          if (key === "GET /v1/shops") return reply(200, { shops: [{ ...shop, role }] });
          if (key === "POST /v1/shops/session") {
            return reply(200, {
              shop,
              role,
              account: { id: "owner-account-1" },
              session: { accessToken: "mos1.shop-a", expiresAt: iso(nowMs + 30 * 86_400_000) },
            });
          }
          if (key === "GET /v1/approvals") return reply(200, { state: "open", approvals: [] });
          if (key === "GET /v1/tasks") return reply(200, { tasks: [], next: null });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") {
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          }
          if (key === "GET /v1/made") return reply(200, { items: madeItems, next: null });
          if (key === "GET /v1/artifacts") {
            if (mode === "failed") return reply(503, { error: "unavailable" });
            return reply(200, {
              publishing: "on",
              skillPublishing: "feature_disabled",
              origin: "https://links.example",
              artifacts: structuredClone(artifacts),
            });
          }
          if (key === "POST /v1/artifacts/removal") {
            const body = JSON.parse(String(args.body)) as { id: string; title: string };
            const reqId = `remove-${++apprSeq}`;
            openReqs.set(reqId, { id: reqId, artifactId: body.id });
            return reply(200, {
              request: {
                id: reqId,
                kind: "command",
                revision: 1,
                createdAt: nowMs,
                expiresAt: nowMs + 600_000,
                detail: { action: "artifact.remove", tenant: shop.id, shopName: shop.name, artifactId: body.id, title: body.title },
                options: [
                  { id: "remove", label: "Remove", effect: "approve" },
                  { id: "keep", label: "Cancel", effect: "decline" },
                ],
              },
            });
          }
          if (key === "POST /v1/artifacts/removal/decision") {
            const body = JSON.parse(String(args.body)) as { approval: string; seenRevision: number; approve: boolean };
            return reply(200, {
              decision: {
                requestId: body.approval,
                optionId: body.approve ? "remove" : "keep",
                seenRevision: body.seenRevision,
                decidedBy: "owner-account-1",
                role: "owner",
                decidedAt: nowMs,
              },
            });
          }
          if (key === "POST /v1/artifacts/remove") {
            const body = JSON.parse(String(args.body)) as { id: string; approval: string };
            artifacts = artifacts.filter((a) => a.id !== body.id);
            return reply(200, { id: body.id });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    { theme: opts.theme, mode: opts.mode, nowMs: fixedNow.getTime() },
  );
}

for (const theme of ["dark", "light"] as const) {
  test(`UX #1132b: shared mark, Shared section, Esc focus return, and stopping one link (${theme} theme)`, async ({ page }, testInfo) => {
    await stubConnectedArtifacts(page, { theme, mode: "owner" });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await openMenuPage(page, "artifacts");

    const row = page.locator('[data-testid="made-item"][data-id="made-page-1"]');
    await expect(row).toBeVisible();
    await expect(row).toContainText("Shared · Anyone with the link · 2 links");
    // Unsourced legacy link attaches to neither item and is counted with a Settings › Sharing link.
    await expect(page.locator('[data-testid="made-item"][data-id="made-sheet-1"]')).not.toContainText("Shared");
    await expect(page.getByTestId("made-unsourced")).toContainText("1 shared link isn't tied to an item here.");
    await expect(page.getByTestId("made-unsourced-sharing")).toHaveText("Settings › Sharing");

    // Open the shared page to inspect its Shared section.
    await row.click();
    await expect(page.getByTestId("made-shared")).toBeVisible();
    await expect(page.getByTestId("made-shared-facts")).toContainText("Anyone with the link");
    await expect(page.getByTestId("made-shared-facts")).toContainText("Until you stop it");
    await expect(page.getByTestId("made-link-row")).toHaveCount(2);
    // Changed-since boundary: art-a (older) shows changed line; art-b (equal) does not.
    await expect(page.locator('[data-link-id="art-a"] [data-testid="made-link-changed"]')).toContainText("changed after it was shared");
    await expect(page.locator('[data-link-id="art-b"] [data-testid="made-link-changed"]')).toHaveCount(0);

    await page.setViewportSize({ width: 1280, height: 960 });
    await page.screenshot({ path: testInfo.outputPath(`ux-1132b-shared-${theme}.png`), fullPage: false });

    // Open Stop sharing on link A, verify inline ask and capture screenshot, then press Esc -> focus returns to A's Stop sharing button.
    const stopA = page.locator('[data-link-id="art-a"] [data-testid="made-link-stop"]');
    await stopA.click();
    await expect(page.getByTestId("made-link-ask")).toBeVisible();
    await expect(page.getByTestId("made-link-ask-body")).toContainText("Your item in Manut AI is kept");
    await expect(page.getByTestId("made-link-stop-no")).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath(`ux-1132b-stop-ask-${theme}.png`), fullPage: false });

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("made-link-ask")).toHaveCount(0);
    await expect(page.getByTestId("made-canvas")).toBeVisible();
    await expect(stopA).toBeFocused();

    // Stop link A for real: link B stays, count goes 2 -> 1, item stays, and the notice names the stopped link's time.
    await stopA.click();
    await page.getByTestId("made-link-stop-yes").click();
    await expect(page.getByTestId("made-links-note")).toContainText("Stopped sharing “Spring launch page” from");
    await expect(page.getByTestId("made-link-row")).toHaveCount(1);
    await expect(page.locator('[data-link-id="art-b"]')).toBeVisible();
    await expect(row).toContainText("Shared · Anyone with the link");
    await expect(row).not.toContainText("2 links");
  });
}

test("UX #1132b: helper owner_only shows no mark and failed links read shows Couldn't check sharing", async ({ page }) => {
  await stubConnectedArtifacts(page, { theme: "dark", mode: "helper" });
  await page.goto("/");
  await openMenuPage(page, "artifacts");
  await expect(page.locator('[data-testid="made-item"][data-id="made-page-1"]')).toBeVisible();
  await expect(page.getByTestId("made-link-mark")).toHaveCount(0);
  await expect(page.getByTestId("made-links-failed")).toHaveCount(0);
  await expect(page.getByTestId("made")).not.toContainText("Not shared");

  await stubConnectedArtifacts(page, { theme: "light", mode: "failed" });
  await page.goto("/");
  await openMenuPage(page, "artifacts");
  await expect(page.getByTestId("made-links-failed")).toContainText("Couldn't check sharing");
  await expect(page.getByTestId("artifacts-empty")).toHaveCount(0);
});
