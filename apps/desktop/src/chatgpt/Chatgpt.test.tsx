// The ChatGPT dialogs and History's rows for the imported chats (item 311), drawn with react-dom/server: the import's one sentence
// that nothing is uploaded, what the look found with its dates, a bad file's reason, the progress bar, the paste of what ChatGPT
// remembers and its check, the read-only chat with Continue with Manut, Settings' two rows, and an imported chat among History's
// days, marked From ChatGPT and found by the search.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import { createStore } from "../state/store";
import { HistoryView, historyDays, historyLanes } from "../pages/HistoryPage";
import { ImportView, MemoryView, ReaderView, RemoveView, ChatgptRows, type ImportViewProps, type MemoryViewProps } from "./Chatgpt";
import { toChat } from "./conversation";
import { chatgptOpen, closeChatgpt } from "./open";
import { importExport } from "./read";
import { memoryChatStore, reloadHeads, setChatStoreForTests } from "./store";
import { exportZip, FIXTURE, withTools } from "./testExport";
import type { ImportStep } from "./flow";

const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const noop = () => {};
const NOW = Date.UTC(2026, 11, 4, 12);
const importProps = (step: ImportStep): ImportViewProps => ({ step, nowMs: NOW, onPick: noop, onCancel: noop, onImport: noop, onAgain: noop, onHistory: noop, onClose: noop });
const memProps = (step: MemoryViewProps["step"]): MemoryViewProps => ({ step, onText: noop, onNext: noop, onFact: noop, onRemove: noop, onBack: noop, onSave: noop, onClose: noop });

afterEach(() => {
  setLang("en");
  setChatStoreForTests(null);
  closeChatgpt();
});

describe("the import", () => {
  it("says how to get the export and, once, that nothing is uploaded", () => {
    setLang("en");
    const html = renderToString(<ImportView {...importProps({ at: "start" })} />);
    expect(html).toMatch(/role="dialog"[^>]*aria-modal="true"/);
    expect(words(html)).toContain("In ChatGPT, open Settings › Data controls › Export data.");
    expect(html.split('data-testid="gpt-privacy"').length - 1).toBe(1);
    expect(words(html)).toContain("The file is read on this Mac and nothing is uploaded: an imported chat goes to an AI only if you open it and continue it.");
    expect(html).toContain('data-testid="gpt-pick"');
  });

  it("says why a bad file could not be read", () => {
    setLang("en");
    expect(words(renderToString(<ImportView {...importProps({ at: "start", fail: "no_chats" })} />))).toContain("This .zip has no ChatGPT chats in it.");
    expect(words(renderToString(<ImportView {...importProps({ at: "start", fail: { other: "disk gone" } })} />))).toContain("Could not read the file: disk gone");
  });

  it("shows a progress bar that a screen reader hears, with Cancel", () => {
    const html = renderToString(<ImportView {...importProps({ at: "reading", name: "export.zip", done: 25, total: 100 })} />);
    expect(html).toMatch(/role="progressbar"[^>]*aria-valuenow="25"/);
    expect(html).toContain("width:25%");
    expect(words(html)).toContain("Reading export.zip…");
    expect(html).toContain('data-testid="gpt-cancel"');
  });

  it("shows how many chats and their dates, how many are here already, before Import", () => {
    setLang("en");
    const scan = { chats: 1200, first: new Date(2024, 2, 1, 12).getTime() / 1000, last: new Date(2026, 10, 30, 12).getTime() / 1000, already: 3, skipped: 1 };
    const html = renderToString(<ImportView {...importProps({ at: "found", file: new Blob([]), name: "e.zip", scan })} />);
    const w = words(html);
    expect(w).toContain("1200 chats");
    expect(w).toContain("From 1 March 2024 to 30 November 2026");
    expect(w).toContain("3 of them are in History already: they are updated, not added twice.");
    expect(w).toContain("Import 1200 chats");
  });

  it("reads in every language the app has", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const w = words(renderToString(<ImportView {...importProps({ at: "start" })} />));
      expect(w, lang).not.toContain("nothing is uploaded");
      expect(w, lang).toContain("ChatGPT");
    }
  });
});

