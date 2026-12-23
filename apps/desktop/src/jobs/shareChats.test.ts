// Item 246: a coding chat's agent asking to share a file of its lane as a public link. The cards' rules run against the real Connected
// runtime over a fake API that records every request, so "published" here means a POST to /v1/artifacts and nothing less:
// 1. a share block opens the Artifacts page's own ask (`askToShare`, an approval-core `public_post` holding the whole plan), with the
//    file's whole text read from the lane's folder, and a file the masker would hide anything in is refused before anything is asked;
// 2. nothing is published until the person's yes: not on opening, not on a no, not when nobody answered in time, not when the chat
//    moved on, ended or closed, not when the switch went off, not after the app closed; the agent hears each in words it can act on;
// 3. it is offered only while Settings › Artifacts › Allow publishing public artifact links is on (off by default), on Connected,
//    and only in a chat the app runs as its own.
// The last part runs the sessions store over a fake shell, the same runtime behind its store.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { artifactSettings, setArtifactSettings } from "../lib/artifactLinks";
import type { FileView } from "../code/fileRead";
import { resetLanes } from "../code/laneStore";
import { resetKitProjects } from "../code/project";
import { resetKitAsks } from "../code/kitAsks";
import type { LaneMade } from "../code/laneBranch";
import { reserveMachineUpdate } from "../remote/updateGate";
import { forgetStartedRuntime } from "../runtime";
import { artifactAskRecord, ASK_WAITS_MS, resetArtifactAsks } from "../runtime/artifactAsks";
import { utf8Bytes } from "../runtime/artifacts";
import { ShopCache } from "../runtime/http/cache";
import { HttpHost } from "../runtime/http/host";
import { HttpRuntime } from "../runtime/http/index";
import { ApiSession } from "../runtime/http/session";
import { fakeApi, memoryCacheStore, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession, T0, useMicrotaskCrypto } from "../runtime/http/testkit";
import { RUNTIME_KEY } from "../runtime/setting";
import type { AgentId, SessionRec } from "../sessions/agents";
import type { ChatEvent, SessionHost } from "../sessions/host";
import { createSessions } from "../sessions/sessions";
import { answerSoFar, createStore, type BridgeLike, type ShareAskItem } from "../state/store";
import { SHARE_ANSWER, SHARE_HEAD, withoutShareNote } from "./shareBlocks";
import { createShare } from "./shareChats";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const LANE = "/w/.manut/lanes/northlight/kit-menu";
const PAGE = "<!doctype html>\n<h1>Somtam Northlight Studio</h1>\n<p>Thai iced tea, 40 baht</p>\n";
const LINK = `https://links.example/a/${"S".repeat(43)}.${"k".repeat(32)}`;
const ARTIFACT = { id: "art-1", title: "Menu", kind: "html", bytes: utf8Bytes(PAGE), createdAt: NOW - 60_000, url: LINK };
const HASH = "a".repeat(64);
const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

const fence = (o: unknown) => `\`\`\`manut-share\n${JSON.stringify(o)}\n\`\`\``;
const asking = (o: unknown) => `The menu page is ready.\n\n${fence(o)}`;
const file = (path: string, content: string, over: Partial<FileView> = {}): FileView => ({ path, kind: path.endsWith(".md") ? "markdown" : "text", content, cut: false, hash: HASH, ...over });

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}

/** The Connected runtime over a fake API serving shop A's owner, its links empty and publishing open. */
async function connected() {
  const api = fakeApi();
  serveShops(api, [SHOP_A, SHOP_B], {}, () => NOW);
  api.on("GET", "/v1/artifacts", { status: 200, json: { publishing: "on", artifacts: [] } });
  api.on("POST", "/v1/artifacts", { status: 200, json: { artifact: ARTIFACT } });
  const cache = new ShopCache(memoryCacheStore());
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const rt = new HttpRuntime(new HttpHost({ session, cache }));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, req };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
  vi.stubGlobal("localStorage", fakeStorage());
  resetArtifactAsks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetStartedRuntime();
});

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };

/** Session `s1`, a running Claude Code chat in a lane of its own, with the share cards' deps as the sessions store hands them over:
 *  the real switch, the real runtime's two ops, a stand-in shell read and a stand-in way to tell the agent, each counted. */
