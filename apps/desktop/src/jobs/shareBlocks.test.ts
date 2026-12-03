// Item 246's share block, as pure functions over text: what an answer asks (one file, by path and an optional title, and nothing
// else), what the chat hides while it streams, which file of the lane a path names, and the words the agent is told.
import { describe, expect, it } from "vitest";
import {
  heardText,
  hideShareBlocks,
  laneRelative,
  SHARE_ANSWER,
  SHARE_HEAD,
  SHARE_KEYS,
  shareNote,
  shareOutcome,
  shareReply,
  withoutShareNote,
  withShareNote,
  type ShareHeard,
} from "./shareBlocks";

const fence = (body: string) => `\`\`\`manut-share\n${body}\n\`\`\``;
const block = (o: unknown) => fence(JSON.stringify(o));

describe("what an answer asks", () => {
  it("is nothing without a share block, and nothing for one quoted or shown inside another fence", () => {
    expect(shareOutcome("I made the price list page.")).toEqual({ kind: "none" });
    expect(shareOutcome(`> ${block({ path: "a.html" })}`)).toEqual({ kind: "none" });
    expect(shareOutcome(`To ask, write:\n\n\`\`\`\`markdown\n${block({ path: "a.html" })}\n\`\`\`\``)).toEqual({ kind: "none" });
  });

  it("is one file, by its path and an optional title", () => {
    expect(shareOutcome(`Here it is.\n\n${block({ path: "pages/menu.html" })}`)).toEqual({ kind: "request", request: { path: "pages/menu.html" } });
    expect(shareOutcome(block({ path: " docs/hours.md ", title: "  Opening hours " }))).toEqual({
      kind: "request",
      request: { path: "docs/hours.md", title: "Opening hours" },
    });
  });

  it.each([
    ["not JSON", fence("{path: menu.html}"), { why: "json" }],
    ["a list", block([{ path: "a.html" }]), { why: "shape" }],
    ["the text to publish", block({ path: "a.html", text: "<h1>other</h1>" }), { why: "key", key: "text" }],
    ["a shop", block({ path: "a.html", shop: "pilot:other" }), { why: "key", key: "shop" }],
    ["an answer of its own", block({ path: "a.html", approve: true }), { why: "key", key: "approve" }],
    ["a path that is not text", block({ path: 7 }), { why: "value", key: "path" }],
    ["a path over two lines", block({ path: "a.html\nb.html" }), { why: "value", key: "path" }],
    ["a title a link cannot show", block({ path: "a.html", title: "x".repeat(121) }), { why: "value", key: "title" }],
    ["a title with a control character", block({ path: "a.html", title: "Menu\u0007" }), { why: "value", key: "title" }],
    ["no path", block({ title: "Menu" }), { why: "path" }],
    ["a blank path", block({ path: "  " }), { why: "path" }],
    ["a block never closed", "Sharing.\n\n```manut-share\n{\"path\": \"a.html\"}", { why: "unclosed" }],
    ["two blocks", `${block({ path: "a.html" })}\n\n${block({ path: "b.html" })}`, { why: "many" }],
  ])("is refused whole for %s", (_name, text, refusal) => {
    expect(shareOutcome(text)).toEqual({ kind: "refused", refusal });
  });

  it("is read from the newest of a turn's answers that has a block", () => {
    expect(shareReply(["Working.", block({ path: "a.html" }), "Done."])).toBe(1);
    expect(shareReply(["Working.", "Done."])).toBeNull();
  });
});

describe("what the chat shows", () => {
  it("hides a share block, closed or still being written, and leaves a quoted one", () => {
    expect(hideShareBlocks(`Here it is.\n\n${block({ path: "a.html" })}`)).toBe("Here it is.");
    expect(hideShareBlocks('Here it is.\n\n```manut-share\n{"path": "a.ht')).toBe("Here it is.");
    const quoted = `> ${block({ path: "a.html" })}`;
    expect(hideShareBlocks(quoted)).toBe(quoted);
    expect(hideShareBlocks("A normal answer with ```html\n<h1>x</h1>\n```")).toBe("A normal answer with ```html\n<h1>x</h1>\n```");
  });
});

describe("the file a path names", () => {
  const dir = "/w/.manut/lanes/app/x";
  it.each([
    ["pages/menu.html", "pages/menu.html"],
    ["./pages/menu.html", "pages/menu.html"],
    [`${dir}/pages/menu.html`, "pages/menu.html"],
    [`${dir}/`, null],
    ["/w/app/pages/menu.html", null],
    ["../app/pages/menu.html", null],
    ["pages/../../menu.html", null],
    [".git/config", null],
    ["~/menu.html", null],
    ["pages\\menu.html", null],
  ])("%s is %s", (path, want) => {
    expect(laneRelative(path, dir)).toBe(want);
  });
});

describe("what the agent is told", () => {
  it("is shown a block the parser takes, with only the keys it reads", () => {
    const note = shareNote();
    expect(note.startsWith(SHARE_HEAD)).toBe(true);
    expect(shareOutcome(note)).toEqual({ kind: "request", request: { path: "pages/price-list.html", title: "Price list" } });
    for (const key of SHARE_KEYS) expect(note).toContain(`"${key}"`);
    expect(note).toContain("nothing is published until they say yes");
  });

  it("goes in front of the message with what became of its requests, and comes off again whole", () => {
    const heard = [heardText({ kind: "no", path: "a.html" }), heardText({ kind: "expired", path: "b.md" })];
    const wire = withShareNote("Make the menu page", heard, true);
    expect(wire.startsWith(heard[0])).toBe(true);
    expect(wire).toContain(SHARE_HEAD);
    expect(withoutShareNote(wire)).toBe("Make the menu page");
    // not offered: only the answers go in front
    expect(withShareNote("Thanks", heard, false)).toBe(`${heard.join("\n\n")}\nThanks`);
    expect(withoutShareNote(withShareNote("Thanks", heard, false))).toBe("Thanks");
    expect(withShareNote("Thanks", [], false)).toBe("Thanks");
    expect(withoutShareNote("Thanks")).toBe("Thanks");
  });

  it.each<[ShareHeard, string]>([
    [{ kind: "published", path: "a.html", url: "https://links.example/a/x" }, "is published as a public link: https://links.example/a/x"],
    [{ kind: "published", path: "a.html", url: null }, "it has no web address yet"],
    [{ kind: "failed", path: "a.html", why: "Manut AI is offline" }, "publishing failed (Manut AI is offline). Nothing was published."],
    [{ kind: "no", path: "a.html" }, "said no to sharing \"a.html\". Nothing was published. Do not ask again"],
    [{ kind: "expired", path: "a.html" }, "in time, so it was closed. Nothing was published."],
    [{ kind: "closed", path: "a.html", why: "moved_on" }, "the conversation moved on before anyone answered it. Nothing was published."],
    [{ kind: "closed", path: "a.html", why: "chat_ended" }, "the chat ended before anyone answered it. Nothing was published."],
    [{ kind: "closed", path: "a.html", why: "switched_off" }, "turned off publishing public links. Nothing was published."],
    [{ kind: "refused", path: null, why: "the share block is not valid JSON" }, "share the file was not shown to the owner: the share block is not valid JSON. Nothing was published."],
  ])("hears %j in words it can act on", (h, words) => {
    const line = heardText(h);
    expect(line.startsWith(SHARE_ANSWER)).toBe(true);
    expect(line).toContain(words);
    expect(line).not.toContain("\n");
  });
});
