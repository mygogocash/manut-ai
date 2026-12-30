// Where a drawing is offered, and where never (Markdown.tsx, Bubble.tsx, Drawing.tsx): Show drawing under a finished
// answer's html or svg block in a chat's timeline, the size cap's words instead of the button, the four languages, and
// the guards that keep a drawing out of an ask, an approval card, Needs you, a task, a run and the phone, and keep the app
// deaf to a frame. The card itself reads the drawing with the browser's parser, so it is walked in e2e/chat-drawing.ts.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, afterEach, describe, expect, it } from "vitest";
import { markdownRenderer } from "../parts/Markdown";

// Markdown loads its renderer on first use (item rfb3); these tests draw it at once, so it is loaded first.
beforeAll(() => markdownRenderer.load());
import { clearDrafts, draftLeftOut, getDraft, MAX_DRAFT, setDraft } from "../../app/drafts";
import { LANGS, setLang, t } from "../../i18n";
import { listenForWords } from "../parts/boxWords";
import { Markdown } from "../parts/Markdown";
import { buildDrawingFixPrompt, DrawableCode, DrawingChatContext, populateComposerWithFix } from "./Drawing";
import { DRAWING_MAX_BYTES } from "./drawingDoc";

const fence = (lang: string, body: string) => "Here it is:\n\n```" + lang + "\n" + body + "\n```\n";
const CHART = '<svg viewBox="0 0 100 50"><rect width="40" height="30" fill="#4DA3FF"/></svg>';
const html = (md: string, by?: string) => renderToStaticMarkup(<Markdown text={md} drawingsBy={by} />);

describe("which blocks offer a drawing", () => {
  afterEach(() => setLang("en"));

  it("an html or an svg block of an answer in a chat's timeline offers Show drawing under it, and keeps its code and Copy", () => {
    for (const lang of ["html", "svg"]) {
      const out = html(fence(lang, CHART), "Kami");
      expect(out, lang).toContain('data-testid="drawing-show"');
      expect(out).toContain("Show drawing");
      expect(out).toContain('aria-expanded="false"');
      expect(out).toContain('data-testid="copy-code"');
      expect(out).toContain("&lt;svg viewBox");
      // nothing is drawn until the person presses Show
      expect(out).not.toContain("<iframe");
      expect(out).not.toContain('data-testid="drawing-card"');
    }
  });

  it("no other block does, and no block at all where no chat's timeline asked", () => {
    for (const lang of ["js", "xml", "tsx", "", "text"]) expect(html(fence(lang, CHART), "Kami"), lang).not.toContain("drawing-show");
    expect(html(fence("html", CHART))).not.toContain("drawing-show");
    expect(html(fence("html", CHART), "")).not.toContain("drawing-show");
    // inline HTML in prose is text, as before
    expect(html(`a ${CHART} b`, "Kami")).not.toContain("drawing-show");
  });

  it("a block over 256 KiB says it is too large instead of offering Show", () => {
    const big = html(fence("html", "<p>" + "x".repeat(DRAWING_MAX_BYTES) + "</p>"), "Kami");
    expect(big).toContain('data-testid="drawing-too-big"');
    expect(big).toContain("Too large to show as a drawing (over 256 KB).");
    expect(big).not.toContain("drawing-show");
  });

  it("speaks ko, ja and zh", () => {
    for (const [lang, show] of [
      ["ko", "그림 보기"],
      ["ja", "図を表示"],
      ["zh", "显示图"],
    ] as const) {
      setLang(lang);
      expect(html(fence("svg", CHART), "Kami"), lang).toContain(show);
    }
  });
});

