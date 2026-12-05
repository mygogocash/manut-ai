// Item 278h's requests through the real Server (docs/multi-machine.md, part 15): `files_list` and `file_read` at Work, a read
// with the session's passkey, a chat mapped to this app's own lane on this Mac and never a folder from the request, and only
// fixed words, R13's pictures and a whole, unmasked view's hash crossing back.
import { expect, it, vi } from "vitest";
import { DEFAULT_MAX_MESSAGE_BYTES, DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type Grant } from "@manut/remote-channel";
import { MASK } from "@manut/mask-secrets";
import type { FileSaved, FileView, LaneFiles } from "../code/fileRead";
import type { SessionRec } from "../sessions/agents";
import { FILES_LIST_BYTES, boundedList } from "./files";
import { machineFiles, wireFile, type FilesDeps } from "./filesHost";
import { Server, laneOf } from "./serve";
import { WORK_IDLE_MS } from "./work";
import { FakeChats } from "./testkit/chats";
import { ManualClock } from "./testkit/clock";
import { RP } from "./testkit/harness";
import { TestAuthenticator } from "./testkit/phone";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const LANE = "s-lane", TERM = "s-term", BARE = "s-bare", KIT = "kit";
const DIR = "/lanes/fix-cart";
const HASH = "a".repeat(64), NEW_HASH = "b".repeat(64);
const SOURCE = "export const total = 0;\n";
/** Made up at run time, so no key-shaped string sits in the source: a name the masker changes. */
const KEYED = `notes/ghp_${"a1B2".repeat(9)}.txt`;

function sessions() {
  const records = new Map<string, Partial<SessionRec>>([
    [LANE, { id: "1", view: "chat", lane: { name: "kit/fix-cart", base: "main", dir: DIR, worktree: DIR } }],
    // a terminal's row and a chat that made no folder of its own are no lanes the Files pane reads, here or on this Mac
    [TERM, { id: "2", view: "terminal", lane: { name: "kit/term", base: "main", dir: "/lanes/term", worktree: "/lanes/term" } }],
    [BARE, { id: "3", view: "chat" }],
  ]);
  const store = {
    records,
    /** Set to end that lane once it has been looked up once more: as it would end while the passkey's answer is checked. */
    endAfterLookup: null as string | null,
    byKey: (key: string) => {
      const rec = records.get(key) ?? null;
      if (store.endAfterLookup === key) { records.delete(key); store.endAfterLookup = null; }
      return rec as SessionRec | null;
    },
  };
  return store;
}

