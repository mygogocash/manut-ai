// A remote lane's files in the shared client (item 278h; src/files.ts, and remote.ts's listFiles, openFile and closeFile): what
// is kept of a list and of a file, R13's pictures, a read only of a path the list holds and behind the session's passkey, and
// that what was read goes with the file, the chat, a level below Work, the greyed view and Forget. The desktop's real machine
// answers this same code through the real relay in apps/api/test/remote-mac.test.ts.
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { describe, expect, it, vi } from "vitest";
import { FILES_MAX, SAVE_MAX_BYTES, lanePath, readFileList, readFileView, readSaved, saveFits, textHash } from "../src/files";
import { PasskeyCancelled } from "../src/passkeys";
import { CLEAR_MS, MacRemote, noteFor, type MacBackend, type MacView } from "../src/remote";
import { readSentFile } from "../src/sendFile";
import { readMessage } from "../src/wire";
import type { MacLink, Message, SessionEnd } from "../src/session";
import { memoryVault } from "../src/vault";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const LANE = "agent:fix-cart";
const BINDING = "channel:one";
const HASH = "a".repeat(64), SAVED = "b".repeat(64), THEIRS = "c".repeat(64);
const CART = "export const total = 0;\n";
const PATHS = ["src/cart.ts", "README.md"];
const WORK: Grant = { level: "work", terminal: false, manage: false };
const ANSWER: Grant = { level: "answer", terminal: false, manage: false };
const file = (path: string, changes: Message = {}): Message => ({ path, kind: "text", content: CART, cut: false, hash: HASH, ...changes });