const SRC = join(__dirname, "../..");
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(tsx?|mjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

describe("where a drawing never appears", () => {
  it("only a chat's timeline names who drawings are by, and only a finished answer's bubble passes it on", () => {
    const passing = files(SRC)
      .filter((f) => /drawingsBy=/.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f))
      .sort();
    // asks and approval cards (chat/cards), Needs you, tasks, runs, the agent-to-agent chat and the phone (apps/web) render
    // markdown without it
    // Markdown.tsx only forwards the prop to its lazy renderer (MarkdownRender.tsx), which holds the rule below
    expect(passing).toEqual(["chat/parts/Bubble.tsx", "chat/parts/Markdown.tsx", "chat/parts/Timeline.tsx"]);
    const bubble = readFileSync(join(SRC, "chat/parts/Bubble.tsx"), "utf8");
    expect(bubble).toContain("<Markdown text={shown} drawingsBy={streaming ? undefined : drawingsBy} />");
    expect(readFileSync(join(SRC, "chat/parts/MarkdownRender.tsx"), "utf8")).toContain("if (!drawingsBy || !drawableFence(fenceOf(node))) return block;");
  });

  it("the drawing's parts never listen to a frame or send it anything", () => {
    for (const f of ["Drawing.tsx", "live.ts", "sanitize.ts", "drawingDoc.ts"]) {
      const text = readFileSync(join(__dirname, f), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*\*[\s\S]*?\*\//g, "");
      expect(text, f).not.toMatch(/addEventListener\(\s*["']message|onmessage|postMessage|contentWindow|contentDocument|\.eval\(|new Function/);
    }
  });
});

describe("user-gated Try fixing on failed drawings", () => {
  const SECRET = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");

  afterEach(() => {
    setLang("en");
    clearDrafts();
  });

  it("masks secrets, multi-line PEM blocks, control chars, and bidi before building a drawing fix prompt", () => {
    const pemBegin = ["-----BEGIN", "EC PRIVATE KEY-----"].join(" ");
    const pemEnd = ["-----END", "EC PRIVATE KEY-----"].join(" ");
    const pemLine = "MHcCAQEEIPayloadSecretBodyLine0123456789ABCDEF0123456789";
    for (const reason of ["too_big", "empty", "too_many", "unsafe"] as const) {
      const prompt = buildDrawingFixPrompt({
        reason,
        by: "Kami\u202E",
        code: `<svg data-token="${SECRET}">\n${pemBegin}\n${pemLine}\n${pemEnd}\n<script>\x07alert(1)</script></svg>`,
      });
      expect(prompt, reason).not.toContain(SECRET);
      expect(prompt, reason).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
      expect(prompt, reason).not.toContain(pemLine);
      expect(prompt, reason).not.toContain("\x07");
      expect(prompt, reason).not.toContain("\u202E");
      expect(prompt, reason).toContain("U+202E");
      expect(prompt.length, reason).toBeGreaterThan(20);
      expect(prompt.length, reason).toBeLessThanOrEqual(800);
    }
  });

  it("shows Try fixing for an oversized drawing inside a chat context, and omits it outside a chat", () => {
    const bigCode = "<p>" + "x".repeat(DRAWING_MAX_BYTES) + "</p>";
    const outside = renderToStaticMarkup(<DrawableCode code={bigCode} by="Kami"><pre /></DrawableCode>);
    expect(outside).not.toContain('data-testid="drawing-try-fix"');

    const inside = renderToStaticMarkup(
      <DrawingChatContext.Provider value="buddy">
        <DrawableCode code={bigCode} by="Kami"><pre /></DrawableCode>
      </DrawingChatContext.Provider>,
    );
    expect(inside).toContain('data-testid="drawing-try-fix"');
    expect(inside).toContain(">Try fixing<");
  });

  it("populates the chat box with masked text for user review and never sends automatically", () => {
    const received: string[][] = [];
    const stop = listenForWords("buddy", (words) => received.push([...words]));
    try {
      const handed = populateComposerWithFix("buddy", `Fix error with ${SECRET}`);
      expect(handed).toBe(true);
      expect(received).toHaveLength(1);
      expect(received[0][0]).not.toContain(SECRET);
      expect(received[0][0]).toContain("••••");
    } finally {
      stop();
    }

    // Without a mounted box, falls back to putWordsBack preserving near-cap user draft whole while masking & capping
    const longUserDraft = "M".repeat(MAX_DRAFT - 100);
    const filler = "please inspect the refused drawing output. ".repeat(30);
    setDraft("kami", longUserDraft);
    const handedOff = populateComposerWithFix("kami", `Fix error with ${SECRET} and ${filler}`);
    expect(handedOff).toBe(false);
    const saved = getDraft("kami");
    expect(saved).not.toContain(SECRET);
    expect(saved).toContain(longUserDraft);
    expect(draftLeftOut("kami")).toBe(true);
  });

  it("speaks Try fixing in all five languages", () => {
    const bigCode = "<p>" + "x".repeat(DRAWING_MAX_BYTES) + "</p>";
    for (const lang of LANGS) {
      setLang(lang);
      const out = renderToStaticMarkup(
        <DrawingChatContext.Provider value="buddy">
          <DrawableCode code={bigCode} by="Kami"><pre /></DrawableCode>
        </DrawingChatContext.Provider>,
      );
      expect(out, lang).toContain(t("dw.tryFix"));
    }
  });
});
