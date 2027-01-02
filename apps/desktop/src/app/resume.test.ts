import { afterEach, describe, expect, it } from "vitest";
import { buildResume, continuesItself, forBots, MAX_QUEUED_FIRST, parseResume, RESUME_VERSION, type ResumeInput, type ResumeSnap } from "./resume";
import { allDrafts, clearDrafts, getDraft, loadDrafts, setDraft } from "./drafts";
import { MAX_OTHER_DRAFTS, MAX_SHOP_ID } from "./draftCut";
import { createSessions } from "../sessions/sessions";
import { MockHost } from "../sessions/host";
import { createStore, type BridgeLike } from "../state/store";
import { runningLine } from "../sidebar/UpdateConfirm";
import type { SessionRec } from "../sessions/agents";

const T = 1_800_000_000_000;

const input = (over: Partial<ResumeInput> = {}): ResumeInput => ({
  bot: "kami",
  bots: ["kami", "friren"],
  view: "chat",
  session: null,
  panelOpen: true,
  panelTab: "runs",
  runsFull: true,
  runId: "run-1",
  drafts: { kami: "half a thought", friren: "", "agent:s1": "next step", "agent:s9": "gone", nobody: "x" },
  sessions: [
    { id: "s1", agent: "claude", cwd: "/w/web-app", startedAt: T, view: "chat", running: true, agentSession: "11111111-2222-4333-8444-555555555555", account: "work" },
    { id: "s2", agent: "pi", cwd: "/w/api", startedAt: T, view: "chat", running: true },
    { id: "s3", agent: "codex", cwd: "/w/old", startedAt: T, view: "chat", running: false, exitCode: 0 },
  ],
  messages: (id) => (id === "s1" ? [{ id: "m1", role: "user", text: "fix the 502s", ts: 1 }] : undefined),
  ...over,
});

