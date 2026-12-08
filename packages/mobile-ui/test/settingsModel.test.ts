// What Settings and Search decide, without the drawing (src/settings/model.ts, items 340 and 348c).
import { describe, expect, it, vi } from "vitest";
import {
  SEARCH_QUERY_MAX,
  SNIPPET_AFTER,
  SNIPPET_BEFORE,
  availableScopes,
  cloudScopeFor,
  isDark,
  macScopeFor,
  macWanted,
  mergeSearchResults,
  queryTooLong,
  searchOf,
  type MacSearchSource,
  type SearchItem,
  type SearchSources,
} from "../src/settings/model";

const item = (id: string, title: string, over: Partial<SearchItem> = {}): SearchItem => ({ id, title, open: vi.fn(), ...over });
const sources = (over: Partial<SearchSources> = {}): SearchSources => ({ waiting: [], chats: [], projects: [], ...over });

describe("searchOf", () => {
  it("finds nothing for an empty or blank query", () => {
    const s = sources({ chats: [item("a", "Invoices")] });
    expect(searchOf(s, "")).toEqual([]);
    expect(searchOf(s, "   ")).toEqual([]);
  });

  it("orders the groups: what waits first, then chats, then projects, whatever order they were given", () => {
    const s = sources({ projects: [item("p", "Invoice app")], chats: [item("c", "Invoice chat")], waiting: [item("w", "Invoice request")] });
    expect(searchOf(s, "invoice").map((g) => g.group)).toEqual(["waiting", "chats", "projects"]);
  });

  it("leaves out a group with no hit, and matches without regard to case", () => {
    const s = sources({ waiting: [item("w", "Pay the supplier")], chats: [item("c", "Shop hours")] });
    const found = searchOf(s, "SUPPLIER");
    expect(found.map((g) => g.group)).toEqual(["waiting"]);
    expect(found[0]?.hits.map((h) => h.id)).toEqual(["w"]);
  });

  it("matches Thai text, where there are no spaces between words", () => {
    const s = sources({ chats: [item("c", "สรุปยอดขาย", { text: "ขออภัยที่พัสดุล่าช้า ลูกค้ารออยู่" })] });
    const found = searchOf(s, "พัสดุ");
    expect(found[0]?.hits[0]?.snippet).toContain("พัสดุล่าช้า");
  });

  it("shows a few words around the match, cut with an ellipsis, and never the whole text", () => {
    const text = `${"a".repeat(100)} needle ${"b".repeat(200)}`;
    const hit = searchOf(sources({ chats: [item("c", "Notes", { text })] }), "needle")[0]?.hits[0];
    expect(hit?.snippet?.startsWith("…")).toBe(true);
    expect(hit?.snippet?.endsWith("…")).toBe(true);
    expect(hit?.snippet?.length).toBeLessThanOrEqual("needle".length + SNIPPET_BEFORE + SNIPPET_AFTER + 2);
  });

  it("masks a key in a snippet, and a key cannot be found by typing it", () => {
    const secret = "sk-live-0123456789abcdefghijklmnopqrstuv";
    const s = sources({ chats: [item("c", "Setup", { text: `my key is token=${secret} for the shop` })] });
    const found = searchOf(s, "for the shop");
    expect(found[0]?.hits[0]?.snippet).toContain("••••");
    expect(found[0]?.hits[0]?.snippet).not.toContain(secret);
    expect(searchOf(s, "0123456789abcdef")).toEqual([]);
  });

  it("masks a title that holds a key, and falls back to the meta where only the title matched", () => {
    const hit = searchOf(sources({ projects: [item("p", "Deploy", { meta: "On Noi's Mac" })] }), "deploy")[0]?.hits[0];
    expect(hit?.snippet).toBe("On Noi's Mac");
    const masked = searchOf(sources({ chats: [item("c", "key=ghp_abcdefghijklmnopqrstuvwxyz0123456789")] }), "key");
    expect(masked[0]?.hits[0]?.title).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("keeps no trace of the query: it reads nothing from storage and writes nothing to it", () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    searchOf(sources({ chats: [item("c", "Invoices")] }), "invoices");
    expect(set).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});

describe("live search model helpers (item 348c)", () => {
  const mac = (id: string, name: string): MacSearchSource => ({
    id,
    name,
    online: true,
    chatTitles: new Map([["launch", "December client update"]]),
    search: vi.fn(),
    open: vi.fn(),
  });

  it("checks query length in Unicode code points at the 100-character limit and limit plus one", () => {
    expect(queryTooLong("a".repeat(SEARCH_QUERY_MAX))).toBe(false);
    expect(queryTooLong("a".repeat(SEARCH_QUERY_MAX + 1))).toBe(true);
    // Whitespace around a 100-code-point query is trimmed before counting, and surrogate-pair characters count as one each.
    const hundredSurrogates = "\u{1F600}".repeat(SEARCH_QUERY_MAX);
    expect(queryTooLong(`   ${hundredSurrogates}   `)).toBe(false);
    expect(queryTooLong(`${hundredSurrogates}\u{1F600}`)).toBe(true);
    expect(queryTooLong("ก".repeat(SEARCH_QUERY_MAX))).toBe(false);
    expect(queryTooLong("ก".repeat(SEARCH_QUERY_MAX + 1))).toBe(true);
  });

  it("shows only scopes permitted by role and present sources, never showing owner-only scopes to a helper", () => {
    expect(availableScopes(sources(), null)).toEqual([]);
    expect(availableScopes(sources(), { role: "owner" })).toEqual(["all", "approvals", "chat", "routines", "memory"]);
    expect(availableScopes(sources({ projects: [item("p", "App")] }), { role: "owner" })).toEqual([
      "all",
      "approvals",
      "chat",
      "routines",
      "memory",
      "projects",
    ]);
    // A helper with no paired Macs can only search waiting approvals, so no redundant chip bar is shown.
    expect(availableScopes(sources(), { role: "helper" })).toEqual([]);
    // A helper with a paired Mac can filter between All, Waiting and Mac Chats, never Routines or Memory.
    expect(availableScopes(sources({ live: { macs: [mac("m1", "Fon's Mac")] } }), { role: "helper" })).toEqual([
      "all",
      "approvals",
      "chat",
    ]);
  });

  it("maps UI scopes to cloud and Mac queries respecting helper permissions", () => {
    expect(cloudScopeFor("all", "owner")).toBe("all");
    expect(cloudScopeFor("routines", "owner")).toBe("routines");
    expect(cloudScopeFor("projects", "owner")).toBeNull();
    expect(cloudScopeFor("all", "helper")).toBe("all");
    expect(cloudScopeFor("approvals", "helper")).toBe("approvals");
    expect(cloudScopeFor("chat", "helper")).toBeNull();
    expect(cloudScopeFor("routines", "helper")).toBeNull();
    expect(cloudScopeFor("memory", "helper")).toBeNull();
    expect(macScopeFor("all")).toBe("all");
    expect(macScopeFor("approvals")).toBe("waiting");
    expect(macScopeFor("chat")).toBe("chats");
    expect(macScopeFor("routines")).toBeNull();
    expect(macScopeFor("memory")).toBeNull();
    expect(macScopeFor("projects")).toBeNull();
    expect(macWanted("all")).toBe(true);
    expect(macWanted("approvals")).toBe(true);
    expect(macWanted("chat")).toBe(true);
    expect(macWanted("routines")).toBe(false);
    expect(macWanted("memory")).toBe(false);
    expect(macWanted("projects")).toBe(false);
  });

  it("merges local, Mac and cloud hits with waiting on top, deduplicates cleanly and keeps masked snippets verbatim", () => {
    const localWaiting = item("ws1\nreq-1", "Reply to customer", {
      text: "Your invoice is ready",
      dedupeKey: "approval:ws1/req-1",
    });
    const localMacWaiting = item("m1\nlaunch", "December client update", {
      text: "Send invoice update to clients",
      dedupeKey: "mac-waiting:m1\nlaunch",
    });
    const local = searchOf(sources({ waiting: [localWaiting, localMacWaiting], projects: [item("p1", "Invoice tool")] }), "invoice");
    // Confirm the local Mac waiting row actually matched before merge so the replacement assertion proves deduplication.
    expect(local[0]!.hits.map((h) => h.id)).toEqual(["ws1\nreq-1", "m1\nlaunch"]);
    const m1 = mac("m1", "Fon's Mac");
    const openCloud = vi.fn();

    const merged = mergeSearchResults({
      local,
      scope: "all",
      cloud: {
        workspaceId: "ws1",
        workspaceName: "Northlight Studio",
        open: openCloud,
        inCloudLabel: "Cloud",
        hits: [
          {
            kind: "approval",
            id: "req-1",
            opens: { kind: "approval", taskId: "t1", requestId: "req-1" },
            at: 1000,
            snippet: "Invoice ready with key ••••",
          },
          {
            kind: "message",
            id: "cht-1/m1",
            opens: { kind: "thread", threadId: "cht-1", messageId: "m1" },
            at: 900,
            snippet: "…invoice sent •••• yesterday…",
          },
          {
            kind: "routine",
            id: "rt-1",
            opens: { kind: "routine", routineId: "rt-1" },
            at: 800,
            snippet: "Invoice check routine",
          },
          {
            kind: "fact",
            id: "f-1",
            opens: { kind: "fact", factId: "f-1" },
            at: 700,
            snippet: "Always include invoice number",
          },
        ],
      },
      macs: [
        {
          source: m1,
          hits: [
            { chat: "launch", kind: "ask", ref: "broadcast", ts: 1200, snippet: "Send invoice email ••••", waiting: true },
            { chat: "launch", kind: "message", ref: "l2", ts: 1100, snippet: "Drafted invoice for 41 clients" },
          ],
        },
      ],
      showWhere: true,
    });

    expect(merged.map((g) => g.group)).toEqual(["waiting", "chats", "routines", "memory", "projects"]);
    // Local cloud approval was upgraded in place rather than duplicated; local Mac waiting row was replaced by the richer live ask
    // while keeping its `id` so a focused button stays mounted.
    const waiting = merged[0]!.hits;
    expect(waiting).toHaveLength(2);
    expect(waiting[0]!.id).toBe("ws1\nreq-1");
    expect(waiting[0]!.title).toBe("Reply to customer");
    expect(waiting[0]!.snippet).toBe("Invoice ready with key ••••");
    expect(waiting[1]!.id).toBe("m1\nlaunch");
    expect(waiting[1]!.title).toBe("December client update");
    expect(waiting[1]!.snippet).toBe("Send invoice email ••••");
    expect(waiting[1]!.meta).toBe("Fon's Mac");

    // Chats include both Mac and Cloud hits with verbatim masked snippets.
    const chats = merged[1]!.hits;
    expect(chats.map((h) => h.snippet ?? h.title)).toEqual([
      "Drafted invoice for 41 clients",
      "…invoice sent •••• yesterday…",
    ]);
    chats[1]!.open();
    expect(openCloud).toHaveBeenCalledWith({ kind: "thread", threadId: "cht-1", messageId: "m1" });
  });
});

describe("the look", () => {
  it("says whether the screen is dark, following the system under System", () => {
    expect(isDark("dark")).toBe(true);
    expect(isDark("light")).toBe(false);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("dark") }));
    expect(isDark("system")).toBe(true);
    vi.unstubAllGlobals();
  });
});
