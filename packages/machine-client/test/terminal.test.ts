// A terminal from a machine (item 108f), as the client holds it: the scrollback's two limits, what output is believed,
// what a terminal sends and when it ends, and the opening through the passkey. The machine's side is tested in the
// desktop (apps/desktop/src/remote/terminals.test.ts); here it is a script.
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { expect, it } from "vitest";
import { Machines } from "../src/machines";
import type { MacBackend } from "../src/remote";
import type { MacLink, Message } from "../src/session";
import { MachineTerminal, TERMINAL_BYTES, TERMINAL_LINES, TERMINAL_PART, TerminalScrollback, terminalBytes } from "../src/terminal";
import { memoryVault } from "../src/vault";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
const ID2 = "e621e1f8-c36c-495a-93fc-0c247a3e6e5f";
const WORK_TERMINAL: Grant = { level: "work", terminal: true, manage: false };
const REQUESTS = ["status", "list", "projects", "term_open", "term_input", "term_resize", "term_close"];
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytesOf = (s: string) => new TextEncoder().encode(s);
// `toEqual` on megabytes of bytes builds an object key for each one and can run the worker out of memory, so large
// buffers are compared by this.
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const output = (terminal: string, data: string | Uint8Array) => ({ t: "term_output", terminal, data: toBase64Url(typeof data === "string" ? bytesOf(data) : data) });

it("the limits are the design's: 5,000 lines and 8 MiB, and a part of 16 KiB", () => {
  expect([TERMINAL_LINES, TERMINAL_BYTES, TERMINAL_PART]).toEqual([5000, 8 * 1024 * 1024, 16 * 1024]);
});
it("keeps the newest 4999 line feeds and the line after them, and nothing older", () => {
  const buffer = new TerminalScrollback();
  buffer.append(bytesOf("a\n".repeat(7000)));
  expect(text(buffer.bytes())).toBe("a\n".repeat(TERMINAL_LINES - 1));
  // Under the limit nothing goes, and the last line need not be finished.
  const small = new TerminalScrollback();
  small.append(bytesOf("x\n".repeat(TERMINAL_LINES - 2) + "partial"));
  expect(text(small.bytes())).toBe("x\n".repeat(TERMINAL_LINES - 2) + "partial");
  // 4999 line feeds is still within the limit; the next one takes the oldest line, and only it.
  small.append(bytesOf("\nnew"));
  expect(text(small.bytes())).toBe("x\n".repeat(TERMINAL_LINES - 2) + "partial\nnew");
  small.append(bytesOf("\nmore"));
  expect(text(small.bytes())).toBe("x\n".repeat(TERMINAL_LINES - 3) + "partial\nnew\nmore");
  // Carriage returns are not lines: a screen redrawn in place stays one line.
  const redraw = new TerminalScrollback();
  redraw.append(bytesOf("progress\r".repeat(20_000)));
  expect(redraw.bytes().length).toBe(9 * 20_000);
});
it("keeps the newest 8 MiB, from one write or from many, and never more", () => {
  const one = new TerminalScrollback();
  // No line feed in it (byte 10), so only the byte limit is at work here.
  const big = new Uint8Array(TERMINAL_BYTES + 5).map((_, i) => 11 + (i % 200));
  one.append(big);
  expect(same(one.bytes(), big.slice(5))).toBe(true);
  const many = new TerminalScrollback();
  const part = new Uint8Array(TERMINAL_PART).map((_, i) => 11 + (i % 200));
  for (let i = 0; i < TERMINAL_BYTES / TERMINAL_PART + 10; i++) many.append(part);
  expect(many.bytes().length).toBe(TERMINAL_BYTES);
  many.append(Uint8Array.of(1, 2, 3));
  expect(many.bytes().length).toBe(TERMINAL_BYTES);
  expect([...many.bytes().slice(-3)]).toEqual([1, 2, 3]);
  // A write larger than the whole limit keeps its end.
  const huge = new TerminalScrollback();
  huge.append(new Uint8Array(3 * TERMINAL_BYTES).fill(7)); huge.append(Uint8Array.of(9));
  expect(huge.bytes().length).toBe(TERMINAL_BYTES); expect(huge.bytes().at(-1)).toBe(9); expect(huge.bytes().at(0)).toBe(7);
});
it("joins small writes without losing a byte, copies what it is given, and erases on clear", () => {
  const joined = new TerminalScrollback(), expected: number[] = [];
  for (let i = 0; i < 100_000; i++) { joined.append(Uint8Array.of(i % 256)); expected.push(i % 256); }
  expect(same(joined.bytes(), Uint8Array.from(expected))).toBe(true);
  const source = bytesOf("kept"), buffer = new TerminalScrollback();
  buffer.append(source); source.fill(0);
  expect(text(buffer.bytes())).toBe("kept");
  buffer.bytes().fill(0); expect(text(buffer.bytes())).toBe("kept");
  buffer.append(new Uint8Array(0)); expect(text(buffer.bytes())).toBe("kept");
  buffer.clear(); expect(buffer.bytes()).toHaveLength(0);
  buffer.append(bytesOf("again")); expect(text(buffer.bytes())).toBe("again");
});
it("believes output only as base64url of at most one part", () => {
  expect(terminalBytes(toBase64Url(bytesOf("hello")))).toEqual(bytesOf("hello"));
  const full = new Uint8Array(TERMINAL_PART).fill(5);
  expect(terminalBytes(toBase64Url(full))).toEqual(full);
  for (const bad of [toBase64Url(new Uint8Array(TERMINAL_PART + 1)), "", "a", "@@@@", "aGVsbG8=", "a b c d", 7, null, undefined, ["aGk"], { length: 4 }, Array.from(bytesOf("hi"))]) {
    expect(terminalBytes(bad), String(bad).slice(0, 20)).toBeNull();
  }
});
it("a terminal sends only bounded typing, and once closed erases its text, tells its screen and sends nothing more", async () => {
  const sent: [string, Record<string, unknown>][] = [];
  const terminal = new MachineTerminal(ID, async (name, fields) => { sent.push([name, fields]); return true; });
  const heard: (Uint8Array | null)[] = [];
  const off = terminal.subscribe((data) => heard.push(data));
  terminal.receive(bytesOf("one ")); terminal.receive(bytesOf("two"));
  expect(text(terminal.buffer.bytes())).toBe("one two"); expect(heard.map((h) => h && text(h))).toEqual(["one ", "two"]);
  expect(await terminal.input("")).toBe(false);
  expect(await terminal.input("x".repeat(TERMINAL_PART + 1))).toBe(false);
  expect(await terminal.input("é".repeat(TERMINAL_PART / 2 + 1))).toBe(false);
  expect(await terminal.input("é".repeat(TERMINAL_PART / 2))).toBe(true);
  expect(await terminal.input("ls\r")).toBe(true); expect(await terminal.resize(100, 30)).toBe(true);
  expect(sent.map(([name]) => name)).toEqual(["term_input", "term_input", "term_resize"]);
  expect(sent[1]).toEqual(["term_input", { data: "ls\r" }]); expect(sent[2]).toEqual(["term_resize", { cols: 100, rows: 30 }]);
  await terminal.close();
  expect(terminal.closed).toBe(true); expect(terminal.buffer.bytes()).toHaveLength(0); expect(heard.at(-1)).toBeNull();
  expect(sent.at(-1)).toEqual(["term_close", {}]);
  const count = sent.length;
  expect(await terminal.input("x")).toBe(false); expect(await terminal.resize(80, 24)).toBe(false); await terminal.close();
  terminal.receive(bytesOf("late")); expect(terminal.buffer.bytes()).toHaveLength(0); expect(sent).toHaveLength(count);
  off();
});

