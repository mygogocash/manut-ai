// An approval card in one plain sentence (item 309): each kind of step says the business action, built only from what the
// ask names; the agent's own words, every file, the whole command and the folder stay one tap away under Details, never
// cut; the buttons are Not now and Approve, with Allow for the rest of this chat as a quiet third; and what Approve sends is
// the very request it sent before, through the same call.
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

/** The text of an element by its test id, as a person reads it. */
function textOf(html: string, testid: string): string | null {
  const m = new RegExp(`data-testid="${testid}"[^>]*>([\\s\\S]*?)</(?:div|pre|details)>`).exec(html);
  return m ? m[1]!.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&") : null;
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
    expect(plainAsk(ask({ title: "Add a row to Books?", command: "", tool: tool({ kind: "other", name: "mcp__sheets__append" }) }))).toEqual({ title: "Add a row to Books?", reworded: false });
  });

  it("reads the shell's own words for an ask that named no step, and says nothing it cannot read whole", () => {
    setLang("en");
    const said = (title: string, command = "") => plainAsk(ask({ title, command }));
    expect(said("Run this command?", "ls")).toEqual({ title: "Run a command on this Mac?", reworded: true });
    expect(said("Run shell command", "pnpm test")).toEqual({ title: "Run a command on this Mac?", reworded: true });
    expect(said("Allow Write to change notes.txt?")).toEqual({ title: "Change the file notes.txt?", reworded: true });
    // a list, or a name the shell cut short, is never put in the sentence as if it were whole
    expect(said("Allow Edit to change a.ts, b.ts?").title).toBe("Change files on this Mac?");
    expect(said("Allow Edit to change src/very/long/pa…?").title).toBe("Change files on this Mac?");
    expect(said("Allow edit to change files?").title).toBe("Change files on this Mac?");
    expect(said("Allow Grep?").title).toBe("Read files on this Mac?");
    expect(said("Allow WebSearch?").title).toBe("Use the tool WebSearch?");
    // words it does not know are shown as they came: a guess could say something other than what is approved
    expect(said("Install the date picker package", "pnpm add dayjs")).toEqual({ title: "Install the date picker package", reworded: false });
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

describe("the card", () => {
  it("puts the sentence on top and the exact action under Details: the agent's words, the whole command and the folder", () => {
    setLang("en");
    const command = "git push origin feat/qr && pnpm build";
    const html = renderToString(<Cards bot="agent:proj" item={ask({ command, cwd: "/w/site" })} />);
    expect(titleOf(html)).toBe("Run a command on this Mac?");
    const details = /<details class="card-details" data-testid="card-details">([\s\S]*?)<\/details>/.exec(html)?.[1] ?? "";
    expect(details).toContain(">Details</summary>");
    expect(textOf(details, "card-asked")).toBe("In the agent's words: Run this command?");
    expect(textOf(details, "card-command")).toBe(command);
    expect(textOf(details, "card-cwd")).toBe("in /w/site");
    // closed for an ordinary command: one tap away
    expect(html).not.toMatch(/<details[^>]*open/);
  });

  it("names every file a step changes under Details, never cut", () => {
    setLang("en");
    const paths = ["src/a.ts", "src/b.ts", "/Users/fon/other/c.ts"];
    const html = renderToString(<Cards bot="agent:proj" item={ask({ title: "Allow Edit to change src/a.ts, src/b.ts, …?", command: "", tool: tool({ kind: "edit", name: "Edit", paths }) })} />);
    expect(titleOf(html)).toBe("Change 3 files?");
    expect(textOf(html, "card-files")).toBe(`Files: ${paths.join(", ")}`);
  });

  it("opens Details by itself when something in it must be read before approving", () => {
    setLang("en");
    const opened = (over: Partial<ApprovalItem>) => /<details[^>]*open=""/.test(renderToString(<Cards bot="agent:proj" item={ask(over)} />));
    expect(opened({ command: "ls" })).toBe(false);
    // a command that cannot be undone, one that may hold a key, one with hidden characters, and hidden characters in the words
    expect(opened({ command: "rm -rf build" })).toBe(true);
    expect(opened({ command: "echo •••• && API_KEY=abc123 pnpm test" })).toBe(true);
    expect(opened({ command: "echo ok‮" })).toBe(true);
    expect(opened({ title: "Allow Write to change a‮.txt?", command: "" })).toBe(true);
    expect(opened({ command: "ls", cwd: "/w/​site" })).toBe(true);
    // the warning itself is never behind Details
    const risky = renderToString(<Cards bot="agent:proj" item={ask({ command: "rm -rf build" })} />);
    expect(risky.indexOf('data-testid="card-risk"')).toBeLessThan(risky.indexOf("<details"));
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

  it("says the same in a lane's own window: the sentence, then the agent's words first in the exact action", () => {
    setLang("en");
    expect(askParts(ask({ command: "pnpm test", cwd: "/w" }))).toEqual({
      title: "Run a command on this Mac?",
      exactAction: "In the agent's words: Run this command?\npnpm test\nin /w",
      options: [
        { id: "deny", label: "Not now" },
        { id: "once", label: "Approve" },
      ],
    });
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
    expect(sent).toEqual([JSON.stringify(["approval.respond", { bot: "nam", request_id: item.request_id, choice: "once" }])]);
  });
});
