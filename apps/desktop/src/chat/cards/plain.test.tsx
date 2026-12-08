// An approval card in one plain sentence (item 309): each kind of step says the business action, built only from what the
// ask names; the exact action (the whole command, every file) stays on the card above the buttons, never folded (the
// lead's ruling on #466), and only the agent's own words and the folder go under Details; the buttons are Not now and
// Approve, with Allow for the rest of this chat as a quiet third; and what Approve sends is the very request it sent
// before, through the same call.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang, t } from "../../i18n";
import type { AskTool } from "../../lib/protocol";
import { MockHost, MockRuntime } from "../../runtime/mock";
import { createStore, selectAsks, type ApprovalItem } from "../../state/store";
import { askParts } from "../../windows/laneProjection";
import Cards from "./Cards.slot";
import { plainAsk } from "./plain";
import { settleApproval } from "./respond";

const ask = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  kind: "approval",
  id: "approval-r1",
  ts: 1_795_396_200,
  request_id: "r1",
  title: "Run this command?",
  command: "ls",
  choices: ["deny", "once", "session"],
  ...over,
});
const tool = (over: Partial<AskTool>): AskTool => ({ kind: "other", ...over });

/** Extracts visible text from `renderToString` markup without single-pass regex tag stripping. */
function stripTags(html: string): string {
  let out = "";
  let depth = 0;
  for (const ch of html) {
    if (ch === "<") depth += 1;
    else if (ch === ">" && depth > 0) depth -= 1;
    else if (depth === 0) out += ch;
  }
  return out;
}

