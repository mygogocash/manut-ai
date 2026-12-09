// The card's plain sentence as a paired phone is sent it (item 309c): the Mac tells the phone which sentence its card says,
// built only from the ask's title and the kind of step, so no path the title did not carry crosses the relay; every name in
// it is masked as the title is and must be a part of the title, or none is sent; and a command the phone does not get
// whole leaves the title as the phone's words.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { AskTool } from "../lib/protocol";
import type { AppState, ApprovalItem } from "../state/store";
import { phonePlain, plainAsk } from "../chat/cards/plain";
import { sourceOf } from "./fromStore";
import { type AskView, type ChatSource, type SourceApproval, PHONE_COMMAND_CHARS, Projector } from "./project";

const TOKEN = "ghp_0123456789abcdefABCDEF0123456789abcd";

const ask = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  kind: "approval",
  id: "approval-r1",
  ts: 1,
  request_id: "r1",
  title: "Run this command?",
  command: "ls",
  choices: ["deny", "once"],
  ...over,
});
const tool = (over: Partial<AskTool>): AskTool => ({ kind: "other", ...over });

/** The approval a phone is sent for one store item, through fromStore and the projector as the relay sends it. */
function sent(item: ApprovalItem): Extract<AskView, { kind: "approval" }> {
  const state = { bots: [{ name: "buddy", display_name: "Buddy" }], chats: { buddy: { items: [item] } } } as unknown as AppState;
  const view = new Projector().view(sourceOf(state, "buddy")!);
  return view.asks[0] as Extract<AskView, { kind: "approval" }>;
}

/** A projected approval straight from a source, for shapes the store cannot make. */
function projected(over: Partial<SourceApproval>): Extract<AskView, { kind: "approval" }> {
  const source: ChatSource = {
    key: "c",
    title: "C",
    working: false,
    step: null,
    updatedAt: 1,
    items: [{ kind: "approval", id: "r", ts: 1, open: true, title: "Run this command?", command: "ls", choices: ["once", "deny"], ...over }],
  };
  return new Projector().view(source).asks[0] as Extract<AskView, { kind: "approval" }>;
}

afterEach(() => setLang("en"));

