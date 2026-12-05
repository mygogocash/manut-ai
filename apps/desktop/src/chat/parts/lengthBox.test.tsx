// The box against its length limit (item 324), drawn with react-dom/server. A draft holds at most 20,000 characters
// (app/drafts.ts), so the state past a limit, which only a paste reaches in the browser, is drawn here with a small limit.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { clearDrafts, putWordsBack, setDraft } from "../../app/drafts";
import { Composer } from "./Composer";

const bot: Bot = { name: "buddy", display_name: "Buddy", is_default: true, model: "", provider: "", description: "", status: "online", running: false };
const draw = (over: Partial<Parameters<typeof Composer>[0]> = {}, lang: "en" | "ja" | "ko" | "zh" = "en") => {
  setLang(lang);
  return renderToString(createElement(Composer, { bot, running: false, offline: false, onSend: () => undefined, onStop: () => undefined, ...over }));
};
const tagOf = (html: string, id: string) => new RegExp(`<[^<]*data-testid="${id}"[^>]*>`).exec(html)?.[0] ?? "";

afterEach(() => clearDrafts());

describe("the box near and past its limit", () => {
  it("has no counter and no limit without one: a coding session's box takes what is pasted", () => {
    setDraft("buddy", "a".repeat(5_000));
    const html = draw();
    expect(html).not.toContain("composer-count");
    expect(tagOf(html, "send")).not.toContain("disabled");
  });

  it("past the limit keeps every word, Send waits, and the words can go as a file where the chat takes files", () => {
    setDraft("buddy", "a".repeat(101));
    const html = draw({ maxChars: 100, onSendFiles: async () => true });
    expect(html).toContain(`>${"a".repeat(101)}</textarea>`);
    expect(html).toContain('<span class="bx-count over" aria-hidden="true" data-testid="composer-count">101 / 100</span>');
    expect(tagOf(html, "send")).toContain('disabled=""');
    expect(html).toMatch(/role="alert" data-testid="composer-too-long"><span>Longer than a message can be \(100 characters\)\. Attach it as a file instead\.<\/span>/);
    expect(tagOf(html, "composer-as-file")).toMatch(/^<button/);
  });

  it("offers no file where the box takes none, and says the limit all the same", () => {
    setDraft("buddy", "a".repeat(101));
    const html = draw({ maxChars: 100 });
    expect(html).toContain('data-testid="composer-too-long"');
    expect(html).not.toContain("composer-as-file");
  });

  it("at the limit, Send still goes: the limit is the most a message holds", () => {
    setDraft("buddy", "a".repeat(100));
    const html = draw({ maxChars: 100 });
    expect(html).toContain('<span class="bx-count" aria-hidden="true" data-testid="composer-count">100 / 100</span>');
    expect(tagOf(html, "send")).not.toContain("disabled");
    expect(html).not.toContain("composer-too-long");
  });
});

describe("the box when its draft came back short of some words (item 324)", () => {
  // the words of a file made by Attach as file are put back as the chat's draft when its person leaves: a draft holds less than one such
  // file does, so the box says so when they come back
  const leave = () => putWordsBack("buddy", ["a".repeat(20_001)], "then summarise it");

  it("says so in one alert under the box, with the words that did fit in it", () => {
    leave();
    const html = draw();
    expect(html).toContain('role="alert" data-testid="composer-left-out">Your text was too long to keep as a draft, so the end of it was left out.</div>');
    expect(html).toContain("then summarise it</textarea>");
  });

  it("says nothing when the words all fit, or when no file's words were put back", () => {
    putWordsBack("buddy", ["a short file"], "then summarise it");
    expect(draw()).not.toContain("composer-left-out");
    clearDrafts();
    setDraft("buddy", "a typed draft");
    expect(draw()).not.toContain("composer-left-out");
  });

  it("says nothing once the draft is no longer the one that came back, and nothing in another chat's box", () => {
    leave();
    setDraft("buddy", "something else");
    expect(draw()).not.toContain("composer-left-out");
    leave();
    expect(draw({ bot: { ...bot, name: "kami" } })).not.toContain("composer-left-out");
  });

  it("says it in each language", () => {
    leave();
    for (const [lang, words] of [
      ["ja", "テキストが長すぎて下書きに残せなかったため、最後の部分は含まれていません。"],
      ["ko", "텍스트가 너무 길어 임시 저장에 다 담지 못해서 끝부분이 빠졌어요."],
      ["zh", "文字太长，无法完整存为草稿，所以结尾的部分被省略了。"],
    ] as const) {
      expect(draw({}, lang), lang).toContain(`data-testid="composer-left-out">${words}</div>`);
    }
  });
});