describe("what is kept of a list and of a file", () => {
  it("keeps only a lane's own relative paths, once each, and cuts a list past the machine's bound", () => {
    for (const path of ["src/cart.ts", "README.md", ".github/workflows/ci.yml", ".gitignore", "docs/a b.md"]) expect(lanePath(path), path).toBe(true);
    for (const path of ["", "../x", "src/../x", "./README.md", "src//cart.ts", "src/", "/etc/hosts", "~/notes.md", "C:/x", "src\\cart.ts", "a\0b", ".git/config", "src/.GIT/HEAD", "x".repeat(4097), 5, null])
      expect(lanePath(path), String(path).slice(0, 20)).toBe(false);
    expect(readFileList({ paths: ["src/cart.ts", "../x", "src/cart.ts", 5, ".git/config", "README.md"], cut: false })).toEqual({ paths: PATHS, cut: false });
    expect(readFileList({ paths: [], cut: true })).toEqual({ paths: [], cut: true });
    for (const raw of [null, [], "src/cart.ts", { paths: "src/cart.ts", cut: false }, { paths: [] }, { paths: [], cut: "no" }]) expect(readFileList(raw), JSON.stringify(raw)).toBeNull();
    const cut = readFileList({ paths: Array.from({ length: FILES_MAX + 1 }, (_, i) => `f${i}.ts`), cut: false });
    expect(cut?.paths).toHaveLength(FILES_MAX);
    expect(cut?.paths.at(-1)).toBe(`f${FILES_MAX - 1}.ts`);
    expect(cut?.cut).toBe(true);
  });

  it("keeps a file only of the path asked for, a hash only with a whole text, and a picture only as R13 allows one", () => {
    expect(readFileView(file("src/cart.ts"), "src/cart.ts")).toEqual({ path: "src/cart.ts", kind: "text", content: CART, cut: false, hash: HASH });
    // Another path than the one asked for, or one no lane lists, is no answer.
    expect(readFileView(file("src/other.ts"), "src/cart.ts")).toBeNull();
    expect(readFileView(file("../x"), "../x")).toBeNull();
    // A cut text, a text longer than the machine's bound and a hash that is not one keep no hash: a save could not name it.
    expect(readFileView(file("a.ts", { cut: true }), "a.ts")).toEqual({ path: "a.ts", kind: "text", content: CART, cut: true });
    const long = readFileView(file("a.ts", { content: "x".repeat(256 * 1024 + 1) }), "a.ts");
    expect(long?.cut).toBe(true);
    expect(long?.content).toHaveLength(256 * 1024);
    expect(long?.hash).toBeUndefined();
    expect(readFileView(file("a.ts", { hash: "A".repeat(64) }), "a.ts")?.hash).toBeUndefined();
    // Markdown stays its text: shown, never rendered.
    expect(readFileView(file("README.md", { kind: "markdown", content: "[pay](https://pay.test)" }), "README.md")).toMatchObject({ kind: "markdown", content: "[pay](https://pay.test)" });
    // A binary file's content is never kept, and a picture only as PNG, JPEG or WebP data within its bound.
    expect(readFileView(file("a.bin", { kind: "binary", content: "bytes" }), "a.bin")).toEqual({ path: "a.bin", kind: "binary", content: "", cut: false });
    for (const type of ["png", "jpeg", "webp"]) expect(readFileView(file("p", { kind: "image", content: `data:image/${type};base64,AAAA` }), "p")?.kind, type).toBe("image");
    for (const content of ["data:image/gif;base64,R0lGOD", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,<svg onload=alert(1)>", `data:image/png;base64,${"A".repeat(2_800_000)}`])
      expect(readFileView(file("p", { kind: "image", content }), "p"), content.slice(0, 30)).toBeNull();
    for (const raw of [null, file("a.ts", { kind: "pdf" }), file("a.ts", { content: 5 }), file("a.ts", { cut: "no" })]) expect(readFileView(raw, "a.ts")).toBeNull();
  });
});

/// A machine's session a test answers: every request it was sent, and an answer chosen by `answer`.
class FakeLink implements MacLink {
  readonly sent: Message[] = [];
  onEvent: ((message: Message) => void) | null = null;
  onEnd: ((end: SessionEnd) => void) | null = null;
  closed = false;
  readonly #answer: (message: Message) => Promise<Message | null>;

  constructor(answer: (message: Message) => Promise<Message | null>) {
    this.#answer = answer;
  }

  async request(message: Message): Promise<Message | null> {
    if (this.closed) return null;
    this.sent.push(message);
    return this.#answer(message);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd?.({ why: "closed" });
  }

  drop(why: SessionEnd["why"]): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd?.({ why } as SessionEnd);
  }
}

/// The client with a coding chat open, against a machine that serves a lane's files at Work: the list and a read's answer are
/// the test's to change, and `hold` keeps either on its way until the test lets it go.
async function setup() {
  const clock = new ManualClock(), vault = memoryVault(), passkeys = new StandInPasskeys(), links: FakeLink[] = [];
  const state = {
    grant: WORK,
    requests: ["list", "open", "catchup", "status", "files_list", "file_read", "file_save", "send"],
    list: (): Message | null => ({ t: "files_list", files: { paths: PATHS, cut: false } }),
    read: (m: Message): Message | null => ({ t: "done", file: file(String(m.path)) }),
    save: (_m: Message): Message | null => ({ t: "done", saved: { status: "saved", hash: SAVED } }),
    hold: null as Promise<void> | null,
  };
  const status = (): Message => ({ t: "status", grant: state.grant, requests: state.requests, binding: BINDING,
    status: { name: "one", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  const answer = async (m: Message): Promise<Message | null> => {
    switch (m.t) {
      case "status": return status();
      case "list": return { t: "chats", chats: [{ chat: LANE, title: "Fix the cart", state: "done", updatedAt: 5 }, { chat: "buddy", title: "Shop plan", state: "done", updatedAt: 1 }] };
      case "open": case "catchup": return { t: "chat", view: { chat: m.chat, title: "", state: "done", step: null, messages: [], asks: [] }, cursor: { journal: "j1", seq: 0 } };
      case "files_list": await state.hold; return state.list();
      case "send": await state.hold; return { t: "done" };
      case "send_file":
        if (!m.passkey) return { t: "challenge", binding: BINDING, revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(4)), expiresAt: clock.now + 60_000, option: await answerOption(JSON.stringify(["send_file", { chat: m.chat, message: m.message, file: m.file }])) };
        await state.hold; return { t: "done" };
      case "file_read":
        // The session's passkey, as the machine asks for it outside Work's grace.
        if (!m.passkey) return { t: "challenge", binding: BINDING, revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(5)), expiresAt: clock.now + 60_000, option: await answerOption(JSON.stringify(["file_read", { chat: m.chat, path: m.path }])) };
        await state.hold; return state.read(m);
      case "file_save":
        if (!m.passkey) return { t: "challenge", binding: BINDING, revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(6)), expiresAt: clock.now + 60_000, option: await answerOption(JSON.stringify(["file_save", { chat: m.chat, path: m.path, content: m.content, hash: m.hash }])) };
        await state.hold; return state.save(m);
      default: return null;
    }
  };
  await vault.save({ hostId: "H".repeat(43), deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32).fill(7)), credentialId: passkeys.credentialId, rpId: "phone.manut.test", pairedAt: 0 });
  let refused: SessionEnd | null = null;
  const backend: MacBackend = { relay: async () => "on", vault, passkeys, now: () => clock.now, timers: clock, pair: async () => ({ ok: false, why: "bad_link" }), connect: async () => {
    if (refused) return { ok: false, end: refused };
    const link = new FakeLink(answer);
    links.push(link);
    return { ok: true, link };
  } };
  const remote = new MacRemote(backend);
  await remote.start();
  await settle();
  await remote.openChat(LANE);
  const held = () => { let release!: () => void; state.hold = new Promise((resolve) => { release = resolve; }); return () => { state.hold = null; release(); }; };
  return { remote, clock, state, status, passkeys, links, held, link: () => links.at(-1)!, refuse: (end: SessionEnd | null) => { refused = end; } };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const paired = (view: MacView) => {
  if (view.phase !== "paired") throw new Error(`not paired: ${view.phase}`);
  return view;
};
const filesOf = (s: Setup) => paired(s.remote.view).open?.files;
const sent = (s: Setup, t: string) => s.links.flatMap((link) => link.sent).filter((m) => m.t === t);
/// The machine says the session's grant changed, as it does when the owner narrows it.
const grant = (s: Setup, level: Grant) => { s.state.grant = level; s.link().onEvent?.(s.status()); };

