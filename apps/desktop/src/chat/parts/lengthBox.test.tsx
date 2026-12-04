// The box against its length limit (item 324), drawn with react-dom/server. A draft holds at most 20,000 characters
// (app/drafts.ts), so the state past a limit, which only a paste reaches in the browser, is drawn here with a small limit.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { clearDrafts, setDraft } from "../../app/drafts";
import { Composer } from "./Composer";

const bot: Bot = { name: "buddy", display_name: "Buddy", is_default: true, model: "", provider: "", description: "", status: "online", running: false };
const draw = (over: Partial<Parameters<typeof Composer>[0]> = {}) => {
  setLang("en");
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