async function setup(offer: { files?: boolean; host?: FilesDeps["host"] } = {}) {
  const clock = new ManualClock();
  const auth = new TestAuthenticator(1), challenge = new Uint8Array(32).fill(7);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { challenge, rp: RP });
  if (!key.ok) throw new Error(key.refused);
  const host = {
    laneFiles: vi.fn(async (_dir: string): Promise<LaneFiles | null> => ({ paths: ["README.md", "src/cart.ts"], cut: false })),
    laneFile: vi.fn(async (_dir: string, path: string): Promise<FileView> => ({ path, kind: "text", content: SOURCE, cut: false, hash: HASH, tracked: true })),
    laneFileSave: vi.fn(async (_dir: string, _path: string, _content: string, _hash: string): Promise<FileSaved> => ({ status: "saved", hash: NEW_HASH })),
  };
  const store = sessions();
  const grants = new Map<string, Grant>([[A, { level: "work", terminal: false, manage: false }]]);
  const chats = new FakeChats();
  const files = machineFiles({ sessions: store, host: offer.host ?? host });
  const server = new Server({ chats, actions: chats.actions, phones: { has: () => true, grant: (id) => grants.get(id), passkey: () => key.passkey, seen: async () => {} },
    challenges: new DecisionChallenges(), rp: RP, now: () => clock.now, push: () => {}, ...(offer.files === false ? {} : { files }) });
  let seq = 0;
  const send = async (p: Record<string, unknown>) => (await server.handle(A, new TextEncoder().encode(JSON.stringify({ ...p, id: ++seq })), "one"))[0]!;
  const sign = async (c: Record<string, unknown>) => {
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await auth.get(RP, signed);
    return { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  /** Reads `path` with the passkey, so Work's fifteen minutes begin. */
  const proveRead = async (path: string) => {
    const c = await send({ t: "file_read", chat: LANE, path });
    expect(c).toMatchObject({ t: "challenge" });
    return send({ t: "file_read", chat: LANE, path, passkey: await sign(c) });
  };
  /** Saves `content` over `path` with the passkey, as a device with Terminal; Work's fifteen minutes begin if it is proved. */
  const proveSave = async (path: string, content: string, hash = HASH) => {
    const c = await send({ t: "file_save", chat: LANE, path, content, hash });
    expect(c).toMatchObject({ t: "challenge" });
    return send({ t: "file_save", chat: LANE, path, content, hash, passkey: await sign(c) });
  };
  return { clock, host, store, grants, server, send, sign, proveRead, proveSave };
}

it("lists a lane's files to Work with no passkey, and to nothing below it", async () => {
  const s = await setup();
  expect(s.server.requests).toEqual(expect.arrayContaining(["files_list", "file_read"]));
  expect(await s.send({ t: "files_list", chat: LANE })).toEqual({ t: "files_list", id: 1, files: { paths: ["README.md", "src/cart.ts"], cut: false } });
  // the folder is the lane's own, found from the chat on this Mac
  expect(s.host.laneFiles).toHaveBeenCalledWith(DIR);
  for (const level of ["watch", "answer"] as const) {
    s.grants.set(A, { level, terminal: false, manage: false });
    expect(await s.send({ t: "files_list", chat: LANE })).toMatchObject({ t: "refused", reason: "level" });
    expect(await s.send({ t: "file_read", chat: LANE, path: "README.md" })).toMatchObject({ t: "refused", reason: "level" });
  }
  expect(s.host.laneFiles).toHaveBeenCalledTimes(1);
  expect(s.host.laneFile).not.toHaveBeenCalled();
});

it("reads a file only after the session's passkey, bound to the chat and the path it names", async () => {
  const s = await setup();
  const first = await s.send({ t: "file_read", chat: LANE, path: "src/cart.ts" });
  expect(first).toMatchObject({ t: "challenge" });
  expect(s.host.laneFile).not.toHaveBeenCalled();
  // the answer to one path's challenge reads no other: the machine computes the option from the request it got
  expect(await s.send({ t: "file_read", chat: LANE, path: "README.md", passkey: await s.sign(first) })).toMatchObject({ t: "refused" });
  expect(s.host.laneFile).not.toHaveBeenCalled();
  const read = await s.proveRead("src/cart.ts");
  expect(read).toEqual({ t: "done", id: 4, file: { path: "src/cart.ts", kind: "text", content: SOURCE, cut: false, hash: HASH } });
  expect(s.host.laneFile).toHaveBeenCalledExactlyOnceWith(DIR, "src/cart.ts");
});

it("opens the next file inside Work's fifteen minutes with no sheet, and a read alone does not keep them going", async () => {
  const s = await setup();
  expect(await s.proveRead("README.md")).toMatchObject({ t: "done" });
  s.clock.advance(WORK_IDLE_MS - 60_000);
  expect(await s.send({ t: "file_read", chat: LANE, path: "src/cart.ts" })).toMatchObject({ t: "done" });
  // two minutes later, sixteen after the passkey: the read at fourteen renewed nothing
  s.clock.advance(120_000);
  expect(await s.send({ t: "file_read", chat: LANE, path: "src/cart.ts" })).toMatchObject({ t: "challenge" });
  expect(s.host.laneFile).toHaveBeenCalledTimes(2);
});

it("refuses a chat that is no lane of this app here before any sheet, and never starts git", async () => {
  const s = await setup();
  for (const chat of [KIT, TERM, BARE, "s-gone"]) {
    expect(await s.send({ t: "files_list", chat }), chat).toMatchObject({ t: "refused", reason: "no_lane" });
    expect(await s.send({ t: "file_read", chat, path: "README.md" }), chat).toMatchObject({ t: "refused", reason: "no_lane" });
  }
  expect(s.host.laneFiles).not.toHaveBeenCalled();
  expect(s.host.laneFile).not.toHaveBeenCalled();
});

it("refuses git's own files, a parent, an absolute or home path and a name the masker changes, before any sheet", async () => {
  const s = await setup();
  for (const path of [".git/config", "src/.GIT/HEAD", "../outside.txt", "src/../../x", "/etc/hosts", "~/notes.md", "C:/x", "src\\cart.ts", "./README.md", "src//cart.ts", KEYED]) {
    expect(await s.send({ t: "file_read", chat: LANE, path }), path).toMatchObject({ t: "refused", reason: "path_refused" });
  }
  expect(s.host.laneFile).not.toHaveBeenCalled();
});

it("checks the lane again after the sheet, since it may have ended while the passkey was used", async () => {
  const s = await setup();
  const c = await s.send({ t: "file_read", chat: LANE, path: "README.md" });
  expect(c).toMatchObject({ t: "challenge" });
  // a lane that ended before the answer came is refused as the request arrives
  const signed = await s.sign(c);
  s.store.records.delete(LANE);
  expect(await s.send({ t: "file_read", chat: LANE, path: "README.md", passkey: signed })).toMatchObject({ t: "refused", reason: "no_lane" });
  s.store.records.set(LANE, { id: "1", view: "chat", lane: { name: "kit/fix-cart", base: "main", dir: DIR, worktree: DIR } });
  // and one that ends after the request was let in, while its answer is checked, is refused by the read itself
  const again = await s.send({ t: "file_read", chat: LANE, path: "README.md" });
  s.store.endAfterLookup = LANE;
  expect(await s.send({ t: "file_read", chat: LANE, path: "README.md", passkey: await s.sign(again) })).toMatchObject({ t: "refused", reason: "no_lane" });
  expect(s.host.laneFile).not.toHaveBeenCalled();
});

it("passes the shell's refusal on only as a fixed word", async () => {
  const s = await setup();
  await s.proveRead("README.md");
  // the shell refuses a path its lane does not list, an ignored one, and git's own: each crosses as `path_refused`
  const cases: [unknown, string][] = [["path_refused", "path_refused"], ["not_a_lane", "no_lane"], ["config:core.fsmonitor", "unread"], [new Error("/Users/someone/private/path"), "unread"], [{ code: 1 }, "unread"]];
  for (const [thrown, word] of cases) {
    s.host.laneFile.mockRejectedValueOnce(thrown);
    const answer = await s.send({ t: "file_read", chat: LANE, path: "dist/bundle.js" });
    expect(answer, String(thrown)).toMatchObject({ t: "refused", reason: word });
    expect(JSON.stringify(answer)).not.toMatch(/Users|fsmonitor/);
    s.host.laneFiles.mockRejectedValueOnce(thrown);
    expect(await s.send({ t: "files_list", chat: LANE }), String(thrown)).toMatchObject({ t: "refused", reason: word });
  }
  // an answer the page cannot read, a view of some other path, and a list that is no list are all only unread
  s.host.laneFile.mockResolvedValueOnce({ path: "README.md", kind: "text", content: "x", cut: false });
  expect(await s.send({ t: "file_read", chat: LANE, path: "src/cart.ts" })).toMatchObject({ t: "refused", reason: "unread" });
  s.host.laneFile.mockResolvedValueOnce({ path: "../x", kind: "text", content: "x", cut: false });
  expect(await s.send({ t: "file_read", chat: LANE, path: "src/cart.ts" })).toMatchObject({ t: "refused", reason: "unread" });
  s.host.laneFiles.mockResolvedValueOnce(null);
  expect(await s.send({ t: "files_list", chat: LANE })).toMatchObject({ t: "refused", reason: "unread" });
});

it("sends nothing read once the level was narrowed while git read", async () => {
  const s = await setup();
  await s.proveRead("README.md");
  s.host.laneFile.mockImplementationOnce(async (_dir, path) => {
    s.grants.set(A, { level: "answer", terminal: false, manage: false });
    return { path, kind: "text", content: SOURCE, cut: false };
  });
  expect(await s.send({ t: "file_read", chat: LANE, path: "src/cart.ts" })).toMatchObject({ t: "refused", reason: "level" });
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  s.host.laneFiles.mockImplementationOnce(async () => {
    s.grants.set(A, { level: "watch", terminal: false, manage: false });
    return { paths: ["README.md"], cut: false };
  });
  expect(await s.send({ t: "files_list", chat: LANE })).toMatchObject({ t: "refused", reason: "level" });
});

it("refuses a malformed files request whole", async () => {
  const s = await setup();
  for (const bad of [
    { t: "files_list" },
    { t: "files_list", chat: 7 },
    { t: "files_list", chat: LANE, path: "README.md" },
    { t: "files_list", chat: LANE, worktree: "/" },
    { t: "files_list", chat: LANE, passkey: {} },
    { t: "file_read", chat: LANE },
    { t: "file_read", path: "README.md" },
    { t: "file_read", chat: LANE, path: "" },
    { t: "file_read", chat: LANE, path: ["README.md"] },
    { t: "file_read", chat: LANE, path: "a".repeat(4097) },
    { t: "file_read", chat: LANE, path: "README.md", dir: "/" },
  ]) expect(await s.send(bad), JSON.stringify(bad).slice(0, 80)).toMatchObject({ t: "refused", reason: "malformed" });
  expect(s.host.laneFiles).not.toHaveBeenCalled();
  expect(s.host.laneFile).not.toHaveBeenCalled();
});

it("does not offer the requests without the files, and says so for a shell without the commands", async () => {
  const off = await setup({ files: false });
  expect(off.server.requests).not.toContain("files_list");
  expect(await off.send({ t: "files_list", chat: LANE })).toMatchObject({ t: "refused", reason: "unknown_request" });
  const bare = await setup({ host: {} });
  expect(await bare.send({ t: "files_list", chat: LANE })).toMatchObject({ t: "refused", reason: "not_offered" });
  expect(await bare.send({ t: "file_read", chat: LANE, path: "README.md" })).toMatchObject({ t: "refused", reason: "not_offered" });
});

it("answers beside the line, in one of the session's places, so git never holds the phone's status", () => {
  expect(laneOf({ t: "files_list", id: 1, chat: LANE })).toBe("tools");
  expect(laneOf({ t: "file_read", id: 1, chat: LANE, path: "README.md" })).toBe("tools");
});

it("sends a hash only with a whole text the masker left as it was, and pictures only as R13 allows", () => {
  const text = { path: "src/cart.ts", kind: "text", content: SOURCE, cut: false, hash: HASH, tracked: true };
  // `tracked` is for a removal on this Mac and does not cross
  expect(wireFile(text)).toEqual({ path: "src/cart.ts", kind: "text", content: SOURCE, cut: false, hash: HASH });
  expect(wireFile({ ...text, path: "README.md", kind: "markdown" })).toHaveProperty("hash", HASH);
  // a cut view, and one holding the masker's mark even if a shell hashed it, never become the source of a save from afar
  expect(wireFile({ ...text, cut: true })).not.toHaveProperty("hash");
  expect(wireFile({ ...text, path: ".env.example", content: `STRIPE_KEY=${MASK}\n` })).not.toHaveProperty("hash");
  expect(wireFile({ ...text, path: ".env.example", content: `STRIPE_KEY=${MASK}\n` }).content).toBe(`STRIPE_KEY=${MASK}\n`);
  const png = "data:image/png;base64,iVBORw0KGgo=";
  expect(wireFile({ path: "logo.png", kind: "image", content: png, cut: false })).toEqual({ path: "logo.png", kind: "image", content: png, cut: false });
  // the shell shows a GIF on this Mac; from afar it is a file the client does not show
  expect(wireFile({ path: "spin.gif", kind: "image", content: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", cut: false })).toEqual({ path: "spin.gif", kind: "binary", content: "", cut: false });
  expect(wireFile({ path: "a.bin", kind: "binary", content: "never drawn", cut: false })).toEqual({ path: "a.bin", kind: "binary", content: "", cut: false });
});

it("keeps a list to its bytes and says it was cut, and keeps the largest answers inside one channel message", async () => {
  const long = Array.from({ length: 20_000 }, (_, i) => `src/${String(i).padStart(5, "0")}/${"a".repeat(48)}.ts`);
  const bounded = boundedList(long, false);
  expect(bounded.cut).toBe(true);
  expect(bounded.paths).toEqual(long.slice(0, bounded.paths.length));
  expect(bounded.paths.length).toBeGreaterThan(10_000);
  expect(new TextEncoder().encode(JSON.stringify(bounded.paths)).length).toBeLessThanOrEqual(FILES_LIST_BYTES);
  expect(boundedList(["README.md"], false)).toEqual({ paths: ["README.md"], cut: false });
  expect(boundedList(["README.md"], true)).toEqual({ paths: ["README.md"], cut: true });

  const s = await setup();
  const size = (m: unknown) => new TextEncoder().encode(JSON.stringify(m)).length;
  s.host.laneFiles.mockResolvedValueOnce({ paths: long, cut: false });
  const listed = await s.send({ t: "files_list", chat: LANE });
  expect(listed).toMatchObject({ t: "files_list", files: { cut: true } });
  expect(size(listed)).toBeLessThan(DEFAULT_MAX_MESSAGE_BYTES);
  // a text of control characters, each six bytes once escaped, at the reader's 256 KiB, and the largest picture it reads
  await s.proveRead("README.md");
  s.host.laneFile.mockResolvedValueOnce({ path: "odd.txt", kind: "text", content: "\u0001".repeat(300_000), cut: false });
  const odd = await s.send({ t: "file_read", chat: LANE, path: "odd.txt" });
  expect(odd).toMatchObject({ t: "done", file: { cut: true } });
  expect(size(odd)).toBeLessThan(DEFAULT_MAX_MESSAGE_BYTES);
  s.host.laneFile.mockResolvedValueOnce({ path: "big.png", kind: "image", content: `data:image/png;base64,${"A".repeat(2_799_000)}`, cut: false });
  const big = await s.send({ t: "file_read", chat: LANE, path: "big.png" });
  expect(big).toMatchObject({ t: "done", file: { kind: "image" } });
  expect(size(big)).toBeLessThan(DEFAULT_MAX_MESSAGE_BYTES);
});

// Item 278i: saving from afar (part 15). Work and Terminal, the session's passkey bound to the exact text and hash, and the
// shell's own save with every check it has.
const TERMINAL: Grant = { level: "work", terminal: true, manage: false };

it("refuses a save without Terminal before any sheet, at every level, and never calls the shell", async () => {
  const s = await setup();
  expect(s.server.requests).toContain("file_save");
  for (const grant of [{ level: "work", terminal: false, manage: false }, { level: "work", terminal: false, manage: true }, { level: "answer", terminal: true, manage: false }, { level: "watch", terminal: false, manage: false }] as Grant[]) {
    s.grants.set(A, grant);
    expect(await s.send({ t: "file_save", chat: LANE, path: "src/cart.ts", content: "x", hash: HASH }), JSON.stringify(grant)).toMatchObject({ t: "refused", reason: "level" });
  }
  expect(s.host.laneFileSave).not.toHaveBeenCalled();
});

it("saves only after the session's passkey, bound to the chat, the path, the text and the hash it names", async () => {
  const s = await setup();
  s.grants.set(A, TERMINAL);
  const c = await s.send({ t: "file_save", chat: LANE, path: "src/cart.ts", content: "new", hash: HASH });
  expect(c).toMatchObject({ t: "challenge" });
  const signed = await s.sign(c);
  // the answer to one save's challenge saves no other text, hash or path
  for (const other of [{ content: "other" }, { hash: NEW_HASH }, { path: "README.md" }]) {
    expect(await s.send({ t: "file_save", chat: LANE, path: "src/cart.ts", content: "new", hash: HASH, ...other, passkey: signed })).toMatchObject({ t: "refused" });
  }
  expect(s.host.laneFileSave).not.toHaveBeenCalled();
  expect(await s.proveSave("src/cart.ts", "new")).toEqual({ t: "done", id: expect.any(Number), saved: { status: "saved", hash: NEW_HASH } });
  expect(s.host.laneFileSave).toHaveBeenCalledExactlyOnceWith(DIR, "src/cart.ts", "new", HASH);
});

it("a written save keeps Work's fifteen minutes going, and a conflict that was not proved does not", async () => {
  const s = await setup();
  s.grants.set(A, TERMINAL);
  await s.proveSave("src/cart.ts", "one");
  s.clock.advance(WORK_IDLE_MS - 60_000);
  expect(await s.send({ t: "file_save", chat: LANE, path: "src/cart.ts", content: "two", hash: NEW_HASH })).toMatchObject({ t: "done", saved: { status: "saved" } });
  // fourteen minutes after the written save at fourteen: still inside its fifteen
  s.clock.advance(WORK_IDLE_MS - 60_000);
  s.host.laneFileSave.mockResolvedValueOnce({ status: "conflict", hash: "c".repeat(64) });
  expect(await s.send({ t: "file_save", chat: LANE, path: "src/cart.ts", content: "three", hash: NEW_HASH })).toMatchObject({ t: "done", saved: { status: "conflict" } });
  s.clock.advance(120_000);
  expect(await s.send({ t: "file_save", chat: LANE, path: "src/cart.ts", content: "four", hash: NEW_HASH })).toMatchObject({ t: "challenge" });
});

it("refuses a changed file with the hash its bytes have now, having written nothing", async () => {
  const s = await setup();
  s.grants.set(A, TERMINAL);
  const now = "c".repeat(64);
  s.host.laneFileSave.mockResolvedValueOnce({ status: "conflict", hash: now });
  expect(await s.proveSave("src/cart.ts", "mine")).toMatchObject({ t: "done", saved: { status: "conflict", hash: now } });
  // the person's own press saves against the new hash
  expect(await s.send({ t: "file_save", chat: LANE, path: "src/cart.ts", content: "mine", hash: now })).toMatchObject({ t: "done", saved: { status: "saved" } });
  expect(s.host.laneFileSave).toHaveBeenLastCalledWith(DIR, "src/cart.ts", "mine", now);
});

it("passes the shell's refusal of a save on only as a fixed word: a masked or cut file, text too large, a path not listed", async () => {
  const s = await setup();
  s.grants.set(A, TERMINAL);
  await s.proveSave("README.md", "x");
  const cases: [unknown, string][] = [["not_editable", "not_editable"], ["too_large", "too_large"], ["path_refused", "path_refused"], ["not_a_lane", "no_lane"],
    ["displaced_kept", "displaced_kept"], ["write_failed", "unwritten"], [new Error("/Users/someone/private/path"), "unwritten"], [{ code: 1 }, "unwritten"]];
  for (const [thrown, word] of cases) {
    s.host.laneFileSave.mockRejectedValueOnce(thrown);
    const answer = await s.send({ t: "file_save", chat: LANE, path: ".env.example", content: "x", hash: HASH });
    expect(answer, String(thrown)).toMatchObject({ t: "refused", reason: word });
    expect(JSON.stringify(answer)).not.toMatch(/Users/);
  }
  // an answer the page cannot read is not known to be anything, and is refused as unwritten rather than shown as saved
  s.host.laneFileSave.mockResolvedValueOnce({ status: "saved", hash: "short" } as FileSaved);
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH })).toMatchObject({ t: "refused", reason: "unwritten" });
});

it("refuses a save's chat, path and text before any sheet: no lane, a refused path, text over 256 KiB or not UTF-8", async () => {
  const s = await setup();
  s.grants.set(A, TERMINAL);
  for (const chat of [KIT, TERM, BARE]) expect(await s.send({ t: "file_save", chat, path: "README.md", content: "x", hash: HASH })).toMatchObject({ t: "refused", reason: "no_lane" });
  for (const path of [".git/config", "../x", "/etc/hosts", KEYED]) expect(await s.send({ t: "file_save", chat: LANE, path, content: "x", hash: HASH })).toMatchObject({ t: "refused", reason: "path_refused" });
  // 256 KiB of three-byte characters is over the bound in bytes, though not in characters
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "ก".repeat(90_000), hash: HASH })).toMatchObject({ t: "refused", reason: "too_large" });
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "a".repeat(256 * 1024 + 1), hash: HASH })).toMatchObject({ t: "refused", reason: "too_large" });
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "half \ud800 a pair", hash: HASH })).toMatchObject({ t: "refused", reason: "malformed" });
  // the bound itself, and a byte order mark, are text a save carries
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "a".repeat(256 * 1024), hash: HASH })).toMatchObject({ t: "challenge" });
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "﻿hello", hash: HASH })).toMatchObject({ t: "challenge" });
  expect(s.host.laneFileSave).not.toHaveBeenCalled();
});