describe("a remote lane's files", () => {
  it("lists a coding chat's files with no passkey, and reads a listed one behind the session's passkey", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      expect(sent(s, "files_list")).toEqual([{ t: "files_list", chat: LANE }]);
      expect(filesOf(s)).toEqual({ list: { paths: PATHS, cut: false }, listing: false, file: null, reading: null, note: null });
      expect(s.passkeys.signed).toEqual([]);
      // A path the list does not hold is never asked for.
      await s.remote.openFile("src/secret.ts");
      expect(sent(s, "file_read")).toEqual([]);
      await s.remote.openFile("src/cart.ts");
      expect(sent(s, "file_read").map((m) => [m.chat, m.path, m.passkey !== undefined])).toEqual([[LANE, "src/cart.ts", false], [LANE, "src/cart.ts", true]]);
      expect(s.passkeys.signed.map((signed) => signed.purpose)).toEqual(["file_read"]);
      expect(filesOf(s)).toMatchObject({ file: { path: "src/cart.ts", kind: "text", content: CART, cut: false, hash: HASH }, reading: null, note: null });
      expect(paired(s.remote.view).operation.note).toBe("done");
      // Back: the file goes from memory, and the list stays.
      s.remote.closeFile();
      expect(filesOf(s)).toMatchObject({ file: null, reading: null, list: { paths: PATHS } });
    } finally { s.remote.dispose(); }
  });

  it("asks for no files of Kit's or Buddy's chat, below Work, or of a machine that does not offer them", async () => {
    const s = await setup();
    try {
      await s.remote.openChat("buddy");
      await s.remote.listFiles();
      expect(filesOf(s)).toBeUndefined();
      await s.remote.openChat(LANE);
      grant(s, ANSWER);
      await s.remote.listFiles();
      expect(filesOf(s)).toBeUndefined();
      s.state.requests = s.state.requests.filter((name) => name !== "files_list");
      grant(s, WORK);
      await s.remote.listFiles();
      expect(filesOf(s)).toBeUndefined();
      expect(sent(s, "files_list")).toEqual([]);
    } finally { s.remote.dispose(); }
  });

  it("says in the panel why a list came to nothing, and a lane that ended takes what was read of it", async () => {
    const s = await setup();
    try {
      const cases: [Message | null, string][] = [[{ t: "refused", reason: "level" }, "level"], [{ t: "files_list", files: { paths: "src/cart.ts", cut: false } }, "unread"], [null, "no_answer"]];
      for (const [answer, note] of cases) {
        s.state.list = () => answer;
        await s.remote.listFiles();
        expect(filesOf(s), JSON.stringify(answer)).toMatchObject({ listing: false, list: null, note });
      }
      // A list and a file shown, and then a list the machine refuses because the lane ended: both go.
      s.state.list = () => ({ t: "files_list", files: { paths: PATHS, cut: false } });
      await s.remote.listFiles();
      await s.remote.openFile("src/cart.ts");
      s.state.list = () => ({ t: "refused", reason: "no_lane" });
      await s.remote.listFiles();
      expect(filesOf(s)).toMatchObject({ list: null, file: null, note: "no_lane" });
    } finally { s.remote.dispose(); }
  });

  it("closes the files when a read finds the lane ended, and calls a file it cannot show unread", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      s.state.read = () => ({ t: "refused", reason: "no_lane" });
      await s.remote.openFile("src/cart.ts");
      expect(filesOf(s)).toMatchObject({ list: null, file: null, reading: null });
      expect(paired(s.remote.view).operation.note).toBe("no_lane");
      const unread: Message[] = [{ t: "done", file: file("README.md") }, { t: "done", file: file("src/cart.ts", { kind: "image", content: "data:image/gif;base64,R0lGOD" }) }, { t: "done" }];
      for (const answer of unread) {
        await s.remote.listFiles();
        s.state.read = () => answer;
        await s.remote.openFile("src/cart.ts");
        expect(filesOf(s), JSON.stringify(answer)).toMatchObject({ file: null, reading: null, note: "unread" });
      }
    } finally { s.remote.dispose(); }
  });

  it("discards a late read when a refresh finds the lane ended", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      const release = s.held();
      const reading = s.remote.openFile("src/cart.ts");
      await vi.waitFor(() => expect(sent(s, "file_read")).toHaveLength(2));
      s.state.hold = null;
      s.state.list = () => ({ t: "refused", reason: "unread" });
      await s.remote.listFiles();
      expect(filesOf(s)).toMatchObject({ list: { paths: PATHS }, reading: "src/cart.ts", note: "unread" });
      s.state.list = () => ({ t: "refused", reason: "no_lane" });
      await s.remote.listFiles();
      expect(filesOf(s)).toMatchObject({ list: null, file: null, reading: null, note: "no_lane" });
      release();
      await reading;
      expect(filesOf(s)).toMatchObject({ list: null, file: null, reading: null, note: "no_lane" });
    } finally { s.remote.dispose(); }
  });

  it("cancels the closed read's confirmation and leaves a later send alone", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      s.passkeys.refuse.push(new PasskeyCancelled());
      const reading = s.remote.openFile("src/cart.ts");
      await vi.waitFor(() => expect(paired(s.remote.view).operation.note).toBe("confirm"));
      const confirm = paired(s.remote.view).operation.confirm;
      s.remote.closeFile();
      expect(paired(s.remote.view).operation).toEqual({ busy: false, note: null, confirm: null });
      await reading;
      expect(filesOf(s)).toMatchObject({ file: null, reading: null, list: { paths: PATHS } });
      await s.remote.openFile("README.md");
      expect(filesOf(s)?.file?.path).toBe("README.md");

      const release = s.held();
      const sending = s.remote.sendMessage("Continue");
      expect(sent(s, "send")).toHaveLength(1);
      s.remote.closeFile();
      confirm?.();
      expect(paired(s.remote.view).operation).toEqual({ busy: true, note: null, confirm: null });
      release();
      expect(await sending).toEqual({ t: "done" });
      expect(paired(s.remote.view).operation.note).toBe("done");
      expect(sent(s, "file_read")).toHaveLength(3);
    } finally { s.remote.dispose(); }
  });

  it("reads one file at a time, and drops one that arrives after the person went back", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      let release = s.held();
      const first = s.remote.openFile("src/cart.ts");
      await vi.waitFor(() => expect(sent(s, "file_read")).toHaveLength(2));
      expect(filesOf(s)?.reading).toBe("src/cart.ts");
      // A second file while the first is on its way is not asked for, and the first still lands.
      await s.remote.openFile("README.md");
      release();
      await first;
      expect(sent(s, "file_read")).toHaveLength(2);
      expect(filesOf(s)).toMatchObject({ file: { path: "src/cart.ts" }, reading: null });
      // Back while a file is on its way: it lands nowhere.
      release = s.held();
      const second = s.remote.openFile("README.md");
      await vi.waitFor(() => expect(sent(s, "file_read")).toHaveLength(4));
      s.remote.closeFile();
      release();
      await second;
      expect(filesOf(s)).toMatchObject({ file: null, reading: null });
    } finally { s.remote.dispose(); }
  });

  it("a level below Work takes what was read, and a list on its way then lands nowhere", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      await s.remote.openFile("src/cart.ts");
      expect(filesOf(s)?.file?.path).toBe("src/cart.ts");
      grant(s, ANSWER);
      expect(filesOf(s)).toBeUndefined();
      grant(s, WORK);
      const release = s.held();
      const listing = s.remote.listFiles();
      await vi.waitFor(() => expect(sent(s, "files_list")).toHaveLength(2));
      grant(s, ANSWER);
      release();
      await listing;
      expect(filesOf(s)).toBeUndefined();
    } finally { s.remote.dispose(); }
  });

  it("a machine that answers at a lower level once the session is dialled again takes what was read", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      s.state.grant = ANSWER;
      s.link().drop("lost");
      s.clock.advance(1_000);
      await settle();
      expect(s.links).toHaveLength(2);
      expect(paired(s.remote.view).open?.view.chat).toBe(LANE);
      expect(filesOf(s)).toBeUndefined();
    } finally { s.remote.dispose(); }
  });

  it("a list asked before the chat was opened again lands nowhere", async () => {
    const s = await setup();
    try {
      const release = s.held();
      const listing = s.remote.listFiles();
      await vi.waitFor(() => expect(sent(s, "files_list")).toHaveLength(1));
      await s.remote.openChat(LANE);
      release();
      await listing;
      expect(filesOf(s)).toBeUndefined();
    } finally { s.remote.dispose(); }
  });

  it("the greyed view cleared after 15 minutes, and Forget, take the files with the chat", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      s.refuse({ why: "mac_away", state: "offline" });
      s.link().drop("mac_away");
      s.clock.advance(CLEAR_MS + 1);
      await settle();
      expect(paired(s.remote.view)).toMatchObject({ cleared: true, open: null });
    } finally { s.remote.dispose(); }
    const t = await setup();
    await t.remote.listFiles();
    expect(await t.remote.forget()).toBe(true);
    expect(t.remote.view).toEqual({ phase: "unpaired", failed: null });
    t.remote.dispose();
  });
});

