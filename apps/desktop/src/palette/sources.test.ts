// Regression tests for UX U02 (#1130): independent remote source loading, workspace/query freshness races,
// offline and error classification, scoped retry, Files and drafts authorization, grouped ranking, and selection stability.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { OpError } from "../runtime/opError";
import type { MadeItem } from "../runtime/made";
import type { JobRow } from "../runtime/mission";
import { filesDraftsRows, LANE_FILES_CANDIDATE_CAP } from "./filesDrafts";
import {
  buildGroups,
  FILES_DRAFTS_LIMIT,
  hasUnsettledSource,
  resolveSelection,
  resultCount,
  selectableEntries,
} from "./groups";
import type { PaletteCtx, Row } from "./registry";
import {
  classifySourceError,
  PaletteSourceLoader,
  SOURCE_ITEM_CAP,
  type PaletteSourcesSnapshot,
  type SourceFetchCtx,
} from "./sources";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

const makeJob = (id: string, title: string, at = 100): JobRow => ({
  id,
  title,
  bot: "nam",
  stage: "checked",
  at,
});

const makeMade = (id: string, title: string, kind: MadeItem["kind"] = "post", job: string | null = "j1"): MadeItem => ({
  id,
  kind,
  title,
  who: "pim",
  at: 200,
  status: "draft",
  body: { format: "markdown", text: title },
  chat: job ? { bot: "buddy", job } : null,
});

const noop = () => {};

function baseCtx(over: Partial<PaletteCtx> = {}): PaletteCtx {
  return {
    lang: "en",
    bots: [
      { name: "buddy", displayName: "Manut" },
      { name: "voice", displayName: "Voice" },
    ],
    buddy: { name: "buddy", displayName: "Manut" },
    people: true,
    consent: true,
    places: {
      box: { micLive: () => false, modeLive: () => false, spoken: () => "Thai", toggleMic: noop, toggleMode: noop },
    },
    openPage: noop,
    openHistory: noop,
    openSettings: noop,
    newThread: noop,
    setLanguage: noop,
    openNewSessionMenu: noop,
    openKeySheet: noop,
    openLaneSwitcher: noop,
    toggleSide: noop,
    workflows: [],
    runWorkflow: noop,
    openMember: noop,
    openActivity: noop,
    openAutomations: noop,
    askManut: noop,
    ...over,
  };
}

beforeEach(() => {
  setLang("en");
});