async function rig(over: { rec?: Partial<SessionRec>; files?: Record<string, FileView | string> } = {}) {
  const { api, req } = await connected();
  const store = createStore(bridge);
  const recs = new Map<string, SessionRec>([
    ["s1", { id: "s1", agent: "claude", cwd: "/w/northlight", startedAt: 0, status: "running", view: "chat", linkId: "l1", lane: { name: "kit/menu", base: "main", dir: LANE, worktree: LANE }, ...over.rec }],
  ]);
  const files: Record<string, FileView | string> = { "pages/menu.html": file("pages/menu.html", PAGE), ...over.files };
  const reads: string[] = [];
  const lists: number[] = [];
  const asked: string[] = [];
  const told: string[] = [];
  const env: { connected: boolean; idle: boolean; reading: Promise<void> | null } = { connected: true, idle: true, reading: null };
  const share = createShare({
    rec: (id) => recs.get(id),
    chatKey: (id) => (recs.has(id) ? `agent:${id}` : undefined),
    store: () => store,
    agents: () => null,
    allowed: () => artifactSettings().publish,
    connected: () => env.connected,
    readFile: async (dir, path) => {
      reads.push(`${dir}:${path}`);
      // a read `hold` holds, as a slow disk would
      if (env.reading) await env.reading;
      const f = files[path];
      // the shell refuses with its code as the error
      if (typeof f === "string") throw new Error(f);
      if (!f) throw new Error("unread");
      return f;
    },
    list: () => (lists.push(1), req("artifacts.list", {})),
    publish: (ask) => (asked.push(ask), req("artifacts.publish", { ask })),
    sendFromApp: async (_id, text) => (env.idle ? (told.push(text), true) : false),
  });
  /** Holds the shell's reads from now until the returned function is called. */
  const hold = () => {
    let release: () => void = () => undefined;
    env.reading = new Promise<void>((done) => (release = done));
    return () => {
      env.reading = null;
      release();
    };
  };
  let n = 0;
  const send = (ev: ChatEvent, id: string) => store.dispatch({ type: "event", ev: { ...ev, bot: `agent:${id}` } as never, now: Date.now() });
  /** A whole turn of session `id`'s agent, through the share cards' before and after, as the sessions store hands them over. */
  const turn = async (text: string, outcome = "done", id = "s1") => {
    send(share.before(id, { event: "turn.start" }), id);
    send(share.before(id, { event: "delta", text }), id);
    send(share.before(id, { event: "message", id: `m${(n += 1)}`, text }), id);
    const end = { event: "turn.end", outcome };
    send(share.before(id, end), id);
    await share.after(id, end);
  };
  const chat = (id = "s1") => store.getState().chats[`agent:${id}`];
  const cards = (id = "s1") => (chat(id)?.items ?? []).filter((i): i is ShareAskItem => i.kind === "shareAsk");
  const lines = () => (chat()?.items ?? []).flatMap((i) => (i.kind === "system" ? [i.text] : []));
  const answers = () => (chat()?.items ?? []).flatMap((i) => (i.kind === "assistant" ? [i.text] : []));
  /** What was published: each POST to the API's links. */
  const posts = () => api.to("POST", "/v1/artifacts");
  const linkCalls = () => api.calls.filter((c) => c.path.startsWith("/v1/artifacts")).map((c) => `${c.method} ${c.path}`);
  const wire = (id: string, text: string) => {
    const message = share.wire(id, text);
    message.finish(true);
    return message.text;
  };
  return { api, store, recs, files, reads, lists, asked, told, env, share, wire, hold, turn, chat, cards, lines, answers, posts, linkCalls };
}
type Rig = Awaited<ReturnType<typeof rig>>;