// Item 278i: saving from afar (part 15). Work and Terminal, the session's passkey, the hash the file was opened with, 165's
// conflict, a save the link cut never sent again, and edits that are the person's own until they save or discard them.
const TERMINAL: Grant = { level: "work", terminal: true, manage: false };
const draftsOf = (s: Setup) => paired(s.remote.view).drafts ?? [];

/// The cart file open, with Terminal, ready to edit.
async function editing() {
  const s = await setup();
  grant(s, TERMINAL);
  await s.remote.listFiles();
  await s.remote.openFile("src/cart.ts");
  return s;
}

describe("saving a remote lane's file", () => {
  it("checks a save's text and answer as the machine does", async () => {
    expect(saveFits("a".repeat(SAVE_MAX_BYTES))).toBeNull();
    expect(saveFits("a".repeat(SAVE_MAX_BYTES + 1))).toBe("too_large");
    expect(saveFits("ก".repeat(90_000))).toBe("too_large");
    expect(saveFits("half \ud800 pair")).toBe("malformed");
    expect(saveFits("lone \udc00")).toBe("malformed");
    expect(saveFits("whole 😀 pair")).toBeNull();
    expect(readSaved({ status: "saved", hash: SAVED })).toEqual({ status: "saved", hash: SAVED });
    for (const raw of [null, { status: "written", hash: SAVED }, { status: "saved", hash: "A".repeat(64) }, { status: "conflict" }]) expect(readSaved(raw)).toBeNull();
    // the machine's shell's hash: SHA-256 of the UTF-8 bytes in lower-case hex
    expect(await textHash("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("saves the edits with the session's passkey, naming the hash the file was opened with, and the edits then go", async () => {
    const s = await editing();
    try {
      s.remote.editFile("export const total = 1;\n");
      expect(draftsOf(s)).toEqual([{ chat: LANE, path: "src/cart.ts", text: "export const total = 1;\n", base: HASH, state: "editing", theirs: null, found: null, gone: false }]);
      await s.remote.saveFile();
      expect(sent(s, "file_save").map((m) => [m.chat, m.path, m.content, m.hash, m.passkey !== undefined])).toEqual([
        [LANE, "src/cart.ts", "export const total = 1;\n", HASH, false], [LANE, "src/cart.ts", "export const total = 1;\n", HASH, true]]);
      expect(s.passkeys.signed.map((p) => p.purpose)).toEqual(["file_read", "file_save"]);
      expect(draftsOf(s)).toEqual([]);
      expect(filesOf(s)?.file).toMatchObject({ content: "export const total = 1;\n", hash: SAVED });
    } finally { s.remote.dispose(); }
  });

  it("takes no edits without Terminal or of a file with no hash, and sends no save that cannot be taken", async () => {
    const s = await setup();
    try {
      await s.remote.listFiles();
      await s.remote.openFile("src/cart.ts");
      // Work alone: the file is read only
      s.remote.editFile("x");
      expect(draftsOf(s)).toEqual([]);
      grant(s, TERMINAL);
      // a masked or cut file comes with no hash, and is never the source of a save
      s.state.read = (m) => ({ t: "done", file: file(String(m.path), { hash: undefined, content: "TOKEN=••••" }) });
      await s.remote.openFile("README.md");
      s.remote.editFile("TOKEN=mine");
      expect(draftsOf(s)).toEqual([]);
      s.state.read = (m) => ({ t: "done", file: file(String(m.path)) });
      await s.remote.openFile("src/cart.ts");
      s.remote.editFile("a".repeat(SAVE_MAX_BYTES + 1));
      await s.remote.saveFile();
      expect(paired(s.remote.view).operation.note).toBe("too_large");
      // Terminal taken away with edits waiting: they stay, and no save goes
      grant(s, WORK);
      await s.remote.saveFile();
      expect(sent(s, "file_save")).toEqual([]);
      expect(draftsOf(s)).toHaveLength(1);
    } finally { s.remote.dispose(); }
  });

  it("shows 165's banner for a changed file: Keep editing, Overwrite against the new hash by the press, Load from the machine", async () => {
    const s = await editing();
    try {
      s.state.save = () => ({ t: "done", saved: { status: "conflict", hash: THEIRS } });
      s.remote.editFile("mine");
      await s.remote.saveFile();
      expect(draftsOf(s)[0]).toMatchObject({ state: "conflict", theirs: THEIRS, base: HASH, text: "mine" });
      s.remote.keepEditing();
      expect(draftsOf(s)[0]).toMatchObject({ state: "editing", theirs: null });
      await s.remote.saveFile();
      expect(sent(s, "file_save").at(-1)?.hash).toBe(HASH);
      s.state.save = () => ({ t: "done", saved: { status: "saved", hash: SAVED } });
      await s.remote.overwriteFile();
      expect(sent(s, "file_save").at(-1)).toMatchObject({ content: "mine", hash: THEIRS });
      expect(draftsOf(s)).toEqual([]);
      // Load: the edits go and the file is read again
      s.state.save = () => ({ t: "done", saved: { status: "conflict", hash: THEIRS } });
      s.remote.editFile("again");
      await s.remote.saveFile();
      const reads = sent(s, "file_read").length;
      s.state.read = (m) => ({ t: "done", file: file(String(m.path), { content: "theirs", hash: THEIRS }) });
      // a read that fails keeps the edits, the only copy of them
      s.state.read = () => ({ t: "refused", reason: "unwritten" }) as never;
      await s.remote.loadFromMachine();
      expect(draftsOf(s)).toHaveLength(1);
      s.state.read = (m) => ({ t: "done", file: file(String(m.path), { content: "theirs", hash: THEIRS }) });
      await s.remote.loadFromMachine();
      expect(draftsOf(s)).toEqual([]);
      expect(sent(s, "file_read").length).toBeGreaterThan(reads);
      expect(filesOf(s)?.file).toMatchObject({ content: "theirs", hash: THEIRS });
    } finally { s.remote.dispose(); }
  });

  it("a save whose rollback kept a newer local edit is its own word, not nothing written, and keeps the edits", async () => {
    const s = await editing();
    try {
      s.state.save = () => ({ t: "refused", reason: "displaced_kept" }) as never;
      s.remote.editFile("mine");
      await s.remote.saveFile();
      expect(paired(s.remote.view).operation.note).toBe("displaced_kept");
      expect(draftsOf(s)).toHaveLength(1);
    } finally { s.remote.dispose(); }
  });

  it("a save the link cut is not known,is never sent again by itself, and Look again says what the file holds", async () => {
    const s = await editing();
    try {
      s.remote.editFile("mine");
      const release = s.held();
      const saving = s.remote.saveFile();
      await vi.waitFor(() => expect(sent(s, "file_save")).toHaveLength(2));
      expect(draftsOf(s)[0]?.state).toBe("saving");
      s.link().drop("lost");
      expect(draftsOf(s)[0]).toMatchObject({ state: "unknown", text: "mine" });
      release();
      await saving;
      // the answer on the old link lands nowhere, and the session dialled again sends nothing of the save
      expect(draftsOf(s)[0]?.state).toBe("unknown");
      s.clock.advance(1_000);
      await settle();
      expect(s.links).toHaveLength(2);
      expect(sent(s, "file_save")).toHaveLength(2);
      expect(paired(s.remote.view).link).toBe("live");

      // the edits are there: Studio Mac has them, and they stay until the person saves, copies or discards them
      const mine = await textHash("mine");
      s.state.read = (m) => ({ t: "done", file: file(String(m.path), { content: "mine", hash: mine }) });
      await s.remote.lookAgain("src/cart.ts");
      expect(draftsOf(s)[0]).toMatchObject({ state: "editing", found: "edits", base: mine, text: "mine" });
      expect(sent(s, "file_save")).toHaveLength(2);
    } finally { s.remote.dispose(); }
  });

  it("Look again finds the text as opened, or a change it shows with 165's banner, and never says whether the save landed", async () => {
    for (const [hash, found, state] of [[HASH, "opened", "editing"], [THEIRS, "changed", "conflict"], [undefined, "changed", "conflict"]] as const) {
      const s = await editing();
      try {
        s.remote.editFile("mine");
        s.state.save = () => null;
        await s.remote.saveFile();
        expect(draftsOf(s)[0]?.state).toBe("unknown");
        s.state.read = (m) => ({ t: "done", file: file(String(m.path), hash === undefined ? { hash: undefined, content: "masked ••••" } : { content: "other", hash }) });
        await s.remote.lookAgain("src/cart.ts");
        expect(draftsOf(s)[0], String(hash)).toMatchObject({ state, found, text: "mine", theirs: state === "conflict" ? hash ?? null : null });
        expect(sent(s, "file_save")).toHaveLength(2);
      } finally { s.remote.dispose(); }
    }
  });

  it("a save still waiting for the passkey when the link drops wrote nothing, and its edits are as they were", async () => {
    const s = await editing();
    try {
      s.passkeys.refuse.push(new PasskeyCancelled());
      s.remote.editFile("mine");
      const saving = s.remote.saveFile();
      await vi.waitFor(() => expect(paired(s.remote.view).operation.note).toBe("confirm"));
      s.link().drop("lost");
      await saving;
      expect(draftsOf(s)[0]).toMatchObject({ state: "editing", text: "mine" });
      expect(sent(s, "file_save")).toHaveLength(1);
      // a refusal wrote nothing either
      s.clock.advance(1_000);
      await settle();
      s.state.save = () => ({ t: "refused", reason: "not_editable" });
      await s.remote.saveFile();
      expect(draftsOf(s)[0]?.state).toBe("editing");
      expect(paired(s.remote.view).operation.note).toBe("not_editable");
    } finally { s.remote.dispose(); }
  });

  it("a lane that ended closes the file and keeps the edits to copy", async () => {
    const s = await editing();
    try {
      s.state.save = () => ({ t: "refused", reason: "no_lane" });
      s.remote.editFile("mine");
      await s.remote.saveFile();
      expect(filesOf(s)).toMatchObject({ list: null, file: null });
      expect(draftsOf(s)).toEqual([expect.objectContaining({ text: "mine", gone: true })]);
      expect(paired(s.remote.view).operation.note).toBe("no_lane");
    } finally { s.remote.dispose(); }
  });

  it("edits outlive the greyed view's 15-minute clear, Back and a lower level, and go on Discard", async () => {
    const s = await editing();
    try {
      s.remote.editFile("mine");
      s.remote.closeFile();
      grant(s, ANSWER);
      s.refuse({ why: "mac_away", state: "offline" });
      s.link().drop("mac_away");
      s.clock.advance(CLEAR_MS + 1);
      await settle();
      expect(paired(s.remote.view)).toMatchObject({ cleared: true, open: null });
      expect(draftsOf(s)).toEqual([expect.objectContaining({ chat: LANE, path: "src/cart.ts", text: "mine" })]);
      s.remote.discardDraft(LANE, "src/cart.ts");
      expect(draftsOf(s)).toEqual([]);
    } finally { s.remote.dispose(); }
  });

  it("edits go on Forget, on Revoke by the machine, and with the window", async () => {
    const forget = await editing();
    forget.remote.editFile("mine");
    expect(await forget.remote.forget()).toBe(true);
    expect(forget.remote.view).toEqual({ phase: "unpaired", failed: null });
    forget.remote.dispose();

    const revoked = await editing();
    try {
      revoked.remote.editFile("mine");
      revoked.refuse({ why: "revoked" } as SessionEnd);
      revoked.link().drop("revoked");
      expect(draftsOf(revoked)).toEqual([]);
    } finally { revoked.remote.dispose(); }

    const closed = await editing();
    closed.remote.editFile("mine");
    closed.remote.dispose();
    expect(closed.remote.view).toEqual({ phase: "unpaired", failed: null });
  });
});

// Item 343b: one text file with a message to a coding chat, sent as `send_file` only to a machine that lists it.
describe("a text file sent with a message", () => {
  const note = { name: "notes.txt", text: "Prices for May" };

  it("goes as send_file, field by field, behind the session's passkey, to a machine that lists it", async () => {
    const s = await setup();
    try {
      s.state.requests = [...s.state.requests, "send_file"];
      s.link().onEvent?.(s.status());
      await settle();
      expect(s.remote.may("send_file")).toBe(true);
      expect(await s.remote.sendMessage("See this", note)).toEqual({ t: "done" });
      expect(sent(s, "send_file").map(({ id: _id, passkey, ...m }) => [m, passkey !== undefined])).toEqual([
        [{ t: "send_file", chat: LANE, message: "See this", file: note }, false],
        [{ t: "send_file", chat: LANE, message: "See this", file: note }, true],
      ]);
      expect(sent(s, "send")).toEqual([]);
      // Words may be empty when a file goes.
      expect(await s.remote.sendMessage("", note)).toEqual({ t: "done" });
    } finally { s.remote.dispose(); }
  });

  it("is never sent to a machine that does not list it, nor when the machine would refuse the file", async () => {
    const s = await setup();
    try {
      expect(s.remote.may("send_file")).toBe(false);
      expect(await s.remote.sendMessage("See this", note)).toBeNull();
      s.state.requests = [...s.state.requests, "send_file"];
      s.link().onEvent?.(s.status());
      await settle();
      for (const bad of [{ name: "notes.txt", text: "x".repeat(20_001) }, { name: "a\"b", text: "x" }, { name: "notes.txt", text: "" }, { name: "notes.txt", text: "\u0000" }])
        expect(await s.remote.sendMessage("See this", bad), bad.name).toBeNull();
      expect(sent(s, "send_file")).toEqual([]);
      expect(s.passkeys.signed).toEqual([]);
    } finally { s.remote.dispose(); }
  });

  it("says the machine's refusal of a file as one note, which sending again cannot change", () => {
    expect(noteFor("bad_file", "send_file")).toBe("bad_file");
    expect(noteFor("file_too_long", "send_file")).toBe("bad_file");
  });
});

describe("the file rules both sides share", () => {
  it("takes a name of up to 120 characters on one line and words of up to 20,000 characters, never trimmed or cut", () => {
    expect(readSentFile({ name: "n".repeat(120), text: "ก".repeat(20_000) }).ok).toBe(true);
    expect(readSentFile({ name: "notes.txt", text: "x".repeat(20_001) })).toEqual({ ok: false, why: "file_too_long" });
    for (const bad of [null, "x", [], { name: "a" }, { name: "a", text: 1 }, { name: "a", text: "t", more: 1 }, { name: "n".repeat(121), text: "t" }, { name: " a", text: "t" }, { name: "a\nb", text: "t" }, { name: "\"", text: "t" }, { name: "a", text: " " }, { name: "a", text: "�" }, { name: "a", text: "\uD800" }])
      expect(readSentFile(bad), JSON.stringify(bad)).toEqual({ ok: false, why: "bad_file" });
  });

  it("reads Seen and Queued on the person's messages only, never both, and a file by its name", () => {
    const m = (over: Record<string, unknown>) => readMessage({ id: "u", role: "user", text: "Hi", ts: 1, ...over });
    expect(m({ seenAt: 5_000 })).toMatchObject({ seenAt: 5_000 });
    expect(m({ queued: true })).toMatchObject({ queued: true });
    expect(m({ seenAt: 5_000, queued: true })).toEqual({ id: "u", role: "user", text: "Hi", ts: 1 });
    for (const seenAt of [0, -1, 1.5, "5000"]) expect(m({ seenAt })?.seenAt, String(seenAt)).toBeUndefined();
    expect(readMessage({ id: "a", role: "assistant", text: "Ok", ts: 1, seenAt: 5_000, queued: true })).toEqual({ id: "a", role: "assistant", text: "Ok", ts: 1 });
    expect(m({ files: [{ name: "notes.txt" }, { size: 3 }, "x"] })?.files).toEqual([{ name: "notes.txt" }]);
  });
});