describe("what ChatGPT remembers", () => {
  it("says where to copy it from and takes a paste", () => {
    setLang("en");
    const html = renderToString(<MemoryView {...memProps({ at: "paste", text: "" })} />);
    expect(words(html)).toContain("Settings › Personalization › Memory");
    expect(html).toContain('data-testid="gpt-mem-paste"');
  });

  it("shows each fact for editing before it is kept, and holds back Keep while one is too long", () => {
    setLang("en");
    const ok = renderToString(<MemoryView {...memProps({ at: "review", text: "", facts: ["Runs a bakery", "Prefers short answers"] })} />);
    expect(ok.split('data-testid="gpt-mem-fact"').length - 1).toBe(2);
    expect(words(ok)).toContain("Keep 2 things");
    expect(ok).not.toMatch(/disabled=""[^>]*data-testid="gpt-mem-save"/);
    const long = renderToString(<MemoryView {...memProps({ at: "review", text: "", facts: ["x".repeat(300)] })} />);
    expect(words(long)).toContain("Shorten this to 280 characters or fewer.");
    expect(long).toMatch(/disabled=""[^>]*data-testid="gpt-mem-save"/);
  });

  // Item 364: what ChatGPT remembered can hold what memory refuses to keep (the number is made up).
  it("says why a line that looks like it holds a card number cannot be kept, and holds back Keep until it changes", () => {
    setLang("en");
    const html = renderToString(<MemoryView {...memProps({ at: "review", text: "", facts: ["Runs a bakery", "Pays with card 4111 1111 1111 1111"] })} />);
    expect(html.split('data-testid="gpt-mem-problem"').length - 1).toBe(1);
    expect(words(html)).toContain("That looks like it holds a card number, so your team won't keep these words. What it knows can end up in its answers to anyone.");
    expect(html).toMatch(/disabled=""[^>]*data-testid="gpt-mem-save"/);
  });

  it("says what was kept, known and refused", () => {
    setLang("en");
    const w = words(renderToString(<MemoryView {...memProps({ at: "done", result: { saved: 2, known: 1, failed: [{ text: "Too much", message: "Your team already holds 200 facts." }] } })} />));
    expect(w).toContain("2 things kept.");
    expect(w).toContain("1 was known already.");
    expect(w).toContain("Too much Your team already holds 200 facts.");
  });
});

describe("an imported chat, read", () => {
  it("is read-only, marked From ChatGPT, with its files' names and Continue with Manut", () => {
    setLang("en");
    const onContinue = vi.fn();
    const html = renderToString(<ReaderView chat={toChat(withTools)} nowMs={NOW} onContinue={onContinue} onClose={noop} />);
    const w = words(html);
    expect(w).toContain("Sales this week");
    expect(w).toContain("From ChatGPT");
    expect(w).toContain("Read-only. Nothing in this chat is sent to an AI unless you continue it.");
    expect(w).toContain("files: sales-week.csv");
    expect(html).toContain('data-testid="gpt-read-continue"');
    expect(html.split('data-role="user"').length - 1).toBe(1);
    expect(html).not.toContain("<textarea");
  });

  it("has no Continue while it is read or could not be, or with no lead to continue with", () => {
    expect(renderToString(<ReaderView chat={null} onContinue={noop} onClose={noop} />)).not.toContain("gpt-read-continue");
    expect(renderToString(<ReaderView chat="gone" onContinue={noop} onClose={noop} />)).toContain("gpt-read-gone");
    expect(renderToString(<ReaderView chat={toChat(withTools)} onClose={noop} />)).not.toContain("gpt-read-continue");
  });

  it("marks the message a search found, and marks nothing when it is gone (311c)", () => {
    setLang("en");
    const chat = toChat(withTools)!;
    const at = chat.messages.findIndex((m) => m.text.includes("Add up"));
    const marked = renderToString(<ReaderView chat={chat} onClose={noop} found={{ at: `#${at}`, query: "add up" }} />);
    expect(marked.match(/data-found="true"/g)).toHaveLength(1);
    expect(marked).toContain("Found by your search");
    expect(marked).toContain('aria-current="true"');
    for (const found of [{ at: `#${chat.messages.length + 3}`, query: "add up" }, { at: `#${at}`, query: "no such words" }, undefined]) {
      const html = renderToString(<ReaderView chat={chat} onClose={noop} found={found} />);
      expect(html).not.toContain("data-found");
      expect(html).not.toContain("Found by your search");
    }
  });
});

describe("Settings' rows", () => {
  it("are under their own heading, each opening its dialog", () => {
    setLang("en");
    const html = renderToString(<ChatgptRows />);
    const w = words(html);
    expect(w).toContain("Bring over from ChatGPT");
    expect(w).toContain("Your ChatGPT chats");
    expect(w).toContain("What ChatGPT remembers about you");
  });
});