describe("1. the agent's ask is the Artifacts page's own, with the file's whole text", () => {
  beforeEach(() => setArtifactSettings({ publish: true }));

  it("a share block opens one approval-core ask holding the whole page, read from the lane's folder, and sends nothing but the list's read", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html", title: "Menu" }));
    const [card] = r.cards();
    expect(r.cards()).toHaveLength(1);
    const plan = { shop: SHOP_A.id, title: "Menu", kind: "html", text: PAGE, bytes: utf8Bytes(PAGE) };
    expect(card.ask).toEqual({ asker: "s1", path: "pages/menu.html", plan, expiresAt: NOW + ASK_WAITS_MS });
    // the very ask the Artifacts page opens: kind public_post, whose detail is exactly the plan, waiting for the person
    const record = await artifactAskRecord(card.id);
    expect(record?.status).toBe("pending");
    expect(record?.request.kind).toBe("public_post");
    expect(record?.request.detail).toEqual({ what: "publish", plan });
    expect(record?.request.options.map((o) => o.id)).toEqual(["yes", "no"]);
    // read once, from the lane's own folder, by the path relative to it
    expect(r.reads).toEqual([`${LANE}:pages/menu.html`]);
    expect(r.linkCalls()).toEqual(["GET /v1/artifacts"]);
    // the chat keeps the words and hides the block
    expect(r.answers()).toEqual(["The menu page is ready."]);
  });

  it("takes the file's name as the title when the block gives none, and a path given from the lane's folder or with ./", async () => {
    const r = await rig({ files: { "docs/opening-hours.md": file("docs/opening-hours.md", "# Opening hours\n\n10:00 to 21:00\n") } });
    await r.turn(asking({ path: `${LANE}/docs/opening-hours.md` }));
    expect(r.cards()[0].ask.plan).toMatchObject({ title: "opening-hours", kind: "markdown" });
    await r.turn(asking({ path: "./pages/menu.html" }));
    expect(r.cards()[1].ask.path).toBe("pages/menu.html");
  });

  it.each([
    ["the text to publish", { path: "pages/menu.html", text: "<h1>Other page</h1>" }, "It has “text”, which Manut AI does not take.", 'has a key Manut AI does not take (text); only "path" and "title" are read'],
    ["a shop", { path: "pages/menu.html", shop: SHOP_B.id }, "It has “shop”, which Manut AI does not take.", "(shop)"],
    ["an answer of its own", { path: "pages/menu.html", approve: true }, "It has “approve”, which Manut AI does not take.", "(approve)"],
  ])("a block that names %s is refused whole: no read, no ask, and both the person and the agent are told why", async (_what, block, person, agent) => {
    const r = await rig();
    await r.turn(asking(block));
    expect(r.cards()).toEqual([]);
    expect(r.reads).toEqual([]);
    expect(r.linkCalls()).toEqual([]);
    expect(r.lines().at(-1)).toBe(`Kit asked to share a file, and its request could not be read: ${person} Nothing was asked or published.`);
    const wire = r.wire("s1", "Try again");
    expect(wire.startsWith(`${SHARE_ANSWER} Your request to share the file was not shown to the owner:`)).toBe(true);
    expect(wire).toContain(agent);
  });

  it("refuses a file the masker would hide anything in before anything is asked, by the shell's mask or the app's", async () => {
    const r = await rig({
      files: {
        // the shell masked something: it answers no hash
        "pages/keys.html": file("pages/keys.html", "<p>token: ••••</p>", { hash: undefined }),
        // a key the shell let through: the app's masker would hide it on the card, so the card could not show what is published
        "pages/config.html": file("pages/config.html", `<p>${KEY}</p>`),
      },
    });
    await r.turn(asking({ path: "pages/keys.html" }));
    await r.turn(asking({ path: "pages/config.html" }));
    expect(r.cards()).toEqual([]);
    expect(await artifactAskRecord("artifact-publish-0")).toBeUndefined();
    expect(r.lines()).toEqual([
      "Kit asked to share pages/keys.html, and it cannot be: It holds something that looks like a key, and a key is never published. Nothing was asked or published.",
      "Kit asked to share pages/config.html, and it cannot be: It holds something that looks like a key, and a key is never published. Nothing was asked or published.",
    ]);
    expect(r.wire("s1", "ok")).toContain("it holds something that looks like a key, which is never published; take it out and ask again");
    expect(r.posts()).toEqual([]);
  });

  it.each([
    ["a file that is neither HTML nor Markdown", "src/app.ts", {}, "Only an HTML or Markdown file can be shared as a link."],
    ["a file outside the lane", "../northlight/pages/menu.html", {}, "It is not a file in this lane's folder."],
    ["a file git ignores, or that is not there", "pages/draft.html", {}, "It could not be read as one of this lane's files: git may ignore it, or it is not there."],
    ["a file the shell would not read", "pages/linked.html", { "pages/linked.html": "path_refused" }, "It is not a file in this lane's folder."],
    ["a file cut short", "pages/big.html", { "pages/big.html": file("pages/big.html", "<p>x</p>", { cut: true, hash: undefined }) }, "This file is too large: a page can be at most 128 KB."],
    ["a file over 128 KB", "pages/long.html", { "pages/long.html": file("pages/long.html", "x".repeat(129 * 1024)) }, "This file is too large: a page can be at most 128 KB."],
    ["an empty file", "pages/empty.html", { "pages/empty.html": file("pages/empty.html", "") }, "This file is empty."],
    ["a file that is not text", "pages/logo.html", { "pages/logo.html": file("pages/logo.html", "", { kind: "binary", hash: undefined }) }, "It is not a text file."],
  ])("refuses %s with words, and asks nothing", async (_what, path, files, why) => {
    const r = await rig({ files: files as Record<string, FileView | string> });
    await r.turn(asking({ path }));
    expect(r.cards()).toEqual([]);
    expect(r.lines().at(-1)).toContain(why);
    expect(r.posts()).toEqual([]);
  });

  it("shows a path the agent wrote as the app shows text: a character that reorders it marked", async () => {
    const r = await rig();
    await r.turn(asking({ path: "../pages/‮lmth.exe" }));
    expect(r.lines().at(-1)).toBe("Kit asked to share ../pages/⟨U+202E⟩lmth.exe, and it cannot be: It is not a file in this lane's folder. Nothing was asked or published.");
  });

  it("asks nothing while the API does not publish, and says why", async () => {
    const r = await rig();
    r.api.on("GET", "/v1/artifacts", { status: 200, json: { publishing: "feature_disabled", artifacts: [] } });
    await r.turn(asking({ path: "pages/menu.html" }));
    expect(r.cards()).toEqual([]);
    expect(r.reads).toEqual([]);
    expect(r.lines().at(-1)).toBe("Kit asked to share pages/menu.html, and it cannot be: Public links are not turned on for Manut AI yet. Nothing was asked or published.");
    expect(r.wire("s1", "ok")).toContain("public links are not turned on for Manut AI yet");
  });

  it("asks nothing for a turn that did not finish, or that asked twice", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }), "interrupted");
    await r.turn(`${fence({ path: "pages/menu.html" })}\n\n${fence({ path: "pages/menu.html" })}`);
    expect(r.cards()).toEqual([]);
    expect(r.reads).toEqual([]);
    expect(r.lines()).toEqual([
      "Kit's answer asked to share a file but did not finish, so nothing was asked or published.",
      "Kit asked to share a file, and its request could not be read: It asked for more than one file at a time. Nothing was asked or published.",
    ]);
  });
});