describe("the plain sentence a phone is sent", () => {
  it("names the sentence for each kind of step, untranslated, so the phone says it in its own words", () => {
    setLang("ja");
    expect(sent(ask({ tool: tool({ kind: "command", line: "ls" }) })).plain).toEqual({ says: "run" });
    expect(sent(ask({ title: "Allow Write to change notes.txt?", command: "" })).plain).toEqual({ says: "change", file: "notes.txt" });
    expect(sent(ask({ title: "Allow WebSearch?", command: "" })).plain).toEqual({ says: "tool", tool: "WebSearch" });
    expect(sent(ask({ title: "Allow Grep?", command: "" })).plain).toEqual({ says: "readAny" });
    expect(sent(ask({ title: "Fetch https://example.com", command: "", tool: tool({ kind: "fetch" }) })).plain).toEqual({ says: "fetch", files: ["Fetch https://example.com"] });
  });

  it("never sends a path the title did not carry: a step's own paths stay on the Mac", () => {
    const item = ask({ title: "Allow Edit?", command: "", tool: tool({ kind: "edit", paths: ["/Users/me/private/plan.md", "/Users/me/private/b.md"] }) });
    // The Mac's own card names both files ...
    expect(plainAsk(item).files).toEqual(["/Users/me/private/plan.md", "/Users/me/private/b.md"]);
    // ... and the phone, which never had them, is told only that files change.
    const view = sent(item);
    expect(view.plain).toEqual({ says: "changeAny" });
    expect(JSON.stringify(view)).not.toContain("private");
    // A path the step names is never taken from the step, even when the title names the file too: the name the phone shows
    // is the title's own ("a.txt"), never the step's ("/abs/a.txt").
    const one = phonePlain(ask({ title: "Allow Write to change a.txt?", command: "", tool: tool({ kind: "write", paths: ["/abs/a.txt"] }) }));
    expect(one).toEqual({ says: { says: "changeAny" }, files: ["a.txt"] });
    expect(JSON.stringify(one)).not.toContain("/abs");
  });

  it("keeps the file names the title carries visible: a list or the agent's own words go as names under the sentence", () => {
    expect(sent(ask({ title: "Allow Write to change a.ts, b.ts?", command: "" })).plain).toEqual({ says: "changeAny", files: ["a.ts, b.ts"] });
    expect(sent(ask({ title: "Delete `old.ts`", command: "", tool: tool({ kind: "delete" }) })).plain).toEqual({ says: "deleteAny", files: ["Delete `old.ts`"] });
  });

  it("keeps a command step's descriptive title under the sentence, since the phone has no Details, and omits a generic one (CodeRabbit on #858)", () => {
    // the title names a file the command does not
    expect(sent(ask({ title: "Delete old.ts", command: "./cleanup", tool: tool({ kind: "command", line: "./cleanup" }) })).plain).toEqual({ says: "run", files: ["Delete old.ts"] });
    // a title that only begins with the generic words still carries the file the agent named (CodeRabbit on #915)
    expect(sent(ask({ title: "Run this command to delete old.ts", command: "./cleanup", tool: tool({ kind: "command", line: "./cleanup" }) })).plain).toEqual({ says: "run", files: ["Run this command to delete old.ts"] });
    expect(sent(ask({ title: "Run this command?", command: "./cleanup", tool: tool({ kind: "command", line: "./cleanup" }) })).plain).toEqual({ says: "run" });
    // masked as every title is
    expect(JSON.stringify(sent(ask({ title: `Delete ${TOKEN}.ts`, command: "./cleanup", tool: tool({ kind: "command", line: "./cleanup" }) })))).not.toContain(TOKEN);
  });

  it("sends no sentence where the card keeps the title: a plan, a request in its own words, a computer use card", () => {
    expect(sent(ask({ plan: "1. test" })).plain).toBeUndefined();
    expect(sent(ask({ title: "Add a row to Books?", command: "" })).plain).toBeUndefined();
    expect(sent(ask({ title: "Allow Edit?", tool: tool({ computer: { act: "click", app: "Notes" } as AskTool["computer"] }) })).plain).toBeUndefined();
  });

  it("masks every name as the title is masked", () => {
    const view = sent(ask({ title: `Allow Write to change ${TOKEN}.txt?`, command: "" }));
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(view.plain).toMatchObject({ says: "change" });
    expect(view.title).toContain((view.plain as { file: string }).file);
  });

  it("sends none when a name is not a part of the title the phone is sent", () => {
    expect(projected({ title: "Allow Edit?", plain: { says: { says: "change", file: "secret.txt" }, files: [] } }).plain).toBeUndefined();
    expect(projected({ title: "Allow Edit?", plain: { says: { says: "changeAny" }, files: ["/home/secret"] } }).plain).toBeUndefined();
    expect(projected({ title: "Allow Edit?", plain: { says: { says: "tool", tool: "" }, files: [] } }).plain).toBeUndefined();
    expect(projected({ title: "Allow Edit?", plain: { says: { says: "tool", tool: "Edit" }, files: [] } }).plain).toEqual({ says: "tool", tool: "Edit" });
  });

  it("leaves the title as the phone's words when the phone does not get the whole command", () => {
    const run = { says: { says: "run" as const }, files: [] };
    expect(projected({ plain: run }).plain).toEqual({ says: "run" });
    expect(projected({ plain: run, command: `curl -H "x" ${"a".repeat(PHONE_COMMAND_CHARS)}` }).plain).toBeUndefined();
    // a command the card shows as it is, since masking it could change it, is kept on the Mac (item 121)
    const keyed = projected({ plain: run, command: "echo •••• && API_KEY=abc123 pnpm deploy" });
    expect(keyed).toMatchObject({ keyed: true, command: "" });
    expect(keyed.plain).toBeUndefined();
  });

  it("moves the ask's revision when its sentence changes, so an Allow counts only for what the phone was shown", () => {
    const p = new Projector();
    const source = (plain?: SourceApproval["plain"]): ChatSource => ({
      key: "c", title: "C", working: false, step: null, updatedAt: 1,
      items: [{ kind: "approval", id: "r", ts: 1, open: true, title: "Allow Edit?", command: "", choices: ["once", "deny"], ...(plain ? { plain } : {}) }],
    });
    expect(p.view(source()).asks[0]!.revision).toBe(1);
    expect(p.view(source({ says: { says: "tool", tool: "Edit" }, files: [] })).asks[0]!.revision).toBe(2);
  });
});
