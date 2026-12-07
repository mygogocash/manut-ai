import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// Voice on `/app/` in the mobile shell (item 346b), with the switch on (`?shell=1`) and the browser's Web Speech replaced by a
// stand-in the test drives: it says the words the browser would have heard (`__voice.hear`) and finishes reading aloud
// (`__voice.finishSpeaking`). Run on the four phone projects, as the shell's own specs are. What only a real microphone and a
// real voice can show is in docs/voice.md.

// `MANUT_SHELL_SHOTS=<folder>` also saves a picture of each place, for a person to look at (as shell.spec.ts does).
const shots = process.env.MANUT_SHELL_SHOTS;
const EMAIL = "noi@khaosoi.example";
const CODE = "123456";

type Voice = { starts: number; stops: number; aborts: number; spoken: string[] };
const voice = (page: Page) => page.evaluate(() => (window as unknown as { __voice: Voice }).__voice);
const hear = (page: Page, text: string) => page.evaluate((t) => (window as unknown as { __voice: { hear(t: string): void } }).__voice.hear(t), text);
const finishSpeaking = (page: Page) => page.evaluate(() => (window as unknown as { __voice: { finishSpeaking(): void } }).__voice.finishSpeaking());

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("manut.voice.lang", "en-US");
    const v = { starts: 0, stops: 0, aborts: 0, spoken: [] as string[], hear: (_text: string) => {}, finishSpeaking: () => {} };
    (window as unknown as { __voice: typeof v }).__voice = v;
    let current: { onresult: ((e: unknown) => void) | null } | null = null;
    let utter: { onend?: (() => void) | null } | null = null;
    class Rec {
      onstart: (() => void) | null = null;
      onresult: ((e: unknown) => void) | null = null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        v.starts += 1;
        current = this;
        setTimeout(() => this.onstart?.(), 0);
      }
      stop() {
        v.stops += 1;
        setTimeout(() => this.onend?.(), 0);
      }
      abort() {
        v.aborts += 1;
        current = null;
      }
    }
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = Rec;
    v.hear = (text) => current?.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: false })] });
    (window as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = class {
      text: string;
      onend: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    };
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => [],
        cancel: () => void (utter = null),
        speak: (u: { text: string; onend?: (() => void) | null }) => {
          v.spoken.push(u.text);
          utter = u;
        },
      },
    });
    v.finishSpeaking = () => {
      const u = utter;
      utter = null;
      u?.onend?.();
    };
  });
});

async function signIn(page: Page) {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByTestId("phone-home-needs").waitFor();
}

/** Approves what this person may decide, in Needs you, so that nothing waits for them and voice can be talked to. */
async function settleMine(page: Page) {
  await page.getByTestId("phone-home-needs").tap();
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await approve.first().waitFor();
  for (let left = await approve.count(); left > 0; left = await approve.count()) {
    await approve.first().tap();
    await expect(approve).toHaveCount(left - 1);
  }
  await page.getByTestId("shell-tab-manut").tap();
  // The conversation draws its requests as they were asked, and is read after the tab opens: Call is refused while one still
  // waits for this person, so wait until none of its cards offers Approve.
  await page.getByTestId("companion-thread").waitFor();
  await expect(page.getByTestId("companion-thread").getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  // A decision still on its way shows "Approving", which the check above does not match, and the thread counts it as waiting for
  // this person: Call pressed then is turned off again. Wait until no card is mid-decision.
  await expect(page.getByTestId("companion-thread").getByRole("button", { name: /^Approving/ })).toHaveCount(0);
}

const scaleText = async (page: Page, factor: number) => {
  await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), factor);
  await setTextScale(page, factor);
};
const unroll = (page: Page) =>
  page.addStyleTag({ content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }" });

test("Home offers Voice in its top right, which opens the Manut chat", async ({ page }, info) => {
  await signIn(page);
  if (shots) await page.screenshot({ path: `${shots}/voice-home-${info.project.name}.png`.replace(/[^\w%./-]+/g, "_") });
  await expect(page.getByTestId("home-voice")).toBeVisible();
  await page.getByTestId("home-voice").tap();
  await expect(page.getByTestId("phone-title")).toContainText("Manut");
  await expect(page.getByTestId("chat-call")).toBeVisible();
});

test("Call asks before audio leaves the device, sends what is said on a pause, reads the answer aloud and listens again", async ({ page }) => {
  await signIn(page);
  await settleMine(page);
  await page.getByTestId("chat-call").tap();
  // the browser's speech service is the person's yes to give, once, before it listens at all
  const card = page.getByTestId("voice-consent");
  await expect(card).toBeVisible();
  expect((await voice(page)).starts).toBe(0);
  await page.getByTestId("voice-consent-yes").tap();
  await expect(page.getByTestId("voice-mode-line")).toContainText("Listening in English");
  expect((await voice(page)).starts).toBe(1);
  await expect(page.getByTestId("chat-call")).toHaveAttribute("aria-pressed", "true");
  await hear(page, "how is the shop doing");
  await expect(page.getByTestId("voice-mode-line")).toContainText("how is the shop doing");
  // the 1.8 second pause sends it, through the chat's own composer road: it appears as the person's message
  await expect(page.getByTestId("companion-thread").getByText("how is the shop doing")).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await voice(page)).spoken.length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId("voice-mode-line")).toContainText("Reading the answer aloud");
  await finishSpeaking(page);
  await expect.poll(async () => (await voice(page)).starts).toBe(2);
  await page.getByTestId("voice-stop").tap();
  await expect(page.getByTestId("voice-mode-line")).toHaveCount(0);
  await expect(page.getByTestId("chat-call")).toHaveAttribute("aria-pressed", "false");
});

