// A commit message written by the chosen model (item 262): only a proposal, masked material in, nothing committed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { setTitleModel } from "../lib/titleModel";
import type { TitleRequest } from "../sessions/host";
import { commitText } from "../sessions/titleWords";
import { CommitWordsView, suggestCommit } from "./CommitWords";

const file = { path: "src/login.ts", kind: "update" as const, added: 2, removed: 0, lines: ["+const token = \"ghp_abcdefghijklmnopqrstuvwxyz0123456789\";"] };
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

beforeEach(() => {
  setLang("en");
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  setTitleModel({ on: true, model: "haiku" });
});
afterEach(() => vi.unstubAllGlobals());

describe("suggest a commit message", () => {
  it("asks for the commit purpose with the chosen model and masked files, and gives subject and body", async () => {
    const seen: TitleRequest[] = [];
    const host = { titleRun: async (r: TitleRequest) => (seen.push(r), { title: "Add a login check", body: "The form had none." }) };
    const got = await suggestCommit(host, "/w/lane", [file]);
    expect(got).toEqual({ text: "Add a login check\n\nThe form had none." });
    expect(seen[0]).toMatchObject({ agent: "claude", model: "haiku", purpose: "commit" });
    expect(seen[0].material).toContain("src/login.ts");
    expect(seen[0].material).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("says why in words when the run fails or writes nothing, and never throws", async () => {
    expect(await suggestCommit({ titleRun: async () => { throw new Error("busy"); } }, "w", [file])).toEqual({ why: "Another title is being written. Try again in a moment." });
    expect(await suggestCommit({ titleRun: async () => ({ title: "", body: "" }) }, "w", [file])).toEqual({ why: "The model wrote nothing usable." });
    expect(await suggestCommit({}, "w", [file])).toEqual({ why: "This agent cannot write titles here." });
  });

  it("joins a one-line message without a body", () => {
    expect(commitText({ title: "Fix a typo", body: "  " })).toBe("Fix a typo");
  });
});

describe("the proposal's box", () => {
  const props = { text: "", proposed: false, writing: false, why: null, copied: false, onSuggest() {}, onText() {}, onCopy() {} };
  it("keeps the box when the person clears an edited proposal", () => {
    expect(renderToString(<CommitWordsView {...props} proposed text="" />)).toContain("commit-words-text");
  });

  it("locks the box while a proposal is being written, so a late answer cannot overwrite typing", () => {
    const box = (html: string) => html.match(/<textarea[^>]*>/)?.[0] ?? "";
    expect(box(renderToString(<CommitWordsView {...props} proposed text="x" writing />))).toContain("disabled");
    expect(box(renderToString(<CommitWordsView {...props} proposed text="x" />))).not.toContain("disabled");
  });

  it("says in words when Copy could not write the clipboard, and keeps the proposal", () => {
    const html = renderToString(<CommitWordsView {...props} proposed text="x" copyFailed />);
    expect(words(html)).toContain("Could not copy");
    expect(html).toContain("commit-words-text");
    expect(renderToString(<CommitWordsView {...props} proposed text="x" />)).not.toContain("commit-words-copy-failed");
  });

  it("shows Suggest alone at first, then the editable message with Copy", () => {
    const first = renderToString(<CommitWordsView {...props} />);
    expect(words(first)).toContain("Nothing is committed for you");
    expect(first).toContain('data-testid="commit-words-suggest"');
    expect(first).not.toContain("commit-words-text");
    const then = renderToString(<CommitWordsView {...props} proposed text={"Add it\n\nWhy"} />);
    expect(then).toContain("commit-words-text");
    expect(words(then)).toContain("Copy");
    expect(words(renderToString(<CommitWordsView {...props} proposed text="x" copied />))).toContain("Copied");
    expect(words(renderToString(<CommitWordsView {...props} why="Stopped." />))).toContain("Stopped.");
    expect(renderToString(<CommitWordsView {...props} writing />)).toMatch(/disabled=""/);
  });
});