describe("resume snapshot", () => {
  it("round-trips the bot, panel, Plans view, drafts and sessions", () => {
    const snap = buildResume(input(), T);
    const back = parseResume(JSON.stringify(snap))!;
    expect(back).toEqual(snap);
    expect(back).toMatchObject({ v: RESUME_VERSION, at: T, bot: "kami", view: "chat", panelOpen: true, panelTab: "runs", runsFull: true, runId: "run-1" });
    // empty drafts and drafts of chats that are gone are not kept
    expect(back.drafts).toEqual({ kami: "half a thought", "agent:s1": "next step" });
    expect(back.sessions.map((s) => [s.id, s.agent, s.cwd, s.running, s.account ?? null])).toEqual([
      ["s1", "claude", "/w/web-app", true, "work"],
      ["s2", "pi", "/w/api", true, null],
      ["s3", "codex", "/w/old", false, null],
    ]);
    expect(back.sessions[0].messages).toEqual([{ id: "m1", role: "user", text: "fix the 502s", ts: 1 }]);
  });

  it("keeps every session, however many; only the newest 20 keep their chat's messages", () => {
    const many = Array.from({ length: 25 }, (_, n) => ({ id: `s${n + 1}`, agent: "claude" as const, cwd: "/w", startedAt: T, view: "terminal" as const, running: true, agentSession: `1111111${n % 10}-2222-4333-8444-555555555555` }));
    const msgs = (id: string) => [{ id: `m-${id}`, role: "user" as const, text: `hi ${id}`, ts: 1 }];
    const snap = buildResume(input({ sessions: many, messages: msgs, view: "session", session: "s25" }), T);
    expect(snap.sessions.map((s) => s.id)).toEqual(many.map((s) => s.id));
    expect(snap.session).toBe("s25");
    expect(snap.sessions.filter((s) => s.messages).map((s) => s.id)).toEqual(many.slice(0, 20).map((s) => s.id));
    const back = parseResume(JSON.stringify(snap))!;
    expect(back.sessions.map((s) => [s.id, s.agentSession])).toEqual(many.map((s) => [s.id, s.agentSession]));
    expect(back.sessions.filter((s) => s.messages).length).toBe(20);
    expect(back.session).toBe("s25");
  });

  it("an open session is the view, and so is Home; Settings is not (a restart opens the chat behind it)", () => {
    expect(buildResume(input({ view: "session", session: "s2" }), T)).toMatchObject({ view: "session", session: "s2" });
    expect(buildResume(input({ view: "home" }), T)).toMatchObject({ view: "home", session: null });
    expect(parseResume(JSON.stringify(buildResume(input({ view: "home" }), T)))).toMatchObject({ view: "home", session: null });
    // the other menu pages are places you pass through, as before: the chat behind them comes back
    expect(buildResume(input({ view: "history" }), T)).toMatchObject({ view: "chat", session: null });
    expect(buildResume(input({ view: "settings" }), T)).toMatchObject({ view: "chat", session: null });
    // a session id that is not in the list
    expect(buildResume(input({ view: "session", session: "s7" }), T)).toMatchObject({ view: "chat", session: null });
  });

  it("ignores a missing, malformed or other-version snapshot", () => {
    const good = buildResume(input(), T);
    for (const raw of [null, "", "{", "[]", "null", '"x"', "{}"]) expect(parseResume(raw), String(raw)).toBeNull();
    expect(parseResume(JSON.stringify({ ...good, v: 0 }))).toBeNull();
    expect(parseResume(JSON.stringify({ ...good, v: RESUME_VERSION + 1 }))).toBeNull();
    expect(parseResume(JSON.stringify({ ...good, at: "yesterday" }))).toBeNull();
    expect(parseResume(JSON.stringify({ ...good, sessions: {} }))).toBeNull();
    expect(parseResume(JSON.stringify({ ...good, drafts: [] }))).toBeNull();
    expect(parseResume(JSON.stringify({ ...good, bot: 7 }))).toBeNull();
  });

  it("drops bad rows and fields, keeps the good ones", () => {
    const good = buildResume(input(), T);
    const raw = {
      ...good,
      panelTab: "nope",
      session: "s1",
      view: "session",
      sessions: [
        good.sessions[0],
        { ...good.sessions[1], agent: "/bin/bash" }, // a path, never an agent id
        { ...good.sessions[2], id: "../x" },
        { ...good.sessions[2], cwd: "" },
        good.sessions[0], // the same id twice
        "junk",
        { ...good.sessions[2], view: "tty", messages: [{ id: "a", role: "system", text: "x", ts: 1 }, { id: "b", role: "assistant", text: "ok", ts: 2 }] },
      ],
      drafts: { kami: 3, friren: "hi" },
    };
    const back = parseResume(JSON.stringify(raw))!;
    expect(back.panelTab).toBe("details");
    expect(back.sessions.map((s) => s.id)).toEqual(["s1", "s3"]);
    expect(back.sessions[1]).toMatchObject({ view: "chat", messages: [{ id: "b", role: "assistant", text: "ok", ts: 2 }] });
    expect(back.drafts).toEqual({ friren: "hi" });
    expect(back).toMatchObject({ view: "session", session: "s1" });
    // a session's names are kept when they are strings of a sane length, dropped otherwise
    const named = parseResume(JSON.stringify({ ...raw, sessions: [{ ...good.sessions[0], title: "Mine", agentTitle: 7, promptTitle: "x".repeat(201) }] }))!;
    expect(named.sessions[0].title).toBe("Mine");
    expect(named.sessions[0].agentTitle).toBeUndefined();
    expect(named.sessions[0].promptTitle).toBeUndefined();
    // the open session was dropped: back to the chat
    expect(parseResume(JSON.stringify({ ...raw, session: "s2" }))).toMatchObject({ view: "chat", session: null });
  });

  it("keeps a lane's branch and its own folder, so it comes back working where it did", () => {
    const lane = { name: "kit/promptpay-qr", base: "main", dir: "/h/.manut/lanes/web-app/promptpay-qr", worktree: "/h/.manut/lanes/web-app/promptpay-qr" };
    const good = buildResume(input({ sessions: [{ ...input().sessions[0], lane }] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0].lane).toEqual(lane);
    const back = (l: unknown) => parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], lane: l }] }))!.sessions[0].lane;
    // a lane made before lanes had folders keeps its branch, and works in the session's folder
    expect(back({ name: "kit/x", base: "main" })).toEqual({ name: "kit/x", base: "main" });
    // a folder that is not absolute, or one without the other, is no folder: never a guess at where to work
    expect(back({ ...lane, dir: "relative/x" })).toEqual({ name: "kit/promptpay-qr", base: "main" });
    expect(back({ ...lane, worktree: undefined })).toEqual({ name: "kit/promptpay-qr", base: "main" });
    expect(back({ ...lane, sparseError: "git refused ••••" })).toEqual({ ...lane, sparseError: "git refused ••••" });
    expect(back({ ...lane, sparseError: 42 })).toEqual(lane);
    // a branch Kit does not make, or no base, is no lane
    expect(back({ ...lane, name: "main" })).toBeUndefined();
    expect(back({ ...lane, base: "" })).toBeUndefined();
    expect(back("kit/x")).toBeUndefined();
  });

  it("keeps that a workflow started a lane, so it still asks before every change after a restart", () => {
    const good = buildResume(input({ sessions: [{ ...input().sessions[0], workflow: "Nightly tests" }] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0].workflow).toBe("Nightly tests");
    expect(parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], workflow: 7 }] }))!.sessions[0].workflow).toBeUndefined();
    expect(parseResume(JSON.stringify(buildResume(input(), T)))!.sessions[0].workflow).toBeUndefined();
  });

  it("keeps a workflow lane's level (item 273), only one a workflow may name and only on a workflow's lane", () => {
    const with_ = (over: Record<string, unknown>) => parseResume(JSON.stringify(buildResume(input({ sessions: [{ ...input().sessions[0], ...over }] }), T)))!.sessions[0];
    expect(with_({ workflow: "Nightly tests", workflowLevel: "edits_and_safe_commands" }).workflowLevel).toBe("edits_and_safe_commands");
    // the top level is not one a workflow may name, and a lane no workflow started has none
    expect(with_({ workflow: "Nightly tests", workflowLevel: "everything_in_project" }).workflowLevel).toBeUndefined();
    expect(with_({ workflow: "Nightly tests", workflowLevel: "Edits" }).workflowLevel).toBeUndefined();
    expect(with_({ workflowLevel: "edits_alone" }).workflowLevel).toBeUndefined();
  });

  it("keeps an issue lane's wait for a place with its message, name and place, only on a draft and only when it can be sent whole (item 259)", () => {
    const waiting = { id: "s6", agent: "codex" as const, cwd: "/w/till", startedAt: T, view: "chat" as const, running: false, draft: true, queued: { first: "https://github.com/o/r/issues/6\n\n#6 Receipt\n\nWork on this issue.", title: "#6 Receipt", place: 2 } };
    const good = buildResume(input({ sessions: [waiting] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0].queued).toEqual(waiting.queued);
    const back = (s: Record<string, unknown>) => parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], ...s }] }))!.sessions[0].queued;
    // a lane that started is never put back in the queue, whatever its row still says
    expect(back({ draft: undefined, running: true })).toBeUndefined();
    expect(back({ draft: false })).toBeUndefined();
    // a message that is more than the snapshot keeps is not cut: the lane comes back as the plain draft it was, never as a wait that
    // would send the agent less than the person's template said
    expect(back({ queued: { ...waiting.queued, first: "x".repeat(MAX_QUEUED_FIRST) } })?.first).toHaveLength(MAX_QUEUED_FIRST);
    expect(back({ queued: { ...waiting.queued, first: "x".repeat(MAX_QUEUED_FIRST + 1) } })).toBeUndefined();
    // each part is checked: nothing to send, no name, and a place that is not a whole number from 0 are no wait
    for (const bad of [{ first: "" }, { first: "  \n" }, { first: 7 }, { title: "" }, { title: 7 }, { place: -1 }, { place: 1.5 }, { place: "1" }, { place: 10_000 }, { place: undefined }]) {
      expect(back({ queued: { ...waiting.queued, ...bad } }), JSON.stringify(bad)).toBeUndefined();
    }
    expect(back({ queued: "later" })).toBeUndefined();
    // the draft itself stays: a wait that cannot be read leaves the draft the person had
    expect(parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], queued: { ...waiting.queued, place: -1 } }] }))!.sessions[0]).toMatchObject({ id: "s6", draft: true });
    expect(parseResume(JSON.stringify(buildResume(input(), T)))!.sessions[0].queued).toBeUndefined();
  });

  it("keeps that an issue lane held its place, only on a lane that ran and that the terminal helper kept (item 259)", () => {
    const held = { id: "s6", agent: "codex" as const, cwd: "/w/till", startedAt: T, view: "chat" as const, running: true, daemonKept: true, placeHeld: true as const };
    const good = buildResume(input({ sessions: [held] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0].placeHeld).toBe(true);
    const back = (s: Record<string, unknown>) => parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], ...s }] }))!.sessions[0].placeHeld;
    // a lane the helper does not keep, or one that was not running, can never be taken up again to hold the place
    expect(back({ daemonKept: undefined })).toBeUndefined();
    expect(back({ running: false })).toBeUndefined();
    expect(back({ placeHeld: "yes" })).toBeUndefined();
    expect(parseResume(JSON.stringify(buildResume(input(), T)))!.sessions[0].placeHeld).toBeUndefined();
  });

  it("keeps the place of a lane whose start failed partway: a failed row that still has the helper's flag, and no other ended row (item 259b)", () => {
    // a Resume the helper failed partway through marks the row failed, not paused, and leaves its flag: the agent may still run there
    const failed = { id: "s6", agent: "codex" as const, cwd: "/w/till", startedAt: T, view: "chat" as const, running: false, failed: true, error: "terminal helper unavailable", daemonKept: true, placeHeld: true as const };
    const good = buildResume(input({ sessions: [failed] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0]).toMatchObject({ failed: true, running: false, daemonKept: true, placeHeld: true });
    const back = (s: Record<string, unknown>) => parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], ...s }] }))!.sessions[0].placeHeld;
    // without the helper's flag the agent is not the helper's to run, and a row that ended without failing has nothing left to hold
    expect(back({ daemonKept: undefined })).toBeUndefined();
    expect(back({ failed: undefined })).toBeUndefined();
    expect(back({ failed: "yes" })).toBeUndefined();
    expect(back({ placeHeld: "yes" })).toBeUndefined();
  });

  it("keeps the Helpers switch of a lane with a folder of its own, and of nothing else (item 102e)", () => {
    const lane = { name: "kit/promptpay-qr", base: "main", dir: "/h/.manut/lanes/web-app/promptpay-qr", worktree: "/h/.manut/lanes/web-app/promptpay-qr" };
    const good = buildResume(input({ sessions: [{ ...input().sessions[0], lane, helpers: true }] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0].helpers).toBe(true);
    const back = (s: Record<string, unknown>) => parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], ...s }] }))!.sessions[0].helpers;
    // not true itself, or a lane with no folder of its own, or no lane at all: off, as Helpers may only be on in a lane's chat
    expect(back({ helpers: "yes" })).toBeUndefined();
    expect(back({ lane: { name: "kit/x", base: "main" } })).toBeUndefined();
    expect(back({ lane: undefined })).toBeUndefined();
    expect(parseResume(JSON.stringify(buildResume(input(), T)))!.sessions[0].helpers).toBeUndefined();
  });

  it("keeps a chat's \"Kit may reach\" list, each chat checked as it is read back (item 102k)", () => {
    const reach = [
      { n: 1, ref: { kind: "session", id: "s4" }, link: "abc123", title: "Receipt layout", scope: { account: "claude:work" } },
      { n: 3, ref: { kind: "thread", bot: "buddy", thread: "t1" }, title: "Orders", scope: { shop: "northlight" } },
    ];
    const good = buildResume(input({ sessions: [{ ...input().sessions[0], reach } as never] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0].reach).toEqual(reach);
    const back = (r: unknown) => parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], reach: r }] }))!.sessions[0].reach;
    // a chat that cannot be read is left out, the rest kept; nothing readable: no list at all
    expect(back([...reach, { n: 4, ref: { kind: "nope" }, title: "x", scope: {} }, { n: 5, ref: { kind: "session", id: "s9" }, title: "y", scope: { shop: 1 } }])).toEqual(reach);
    expect(back("all of them")).toBeUndefined();
    expect(parseResume(JSON.stringify(buildResume(input(), T)))!.sessions[0].reach).toBeUndefined();
  });

  it("keeps that an ended session's CLI could not continue its conversation, and only for an ended one", () => {
    const good = buildResume(input(), T);
    const raw = (resumeFailed: unknown, running: boolean) => JSON.stringify({ ...good, sessions: [{ ...good.sessions[2], running, resumeFailed }] });
    expect(parseResume(raw(true, false))!.sessions[0].resumeFailed).toBe(true);
    expect(parseResume(raw(true, true))!.sessions[0].resumeFailed).toBeUndefined();
    expect(parseResume(raw("yes", false))!.sessions[0].resumeFailed).toBeUndefined();
  });

  it("an unknown bot takes its panel, Plans view and draft with it", () => {
    const snap = parseResume(JSON.stringify(buildResume(input(), T)))!;
    expect(forBots(snap, ["kami", "friren"])).toEqual(snap);
    const gone = forBots(snap, ["friren"]);
    expect(gone).toMatchObject({ bot: null, panelOpen: false, runsFull: false, runId: null });
    expect(gone.drafts).toEqual({ "agent:s1": "next step" });
    expect(gone.sessions).toHaveLength(3);
  });

  it("Claude Code, Codex and OmO continue by themselves; the others wait for Resume", () => {
    expect(continuesItself({ agent: "claude", view: "chat", agentSession: "u" })).toBe(true);
    expect(continuesItself({ agent: "codex", view: "chat", agentSession: "t" })).toBe(true);
    // OmO continues with --session (a real omo answered from its earlier turn after a restart)
    expect(continuesItself({ agent: "omo", view: "chat", agentSession: "01a1ca42-38d5-7b6b-b3e9-d76953dcecd0" })).toBe(true);
    expect(continuesItself({ agent: "claude", view: "chat" })).toBe(false);
    for (const agent of ["pi", "omp", "omh"] as const) expect(continuesItself({ agent, view: "chat", agentSession: "x" })).toBe(false);
    // item 101b: Grok's chat continues over its ACP server, as OpenCode's does
    expect(continuesItself({ agent: "grok", view: "chat", agentSession: "01a218bc-0000-7000-8000-000000000003" })).toBe(true);
    expect(continuesItself({ agent: "grok", view: "chat" })).toBe(false);
  });
});