test("the microphone puts the words in the box after what was typed, and sends nothing", async ({ page }) => {
  await signIn(page);
  await settleMine(page);
  const box = page.getByLabel("Message Manut");
  await box.fill("Remind me");
  const messages = () => page.getByTestId("companion-thread").locator("[data-message]").count();
  const before = await messages();
  await page.getByTestId("chat-mic").tap();
  await page.getByTestId("voice-consent-yes").tap();
  await expect(page.getByTestId("voice-mic-line")).toContainText("Listening in English");
  await hear(page, "to call the florist");
  await expect(box).toHaveValue("Remind me to call the florist");
  await box.press("Escape");
  await expect(page.getByTestId("chat-mic")).toHaveAttribute("aria-pressed", "false");
  await expect(box).toHaveValue("Remind me to call the florist");
  expect(await messages()).toBe(before);
});

test("the rule: with a request waiting, Call says there is something to approve and listens to nothing, and nothing heard answers it", async ({ page }) => {
  await signIn(page);
  await page.getByTestId("shell-tab-manut").tap();
  await expect(page.getByTestId("companion-ask").first()).toBeVisible();
  // no microphone in the box while a request waits for this person
  await expect(page.getByTestId("chat-mic")).toHaveCount(0);
  await page.getByTestId("chat-call").tap();
  await expect(page.getByTestId("voice-mode-line")).toContainText("There is something to approve");
  const heard = await voice(page);
  expect(heard.starts).toBe(0);
  expect(heard.spoken).toHaveLength(1);
  const waiting = await page.getByRole("button", { name: "Approve", exact: true }).count();
  await hear(page, "yes, approve it");
  await page.waitForTimeout(2500);
  expect(await page.getByRole("button", { name: "Approve", exact: true }).count()).toBe(waiting);
  expect((await voice(page)).starts).toBe(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the consent card and the line over the box fit the screen at every text size, ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page);
    await settleMine(page);
    await page.getByTestId("chat-call").tap();
    await page.getByTestId("voice-consent").waitFor();
    if (shots) await page.screenshot({ path: `${shots}/voice-consent-${info.project.name}-${scheme}.png`.replace(/[^\w%./-]+/g, "_") });
    const screen = page.viewportSize()?.width ?? 0;
    await unroll(page);
    for (const scale of TEXT_SCALES) {
      await scaleText(page, scale);
      expect.soft(await findProblems(page, screen), `consent at ${percent(scale)} text on a ${screen}px screen (${info.project.name})`).toEqual([]);
    }
    await scaleText(page, 1);
    await page.getByTestId("voice-consent-yes").tap();
    await page.getByTestId("voice-mode-line").waitFor();
    if (shots) await page.screenshot({ path: `${shots}/voice-line-${info.project.name}-${scheme}.png`.replace(/[^\w%./-]+/g, "_") });
    for (const scale of TEXT_SCALES) {
      await scaleText(page, scale);
      expect.soft(await findProblems(page, screen), `the line at ${percent(scale)} text on a ${screen}px screen (${info.project.name})`).toEqual([]);
    }
  });
}