it("refuses a malformed save whole, and has no request that creates, renames, moves or deletes", async () => {
  const s = await setup();
  s.grants.set(A, TERMINAL);
  for (const bad of [
    { t: "file_save", chat: LANE, path: "README.md", content: "x" },
    { t: "file_save", chat: LANE, path: "README.md", hash: HASH },
    { t: "file_save", chat: LANE, path: "README.md", content: 7, hash: HASH },
    { t: "file_save", chat: LANE, path: "README.md", content: "x", hash: "A".repeat(64) },
    { t: "file_save", chat: LANE, path: "README.md", content: "x", hash: "a".repeat(63) },
    { t: "file_save", chat: LANE, content: "x", hash: HASH },
    { t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH, create: true },
    { t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH, dir: "/" },
  ]) expect(await s.send(bad), JSON.stringify(bad)).toMatchObject({ t: "refused", reason: "malformed" });
  for (const name of ["file_new", "file_create", "file_rename", "file_move", "file_delete", "file_remove"]) {
    expect(s.server.requests).not.toContain(name);
    expect(await s.send({ t: name, chat: LANE, path: "README.md" })).toMatchObject({ t: "refused", reason: "unknown_request" });
  }
  expect(s.host.laneFileSave).not.toHaveBeenCalled();
});