describe("2. nothing is published until the person's yes", () => {
  beforeEach(() => setArtifactSettings({ publish: true }));

  it("opening the card publishes nothing; the yes publishes exactly the ask's page, once, and the agent hears the link", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html", title: "Menu" }));
    const [card] = r.cards();
    // MUTANT 2a (published before the yes): the card's ask settled yes and published as it opens
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: true });
    expect(r.posts().map((c) => [c.bearer, c.body])).toEqual([[OWNER_A, { title: "Menu", kind: "html", text: PAGE }]]);
    expect(r.cards()[0]).toMatchObject({ done: "yes", url: LINK });
    expect(r.told).toEqual([`${SHARE_ANSWER} The owner said yes: "pages/menu.html" is published as a public link: ${LINK}. Anyone with the link can open it until the owner removes it on the Artifacts page. Tell the owner the link if it helps.`]);
    expect(r.lines().at(-1)).toBe("Manut AI told Kit what became of its request.");
    // a second press settles nothing and publishes nothing more
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "already_decided" });
    expect(r.posts()).toHaveLength(1);
  });

  it("a no publishes nothing, and the agent hears it at once", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [card] = r.cards();
    expect(await r.share.answer("s1", card.id, false)).toEqual({ ok: true });
    expect((await artifactAskRecord(card.id))?.status).toBe("decided");
    expect(r.cards()[0].done).toBe("no");
    expect(r.told).toEqual([`${SHARE_ANSWER} The owner said no to sharing "pages/menu.html". Nothing was published. Do not ask again unless the owner asks you to.`]);
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "already_decided" });
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
  });

  it("nobody answering in time publishes nothing: a yes after the ask's time is refused, and the agent hears it with its next message", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [card] = r.cards();
    // MUTANT 2b (published on a timeout): silence taken as a yes as the ask's time runs out, or the ask opened with no time limit
    await vi.advanceTimersByTimeAsync(ASK_WAITS_MS + 1);
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "expired" });
    expect(r.cards()[0]).toMatchObject({ done: "gone", why: "expired" });
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
    // not a turn of its own: it hears it in front of the person's next message
    expect(r.told).toEqual([]);
    const wire = r.wire("s1", "Is it shared?");
    expect(wire.startsWith(`${SHARE_ANSWER} Nobody answered your request to share "pages/menu.html" in time, so it was closed. Nothing was published.`)).toBe(true);
    expect(withoutShareNote(wire)).toBe("Is it shared?");
  });

  it("the conversation moving on takes the card back unanswered, and publishes nothing", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [card] = r.cards();
    const wire = r.wire("s1", "Actually, change the price first");
    expect(r.cards()[0]).toMatchObject({ done: "gone", why: "moved_on" });
    expect((await artifactAskRecord(card.id))?.status).toBe("withdrawn");
    expect(wire).toContain('Your request to share "pages/menu.html" was closed because the conversation moved on before anyone answered it. Nothing was published.');
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "already_decided" });
    // a turn of the agent's own moves it on too
    await r.turn(asking({ path: "pages/menu.html" }));
    const second = r.cards()[1];
    r.share.before("s1", { event: "turn.start" });
    expect(r.cards()[1]).toMatchObject({ done: "gone", why: "moved_on" });
    expect((await artifactAskRecord(second.id))?.status).toBe("withdrawn");
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
  });

  it("the chat ending, or being closed, takes its cards back, and publishes nothing", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [ended] = r.cards();
    r.share.ended("s1");
    expect(r.cards()[0]).toMatchObject({ done: "gone", why: "chat_ended" });
    expect((await artifactAskRecord(ended.id))?.status).toBe("withdrawn");
    expect(await r.share.answer("s1", ended.id, true)).toEqual({ ok: false, refused: "already_decided" });
    // resumed, the agent hears it with its next message
    expect(r.wire("s1", "Go on")).toContain("was closed because the chat ended before anyone answered it. Nothing was published.");
    await r.turn(asking({ path: "pages/menu.html" }));
    const closed = r.cards()[1];
    r.share.forget("s1");
    expect((await artifactAskRecord(closed.id))?.status).toBe("withdrawn");
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
  });

  it("the switch turned off before the press publishes nothing, and takes the ask back", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [card] = r.cards();
    setArtifactSettings({ publish: false });
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "switched_off" });
    expect(r.cards()[0]).toMatchObject({ done: "gone", why: "switched_off" });
    expect((await artifactAskRecord(card.id))?.status).toBe("withdrawn");
    setArtifactSettings({ publish: true });
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "already_decided" });
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
  });

  it("publishing turned off takes every open card back at that moment, in every chat, so turning it on again makes none answerable", async () => {
    const r = await rig();
    r.recs.set("s2", { ...r.recs.get("s1")!, id: "s2", linkId: "l2" });
    await r.turn(asking({ path: "pages/menu.html" }));
    await r.turn(asking({ path: "pages/menu.html", title: "Menu again" }), "done", "s2");
    const opened = [r.cards("s1")[0], r.cards("s2")[0]];
    setArtifactSettings({ publish: false });
    // MUTANT 3b (left open when the switch goes off): the cards wait, and a yes after the switch is on again publishes
    r.share.switched();
    for (const card of opened) {
      expect(r.cards(card.ask.asker)[0]).toMatchObject({ done: "gone", why: "switched_off" });
      expect((await artifactAskRecord(card.id))?.status).toBe("withdrawn");
    }
    setArtifactSettings({ publish: true });
    r.share.switched();
    for (const card of opened) expect(await r.share.answer(card.ask.asker, card.id, true)).toEqual({ ok: false, refused: "already_decided" });
    expect(r.wire("s2", "Is it shared?")).toContain('Your request to share "pages/menu.html" was closed because the owner turned off publishing public links. Nothing was published.');
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
  });

  it("a press already on its way when publishing goes off is left to its press, and the runtime publishes nothing", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [card] = r.cards();
    const pressed = r.share.answer("s1", card.id, true);
    setArtifactSettings({ publish: false });
    r.share.switched();
    expect(await pressed).toEqual({ ok: true });
    expect(r.asked).toEqual([card.id]);
    expect(r.posts()).toEqual([]);
    expect(r.cards()[0]).toMatchObject({ done: "yes", error: "Publishing public links is off on this Mac." });
    expect(r.told[0]).toContain("publishing failed (publishing public links is off on this Mac). Nothing was published.");
  });

  it.each<[string, (r: Rig) => unknown, string, string]>([
    ["a message goes to the agent, which reaches no turn yet", (r) => r.wire("s1", "Change the price first"), "The chat moved on before you could be asked.", "the conversation moved on before the owner could be asked"],
    ["another turn starts and ends", (r) => r.turn("The price is changed."), "The chat moved on before you could be asked.", "the conversation moved on before the owner could be asked"],
    ["the agent ends or is stopped", (r) => r.share.ended("s1"), "The chat ended before you could be asked.", "the chat ended before the owner could be asked"],
    [
      "publishing goes off, even when it is on again by the end",
      (r) => {
        setArtifactSettings({ publish: false });
        r.share.switched();
        setArtifactSettings({ publish: true });
      },
      "Publishing public links was turned off before you could be asked.",
      "publishing public links was turned off on this Mac before the owner could be asked",
    ],
  ])("a request whose file is still being read when %s asks nothing", async (_name, overtake, person, agent) => {
    const r = await rig();
    const release = r.hold();
    const ending = r.turn(asking({ path: "pages/menu.html" }));
    await vi.advanceTimersByTimeAsync(10);
    expect(r.reads).toHaveLength(1);
    // MUTANT 2c (overtaken while reading): the old check, which saw a later turn only while it ran, opens the card anyway
    await overtake(r);
    release();
    await ending;
    expect(r.cards()).toEqual([]);
    expect(r.lines().at(-1)).toBe(`Kit asked to share pages/menu.html, and it cannot be: ${person} Nothing was asked or published.`);
    expect(r.wire("s1", "Go on")).toContain(`Your request to share "pages/menu.html" was not shown to the owner: ${agent}. Nothing was published.`);
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
  });

  it.each(["current", "forgotten", "replaced"] as const)("reports a rejected read only to its original chat (%s)", async (state) => {
    const r = await rig({ files: { "pages/menu.html": "time_limit" } });
    const release = r.hold();
    const ending = r.turn(asking({ path: "pages/menu.html" }));
    await vi.advanceTimersByTimeAsync(10);
    expect(r.reads).toHaveLength(1);
    if (state !== "current") r.share.forget("s1");
    if (state === "replaced") await r.turn("This is a new chat with the same key.");
    release();
    await ending;
    const reply = r.wire("s1", "Go on");
    if (state === "current") {
      expect(r.lines().at(-1)).toContain("Nothing was asked or published.");
      expect(reply).toContain("reading it took too long");
    } else {
      expect(r.lines()).toEqual([]);
      expect(reply).not.toContain(SHARE_ANSWER);
    }
  });

  it("the app closing publishes nothing: its asks live in memory, and a card is never kept with the chat", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [card] = r.cards();
    expect(r.chat()?.messages.map((m) => m.text)).toEqual(["The menu page is ready."]);
    // what a restart leaves of the asks: none
    resetArtifactAsks();
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "not_found" });
    expect(r.asked).toEqual([]);
    expect(r.posts()).toEqual([]);
  });

  it("a press while another is on its way settles nothing more", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    const [card] = r.cards();
    const first = r.share.answer("s1", card.id, true);
    expect(await r.share.answer("s1", card.id, true)).toEqual({ ok: false, refused: "busy" });
    expect(await first).toEqual({ ok: true });
    expect(r.posts()).toHaveLength(1);
  });

  it("a yes the API refuses publishes nothing, says why on the card, and tells the agent", async () => {
    const r = await rig();
    r.api.on("POST", "/v1/artifacts", { status: 409, json: { error: "too_many", max: 50 } });
    await r.turn(asking({ path: "pages/menu.html" }));
    expect(await r.share.answer("s1", r.cards()[0].id, true)).toEqual({ ok: true });
    expect(r.cards()[0]).toMatchObject({ done: "yes", error: "This workspace has 50 links, the most it can hold. Remove one first." });
    expect(r.told[0]).toContain("publishing failed (the shop holds the most links it can). Nothing was published.");
  });

  it("reports a lost publish reply as unknown to the owner and the agent", async () => {
    const r = await rig();
    r.api.on("POST", "/v1/artifacts", "offline");
    await r.turn(asking({ path: "pages/menu.html" }));
    expect(await r.share.answer("s1", r.cards()[0].id, true)).toEqual({ ok: true });
    expect(r.posts()).toHaveLength(1);
    expect(r.cards()[0].done).toBe("unknown");
    expect(r.told[0]).toContain("the publishing outcome is unknown. Tell the owner to check the Artifacts page before asking again.");
    expect(r.told[0]).not.toContain("Nothing was published");
  });

  it("an agent that is busy hears the answer in front of its next message instead", async () => {
    const r = await rig();
    await r.turn(asking({ path: "pages/menu.html" }));
    r.env.idle = false;
    expect(await r.share.answer("s1", r.cards()[0].id, false)).toEqual({ ok: true });
    expect(r.told).toEqual([]);
    expect(r.wire("s1", "Next").startsWith(`${SHARE_ANSWER} The owner said no to sharing "pages/menu.html".`)).toBe(true);
  });
});