/** The text of an element by its test id, as a person reads it. */
function textOf(html: string, testid: string): string | null {
  const escaped = testid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`data-testid="${escaped}"[^>]*>([\\s\\S]*?)</(?:div|pre|details)>`).exec(html);
  return m ? stripTags(m[1]!).replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&") : null;
}
const titleOf = (html: string) => /<div class="card-title">([\s\S]*?)<\/div>/.exec(html)?.[1];
const buttons = (html: string) => [...html.matchAll(/<button[^>]*data-choice="([a-z]+)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[1], m[2]]);

afterEach(() => {
  setLang("en");
  vi.useRealTimers();
});

describe("an approval card's one sentence", () => {
  it("says each kind of step as the business action, from what the shell named", () => {
    setLang("en");
    const said = (over: Partial<ApprovalItem>) => plainAsk(ask(over)).title;
    expect(said({ tool: tool({ kind: "command", name: "Bash", line: "ls" }) })).toBe("Run a command on this Mac?");
    expect(said({ title: "Allow Write to change notes.txt?", command: "", tool: tool({ kind: "write", name: "Write", paths: ["notes.txt"] }) })).toBe("Change the file notes.txt?");
    expect(said({ title: "Allow Edit to change a.ts, b.ts?", command: "", tool: tool({ kind: "edit", name: "Edit", paths: ["a.ts", "b.ts", "c.ts"] }) })).toBe("Change 3 files?");
    expect(said({ command: "", tool: tool({ kind: "edit", name: "Edit" }) })).toBe("Change files on this Mac?");
    expect(said({ command: "", tool: tool({ kind: "delete", paths: ["old.csv"] }) })).toBe("Delete the file old.csv?");
    expect(said({ command: "", tool: tool({ kind: "delete", paths: ["a", "b"] }) })).toBe("Delete 2 files?");
    expect(said({ command: "", tool: tool({ kind: "read", paths: ["/Users/fon/notes.txt"] }) })).toBe("Read the file /Users/fon/notes.txt?");
    expect(said({ command: "", tool: tool({ kind: "fetch", name: "WebFetch" }) })).toBe("Open a page on the web?");
    expect(said({ title: "Allow mcp__sheets__append?", command: "", tool: tool({ kind: "other", name: "mcp__sheets__append" }) })).toBe("Use the tool mcp__sheets__append?");
    // any other tool whose ask has words of its own keeps them: they say more than the tool's name
    expect(plainAsk(ask({ title: "Add a row to Books?", command: "", tool: tool({ kind: "other", name: "mcp__sheets__append" }) }))).toEqual({ title: "Add a row to Books?", reworded: false, files: [] });
  });

  it("keeps the title above the buttons when a command has no text anywhere, and drops it when the text is shown (CodeRabbit, #466)", () => {
    setLang("en");
    const files = (over: Partial<ApprovalItem>) => plainAsk(ask({ command: "", ...over })).files;
    expect(files({ title: "Run `make deploy`?", tool: tool({ kind: "command", name: "Bash" }) })).toEqual(["Run `make deploy`?"]);
    expect(files({ title: "Run `make deploy`?", tool: tool({ kind: "command", name: "Bash", line: "make deploy" }) })).toEqual([]);
    expect(files({ title: "Run `make deploy`?", command: "make deploy", tool: tool({ kind: "command", name: "Bash" }) })).toEqual([]);
  });

  it("names every file above the buttons when the sentence names none or only counts them, each whole as given", () => {
    setLang("en");
    const files = (over: Partial<ApprovalItem>) => plainAsk(ask({ command: "", ...over })).files;
    expect(files({ tool: tool({ kind: "edit", paths: ["a.ts", "b.ts", "c.ts"] }) })).toEqual(["a.ts", "b.ts", "c.ts"]);
    expect(files({ tool: tool({ kind: "delete", paths: ["a", "b"] }) })).toEqual(["a", "b"]);
    expect(files({ tool: tool({ kind: "read", paths: ["x", "y"] }) })).toEqual(["x", "y"]);
    // one file is in the sentence itself
    expect(files({ tool: tool({ kind: "write", paths: ["notes.txt"] }) })).toEqual([]);
    // names given only in the shell's words are shown as it wrote them
    expect(files({ title: "Allow Edit to change a.ts, b.ts?" })).toEqual(["a.ts, b.ts"]);
    expect(files({ title: "Allow Edit to change a.ts, b.ts?", tool: tool({ kind: "edit" }) })).toEqual(["a.ts, b.ts"]);
    // a list the shell clipped (a step of over 200 paths carries none) is shown as clipped, its ellipsis kept, never completed
    expect(files({ title: "Allow Codex to change a.ts, b.ts, …?", tool: tool({ kind: "edit" }) })).toEqual(["a.ts, b.ts, …"]);
    expect(files({ title: "Allow edit to change files?" })).toEqual([]);
    // a step with no path never hides its one file or its own words behind Details (CodeRabbit on #466)
    expect(files({ title: "Allow Write to change notes.txt?", tool: tool({ kind: "write", name: "Write" }) })).toEqual(["notes.txt"]);
    expect(files({ title: "Delete `old.ts`", tool: tool({ kind: "edit" }) })).toEqual(["Delete `old.ts`"]);
    expect(files({ title: "Run this command?", tool: tool({ kind: "edit" }) })).toEqual([]);
    // a fetch whose address is only its title keeps it above the buttons; a command block, or a generic title, needs no copy
    expect(files({ title: "https://example.com", tool: tool({ kind: "fetch" }) })).toEqual(["https://example.com"]);
    expect(files({ title: "https://example.com", command: "https://example.com", tool: tool({ kind: "fetch" }) })).toEqual([]);
    expect(files({ title: "Run this command?", tool: tool({ kind: "fetch" }) })).toEqual([]);
    // a deletion the shell typed as an edit keeps its own words above the buttons, with one path or many (CodeRabbit, #466)
    expect(files({ title: "Delete `old.ts`", tool: tool({ kind: "edit", paths: ["old.ts"] }) })).toEqual(["Delete `old.ts`"]);
    expect(files({ title: "Delete old files", tool: tool({ kind: "write", paths: ["a", "b"] }) })).toEqual(["Delete old files", "a", "b"]);
  });

  it("reads the shell's own words for an ask that named no step, and says nothing it cannot read whole", () => {
    setLang("en");
    const said = (title: string, command = "") => plainAsk(ask({ title, command }));
    expect(said("Run this command?", "ls")).toEqual({ title: "Run a command on this Mac?", reworded: true, files: [] });
    expect(said("Run shell command", "pnpm test")).toEqual({ title: "Run a command on this Mac?", reworded: true, files: [] });
    expect(said("Allow Write to change notes.txt?")).toEqual({ title: "Change the file notes.txt?", reworded: true, files: [] });
    // a list, or a name the shell cut short, is never put in the sentence as if it were whole
    expect(said("Allow Edit to change a.ts, b.ts?").title).toBe("Change files on this Mac?");
    expect(said("Allow Edit to change src/very/long/pa…?").title).toBe("Change files on this Mac?");
    expect(said("Allow edit to change files?").title).toBe("Change files on this Mac?");
    expect(said("Allow Grep?").title).toBe("Read files on this Mac?");
    expect(said("Allow WebSearch?").title).toBe("Use the tool WebSearch?");
    // words it does not know are shown as they came: a guess could say something other than what is approved
    expect(said("Install the date picker package", "pnpm add dayjs")).toEqual({ title: "Install the date picker package", reworded: false, files: [] });
  });

  it("leaves an ask that already has words of its own as it is", () => {
    setLang("en");
    const kept = (over: Partial<ApprovalItem>) => plainAsk(ask(over)).reworded;
    expect(kept({ title: "Reply to Somchai", command: "Your order ships on Monday.", tool: undefined })).toBe(false);
    expect(kept({ title: "Post to the page", command: "Open 9 to 5", whole: true })).toBe(false);
    expect(kept({ plan: "1. test", tool: tool({ kind: "command" }) })).toBe(false);
    expect(kept({ shop: { id: "s1", name: "Bakery", owner: "Mint", role: "owner" }, tool: tool({ kind: "command" }) })).toBe(false);
    expect(kept({ tool: tool({ kind: "other", computer: { act: "look", app: "Notes" } }) })).toBe(false);
  });

  it("is the person's language", () => {
    for (const [lang, run] of [
      ["ja", "この Mac でコマンドを実行しますか？"],
      ["ko", "이 Mac에서 명령을 실행할까요?"],
      ["zh", "在这台 Mac 上运行一条命令？"],
    ] as const) {
      setLang(lang);
      expect(plainAsk(ask()).title).toBe(run);
      expect(t("card.allowOnce")).not.toBe("Approve");
    }
  });
});

/** Where each part sits in the card's markup: the exact action must come before the first button. */
const at = (html: string, needle: string) => html.indexOf(needle);
const firstButton = (html: string) => at(html, "data-choice=");

describe("the card", () => {
  it("shows a command that came only in the step's line, above the buttons (CodeRabbit, #466)", () => {
    setLang("en");
    const html = renderToString(<Cards bot="agent:proj" item={ask({ command: "", tool: tool({ kind: "command", name: "Bash", line: "rm -rf build" }) })} />);
    expect(textOf(html, "card-command")).toBe("rm -rf build");
    expect(at(html, 'data-testid="card-command"')).toBeLessThan(firstButton(html));
  });

  it("shows a command too long for the dial, whole, from the card-only line (CodeRabbit, #466)", () => {
    setLang("en");
    const long = "echo " + "a".repeat(10_050);
    const html = renderToString(<Cards bot="agent:proj" item={ask({ command: "", tool: tool({ kind: "command", name: "Bash", shownLine: long }) })} />);
    expect(textOf(html, "card-command")).toBe(long);
    expect(at(html, 'data-testid="card-command"')).toBeLessThan(firstButton(html));
  });

  it("shows the whole command right under the sentence, above the buttons, with Details closed and holding only the agent's words and the folder", () => {
    setLang("en");
    const command = "git push origin feat/qr && pnpm build";
    const html = renderToString(<Cards bot="agent:proj" item={ask({ command, cwd: "/w/site" })} />);
    expect(titleOf(html)).toBe("Run a command on this Mac?");
    expect(textOf(html, "card-command")).toBe(command);
    expect(at(html, 'data-testid="card-command"')).toBeGreaterThan(at(html, "card-title"));
    expect(at(html, 'data-testid="card-command"')).toBeLessThan(firstButton(html));
    // Details is closed, below the buttons, and never holds the exact action
    expect(html).not.toMatch(/<details[^>]*open/);
    const details = /<details class="card-details" data-testid="card-details">([\s\S]*?)<\/details>/.exec(html)?.[1] ?? "";
    expect(at(html, "<details")).toBeGreaterThan(firstButton(html));
    expect(details).toContain(">Details</summary>");
    expect(textOf(details, "card-asked")).toBe("In the agent's words: Run this command?");
    expect(textOf(details, "card-cwd")).toBe("in /w/site");
    expect(details).not.toContain("card-command");
    expect(details).not.toContain(command);
  });

  it("keeps a command's notes with it above the buttons: a key it may hold, a character that does not show", () => {
    setLang("en");
    for (const command of ["echo •••• && API_KEY=abc123 pnpm test", "echo ok‮"]) {
      const html = renderToString(<Cards bot="agent:proj" item={ask({ command })} />);
      const note = Math.max(at(html, 'data-testid="card-cmd-key"'), at(html, 'data-testid="card-cmd-hidden"'));
      expect(note).toBeGreaterThan(-1);
      expect(note).toBeLessThan(firstButton(html));
      expect(html).not.toMatch(/<details[^>]*open/);
    }
  });

  it("shows every name of a multi-file step above the buttons, one to a line and never cut, with Details closed", () => {
    setLang("en");
    const paths = ["src/a.ts", "src/b.ts", "/Users/fon/other/c.ts", ...Array.from({ length: 30 }, (_, i) => `src/generated/part-${i}.ts`)];
    const html = renderToString(<Cards bot="agent:proj" item={ask({ title: "Allow Edit to change src/a.ts, src/b.ts, …?", command: "", tool: tool({ kind: "edit", name: "Edit", paths }) })} />);
    expect(titleOf(html)).toBe(`Change ${paths.length} files?`);
    const list = /<ul class="card-files" data-testid="card-files"[^>]*>([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? "";
    expect([...list.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1])).toEqual(paths);
    expect(at(html, 'data-testid="card-files"')).toBeLessThan(firstButton(html));
    // a long list is scrolled by keyboard too, so it takes a Tab stop
    expect(html).toMatch(/<ul class="card-files"[^>]*tabindex="0"/);
    expect(html).not.toMatch(/<details[^>]*open/);
  });

  it("opens Details by itself only for a character in it that does not show; the warning stays above everything", () => {
    setLang("en");
    const opened = (over: Partial<ApprovalItem>) => /<details[^>]*open=""/.test(renderToString(<Cards bot="agent:proj" item={ask(over)} />));
    expect(opened({ command: "ls" })).toBe(false);
    expect(opened({ command: "rm -rf build" })).toBe(false);
    expect(opened({ title: "Allow Write to change a‮.txt?", command: "" })).toBe(true);
    expect(opened({ command: "ls", cwd: "/w/​site" })).toBe(true);
    const risky = renderToString(<Cards bot="agent:proj" item={ask({ command: "rm -rf build" })} />);
    expect(at(risky, 'data-testid="card-risk"')).toBeLessThan(at(risky, 'data-testid="card-command"'));
  });

  it("shows an ask with words of its own as before, with no Details", () => {
    setLang("en");
    const html = renderToString(<Cards bot="buddy" item={ask({ title: "Reply to Somchai", command: "Your order ships on Monday." })} />);
    expect(titleOf(html)).toBe("Reply to Somchai");
    expect(textOf(html, "card-command")).toBe("Your order ships on Monday.");
    expect(html).not.toContain("card-details");
  });

  it("offers Not now and Approve, and Allow for the rest of this chat as a quiet third, in that order and with the same keys", () => {
    setLang("en");
    const html = renderToString(<Cards bot="agent:proj" item={ask()} />);
    expect(buttons(html)).toEqual([
      ["deny", "Not now"],
      ["once", "Approve"],
      ["session", "Allow for the rest of this chat"],
    ]);
    expect(html).toContain('aria-keyshortcuts="1 2 3"');
    // and a settled card says what was chosen in the same words
    expect(renderToString(<Cards bot="agent:proj" item={ask({ resolved: "once" })} />)).toContain("Approved");
    expect(renderToString(<Cards bot="agent:proj" item={ask({ resolved: "session" })} />)).toContain("Approved for the rest of this chat");
    expect(renderToString(<Cards bot="agent:proj" item={ask({ resolved: "deny" })} />)).toContain("Not approved");
  });

  it("says the same in a lane's own window: the sentence, the exact action first, then the agent's words and the folder", () => {
    setLang("en");
    expect(askParts(ask({ command: "pnpm test", cwd: "/w" }))).toEqual({
      title: "Run a command on this Mac?",
      exactAction: "pnpm test\nIn the agent's words: Run this command?\nin /w",
      options: [
        { id: "deny", label: "Not now" },
        { id: "once", label: "Approve" },
        { id: "session", label: "Allow for the rest of this chat" },
      ],
      rule: null,
    });
    expect(askParts(ask({ title: "Allow Edit to change a, b?", command: "", tool: tool({ kind: "edit", paths: ["a", "b"] }) }))?.exactAction).toBe("a\nb\nIn the agent's words: Allow Edit to change a, b?");
  });
});

describe("what Approve sends", () => {
  it("is byte for byte the request it sent before item 309, through the same call, and the ask itself is not changed by its words", async () => {
    vi.useFakeTimers();
    setLang("en");
    const runtime = new MockRuntime(new MockHost());
    const sent: string[] = [];
    const request = runtime.request.bind(runtime);
    runtime.request = ((op: string, params?: unknown) => {
      if (op === "approval.respond") sent.push(JSON.stringify([op, params]));
      return request(op as never, params as never);
    }) as typeof runtime.request;
    const store = createStore(runtime, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    await store.actions.selectBot("nam");
    const asked = store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(2_000);
    await asked;
    const item = selectAsks(store.getState())[0]!.item as ApprovalItem;
    const before = JSON.stringify(item);
    // the card draws its words from the ask without touching it
    plainAsk(Object.freeze({ ...item }));
    renderToString(<Cards bot="nam" item={item} />);
    expect(JSON.stringify(item)).toBe(before);
    // Approve is the button whose choice is `once`, as Allow once was, and it settles through the one call
    expect(buttons(renderToString(<Cards bot="nam" item={item} />)).find(([, label]) => label === "Approve")?.[0]).toBe("once");
    expect(await settleApproval(store, "nam", item, "once", undefined, { from: "card" })).toBeNull();
    // the same request, with the revision an ask that can be changed now carries (item 237n), added last
    expect(sent).toEqual([JSON.stringify(["approval.respond", { bot: "nam", request_id: item.request_id, choice: "once", revision: 1 }])]);
  });
});