describe("drafts", () => {
  afterEach(clearDrafts);
  it("keeps unsent text per chat; a saved draft never overwrites one typed since", () => {
    setDraft("kami", "typing");
    setDraft("friren", "x");
    setDraft("friren", "");
    expect(allDrafts()).toEqual({ kami: "typing" });
    loadDrafts({ kami: "older", "agent:s1": "saved" });
    expect(getDraft("kami")).toBe("typing");
    expect(getDraft("agent:s1")).toBe("saved");
    expect(getDraft("nobody")).toBe("");
  });

  it("keeps a draft the box took whole through the snapshot, counted as the box counts it (code points)", () => {
    const emoji = "\u{1F600}".repeat(12_000);
    const snap = buildResume(input({ drafts: { kami: emoji } }), T);
    expect(snap.drafts.kami).toBe(emoji);
    expect(parseResume(JSON.stringify(snap))?.drafts.kami).toBe(emoji);
    // one past the box's limit is cut at the limit
    const over = buildResume(input({ drafts: { kami: "\u{1F600}".repeat(20_001) } }), T);
    expect(over.drafts.kami).toBe("\u{1F600}".repeat(20_000));
    // spaces before the words are bounded, and cost the words nothing
    const spaced = buildResume(input({ drafts: { kami: " ".repeat(20_001) + "a".repeat(20_000) } }), T);
    expect(spaced.drafts.kami).toBe(" ".repeat(20_000) + "a".repeat(20_000));
    expect(parseResume(JSON.stringify(spaced))?.drafts.kami).toBe(" ".repeat(20_000) + "a".repeat(20_000));
  });

  it("keeps the mark on a draft put back short, and only for a chat that still has a draft (item 324)", () => {
    const snap = buildResume(input({ leftOut: ["kami", "friren", "nobody"] }), T);
    // friren's draft is empty and nobody is not a chat: neither keeps the mark
    expect(snap.leftOut).toEqual(["kami"]);
    expect(parseResume(JSON.stringify(snap))?.leftOut).toEqual(["kami"]);
    expect(parseResume(JSON.stringify({ ...snap, leftOut: ["kami", 3, "ghost"] }))?.leftOut).toEqual(["kami"]);
    // none to keep: the snapshot is as it was before the mark was kept
    expect("leftOut" in buildResume(input(), T)).toBe(false);
    // a bot that is gone takes its mark with its draft
    expect(forBots(parseResume(JSON.stringify(snap))!, ["friren"]).leftOut).toBeUndefined();
  });

  it("keeps the words of a file made by Attach as file that was unsent, for known chats, bounded as the store bounds them (item 324)", () => {
    const long = "a".repeat(30_000);
    const snap = buildResume(input({ unsent: { kami: long, nobody: "x", friren: "  " } }), T);
    expect(Object.keys(snap.unsent ?? {})).toEqual(["kami"]);
    expect(snap.unsent?.kami).toBe("a".repeat(20_000) + ".");
    expect(parseResume(JSON.stringify(snap))?.unsent).toEqual({ kami: "a".repeat(20_000) + "." });
    expect(parseResume(JSON.stringify({ ...snap, unsent: { kami: 4 } }))?.unsent).toBeUndefined();
    expect("unsent" in buildResume(input(), T)).toBe(false);
    expect(forBots(parseResume(JSON.stringify(snap))!, ["friren"]).unsent).toBeUndefined();
  });
});