describe("PaletteSourceLoader", () => {
  it("keeps healthy sources usable when one source fails, and retries only the failed source", async () => {
    let chatCalls = 0;
    let madeCalls = 0;
    const snapshots: PaletteSourcesSnapshot[] = [];

    const loader = new PaletteSourceLoader(
      {
        chats: async () => {
          chatCalls += 1;
          if (chatCalls === 1) throw new OpError("unavailable", "Jobs service unavailable");
          return { jobs: [makeJob("j-ok", "Recovered parcel chat")], shop: "shop-a" };
        },
        filesDrafts: async () => {
          madeCalls += 1;
          return { items: [makeMade("m1", "Holiday launch draft")], shop: "shop-a" };
        },
      },
      (s) => snapshots.push(s),
    );

    loader.sync({ workspace: "shop-a", query: "holiday", offline: false, switching: false });
    await flush();

    expect(loader.state.chats.phase).toBe("failed");
    expect(loader.state.chats.message).toBe("Jobs service unavailable");
    expect(loader.state.chats.retry).toBeTypeOf("function");
    expect(loader.state.filesDrafts.phase).toBe("ready");
    expect(loader.state.made.map((m) => m.id)).toEqual(["m1"]);

    // Scoped retry only re-fetches Chats, leaving Files and drafts untouched.
    loader.state.chats.retry!();
    await flush();

    expect(chatCalls).toBe(2);
    expect(madeCalls).toBe(1);
    expect(loader.state.chats.phase).toBe("ready");
    expect(loader.state.jobs.map((j) => j.id)).toEqual(["j-ok"]);
    expect(loader.state.made.map((m) => m.id)).toEqual(["m1"]);
    loader.dispose();
  });

  it("ignores late responses from Workspace A after switching to Workspace B and aborts Workspace A signals", async () => {
    const shopAChats = deferred<{ jobs: JobRow[]; shop: string }>();
    const shopBChats = deferred<{ jobs: JobRow[]; shop: string }>();
    const shopAMade = deferred<{ items: MadeItem[]; shop: string }>();
    const shopBMade = deferred<{ items: MadeItem[]; shop: string }>();
    const aborted: string[] = [];

    const loader = new PaletteSourceLoader(
      {
        chats: (ctx: SourceFetchCtx) => {
          ctx.signal.addEventListener("abort", () => aborted.push(`chats:${ctx.workspace}`));
          return ctx.workspace === "shop-a" ? shopAChats.promise : shopBChats.promise;
        },
        filesDrafts: (ctx: SourceFetchCtx) => {
          ctx.signal.addEventListener("abort", () => aborted.push(`made:${ctx.workspace}`));
          return ctx.workspace === "shop-a" ? shopAMade.promise : shopBMade.promise;
        },
      },
      noop,
    );

    loader.sync({ workspace: "shop-a", query: "promo", offline: false, switching: false });
    expect(loader.state.chats.phase).toBe("loading");

    // Switch workspace before Shop A finishes.
    loader.sync({ workspace: "shop-b", query: "promo", offline: false, switching: false });
    expect(aborted).toEqual(["chats:shop-a", "made:shop-a"]);

    // Shop B resolves first, then Shop A resolves late.
    shopBChats.resolve({ jobs: [makeJob("b1", "Shop B order")], shop: "shop-b" });
    shopBMade.resolve({ items: [makeMade("mb1", "Shop B flyer")], shop: "shop-b" });
    await flush();

    shopAChats.resolve({ jobs: [makeJob("a1", "Shop A private order")], shop: "shop-a" });
    shopAMade.resolve({ items: [makeMade("ma1", "Shop A private flyer")], shop: "shop-a" });
    await flush();

    expect(loader.state.workspace).toBe("shop-b");
    expect(loader.state.jobs.map((j) => j.id)).toEqual(["b1"]);
    expect(loader.state.made.map((m) => m.id)).toEqual(["mb1"]);
    loader.dispose();
  });

  it("ignores late responses from an earlier query when a source is query-scoped", async () => {
    const first = deferred<{ jobs: JobRow[]; shop: string }>();
    const second = deferred<{ jobs: JobRow[]; shop: string }>();
    const abortedQueries: string[] = [];

    const loader = new PaletteSourceLoader(
      {
        chats: (ctx) => {
          ctx.signal.addEventListener("abort", () => abortedQueries.push(ctx.query));
          return ctx.query === "alpha" ? first.promise : second.promise;
        },
        filesDrafts: async () => ({ items: [], shop: "shop-a" }),
        queryScoped: { chats: true },
      },
      noop,
    );

    loader.sync({ workspace: "shop-a", query: "alpha", offline: false, switching: false });
    loader.sync({ workspace: "shop-a", query: "beta", offline: false, switching: false });
    expect(abortedQueries).toEqual(["alpha"]);

    // Resolve newer query first, then resolve stale query last.
    second.resolve({ jobs: [makeJob("beta-1", "Beta result")], shop: "shop-a" });
    await flush();
    first.resolve({ jobs: [makeJob("alpha-1", "Stale alpha result")], shop: "shop-a" });
    await flush();

    expect(loader.state.jobs.map((j) => j.id)).toEqual(["beta-1"]);
    loader.dispose();
  });

  it("settles mismatched-workspace responses as failed with scoped retry instead of hanging in loading, and drops late completions after dispose", async () => {
    const pending = deferred<{ jobs: JobRow[]; shop: string }>();
    let madeCalls = 0;
    const loader = new PaletteSourceLoader(
      {
        chats: () => pending.promise,
        filesDrafts: async () => {
          madeCalls += 1;
          if (madeCalls === 1) return { items: [makeMade("wrong", "Wrong shop item")], shop: "other-shop" };
          return { items: [makeMade("right", "Shop A item")], shop: "shop-a" };
        },
      },
      noop,
    );

    loader.sync({ workspace: "shop-a", query: "x", offline: false, switching: false });
    await flush();
    // Cross-workspace tagged made.list answer is dropped and settled as failed with a scoped retry (never stuck loading).
    expect(loader.state.made).toEqual([]);
    expect(loader.state.filesDrafts.phase).toBe("failed");
    expect(loader.state.filesDrafts.message).toBe(t("pal.sourceFailed", { group: t("pal.filesDrafts") }));
    expect(loader.state.filesDrafts.retry).toBeTypeOf("function");

    // Scoped retry recovers cleanly once the matching workspace responds.
    loader.state.filesDrafts.retry!();
    await flush();
    expect(loader.state.filesDrafts.phase).toBe("ready");
    expect(loader.state.made.map((m) => m.id)).toEqual(["right"]);

    // Dispose before pending chats resolves drops the late completion.
    loader.dispose();
    pending.resolve({ jobs: [makeJob("late", "Late after close")], shop: "shop-a" });
    await flush();
    expect(loader.state.jobs).toEqual([]);
  });

  it("marks sources offline while offline, keeps already-loaded workspace data, and recovers when back online", async () => {
    let online = false;
    const loader = new PaletteSourceLoader(
      {
        chats: async () => {
          if (!online) throw new OpError("offline", "Offline");
          return { jobs: [makeJob("j1", "Online job")], shop: "shop-a" };
        },
        filesDrafts: async () => ({ items: [makeMade("m1", "Online draft")], shop: "shop-a" }),
      },
      noop,
    );

    loader.sync({ workspace: "shop-a", query: "job", offline: true, switching: false });
    expect(loader.state.chats.phase).toBe("offline");
    expect(loader.state.chats.message).toBe(t("pal.sourceOffline", { group: t("pal.chats") }));
    expect(loader.state.filesDrafts.phase).toBe("offline");
    expect(loader.state.filesDrafts.message).toBe(t("pal.sourceOffline", { group: t("pal.filesDrafts") }));

    // Reconnect triggers automatic recovery.
    online = true;
    loader.sync({ workspace: "shop-a", query: "job", offline: false, switching: false });
    await flush();
    expect(loader.state.chats.phase).toBe("ready");
    expect(loader.state.jobs.map((j) => j.id)).toEqual(["j1"]);

    // Going offline after ready retains already-loaded workspace data rather than wiping it.
    loader.sync({ workspace: "shop-a", query: "job", offline: true, switching: false });
    expect(loader.state.chats.phase).toBe("offline");
    expect(loader.state.jobs.map((j) => j.id)).toEqual(["j1"]);
    loader.dispose();
  });

  it("caps retained remote items at SOURCE_ITEM_CAP (tested at limit + 1)", async () => {
    const jobs = Array.from({ length: SOURCE_ITEM_CAP + 1 }, (_, i) => makeJob(`j-${i}`, `Job ${i}`));
    const made = Array.from({ length: SOURCE_ITEM_CAP + 1 }, (_, i) => makeMade(`m-${i}`, `Made ${i}`));
    const loader = new PaletteSourceLoader(
      {
        chats: async () => ({ jobs, shop: "shop-a" }),
        filesDrafts: async () => ({ items: made, shop: "shop-a" }),
      },
      noop,
    );

    loader.sync({ workspace: "shop-a", query: "", offline: false, switching: false });
    await flush();

    expect(loader.state.jobs).toHaveLength(SOURCE_ITEM_CAP);
    expect(loader.state.made).toHaveLength(SOURCE_ITEM_CAP);
    loader.dispose();
  });

  it("classifies unsupported ops, auth boundaries, offline errors, and transient failures accurately", () => {
    expect(classifySourceError(new OpError("unknown_op", "no such op"), false)).toEqual({ kind: "unsupported" });
    expect(classifySourceError(new OpError("not_yet", "Not yet"), false)).toEqual({ kind: "unsupported" });
    expect(classifySourceError(new OpError("owner_only", "Owner only"), false)).toEqual({ kind: "auth" });
    expect(classifySourceError(new OpError("signed_out", "Signed out"), false)).toEqual({ kind: "auth" });
    expect(classifySourceError(new OpError("offline", "No network"), false, "chats")).toEqual({
      kind: "offline",
      message: t("pal.sourceOffline", { group: t("pal.chats") }),
    });
    expect(classifySourceError(new Error("boom"), true, "files-drafts")).toEqual({
      kind: "offline",
      message: t("pal.sourceOffline", { group: t("pal.filesDrafts") }),
    });
    expect(classifySourceError(new Error("boom"), false, "files-drafts")).toEqual({
      kind: "failed",
      message: t("pal.sourceFailed", { group: t("pal.filesDrafts") }),
    });
  });

  it("does not query owner-only remote Files and drafts when disallowed in a helper workspace", async () => {
    const madeSpy = vi.fn(async () => ({ items: [makeMade("m-owner", "Owner draft")], shop: "shop-b" }));
    const loader = new PaletteSourceLoader(
      {
        chats: async () => ({ jobs: [], shop: "shop-b" }),
        filesDrafts: madeSpy,
      },
      noop,
    );

    loader.sync({ workspace: "shop-b", query: "owner", offline: false, switching: false, allowRemoteFilesDrafts: false });
    await flush();
    expect(madeSpy).not.toHaveBeenCalled();
    expect(loader.state.filesDrafts.phase).toBe("idle");
    expect(loader.state.made).toEqual([]);
    loader.dispose();
  });
});