describe("History's rows for the imported chats", () => {
  it("are Chat rows among the days, marked From ChatGPT, found by the search, and open read-only", async () => {
    setLang("en");
    const mem = memoryChatStore();
    setChatStoreForTests(mem);
    await importExport(await exportZip(FIXTURE), mem, new Set());
    await reloadHeads();
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    const s = store.getSnapshot();
    expect(historyLanes(s)).toContain("chat");
    const gpt = historyDays(s, "", Date.now())
      .flatMap((d) => d.rows)
      .filter((r) => r.kind === "chatgpt");
    expect(gpt.map((r) => r.title)).toEqual(["A quick question", "Sales this week", "Price list for the spring menu"]);
    expect(
      historyDays(s, "4,200", Date.now())
        .flatMap((d) => d.rows)
        .map((r) => r.title),
    ).toEqual(["Sales this week"]);
    expect(historyDays(s, "", Date.now(), [], "team").flatMap((d) => d.rows).some((r) => r.kind === "chatgpt")).toBe(false);
    gpt[1].open();
    expect(chatgptOpen()).toMatchObject({ kind: "chat", id: "conv-tools" });
    const html = renderToString(<HistoryView days={historyDays(s, "", Date.now())} query="" hasThreads onQuery={noop} gptMore />);
    expect(html).toContain('data-kind="chatgpt"');
    expect(html).toContain('data-testid="history-from-chatgpt"');
    expect(words(html)).toContain("Showing the newest 50 chats from ChatGPT. Search finds the rest.");
    const found = renderToString(<HistoryView days={historyDays(s, "chat", Date.now())} query="chat" hasThreads onQuery={noop} gptFoundMore />);
    expect(found).toContain('data-testid="history-gpt-found-more"');
    expect(words(found)).toContain("Showing the first 200 chats from ChatGPT that match.");
    expect(html).not.toContain("history-gpt-found-more");
  });
});

describe("removing an imported chat asks first (item 311b)", () => {
  it("History's row has a Remove that opens the question naming that chat, and the row removes nothing itself", async () => {
    setLang("en");
    const mem = memoryChatStore();
    setChatStoreForTests(mem);
    await importExport(await exportZip(FIXTURE), mem, new Set());
    await reloadHeads();
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    const rows = historyDays(store.getSnapshot(), "", Date.now()).flatMap((d) => d.rows);
    const gpt = rows.filter((r) => r.kind === "chatgpt");
    expect(gpt[1].gptRemove).toEqual({ id: "conv-tools", title: "Sales this week" });
    expect(rows.filter((r) => r.kind !== "chatgpt").every((r) => !r.gptRemove)).toBe(true);
    const html = renderToString(<HistoryView days={historyDays(store.getSnapshot(), "", Date.now())} query="" hasThreads onQuery={noop} />);
    expect(html.split('data-testid="history-gpt-remove"').length - 1).toBe(3);
    expect(html).toContain('aria-label="Remove Sales this week from this Mac"');
    expect(await mem.get("conv-tools")).not.toBeNull();
  });

  it("names the chat, says it is this Mac's copy, and puts Cancel first with the focus", () => {
    setLang("en");
    const html = renderToString(<RemoveView name="Sales this week" busy={false} failed={false} onCancel={noop} onConfirm={noop} />);
    expect(html).toMatch(/role="dialog"[^>]*aria-modal="true"/);
    const w = words(html);
    expect(w).toContain("Remove from this Mac?");
    expect(w).toContain("Sales this week");
    expect(w).toContain("Your chat in ChatGPT is not touched");
    expect(html.indexOf("gpt-remove-cancel")).toBeLessThan(html.indexOf("gpt-remove-yes"));
    expect(html).toMatch(/data-autofocus[^>]*data-testid="gpt-remove-cancel"/);
    expect(html).not.toContain("gpt-remove-error");
  });

  it("while it works the buttons are aria-disabled, and a refusal says the chat is still there", () => {
    setLang("en");
    const busy = renderToString(<RemoveView name="x" busy failed={false} onCancel={noop} onConfirm={noop} />);
    expect(busy).toContain('aria-busy="true"');
    expect(words(busy)).toContain("Removing…");
    const failed = renderToString(<RemoveView name="x" busy={false} failed onCancel={noop} onConfirm={noop} />);
    expect(failed).not.toContain('role="alert"');
    expect(failed).toMatch(/role="status"[^>]*data-testid="gpt-remove-status"><p[^>]*data-testid="gpt-remove-error"/);
    expect(renderToString(<RemoveView name="x" busy={false} failed={false} onCancel={noop} onConfirm={noop} />)).toMatch(/role="status"[^>]*data-testid="gpt-remove-status"><\/div>/);
    expect(words(failed)).toContain("It is still in History.");
  });
});