async function setup(grant: Grant = WORK_TERMINAL, requests = REQUESTS) {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  const sent: Message[] = [];
  const state = { grant: { ...grant }, requests: [...requests], early: [] as Message[], opened: ID };
  const status = (): Message => ({ t: "status", grant: state.grant, requests: state.requests, binding: "channel:one",
    status: { name: "one", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  await vault.save({ hostId: "one", deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
  let link!: MacLink;
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => {
      link = { onEvent: null, onEnd: null, close() {}, request: async (message) => {
        sent.push(message);
        if (message.t === "status") return status();
        if (message.t === "list") return { t: "chats", chats: [] };
        if (message.t === "projects") return { t: "projects", projects: [{ id: "shop", name: "Shop", identity: null }] };
        if (message.t === "term_open") {
          const { t, ...payload } = message;
          if (!message.passkey) return { t: "challenge", binding: "channel:one", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(3)), expiresAt: clock.now + 60_000,
            option: await answerOption(JSON.stringify([t, { project: payload.project, cols: payload.cols, rows: payload.rows }])) };
          // What a shell prints at once can reach the client before the answer that names its terminal does.
          for (const early of state.early) link.onEvent?.(early);
          return { t: "done", terminal: state.opened };
        }
        if (["term_input", "term_resize", "term_close"].includes(String(message.t))) return { t: "done" };
        return null;
      } };
      return { ok: true, link };
    } };
  const machines = new Machines(backend); await machines.start(); await settle();
  const remote = machines.entries[0]!.remote;
  const named = (name: string) => sent.filter((m) => m.t === name);
  return { machines, remote, sent, named, state, passkeys, status, clock, link: () => link, push: (message: Message) => link.onEvent?.(message), pushStatus: () => link.onEvent?.(status()) };
}

it("offers a terminal only when the machine serves it and this connection holds Work and Terminal, and asks nothing otherwise", async () => {
  for (const [grant, requests] of [
    [{ level: "work", terminal: false, manage: false }, REQUESTS], [{ level: "answer", terminal: false, manage: false }, REQUESTS], [{ level: "watch", terminal: true, manage: false }, REQUESTS],
    [WORK_TERMINAL, ["status", "list", "projects"]],
  ] as [Grant, string[]][]) {
    const s = await setup(grant, requests);
    try {
      expect(s.remote.may("term_open")).toBe(false); s.sent.length = 0;
      expect(await s.remote.openTerminal(null)).toBeNull();
      expect(s.named("term_open")).toEqual([]); expect(s.passkeys.signed).toEqual([]);
    } finally { s.machines.dispose(); }
  }
  const s = await setup();
  try { expect(s.remote.may("term_open")).toBe(true); expect(s.remote.may("term_input")).toBe(true); } finally { s.machines.dispose(); }
});
it("opens with the exact fields, a passkey over the machine's challenge for them, and a terminal of the machine's own name", async () => {
  const s = await setup();
  try {
    await s.remote.refreshProjects(); s.sent.length = 0;
    const terminal = await s.remote.openTerminal("shop", 100, 30);
    expect(terminal).toBeInstanceOf(MachineTerminal); expect(terminal?.id).toBe(ID);
    const asks = s.named("term_open");
    expect(asks).toHaveLength(2);
    expect(asks[0]).toEqual({ t: "term_open", project: "shop", cols: 100, rows: 30 });
    expect(Object.keys(asks[1]!).sort()).toEqual(["cols", "passkey", "project", "rows", "t"]);
    expect(s.passkeys.signed).toHaveLength(1); expect(s.passkeys.signed[0]?.purpose).toBe("term_open");
    // Home is a project of null; the cursor sits at 80 by 24 until the screen has been measured.
    s.sent.length = 0;
    const home = await s.remote.openTerminal(null);
    expect(home).toBeInstanceOf(MachineTerminal);
    expect(s.named("term_open")[0]).toEqual({ t: "term_open", project: null, cols: 80, rows: 24 });
  } finally { s.machines.dispose(); }
});
it("takes only a project the machine listed, and only one opening at a time", async () => {
  const s = await setup();
  try {
    await s.remote.refreshProjects(); s.sent.length = 0;
    for (const project of ["unknown", "/etc", "", "Shop", "shop/../shop"]) expect(await s.remote.openTerminal(project)).toBeNull();
    expect(s.named("term_open")).toEqual([]);
    let release!: () => void;
    const link = s.link(), request = link.request;
    link.request = async (message) => { if (message.t === "term_open" && !message.passkey) await new Promise<void>((resolve) => { release = resolve; }); return request(message); };
    const first = s.remote.openTerminal(null); await settle();
    expect(await s.remote.openTerminal(null)).toBeNull();
    release(); expect(await first).toBeInstanceOf(MachineTerminal);
  } finally { s.machines.dispose(); }
});
it("keeps what the shell printed before the answer arrived, then follows the live output into the same terminal", async () => {
  const s = await setup();
  try {
    s.state.early = [output(ID, "prompt$ ")];
    const terminal = (await s.remote.openTerminal(null))!;
    expect(text(terminal.buffer.bytes())).toBe("prompt$ ");
    const heard: string[] = []; terminal.subscribe((data) => heard.push(data ? text(data) : "closed"));
    s.push(output(ID, "ls\r\n")); s.push(output(ID, "a b\r\n"));
    expect(heard).toEqual(["ls\r\n", "a b\r\n"]); expect(text(terminal.buffer.bytes())).toBe("prompt$ ls\r\na b\r\n");
  } finally { s.machines.dispose(); }
});
it("drops output that is not for one of its terminals or is not well formed", async () => {
  const s = await setup();
  try {
    const terminal = (await s.remote.openTerminal(null))!;
    for (const bad of [output(ID2, "stranger"), output("not-an-id", "x"), output("../../" + ID, "x"), { t: "term_output", terminal: ID, data: [104, 105] },
      { t: "term_output", terminal: ID, data: "@@@@" }, { t: "term_output", terminal: ID, data: toBase64Url(new Uint8Array(TERMINAL_PART + 1)) }, { t: "term_output", terminal: 7, data: "aGk" },
      { t: "term_output", data: "aGk" }, { t: "term_closed", terminal: ID2 }, { t: "term_closed" }]) s.push(bad);
    expect(terminal.buffer.bytes()).toHaveLength(0); expect(terminal.closed).toBe(false);
  } finally { s.machines.dispose(); }
});
it("holds the output of at most four unknown terminals while an opening is awaited, and none after it", async () => {
  const s = await setup();
  try {
    const named = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-${String(n).repeat(4)}-${String(n).repeat(4)}-${String(n).repeat(12)}`;
    const early = (ids: string[]) => ids.map((id) => output(id, `from ${id.slice(0, 1)}`));
    // The machine's answer names the first of five that printed: its text is there.
    const first = [1, 2, 3, 4, 5].map(named);
    s.state.early = early(first); s.state.opened = first[0]!;
    const held = (await s.remote.openTerminal(null))!;
    expect(held.id).toBe(first[0]); expect(text(held.buffer.bytes())).toBe("from 1");
    // Named is the fifth, which was past the four: it opens with nothing, and none of the others is kept anywhere.
    const second = [6, 7, 8, 9, 0].map(named);
    s.state.early = early(second); s.state.opened = second[4]!;
    const past = (await s.remote.openTerminal(null))!;
    expect(past.id).toBe(second[4]); expect(past.buffer.bytes()).toHaveLength(0); expect(past.closed).toBe(false);
    // What was held for the others is gone, so a later stray output for one of them reaches nothing.
    s.push(output(second[0]!, "late")); expect(past.buffer.bytes()).toHaveLength(0); expect(held.closed).toBe(false);
    // Nothing is held when no opening is awaited: output for a terminal nobody opened is dropped, not kept for a later
    // opening that happens to name it.
    const stray = named(3);
    s.push(output(stray, "stray")); expect(text(held.buffer.bytes())).toBe("from 1");
    s.state.early = []; s.state.opened = stray;
    const later = (await s.remote.openTerminal(null))!;
    expect(later.id).toBe(stray); expect(later.buffer.bytes()).toHaveLength(0);
  } finally { s.machines.dispose(); }
});
it("a terminal closed by the machine is ended and erased, and sends nothing after", async () => {
  const s = await setup();
  try {
    const terminal = (await s.remote.openTerminal(null))!; s.push(output(ID, "secret")); s.sent.length = 0;
    s.push({ t: "term_closed", terminal: ID, reason: "idle" });
    expect(terminal.closed).toBe(true); expect(terminal.buffer.bytes()).toHaveLength(0);
    expect(await terminal.input("x")).toBe(false); await terminal.close();
    expect(s.sent).toEqual([]);
    s.push(output(ID, "after")); expect(terminal.buffer.bytes()).toHaveLength(0);
  } finally { s.machines.dispose(); }
});
it("a terminal that closed before its opening was answered is not handed over", async () => {
  const s = await setup();
  try {
    s.state.early = [output(ID, "bye"), { t: "term_closed", terminal: ID, reason: "exit" }];
    expect(await s.remote.openTerminal(null)).toBeNull();
  } finally { s.machines.dispose(); }
});
it("typing, a new size and Close go to the machine as a terminal's own requests, with the terminal's name", async () => {
  const s = await setup();
  try {
    const terminal = (await s.remote.openTerminal(null))!; s.sent.length = 0;
    expect(await terminal.input("pwd\r")).toBe(true); expect(await terminal.resize(90, 20)).toBe(true); await terminal.close();
    expect(s.sent).toEqual([{ t: "term_input", terminal: ID, data: "pwd\r" }, { t: "term_resize", terminal: ID, cols: 90, rows: 20 }, { t: "term_close", terminal: ID }]);
    expect(s.passkeys.signed).toHaveLength(1);
  } finally { s.machines.dispose(); }
});
it("a status that takes Terminal away ends every terminal at once and sends nothing more", async () => {
  const s = await setup();
  try {
    const terminal = (await s.remote.openTerminal(null))!; s.push(output(ID, "private")); s.sent.length = 0;
    s.state.grant = { level: "work", terminal: false, manage: false }; s.pushStatus();
    expect(terminal.closed).toBe(true); expect(terminal.buffer.bytes()).toHaveLength(0);
    expect(await terminal.input("x")).toBe(false); expect(s.named("term_input")).toEqual([]);
    expect(s.remote.may("term_open")).toBe(false);
  } finally { s.machines.dispose(); }
});
it("a lost session, forgetting the machine and closing the tab each end the terminal and erase its text", async () => {
  for (const how of ["lost", "forget", "dispose"] as const) {
    const s = await setup();
    try {
      const terminal = (await s.remote.openTerminal(null))!; s.push(output(ID, "private")); s.sent.length = 0;
      if (how === "lost") s.link().onEnd?.({ why: "lost" }); else if (how === "forget") await s.remote.forget(); else s.machines.dispose();
      expect(terminal.closed, how).toBe(true); expect(terminal.buffer.bytes()).toHaveLength(0);
      expect(s.named("term_input")).toEqual([]);
    } finally { s.machines.dispose(); }
  }
});