describe("filesDraftsRows authorization and workspace boundaries", () => {
  it("lists only active-workspace drafts and authorized destinations, and re-checks workspace and role before running", () => {
    let current = "shop-a";
    let owner = true;
    const opened: string[] = [];

    const rows = filesDraftsRows({
      workspace: "shop-a",
      laneFiles: {
        paths: Array.from({ length: LANE_FILES_CANDIDATE_CAP + 1 }, (_, i) => `src/file-${i}.ts`),
        open: (p) => opened.push(`file:${p}`),
      },
      stashed: [
        { id: "s-a", text: "Promo post for shop A", files: [], at: 10, folder: null, from: "home", shop: "shop-a" },
        { id: "s-b", text: "Secret post for shop B", files: [], at: 20, folder: null, from: "home", shop: "shop-b" },
      ],
      chatDrafts: {
        home: "Ask Manut about weekend stock",
        nam: "Draft for authorized Nam",
        secretbot: "Draft for removed member",
        "fold:nam:t1": "Draft in existing thread",
        "fold:nam:deleted": "Draft in deleted thread",
        "agent:sess-1": "Draft in active coding session",
        "agent:gone": "Draft in deleted coding session",
      },
      made: [makeMade("m1", "Launch checklist", "file", "job-1")],
      bots: [{ name: "nam", displayName: "Nam" }],
      threads: {
        nam: [{ thread: "t1", title: "Order follow-up", cwd: "", started_at: 1, running: false, needs: false, message_count: 1 }],
      },
      sessions: [{ id: "sess-1", title: "Checkout refactor" }],
      actions: {
        isCurrentWorkspace: () => current === "shop-a",
        isAuthorizedForMade: () => current === "shop-a" && owner,
        openHome: () => opened.push("home"),
        openBot: (b) => opened.push(`bot:${b}`),
        openThread: (b, th) => opened.push(`thread:${b}:${th}`),
        openSession: (id) => opened.push(`session:${id}`),
        openDraft: (j) => opened.push(`draft:${j}`),
        openJob: (j) => opened.push(`job:${j}`),
        openArtifacts: () => opened.push("artifacts"),
        takeStash: (e) => opened.push(`stash:${e.id}`),
      },
    });

    const ids = rows.map((r) => r.id);
    // Caps lane files at LANE_FILES_CANDIDATE_CAP.
    expect(ids.filter((id) => id.startsWith("file:"))).toHaveLength(LANE_FILES_CANDIDATE_CAP);
    // Excludes other workspace's stash and unauthorized/deleted chat targets.
    expect(ids).toContain("draft:stash:s-a");
    expect(ids).not.toContain("draft:stash:s-b");
    expect(ids).toContain("draft:chat:home");
    expect(ids).toContain("draft:chat:nam");
    expect(ids).not.toContain("draft:chat:secretbot");
    expect(ids).toContain("draft:chat:fold:nam:t1");
    expect(ids).not.toContain("draft:chat:fold:nam:deleted");
    expect(ids).toContain("draft:chat:agent:sess-1");
    expect(ids).not.toContain("draft:chat:agent:gone");
    expect(ids).toContain("made:m1");

    // Works while workspace and owner role match.
    const madeRow = rows.find((r) => r.id === "made:m1")!;
    madeRow.run();
    expect(opened).toEqual(["draft:job-1"]);

    // Losing owner role in the same workspace blocks opening the remote made row.
    owner = false;
    expect(madeRow.authorize?.()).toBe(false);
    madeRow.run();
    expect(opened).toEqual(["draft:job-1"]);

    // Switching workspace also blocks opening stale local drafts.
    owner = true;
    current = "shop-b";
    const draftRow = rows.find((r) => r.id === "draft:chat:nam")!;
    expect(draftRow.authorize?.()).toBe(false);
    draftRow.run();
    expect(opened).toEqual(["draft:job-1"]);
  });
});

