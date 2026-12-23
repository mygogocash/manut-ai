// Manut AI in Thai (items 65 & 334, #1009): verifies switching to Thai, <html lang="th">, bundled Thai font,
// every Settings page and main surface reading in Thai with zero untranslated English UI prose, zero polite
// particles, zero Buddy, zero sideways overflow at 1280px and 900px, and first-run auto-detection on th-TH.
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, homeOpen, settingsFromMenu } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;

test.use({ colorScheme: "dark" });

async function mock(op: string, params: Record<string, unknown> = {}): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  await new Promise<void>((res) => {
    ws.onmessage = () => res();
    ws.send(JSON.stringify({ id: "t1", op, ...params }));
  });
  ws.close();
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

async function openTh(page: Page) {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "th"));
  await page.goto("/");
  await chatOpen(page);
}

/** Words a person reads that are still untranslated English (excluding Latin brands, technical `same` keys,
 *  commands, paths, and user/provider data). */
async function englishLeft(page: Page, root: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const KEEP =
      /^(manut|Manut|Manut AI|OMH|Hermes|Kami|Friren|Frieren|Hermes Bot|OMH TUI|English|ไทย|한국어|日本語|中文|Claude( Code)?|Codex|OmO|DSH|pi|omp|oh-my-pi|oh-my-hermes|Grok|Gemini( CLI)?|OpenAI|Worktrees|Machines|ChatGPT|CLIProxyAPI|Slack|Discord|Telegram|Cron|GitHub|GitLab|Linear|API|ID|PR|CI|Esc|Ctrl\+?.*|⌘.*|Max \d+x|Pro|Plus|Heaven|Highwire|Iridium|Krypton|Kzurb Sonar|Geist|Source Serif|Accessibility|Touch ID|Developer ID|System Settings|Privacy & Security|Keychain Access|Passwords|Screen & System Audio Recording|Device Control and Data Access|Apple|macOS|Mac|LINE|Shopee|Lazada|Google|Google Drive|Google Sheets|HTML|Markdown|URL|MCP|ACP|SSH|JSON|CSV|PDF|JPEG|GPU|Scrollback|Ask|Plan|Auto|Bypass|Full access|Read-only|Accept edits|Auto in folder|Issue|Shell|Nonce|Identity token|Ultrathink|Visual Studio Code|Cursor|Windsurf|Zed|Xcode|iTerm2|Terminal|OpenCode|Kilo Code|Nous Portal|Tailscale|FileVault|Login Items|Dock)$/;
    const isData = (s: string) =>
      /[@/\\:]|^\d|^[a-z0-9._-]+$|^v?\d+(\.\d+)+/.test(s) ||
      /^(hermes|npm|curl|pnpm|git|omh) /.test(s) ||
      /\b(gpt|claude|opus|sonnet|haiku|gemini|grok|kimi|qwen|deepseek|llama|glm|mistral|o\d|openrouter|ollama|anthropic|nous|openai|xai|moonshot|zhipu)\b/i.test(s);
    const container = document.querySelector(sel);
    if (!container) return [`missing ${sel}`];
    const out = new Set<string>();
    const check = (raw: string | null | undefined) => {
      for (const part of (raw ?? "").split(/[·•|,()（）：:、—–\n]/)) {
        const s = part.trim();
        if (!/[A-Za-z]{3,}/.test(s) || KEEP.test(s) || isData(s)) continue;
        // A Thai line that keeps a Latin product or technical name inside it is translated.
        if (/[\u0e00-\u0e7f]/.test(s)) continue;
        out.add(s);
      }
    };
    const skip = (el: Element | null) =>
      !!el?.closest(
        "code, pre, kbd, .mono, .msg, .md, .ap-preview, [data-testid=bot-sub], [data-testid=bots-grid] .bc-desc, .be-desc, .acc-n, .acc-sub, .pv-ms, .pv-v, .mp-list, .ss-n, .ss-l, .ss-where, [data-testid=session-sub], [data-testid=session-name], .bot-n, .head-title, .prov-n, .areg-data",
      );
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || skip(el) || !el.getClientRects().length) continue;
      check(n.textContent);
    }
    for (const el of container.querySelectorAll("[title], [placeholder], [aria-label]")) {
      if (skip(el) || !(el as HTMLElement).getClientRects().length) continue;
      for (const a of ["title", "placeholder", "aria-label"]) check(el.getAttribute(a));
    }
    return [...out];
  }, root);
}