// Item 361: a draft stays with its workspace, across a restart too. The snapshot holds the open workspace's drafts (`shop` says which) and what
// each of the other workspaces keeps (`others`), each read back as strictly as the open ones, and no more than the store keeps.
describe("drafts by workspace (item 361)", () => {
  // "nobody" is on no roster here: only the open workspace's team is known, so what the others keep is not held to it
  const kept = { "shop-b": { drafts: { nobody: "typed in b" }, leftOut: ["nobody"], unsent: { nobody: "words of a file" } } };
  /** `n` drafts named `<prefix><i>`, each one word. */
  const many = (n: number, prefix: string) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}${i}`, "w"]));
  const valid = () => JSON.parse(JSON.stringify(buildResume(input(), T))) as Record<string, unknown>;

  it("round-trips the open workspace and what the others keep, and leaves both to a bot that is gone", () => {
    const snap = buildResume(input({ shop: "shop-a", others: kept }), T);
    expect(snap.shop).toBe("shop-a");
    expect(snap.others).toEqual(kept);
    expect(parseResume(JSON.stringify(snap))).toEqual(snap);
    // the roster is the open workspace's: it takes none of the others' drafts away
    const left = forBots(parseResume(JSON.stringify(snap))!, ["friren"]);
    expect(left.shop).toBe("shop-a");
    expect(left.others).toEqual(kept);
  });

  it("is as a snapshot was before when no workspace is known and the others keep nothing", () => {
    for (const snap of [buildResume(input({ shop: "", others: {} }), T), buildResume(input(), T)]) {
      expect("shop" in snap).toBe(false);
      expect("others" in snap).toBe(false);
      const back = parseResume(JSON.stringify(snap))!;
      expect("shop" in back).toBe(false);
      expect("others" in back).toBe(false);
    }
    // a snapshot written before drafts knew their workspace reads as it did
    const old = parseResume(JSON.stringify(valid()))!;
    expect(old.drafts).toEqual({ kami: "half a thought", "agent:s1": "next step" });
    expect(old.shop).toBeUndefined();
    expect(old.others).toBeUndefined();
  });

  it("reads each workspace's boxes strictly: ids that name none, boxes that hold nothing, text that is not text and marks without a draft are left out", () => {
    const tooLong = "x".repeat(MAX_SHOP_ID + 1);
    const raw = {
      ...valid(),
      shop: tooLong,
      others: {
        "shop-b": { drafts: { friren: "typed in b", ghost: "", other: 7 }, leftOut: ["friren", "ghost", 3], unsent: { friren: "  ", kami: "words" } },
        "": { drafts: { kami: "no workspace" } },
        [tooLong]: { drafts: { kami: "an id past what a workspace has" } },
        "shop-c": "not a box",
        "shop-d": { drafts: {} },
        "shop-e": { drafts: { kami: "e" }, unsent: { kami: "only words" } },
      },
    };
    const back = parseResume(JSON.stringify(raw))!;
    // a workspace id past the bound names none, as one the runtime would not list
    expect(back.shop).toBeUndefined();
    expect(back.others).toEqual({
      "shop-b": { drafts: { friren: "typed in b" }, leftOut: ["friren"], unsent: { kami: "words" } },
      "shop-e": { drafts: { kami: "e" }, unsent: { kami: "only words" } },
    });
    // the longest id there is stays, and `others` that is no object reads as none
    expect(parseResume(JSON.stringify({ ...valid(), shop: "y".repeat(MAX_SHOP_ID) }))?.shop).toBe("y".repeat(MAX_SHOP_ID));
    expect(parseResume(JSON.stringify({ ...valid(), others: ["shop-b"] }))?.others).toBeUndefined();
  });

  it("cuts a workspace's draft where the box does, and bounds its files' words as the store does", () => {
    const raw = { ...valid(), others: { "shop-b": { drafts: { friren: "\u{1F600}".repeat(20_001) }, unsent: { friren: "a".repeat(30_000) } } } };
    const box = parseResume(JSON.stringify(raw))!.others!["shop-b"];
    expect(box.drafts.friren).toBe("\u{1F600}".repeat(20_000));
    expect(box.unsent?.friren).toBe("a".repeat(20_000) + ".");
  });

  it("drops __proto__ as a workspace and as a chat, and keeps a plain object either way", () => {
    const raw = JSON.stringify({ ...valid(), others: { "shop-b": { drafts: { friren: "typed in b" } } } }).replace(
      '"others":{',
      '"others":{"__proto__":{"drafts":{"kami":"pwn"}},"shop-p":{"drafts":{"__proto__":"pwn","prototype":"a member called that"}},',
    );
    const others = parseResume(raw)!.others!;
    expect(Object.keys(others)).toEqual(["shop-p", "shop-b"]);
    expect(Object.getPrototypeOf(others)).toBe(Object.prototype);
    expect(Object.keys(others["shop-p"].drafts)).toEqual(["prototype"]);
    expect(Object.getPrototypeOf(others["shop-p"].drafts)).toBe(Object.prototype);
  });

  // The store refuses an id that holds its separator (`isShopId`), so a snapshot must too, before the box is counted: a refused box
  // that is first and full would otherwise use the whole limit and leave a workspace the store would keep with none (CodeRabbit, 10 Dec).
  it("refuses an id that holds the store's separator before it counts against the limits, whether it reads or builds", () => {
    const others = {
      "bad\u0000id": { drafts: many(MAX_OTHER_DRAFTS, "x"), unsent: many(MAX_OTHER_DRAFTS, "x") },
      "shop-b": { drafts: many(3, "b"), unsent: many(2, "w") },
    };
    const read = parseResume(JSON.stringify({ ...valid(), others }))!.others!;
    expect(Object.keys(read)).toEqual(["shop-b"]);
    expect(Object.keys(read["shop-b"].drafts)).toHaveLength(3);
    expect(Object.keys(read["shop-b"].unsent ?? {})).toHaveLength(2);
    const built = buildResume(input({ others }), T).others!;
    expect(Object.keys(built)).toEqual(["shop-b"]);
    expect(Object.keys(built["shop-b"].drafts)).toHaveLength(3);
    // the open workspace's own id is held to the same rule
    expect(parseResume(JSON.stringify({ ...valid(), shop: "bad\u0000id" }))?.shop).toBeUndefined();
    expect(buildResume(input({ shop: "bad\u0000id" }), T).shop).toBeUndefined();
  });

  it("keeps no more of the others' drafts than the store keeps, and of their files' words, whether it reads or builds: the limit, and one more", () => {
    const boxes = (second: number) => ({
      "shop-b": { drafts: many(MAX_OTHER_DRAFTS - 1, "b"), unsent: many(MAX_OTHER_DRAFTS - 1, "b") },
      "shop-c": { drafts: many(second, "c"), unsent: many(second, "c") },
    });
    const counts = (others: ResumeSnap["others"]) => ["shop-b", "shop-c"].map((s) => [Object.keys(others?.[s]?.drafts ?? {}).length, Object.keys(others?.[s]?.unsent ?? {}).length]);
    // exactly at the limit nothing is left out
    expect(counts(parseResume(JSON.stringify({ ...valid(), others: boxes(1) }))!.others)).toEqual([[MAX_OTHER_DRAFTS - 1, MAX_OTHER_DRAFTS - 1], [1, 1]]);
    expect(counts(buildResume(input({ others: boxes(1) }), T).others)).toEqual([[MAX_OTHER_DRAFTS - 1, MAX_OTHER_DRAFTS - 1], [1, 1]]);
    // one more is left out: the ones written last (the first listed are the newest) are what is kept
    expect(counts(parseResume(JSON.stringify({ ...valid(), others: boxes(2) }))!.others)).toEqual([[MAX_OTHER_DRAFTS - 1, MAX_OTHER_DRAFTS - 1], [1, 1]]);
    expect(counts(buildResume(input({ others: boxes(2) }), T).others)).toEqual([[MAX_OTHER_DRAFTS - 1, MAX_OTHER_DRAFTS - 1], [1, 1]]);
    expect(Object.keys(parseResume(JSON.stringify({ ...valid(), others: boxes(2) }))!.others!["shop-c"].drafts)).toEqual(["c0"]);
  });
});

// ---- SESSIONS restore against the mock host ---------------------------------------------------

function quietBridge(): BridgeLike {
  return {
    connect: async () => {},
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async () => ({})),
  };
}

const saved = (): ResumeSnap["sessions"] => [
  { id: "s2", agent: "claude", cwd: "/w/web-app", startedAt: T, view: "chat", running: true, agentSession: "11111111-2222-4333-8444-555555555555", account: "work", messages: [{ id: "m1", role: "user", text: "fix it", ts: 1 }] },
  { id: "s3", agent: "codex", cwd: "/w/api", startedAt: T, view: "terminal", running: true, agentSession: "codex-thread-1" },
  { id: "s4", agent: "omp", cwd: "/w/pi", startedAt: T, view: "chat", running: true, promptTitle: "Port the parser", agentTitle: "Parser port", title: "Mine" },
  { id: "s5", agent: "grok", cwd: "/w/g", startedAt: T, view: "terminal", running: true },
  { id: "s6", agent: "claude", cwd: "/w/done", startedAt: T, view: "chat", running: false, exitCode: 0, agentSession: "22222222-2222-4333-8444-555555555555" },
];

describe("sessions restore", () => {
  it("a DSH session saved by manut 0.2.4 (deepseek-bot's terminal) comes back ended with a plain line and starts nothing", async () => {
    const g: Record<string, unknown> = {};
    const store = createStore(quietBridge());
    const ss = createSessions(new MockHost(g), () => store);
    ss.restore([
      { id: "s7", agent: "dsh", cwd: "/w/bot", startedAt: T, view: "terminal", running: true, agentSession: "33333333-2222-4333-8444-555555555555" },
      { id: "s8", agent: "dsh", cwd: "/w/bot", startedAt: T, view: "chat", running: false, exitCode: 0, agentSession: "session-8c11e2bc-9f55-4bcb-a597-19ea472184e8" },
    ]);
    await new Promise((r) => setTimeout(r, 30));
    const [old, now] = ss.getState().list;
    expect(old).toMatchObject({ id: "s7", view: "chat", status: "exited", error: "This DSH session ran deepseek-bot (Manut AI 0.2.4). DSH is DeepSeek Harness now: Restart starts it in this folder." });
    expect(old.paused).toBeUndefined();
    expect(old.agentSession).toBeUndefined();
    expect(now).toMatchObject({ id: "s8", view: "chat", status: "exited", agentSession: "session-8c11e2bc-9f55-4bcb-a597-19ea472184e8" });
    expect(((g.__manutSessionCalls ?? []) as { op: string }[]).filter((c) => c.op !== "reset" && !c.op.startsWith("file.") && !c.op.startsWith("history."))).toEqual([]);
    // Restart: the old one starts DeepSeek Harness fresh in its folder, the new one continues its harness session
    await ss.restart("s7");
    await ss.restart("s8");
    const starts = (g.__manutSessionCalls as { op: string; agent?: string; resume?: string }[]).filter((c) => c.op === "chat.start" || c.op === "start");
    expect(starts.map(({ op, agent, resume }) => ({ op, agent, resume }))).toEqual([
      { op: "chat.start", agent: "dsh", resume: undefined },
      { op: "chat.start", agent: "dsh", resume: "session-8c11e2bc-9f55-4bcb-a597-19ea472184e8" },
    ]);
  });

  // TERMINALS (2026-11-16): chat-mode CLI sessions are replaced by bot threads; a saved one is kept (its chat and files)
  // but never starts again by itself
  it("a saved chat-mode session starts nothing by itself; a terminal one comes back paused; ended ones stay ended; once only", async () => {
    const g: Record<string, unknown> = {};
    const store = createStore(quietBridge());
    const ss = createSessions(new MockHost(g), () => store);
    ss.restore(saved());
    ss.restore(saved()); // a second restore in the same page load does nothing
    await new Promise((r) => setTimeout(r, 30));
    // file housekeeping (the saved attachments of sessions that are gone) starts no program
    const calls = (g.__manutSessionCalls as { op: string; agent?: string; cwd?: string; resume?: string; account?: string }[]).filter((c) => c.op !== "reset" && !c.op.startsWith("file.") && !c.op.startsWith("history."));
    expect(calls).toEqual([]);
    const by = (id: string) => ss.getState().list.find((r) => r.id === id)!;
    expect(by("s2")).toMatchObject({ status: "exited", view: "chat", paused: true });
    expect(by("s3")).toMatchObject({ status: "exited", view: "chat", paused: true });
    expect(by("s4")).toMatchObject({ status: "exited", paused: true });
    expect(by("s5")).toMatchObject({ status: "exited", paused: true, view: "terminal" });
    expect(by("s6")).toMatchObject({ status: "exited", exitCode: 0 });
    expect(by("s6").paused).toBeUndefined();
    // its name comes back with it (the person's, the agent's and the first-message summary)
    expect(by("s4")).toMatchObject({ title: "Mine", agentTitle: "Parser port", promptTitle: "Port the parser" });
    expect(by("s5").title).toBeUndefined();
    // the chat shows what was said before the restart
    expect(store.getState().chats["agent:s2"].messages.map((m) => m.text)).toEqual(["fix it"]);

    // Resume starts a paused one once; a second click does nothing
    await ss.resume("s4");
    await ss.resume("s4");
    await ss.resume("s6"); // not paused: nothing
    const omp = (g.__manutSessionCalls as { op: string; agent?: string }[]).filter((c) => c.op === "chat.start" && c.agent === "omp");
    expect(omp).toHaveLength(1);
    expect(by("s4").paused).toBeUndefined();
    // new sessions get the next id, never a restored one's
    const id = ss.draft();
    expect(id).toBe("s7");
  });

  // items 139 and 170: pi and OmO cannot ask before a tool runs, so a session of theirs saved before then (a chat from before
  // item 139, or a terminal) comes back ended, never paused, and nothing starts it as a chat or a terminal: not the restore,
  // Resume or Restart (its row says why, with neither button)
  it("a pi or OmO session saved before item 170 comes back ended and never starts", async () => {
    const g: Record<string, unknown> = {};
    const store = createStore(quietBridge());
    const ss = createSessions(new MockHost(g), () => store);
    ss.restore([
      { id: "s8", agent: "pi", cwd: "/w/pi", startedAt: T, view: "chat", running: true },
      { id: "s9", agent: "omo", cwd: "/w/omo", startedAt: T, view: "chat", running: false, exitCode: 0, agentSession: "01a1c85a-703a-72fe-ae88-c1f9ffb5c249" },
      { id: "s10", agent: "omo", cwd: "/w/omo", startedAt: T, view: "terminal", running: true, agentSession: "01a1c85a-703a-72fe-ae88-c1f9ffb5c249" },
      { id: "s11", agent: "pi", cwd: "/w/pi", startedAt: T, view: "chat", running: true, job: "j1", workflow: "Review", lane: { name: "kit/review", base: "main", dir: "/w/lane" } },
      { id: "s12", agent: "omo", cwd: "/w/omo", startedAt: T, view: "chat", running: true, helperOf: { lead: "s1", job: "j1", round: "r1", index: 0 } },
    ]);
    await ss.loadAgents();
    await new Promise((r) => setTimeout(r, 30));
    const by = (id: string) => ss.getState().list.find((r) => r.id === id)!;
    for (const id of ["s8", "s9", "s10", "s11", "s12"]) {
      expect(by(id), id).toMatchObject({ view: "terminal", status: "exited", exitCode: null });
      expect(by(id).paused, id).toBeUndefined();
      await ss.resume(id);
      await ss.restart(id);
    }
    await ss.resume("s8");
    await ss.restart("s9");
    await ss.resume("s10");
    await ss.restart("s10");
    expect(((g.__manutSessionCalls ?? []) as { op: string }[]).filter((c) => c.op === "chat.start" || c.op === "start")).toEqual([]);
    for (const id of ["s8", "s9", "s10", "s11", "s12"]) expect(by(id).status, id).toBe("exited");
  });

  it("a New session chat that never started comes back as a draft and is never started; its unsent text too", async () => {
    const g: Record<string, unknown> = {};
    const store = createStore(quietBridge());
    const ss = createSessions(new MockHost(g), () => store);
    const id = ss.draft();
    ss.setDraft(id, { agent: "codex", cwd: "/w/api" });
    setDraft(`agent:${id}`, "half a thought");
    const r = ss.getState().list[0];
    const snap = buildResume(
      {
        bot: "kami",
        bots: ["kami"],
        view: "session",
        session: id,
        panelOpen: false,
        panelTab: "details",
        runsFull: false,
        runId: null,
        drafts: allDrafts(),
        sessions: [{ id: r.id, agent: r.agent, cwd: r.cwd, startedAt: r.startedAt, view: r.view, running: false, draft: true }],
        messages: () => undefined,
      },
      T,
    );
    const back = parseResume(JSON.stringify(snap))!;
    expect(back.sessions).toEqual([{ id, agent: "codex", cwd: "/w/api", startedAt: r.startedAt, view: "chat", running: false, draft: true }]);
    expect(back.view).toBe("session");
    expect(back.drafts[`agent:${id}`]).toBe("half a thought");
    // a hand-edited snapshot cannot make a draft run
    expect(parseResume(JSON.stringify({ ...snap, sessions: [{ ...snap.sessions[0], running: true }] }))!.sessions[0].running).toBe(false);

    const g2: Record<string, unknown> = {};
    const ss2 = createSessions(new MockHost(g2), () => createStore(quietBridge()));
    ss2.restore(back.sessions);
    await ss2.loadAgents();
    await new Promise((res) => setTimeout(res, 30));
    expect(ss2.getState().list).toEqual([expect.objectContaining({ id, status: "draft", agent: "codex", cwd: "/w/api" })]);
    expect(((g2.__manutSessionCalls as { op: string }[] | undefined) ?? []).filter((c) => c.op !== "reset" && !c.op.startsWith("file.") && !c.op.startsWith("history."))).toEqual([]);
    // + reuses it rather than opening a second one
    expect(ss2.draft()).toBe(id);
  });

  it("an empty saved list leaves nothing, and a later restore does nothing", async () => {
    const g: Record<string, unknown> = {};
    const store = createStore(quietBridge());
    const ss = createSessions(new MockHost(g), () => store);
    ss.restore([]);
    ss.restore(saved());
    expect(ss.getState().list).toEqual([]);
  });
});

describe("update confirm: the running line", () => {
  const rec = (id: string, agent: SessionRec["agent"], cwd: string, status: SessionRec["status"], agentSession?: string): SessionRec => ({
    id,
    agent,
    cwd,
    startedAt: T,
    status,
    view: agent === "grok" ? "terminal" : "chat",
    ...(agentSession ? { agentSession } : {}),
  });
  const mode = (r: SessionRec) => (r.agent === "grok" ? "terminal" : r.agent === "omh" ? "hermes" : "chat");
  const sp = (s: string) => s.replace(/\u00a0/g, " ");
  it("names each running session and says how it comes back", () => {
    expect(runningLine([], mode)).toBe("");
    expect(runningLine([rec("s1", "claude", "/w/x", "exited")], mode)).toBe("");
    expect(sp(runningLine([rec("s1", "claude", "/w/web-app", "running", "u"), rec("s2", "codex", "/w/api", "running", "t")], mode))).toBe(
      "2 chats running: web-app (Claude Code), api (Codex). They resume after the restart.",
    );
    expect(sp(runningLine([rec("s1", "pi", "/w/p", "running")], mode))).toBe("1 chat running: p (pi). It comes back with a Resume button.");
    expect(sp(runningLine([rec("s1", "claude", "/w/a", "running", "u"), rec("s2", "grok", "/w/g", "starting")], mode))).toBe(
      "2 chats running: a (Claude Code), g (Grok). Claude Code, Codex and OmO resume after the restart; the others come back with a Resume button.",
    );
  });
});

describe("a job's lanes (Ask several agents, item 102a)", () => {
  it("keeps the job a lane belongs to, so the lanes one message started are still one job after a restart", () => {
    const good = buildResume(input({ sessions: [{ ...input().sessions[0], job: "jk7m2" }] }), T);
    expect(parseResume(JSON.stringify(good))!.sessions[0].job).toBe("jk7m2");
    expect(parseResume(JSON.stringify({ ...good, sessions: [{ ...good.sessions[0], job: 7 }] }))!.sessions[0].job).toBeUndefined();
    expect(parseResume(JSON.stringify(buildResume(input(), T)))!.sessions[0].job).toBeUndefined();
  });

  it("drops __proto__ while keeping legitimate bot names like prototype when parsing drafts and unsent words", () => {
    const raw = JSON.stringify({
      v: RESUME_VERSION,
      at: T,
      bot: "buddy",
      view: "chat",
      session: null,
      panelOpen: false,
      panelTab: "details",
      runsFull: false,
      runId: null,
      drafts: { buddy: "hello" },
      unsent: { buddy: "attached words" },
      sessions: [],
    }).replace('"drafts":{"buddy":"hello"}', '"drafts":{"__proto__":"pwn","prototype":"bot draft","buddy":"hello"}')
      .replace('"unsent":{"buddy":"attached words"}', '"unsent":{"__proto__":"pwn","prototype":"bot words","buddy":"attached words"}');
    const snap = parseResume(raw);
    expect(snap).not.toBeNull();
    expect(Object.keys(snap!.drafts)).toEqual(["prototype", "buddy"]);
    expect(Object.getPrototypeOf(snap!.drafts)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(snap!.drafts, "__proto__")).toBe(false);
    expect(Object.keys(snap!.unsent ?? {})).toEqual(["prototype", "buddy"]);
    expect(Object.getPrototypeOf(snap!.unsent)).toBe(Object.prototype);
  });
});

describe("a chat of its own across a restart (item 383c4e)", () => {
  it("round-trips the open thread id on chat view, drops it on Home/session/missing bot/invalid values, and preserves own-chat drafts", () => {
    const snap = buildResume(
      input({
        thread: "cht-123",
        drafts: { kami: "main draft", "fold:kami:cht-123": "own chat draft", "fold:gone:cht-9": "drop me" },
      }),
      T,
    );
    expect(snap.thread).toBe("cht-123");
    expect(snap.drafts).toEqual({ kami: "main draft", "fold:kami:cht-123": "own chat draft" });
    expect(parseResume(JSON.stringify(snap))).toEqual(snap);

    // Older snapshots with no thread field parse cleanly with thread undefined.
    const { thread: _old, ...older } = snap;
    const parsedOld = parseResume(JSON.stringify(older))!;
    expect(parsedOld.thread).toBeUndefined();
    expect("thread" in parsedOld).toBe(false);

    // Non-chat views, missing bot, or malformed thread values omit thread.
    expect(buildResume(input({ view: "home", thread: "cht-123" }), T).thread).toBeUndefined();
    expect(buildResume(input({ view: "session", session: "s1", thread: "cht-123" }), T).thread).toBeUndefined();
    expect(buildResume(input({ bot: null, thread: "cht-123" }), T).thread).toBeUndefined();
    for (const bad of ["", "a\nb", "x".repeat(201), "__proto__", 7]) {
      expect(parseResume(JSON.stringify({ ...snap, thread: bad }))?.thread, String(bad)).toBeUndefined();
    }

    // forBots keeps thread and own-chat drafts when the bot exists, and drops both when the bot is gone.
    expect(forBots(snap, ["kami", "friren"])).toMatchObject({ bot: "kami", thread: "cht-123", drafts: { kami: "main draft", "fold:kami:cht-123": "own chat draft" } });
    const gone = forBots(snap, ["friren"]);
    expect(gone.bot).toBeNull();
    expect(gone.thread).toBeUndefined();
    expect(gone.drafts).toEqual({});
  });

  it("round-trips per-chat characters and drops malformed, unsafe, or unlinked prepared entries (item 383m)", () => {
    const snap = buildResume(
      input({
        chatCharacters: {
          "shop-a": {
            "fold:buddy:cht-1": "ch-sales123",
            "fold:buddy:cht-2": null,
            "fold:buddy:chat-new-dead-1": "ch-sales123",
            "buddy": "ch-sales123",
            "fold:buddy:cht-bad": "not a valid id!",
          },
          "shop-b": {
            "fold:buddy:cht-9": "ch-books456",
          },
        },
      }),
      T,
    );
    expect(snap.chatCharacters).toEqual({
      "shop-a": {
        "fold:buddy:cht-1": "ch-sales123",
        "fold:buddy:cht-2": null,
      },
      "shop-b": {
        "fold:buddy:cht-9": "ch-books456",
      },
    });
    expect(parseResume(JSON.stringify(snap))).toEqual(snap);
    expect(forBots(snap, ["kami"]).chatCharacters).toEqual(snap.chatCharacters);

    // Older snapshots without chatCharacters keep the field absent.
    const { chatCharacters: _old, ...older } = snap;
    const parsedOld = parseResume(JSON.stringify(older))!;
    expect(parsedOld.chatCharacters).toBeUndefined();
    expect("chatCharacters" in parsedOld).toBe(false);
  });
});