it("checks the lane and the level again after the sheet, and says not_offered for a shell that cannot save", async () => {
  const s = await setup();
  s.grants.set(A, TERMINAL);
  const c = await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH });
  s.store.endAfterLookup = LANE;
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH, passkey: await s.sign(c) })).toMatchObject({ t: "refused", reason: "no_lane" });
  s.store.records.set(LANE, { id: "1", view: "chat", lane: { name: "kit/fix-cart", base: "main", dir: DIR, worktree: DIR } });
  // Terminal taken away while the passkey was used: refused, nothing written
  const again = await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH });
  const signed = await s.sign(again);
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  expect(await s.send({ t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH, passkey: signed })).toMatchObject({ t: "refused", reason: "level" });
  expect(s.host.laneFileSave).not.toHaveBeenCalled();
  const readOnly = await setup({ host: { laneFiles: s.host.laneFiles, laneFile: s.host.laneFile } });
  readOnly.grants.set(A, TERMINAL);
  expect(await readOnly.send({ t: "file_save", chat: LANE, path: "README.md", content: "x", hash: HASH })).toMatchObject({ t: "refused", reason: "not_offered" });
  expect(laneOf({ t: "file_save", id: 1, chat: LANE, path: "README.md", content: "x", hash: HASH })).toBe("tools");
});