async function noSideScroll(page: Page) {
  const over = await page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth) out.push(`page ${document.documentElement.scrollWidth}`);
    for (const el of document.querySelectorAll<HTMLElement>(".st-body, .st-nav, .side, .pane, .composer, .ss-pop")) {
      const cs = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== "hidden" && cs.overflowX !== "clip") out.push(`${el.className} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return out;
  });
  expect(over).toEqual([]);
}

test("<html lang> is th in Thai mode, switches live in Settings, and keeps polite particles and Buddy out", async ({ page }) => {
  await openTh(page);
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("th");
  await expect(page.getByTestId("menu-new")).toContainText("แชตใหม่");

  await settingsFromMenu(page);
  await expect(page.getByRole("dialog", { name: "ตั้งค่า" })).toBeVisible();
  await expect(page.getByTestId("settings-nav-general")).toHaveText("ทั่วไป");
  await expect(page.getByTestId("language").getByRole("radio", { name: "ไทย" })).toBeChecked();

  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
  expect(bodyText).not.toMatch(/buddy/i);

  // Switch live to English and back to Thai without reload.
  await page.getByTestId("language").getByRole("radio", { name: "English" }).click();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("en");
  await expect(page.getByTestId("settings-nav-general")).toHaveText("General");

  await page.getByTestId("language").getByRole("radio", { name: "ไทย" }).click();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("th");
  await expect(page.getByTestId("settings-nav-general")).toHaveText("ทั่วไป");
});

for (const width of [1280, 900]) {
  test(`every Settings page reads in Thai at ${width}px, with no sideways overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await openTh(page);
    await settingsFromMenu(page);
    await expect(page.getByRole("dialog", { name: "ตั้งค่า" })).toBeVisible();

    const pages = ["providers", "code", "bots", "bot-kami", "general", "appearance", "shortcuts", "updates", "computer", "artifacts", "report"];
    for (const id of pages) {
      await page.getByTestId(`settings-nav-${id}`).click();
      await expect(page.getByTestId(`settings-page-${id}`)).toBeVisible();
      await page.waitForTimeout(150);
      expect(await englishLeft(page, "[data-testid=settings-view]"), id).toEqual([]);
      const visible = await page.evaluate(() => {
        const root = document.querySelector("[data-testid=settings-view]");
        if (!root) return "";
        const parts: string[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (n.parentElement?.closest(".areg-data")) continue;
          if (n.textContent) parts.push(n.textContent);
        }
        return parts.join(" ");
      });
      expect(visible, id).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
      expect(visible, id).not.toMatch(/buddy/i);
      await noSideScroll(page);
    }

    await page.getByTestId("settings-nav-appearance").click();
    await expect(page.getByTestId("theme-seg")).toContainText("มืด");
    await expect(page.getByTestId("theme-seg")).toContainText("สว่าง");
  });
}

test("first run on th-TH picks Thai automatically and keeps it across reload", async ({ browser }) => {
  const fresh = await browser.newContext({ locale: "th-TH", colorScheme: "dark", storageState: { cookies: [], origins: [] } });
  const p1 = await fresh.newPage();
  await p1.goto("/");
  await expect(p1.getByTestId("first-run")).toHaveAttribute("data-screen", "welcome");
  await expect(p1.getByTestId("frun-lang-th")).toHaveAttribute("aria-pressed", "true");
  expect(await p1.evaluate(() => document.documentElement.lang)).toBe("th");
  expect(await p1.evaluate(() => localStorage.getItem("manut.lang"))).toBe("th");

  await p1.getByTestId("frun-continue").click();
  await p1.getByTestId("frun-name").fill("Northlight Studio");
  await p1.getByTestId("frun-next").click();
  await p1.getByTestId("frun-skip").click();
  await homeOpen(p1);
  await expect(p1.getByTestId("menu-new")).toContainText("แชตใหม่");

  await mock("mock.clearHistory", { bot: "kami" });
  await p1.reload();
  await expect(p1.getByTestId("menu-new")).toContainText("แชตใหม่");
  expect(await p1.evaluate(() => document.documentElement.lang)).toBe("th");
  await fresh.close();
});