describe("3. offered only with the switch on, on Connected, in a chat the app runs as its own", () => {
  it("with the switch off, as it is by default: no note, no mark, and a share block is the agent's own text", async () => {
    expect(artifactSettings().publish).toBe(false);
    const r = await rig();
    // MUTANT 3 (offered with the switch off): the note goes in front of the message and the block is read
    expect(r.share.offered("s1")).toBe(false);
    expect(r.wire("s1", "Make the menu page")).toBe("Make the menu page");
    const block = asking({ path: "pages/menu.html" });
    expect(r.share.before("s1", { event: "turn.start" })).toEqual({ event: "turn.start" });
    await r.turn(block);
    expect(r.chat()?.lastTurn?.share).toBeUndefined();
    expect(r.answers()).toEqual([block]);
    expect(r.cards()).toEqual([]);
    expect(r.lines()).toEqual([]);
    expect(r.reads).toEqual([]);
    expect(r.lists).toEqual([]);
    expect(r.api.calls.filter((c) => c.path.startsWith("/v1/artifacts"))).toEqual([]);
  });

  it("turned on, the note goes in front of each message; turned off again, it stops, and a block of a turn that began before is not read", async () => {
    setArtifactSettings({ publish: true });
    const r = await rig();
    const wire = r.wire("s1", "Make the menu page");
    expect(wire.startsWith(SHARE_HEAD)).toBe(true);
    expect(withoutShareNote(wire)).toBe("Make the menu page");
    r.share.before("s1", { event: "turn.start" });
    setArtifactSettings({ publish: false });
    const end = { event: "turn.end", outcome: "done" };
    r.share.before("s1", { event: "message", id: "m1", text: asking({ path: "pages/menu.html" }) });
    await r.share.after("s1", end);
    expect(r.cards()).toEqual([]);
    expect(r.reads).toEqual([]);
    expect(r.lines()).toEqual(["Kit asked to share a file, but sharing is no longer offered in this chat, so nothing was asked or published."]);
    expect(r.wire("s1", "ok")).not.toContain(SHARE_HEAD);
  });

  it("not on Practice, which makes no links", async () => {
    setArtifactSettings({ publish: true });
    const r = await rig();
    r.env.connected = false;
    expect(r.share.offered("s1")).toBe(false);
    expect(r.wire("s1", "Hello")).toBe("Hello");
  });

  it.each<[string, Partial<SessionRec>, boolean]>([
    ["Claude Code", { agent: "claude" }, true],
    ["Codex", { agent: "codex" }, true],
    ["DSH", { agent: "dsh" }, true],
    ["oh-my-pi", { agent: "omp" }, true],
    ["OpenCode", { agent: "opencode" }, true],
    ["an ACP agent added in Settings", { agent: "acp:goose" as AgentId }, true],
    ["OmO, which runs in its terminal", { agent: "omo" }, false],
    ["pi, which runs in its terminal", { agent: "pi" }, false],
    ["the Shell", { agent: "shell" as AgentId }, false],
    ["Claude Code opened in its terminal", { agent: "claude", open: "terminal" }, false],
    ["an oh-my-hermes folder chat", { agent: "omh" }, false],
    ["a draft", { status: "draft" }, false],
    ["a workflow's lane", { workflow: "nightly" }, false],
    ["a helper lane", { helperOf: { lead: "s0", job: "j1", round: "r1", index: 0 } }, false],
    ["a chat with no lane folder", { lane: undefined }, false],
  ])("%s: %s", async (_name, rec, offered) => {
    setArtifactSettings({ publish: true });
    const r = await rig({ rec });
    expect(r.share.offered("s1")).toBe(offered);
    expect(r.wire("s1", "Hi").startsWith(SHARE_HEAD)).toBe(offered);
  });
});