describe("grouped typed results, within-group caps, and selection stability", () => {
  const row = (id: string, label: string): Row => ({ id, label, run: noop });

  it("produces all five visible source groups in spec order and caps Files and drafts after ranking", () => {
    const filesDrafts = Array.from({ length: FILES_DRAFTS_LIMIT + 1 }, (_, i) => row(`file:f-${i}`, `Voice notes ${i}`));
    filesDrafts.push(row("file:exact", "Voice"));

    const groups = buildGroups(
      baseCtx(),
      "voice",
      [row("chat:1", "Voice call follow-up")],
      { filesDrafts },
    );

    expect(groups.map((g) => g.key)).toEqual(["chats", "files-drafts", "members", "actions", "settings", "history"]);
    expect(groups.slice(0, 5).map((g) => t(g.heading!))).toEqual([
      "Chats",
      "Files and drafts",
      "Members",
      "Actions",
      "Settings",
    ]);
    // Exact match survives the FILES_DRAFTS_LIMIT cap because ranking runs before slicing.
    const fdRows = groups.find((g) => g.key === "files-drafts")!.rows;
    expect(fdRows).toHaveLength(FILES_DRAFTS_LIMIT);
    expect(fdRows[0].id).toBe("file:exact");
    // resultCount counts matched rows across the five groups and excludes History.
    expect(resultCount(groups)).toBe(groups.slice(0, 5).reduce((n, g) => n + g.rows.length, 0));
  });

  it("omits empty ready groups while keeping loading, failed, and offline groups visible", () => {
    const empty = buildGroups(baseCtx(), "zzzz", [], {
      sources: { chats: { phase: "ready" }, "files-drafts": { phase: "ready" }, members: { phase: "ready" } },
    });
    expect(empty.map((g) => g.key)).toEqual(["ask", "history"]);
    expect(hasUnsettledSource(empty)).toBe(false);

    const retry = vi.fn();
    const degraded = buildGroups(baseCtx(), "zzzz", [], {
      sources: {
        chats: { phase: "failed", message: "Failed", retry },
        "files-drafts": { phase: "offline", message: t("pal.sourceOffline", { group: t("pal.filesDrafts") }), retry },
        members: { phase: "ready" },
      },
    });
    expect(degraded.map((g) => g.key)).toEqual(["chats", "files-drafts", "ask", "history"]);
    expect(hasUnsettledSource(degraded)).toBe(true);
  });

  it("preserves stable selection by composite identity when rows prepend above it, and clamps safely when removed", () => {
    const before = selectableEntries([
      { key: "chats", heading: "pal.chats", icon: "clock", rows: [row("chat:1", "Voice")] },
      { key: "settings", heading: "pal.settings", icon: "gear", rows: [row("go:settings:voice", "Voice")] },
    ]);
    // User selects the Settings duplicate at index 1.
    const selectedKey = before[1].key;
    expect(selectedKey).toBe("settings:go:settings:voice");

    // Remote Chats finishes loading and prepends two more chats above Settings.
    const after = selectableEntries([
      {
        key: "chats",
        heading: "pal.chats",
        icon: "clock",
        rows: [row("chat:remote-1", "Voice remote 1"), row("chat:remote-2", "Voice remote 2"), row("chat:1", "Voice")],
      },
      { key: "settings", heading: "pal.settings", icon: "gear", rows: [row("go:settings:voice", "Voice")] },
    ]);
    const kept = resolveSelection(after, selectedKey, 1);
    expect(kept).toEqual({ index: 3, key: "settings:go:settings:voice" });

    // If the selected row disappears, selection clamps cleanly to a valid index.
    const removed = selectableEntries([
      { key: "chats", heading: "pal.chats", icon: "clock", rows: [row("chat:1", "Voice")] },
    ]);
    expect(resolveSelection(removed, selectedKey, 3)).toEqual({ index: 0, key: "chats:chat:1" });
  });
});
