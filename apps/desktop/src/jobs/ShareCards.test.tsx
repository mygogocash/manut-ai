// The share card from props alone (item 246), drawn with react-dom/server as the reach cards are (ReachCards.test.tsx): it shows
// exactly what a yes publishes, whole (the file's name, kind and size, and its text, masked as the app shows any text), the no
// before the yes, how long it waits, the line each settled state collapses to, and why a press was not taken. What a press does is
// shareChats.test.ts's.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { utf8Bytes } from "../runtime/artifacts";
import { withoutTags } from "../testkit/html";
import type { ShareAsk } from "./shareBlocks";
import { ShareCardView, shareRefusedWords } from "./ShareCards";

afterEach(() => setLang("en"));

const draw = (el: ReturnType<typeof createElement>) => renderToString(el).replace(/<!-- -->/g, "");
const ENTITIES: Record<string, string> = { "&#x27;": "'", "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">" };
// react-dom's escapes undone in one pass, so the `&amp;lt;` it writes for a page's own `&lt;` reads back as `&lt;`: one replace per
// escape would undo it twice, into a `<` the page does not have (CodeQL's js/double-escaping)
const text = (html: string) => withoutTags(html).replace(/&(?:#x27|quot|amp|lt|gt);/g, (e) => ENTITIES[e] ?? e);
const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
// a long page, so the card is seen to show all of it, its last line included, with HTML's own escapes in it, which the card shows as
// they are written: they are what is published
const PAGE = `<!doctype html>\n<h1>Somtam Northlight Studio</h1>\n${Array.from({ length: 300 }, (_, i) => `<p>Dish ${i + 1}: 60 baht</p>`).join("\n")}\n<p>Sticky rice &amp; mango &lt;new&gt;</p>\n<footer>Open 10:00 to 21:00</footer>\n`;
const ASK: ShareAsk = {
  asker: "s1",
  path: "pages/menu.html",
  plan: { shop: "pilot:northlight", title: "Menu", kind: "html", text: PAGE, bytes: utf8Bytes(PAGE) },
  expiresAt: 0,
};

describe("the share card", () => {
  it("shows the file, its kind and size, and its whole text, with Don't publish before Publish", () => {
    const html = draw(createElement(ShareCardView, { ask: ASK }));
    const words = text(html);
    expect(words).toContain("Kit asks to publish “Menu” as a public link");
    expect(words).toContain("Filepages/menu.html");
    expect(words).toContain("KindHTML page");
    expect(words).toContain(`Size${(utf8Bytes(PAGE) / 1024).toFixed(1)} KB`);
    expect(words).toContain(PAGE.trim());
    expect(words).toContain("This is exactly what would be published, read from pages/menu.html in this lane.");
    expect(words).toContain("It closes unanswered after 15 minutes, and then nothing is published.");
    expect(html.indexOf('data-testid="share-no"')).toBeLessThan(html.indexOf('data-testid="share-yes"'));
    expect(words).toMatch(/Don't publish.*Publish/);
  });

  it("shows the text as the app shows any text: a key masked, a character that hides or reorders text marked", () => {
    const tricky: ShareAsk = { ...ASK, plan: { ...ASK.plan, title: "Menu‮", text: `<p>price​40</p>\n<!-- ${KEY} -->` } };
    const html = draw(createElement(ShareCardView, { ask: tricky }));
    expect(html).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(text(html)).toContain("<p>price⟨U+200B⟩40</p>");
    expect(text(html)).toContain("Kit asks to publish “Menu⟨U+202E⟩” as a public link");
  });

  it("holds both buttons while a press is on its way, and says why a press was not taken", () => {
    const busy = draw(createElement(ShareCardView, { ask: ASK, busy: true, error: shareRefusedWords("expired") }));
    expect(busy).toMatch(/disabled=""[^>]*data-testid="share-no"/);
    expect(busy).toMatch(/disabled=""[^>]*data-testid="share-yes"/);
    expect(text(busy)).toContain("Nobody answered in time, so it closed. Nothing was published.");
  });

  it("collapses to one line once settled, taken back, or out of time", () => {
    const line = (props: Partial<Parameters<typeof ShareCardView>[0]>) => text(draw(createElement(ShareCardView, { ask: ASK, ...props })));
    expect(line({ done: "yes", url: "https://links.example/a/x" })).toBe("✓Published “Menu”: https://links.example/a/x");
    expect(line({ done: "yes", url: null })).toBe("✓Published “Menu” as a public link. It is on the Artifacts page.");
    expect(line({ done: "yes", failed: "This shop has 50 links, the most it can hold. Remove one first." })).toBe("!Not published: This shop has 50 links, the most it can hold. Remove one first.");
    expect(line({ done: "unknown" })).toBe("!Publishing outcome unknown. Check the Artifacts page before trying again.");
    expect(line({ done: "no" })).toBe("–Not published: you said no to “Menu”.");
    expect(line({ done: "gone", why: "expired" })).toBe("–Not published: nobody answered in time.");
    expect(line({ done: "gone", why: "moved_on" })).toBe("–Not published: the chat moved on before it was answered.");
    expect(line({ done: "gone", why: "chat_ended" })).toBe("–Not published: the chat ended before it was answered.");
    expect(line({ done: "gone", why: "switched_off" })).toBe("–Not published: publishing public links was turned off.");
    expect(line({ done: "gone", why: "closed" })).toBe("–Not published: it was closed unanswered.");
    // its time is up and nobody pressed: shown closed, with no button left to press
    const late = draw(createElement(ShareCardView, { ask: ASK, expired: true }));
    expect(text(late)).toBe("–Not published: nobody answered in time.");
    expect(late).not.toContain('data-testid="share-yes"');
  });

  it("says each refusal of a press in the person's language", () => {
    expect(shareRefusedWords("already_decided")).toBe("This was already answered.");
    expect(shareRefusedWords("switched_off")).toBe("Publishing public links is off on this Mac, so nothing was published.");
    expect(shareRefusedWords("busy")).toBe("Your answer is on its way.");
    expect(shareRefusedWords("odd")).toBe("Not taken (odd).");
    setLang("ja");
    expect(shareRefusedWords("expired")).toBe("時間内に答えがなかったため閉じました。何も公開されていません。");
    const html = draw(createElement(ShareCardView, { ask: ASK }));
    expect(text(html)).toContain("Kit が「Menu」を公開リンクとして公開したいと言っています");
  });
});