// ---- the sessions store, over a fake shell, with the Connected runtime behind its store ------------------------------------

describe("in the sessions store", () => {
  const DEV = "/w/northlight";
  const laneDir = (branch: string) => `/w/.manut/lanes/northlight/${branch.replace(/\//g, "-")}`;

  async function setup() {
    localStorage.setItem(RUNTIME_KEY, JSON.stringify({ mode: "connected", origin: ORIGIN }));
    forgetStartedRuntime();
    resetKitProjects();
    resetKitAsks();
    resetLanes();
    const { api, req } = await connected();
    const sinks = new Map<string, (e: ChatEvent) => void>();
    const hostOf = new Map<number, string>();
    const inputs: { id: string; kind: string; text?: string }[] = [];
    const reads: string[] = [];
    const env: { closeRefused: boolean; send: Promise<void> | null; snapshot: Promise<void> | null } = {
      closeRefused: false, send: null, snapshot: null,
    };
    const host = {
      kind: "mock",
      reset: async () => {},
      agents: async () => [{ id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" }],
      home: async () => "/w",
      pickFolder: async () => null,
      branch: async (cwd: string) => (cwd === DEV ? "main" : "kit/x"),
      chatStart: async (_agent: string, _cwd: string, on: (e: ChatEvent) => void, _r?: string, _acc?: string, session?: string) => {
        sinks.set(session ?? "", on);
        hostOf.set(sinks.size, session ?? "");
        return sinks.size;
      },
      chatInput: async (h: number, i: { kind: string; text?: string }) => {
        inputs.push({ id: hostOf.get(h) ?? "?", kind: i.kind, ...(i.text !== undefined ? { text: i.text } : {}) });
        if (env.send) await env.send;
      },
      turnFiles: { take: async () => {
        if (env.snapshot) await env.snapshot;
        return { n: 0 };
      } },
      // as the shell's close, which returns before the program has gone (it stops it on a thread of its own, with a grace period),
      // so an exit, if one comes, comes later: this one sends none. Refused here when `closeRefused` says so
      chatClose: async () => {
        if (env.closeRefused) throw new Error("The terminal helper did not answer.");
      },
      removeFiles: async () => {},
      pruneFiles: async () => {},
      historyPrune: async () => {},
      laneWorktree: async (_cwd: string, names: string[]) =>
        ({ branch: names[0], base: "main", dir: laneDir(names[0]), worktree: laneDir(names[0]), left: 0, from: "", local: "", config: 0, stayed: 0 }) satisfies LaneMade,
      laneFile: async (dir: string, path: string) => (reads.push(`${dir}:${path}`), file(path, PAGE)),
    } as unknown as SessionHost;
    const store = createStore({ ...bridge, request: ((op: string, params: unknown) => req(op, params)) as BridgeLike["request"] });
    const ss = createSessions(host, () => store);
    await ss.loadAgents();
    const id = ss.draft("claude");
    ss.setDraft(id, { cwd: DEV });
    await ss.start(id, "Make the menu page");
    await vi.advanceTimersByTimeAsync(10);
    const chat = () => store.getState().chats[ss.chatKey(id)!];
    const emit = (e: ChatEvent) => sinks.get(id)?.(e);
    /** Where the session's program now sends its events. */
    const sink = () => sinks.get(id)!;
    const cards = () => (chat()?.items ?? []).filter((i): i is ShareAskItem => i.kind === "shareAsk");
    let n = 0;
    /** A turn of the agent's that asks to share pages/menu.html, as its program sends it, and the card it opens. */
    const ask = async () => {
      emit({ event: "turn.start" });
      emit({ event: "message", id: `m${(n += 1)}`, text: asking({ path: "pages/menu.html" }) });
      emit({ event: "turn.end", outcome: "done" });
      await vi.advanceTimersByTimeAsync(10);
      const card = cards().at(-1)!;
      expect(card.done).toBeUndefined();
      return card;
    };
    return { api, ss, id, inputs, reads, env, chat, emit, sink, cards, ask };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  it("tells the agent with each message, hides its block, opens the card at the turn's end, and publishes only on the yes", async () => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    expect(t.ss.shareOffered(t.id)).toBe(true);
    // the first message went with the note in front; the bubble is what was typed
    const first = t.inputs.find((i) => i.kind === "send")!.text!;
    expect(first.startsWith(SHARE_HEAD)).toBe(true);
    expect(withoutShareNote(first)).toBe("Make the menu page");
    expect((t.chat()?.items ?? []).flatMap((i) => (i.kind === "user" ? [i.text] : []))).toEqual(["Make the menu page"]);
    const text = asking({ path: "pages/menu.html", title: "Menu" });
    t.emit({ event: "turn.start" });
    t.emit({ event: "delta", text: text.slice(0, -6) });
    expect(t.chat()!.turn!.share).toBe(true);
    expect(answerSoFar(t.chat()!.turn!)).toBe("The menu page is ready.");
    expect(t.chat()!.turn!.status).toBe("Writing a request to share a file");
    t.emit({ event: "delta", text: text.slice(-6) });
    t.emit({ event: "message", id: "m1", text });
    t.emit({ event: "turn.end", outcome: "done" });
    await vi.advanceTimersByTimeAsync(10);
    const [card] = t.cards();
    expect(card.ask.path).toBe("pages/menu.html");
    expect(t.reads).toEqual([`${laneDir(t.ss.getState().list.find((r) => r.id === t.id)!.lane!.name)}:pages/menu.html`]);
    expect(t.api.to("POST", "/v1/artifacts")).toEqual([]);
    expect(await t.ss.answerShare(t.id, card.id, true)).toEqual({ ok: true });
    expect(t.api.to("POST", "/v1/artifacts").map((c) => c.body)).toEqual([{ title: "Menu", kind: "html", text: PAGE }]);
    // the agent was idle, so it is told at once, as the app's own message with no bubble
    const told = t.inputs.filter((i) => i.kind === "send").at(-1)!.text!;
    expect(told).toContain(`is published as a public link: ${LINK}`);
    expect((t.chat()?.items ?? []).filter((i) => i.kind === "user")).toHaveLength(1);
  });

  it("retries rejected outcome lines in order, then clears them when the host accepts them", async () => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    await t.ask();
    let rejectSend!: (error: Error) => void;
    t.env.send = new Promise<void>((_resolve, reject) => { rejectSend = reject; });
    const sending = t.ss.send(t.id, "Change the menu");
    await vi.advanceTimersByTimeAsync(10);
    const closed = 'Your request to share "pages/menu.html" was closed';
    const refused = 'Your request to share "pages/later.txt" was not shown';
    expect(t.inputs.at(-1)?.text).toContain(closed);

    t.emit({ event: "turn.start" });
    t.emit({ event: "message", id: "later", text: asking({ path: "pages/later.txt" }) });
    t.emit({ event: "turn.end", outcome: "done" });
    await vi.advanceTimersByTimeAsync(10);
    rejectSend(new Error("The shell did not accept the send"));
    expect(await sending).toBe(false);

    t.env.send = null;
    expect(await t.ss.send(t.id, "Try again")).toBe(true);
    const retry = t.inputs.at(-1)?.text ?? "";
    expect(retry).toContain(closed);
    expect(retry).toContain(refused);
    expect(retry.indexOf(closed)).toBeLessThan(retry.indexOf(refused));
    expect(await t.ss.send(t.id, "One more thing")).toBe(true);
    expect(t.inputs.at(-1)?.text).not.toContain(SHARE_ANSWER);
  });

  it("keeps queued outcomes if an update is reserved while the send snapshots", async () => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    await t.ask();
    t.emit({ event: "turn.start" });
    t.emit({ event: "turn.end", outcome: "done" });
    let finishSnapshot!: () => void;
    t.env.snapshot = new Promise<void>((resolve) => { finishSnapshot = resolve; });
    const count = t.inputs.length;
    const sending = t.ss.send(t.id, "Change the menu");
    const release = reserveMachineUpdate()!;
    try {
      finishSnapshot();
      expect(await sending).toBe(false);
      expect(t.inputs).toHaveLength(count);
    } finally {
      release();
    }
    t.env.snapshot = null;
    expect(await t.ss.send(t.id, "Try again")).toBe(true);
    expect(t.inputs.at(-1)?.text).toContain('Your request to share "pages/menu.html" was closed');
  });

  it("closing the chat takes its open card's ask back", async () => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    t.emit({ event: "turn.start" });
    t.emit({ event: "message", id: "m1", text: asking({ path: "pages/menu.html" }) });
    t.emit({ event: "turn.end", outcome: "done" });
    await vi.advanceTimersByTimeAsync(10);
    const [card] = t.cards();
    t.ss.close(t.id);
    expect((await artifactAskRecord(card.id))?.status).toBe("withdrawn");
    expect(t.api.to("POST", "/v1/artifacts")).toEqual([]);
  });

  it("turning publishing off on Settings › Artifacts takes the open card back at that moment; on again, a yes publishes nothing", async () => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    const card = await t.ask();
    // MUTANT 3b (left open when the switch goes off): nothing hears the switch, and the yes below publishes
    setArtifactSettings({ publish: false });
    expect(t.cards()[0]).toMatchObject({ done: "gone", why: "switched_off" });
    expect((await artifactAskRecord(card.id))?.status).toBe("withdrawn");
    setArtifactSettings({ publish: true });
    expect(await t.ss.answerShare(t.id, card.id, true)).toEqual({ ok: false, refused: "already_decided" });
    expect(t.api.to("POST", "/v1/artifacts")).toEqual([]);
  });

  it.each<[string, (t: Setup) => unknown]>([
    ["Stop", (t) => t.ss.stopIdle(t.id)],
    ["its agent found signed out", (t) => t.emit({ event: "session.error", kind: "signed_out", message: "Not signed in", login: "claude /login" })],
    ["its program ending by itself", (t) => t.emit({ event: "exit", code: 0, error: "" })],
  ])("the chat stopping takes its open card back at once, with no exit to wait for: %s", async (_name, stop) => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    const card = await t.ask();
    // MUTANT 4a (stopped, card left open): only an exit the page hears took the cards back, and a close sends none
    await stop(t);
    expect(t.cards()[0]).toMatchObject({ done: "gone", why: "chat_ended" });
    expect((await artifactAskRecord(card.id))?.status).toBe("withdrawn");
    expect(await t.ss.answerShare(t.id, card.id, true)).toEqual({ ok: false, refused: "already_decided" });
    expect(t.api.to("POST", "/v1/artifacts")).toEqual([]);
  });

  it("Stop for a missing history takes the card back once its program's close went, and not while it is refused", async () => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    // a lane the terminal helper keeps, whose history is missing
    t.emit({ event: "session.kept", history_missing: true });
    const card = await t.ask();
    t.env.closeRefused = true;
    expect(await t.ss.stopHistory(t.id)).toBe(false);
    // the chat runs on, and its card with it
    expect(t.cards()[0].done).toBeUndefined();
    t.env.closeRefused = false;
    expect(await t.ss.stopHistory(t.id)).toBe(true);
    expect(t.cards()[0]).toMatchObject({ done: "gone", why: "chat_ended" });
    expect((await artifactAskRecord(card.id))?.status).toBe("withdrawn");
    expect(t.api.to("POST", "/v1/artifacts")).toEqual([]);
  });

  it("a stopped program's late exit leaves the cards of the program that replaced it", async () => {
    setArtifactSettings({ publish: true });
    const t = await setup();
    const stopped = t.sink();
    expect(await t.ss.stopIdle(t.id)).toBe(true);
    await t.ss.restart(t.id);
    await vi.advanceTimersByTimeAsync(10);
    expect(t.sink()).not.toBe(stopped);
    const card = await t.ask();
    // MUTANT 4b (any exit takes the cards back): the old program's exit withdraws the new program's card
    stopped({ event: "exit", code: 0, error: "" });
    expect(t.cards().at(-1)?.done).toBeUndefined();
    expect(await t.ss.answerShare(t.id, card.id, true)).toEqual({ ok: true });
    expect(t.api.to("POST", "/v1/artifacts")).toHaveLength(1);
  });
});
