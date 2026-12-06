// The real client and emulator parser, with a stand-in channel and passkey. Rendering alone needs a real browser.
import { StrictMode, useEffect, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { MacRemote, PasskeyCancelled, type MacBackend, type MacLink, type MachineTerminal, type Message } from "@manut/machine-client";
import { MachineTerminalPanel } from "../src/app/mac/Terminal";
import { OperationNote } from "../src/app/mac/MachineWork";
import { MacTab } from "../src/app/mac/MacTab";
import { en } from "../src/app/strings";
import { indexedDbVault } from "../src/app/mac/vault";
import { recordingIndexedDb } from "./recordingVault";
import { ManualClock, StandInPasskeys, settle } from "./macKit";

const emulator = vi.hoisted(() => ({ terms: [] as Terminal[], clipboard: vi.fn(() => true), fits: vi.fn() }));
vi.mock("@xterm/xterm", async (original) => {
  const actual = await original<typeof import("@xterm/xterm")>();
  return { Terminal: class extends actual.Terminal {
    constructor(options: ConstructorParameters<typeof actual.Terminal>[0]) {
      super(options);
      // A clipboard addon loaded earlier must not receive any OSC 52, including replayed output.
      this.parser.registerOscHandler(52, emulator.clipboard);
      emulator.terms.push(this);
    }
    override open(node: HTMLElement) { node.append(document.createElement("div")); }
  } };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { activate() {} dispose() {} fit() { emulator.fits(); } } }));

const m = en.mac, ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
const WORK: Grant = { level: "work", terminal: true, manage: false };
const WRITE = "\x1b]52;c;SGVsbG8=\x07", READ = "\x1b]52;c;?\x1b\\";
const bytes = (text: string) => new TextEncoder().encode(text);
const text = (term: Terminal) => Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)?.translateToString(true)).join("\n");
const parsed = (term: Terminal) => new Promise<void>((resolve) => term.write("", resolve));
beforeEach(() => {
  emulator.terms.length = 0; emulator.clipboard.mockClear(); emulator.fits.mockClear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => vi.unstubAllGlobals());

async function stage(grant: Grant = WORK, integrated = false) {
  const clock = new ManualClock(), passkeys = new StandInPasskeys(), storage = recordingIndexedDb(), vault = indexedDbVault(storage.factory);
  await vault.save({ hostId: "H".repeat(43), deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", k: await importSharedSecret(new Uint8Array(32)), doorToken: new Uint8Array(32), credentialId: passkeys.credentialId, rpId: "phone.manut.test", pairedAt: clock.now });
  storage.writes.length = 0;
  const state = { grant, initial: "earlier output\r\n$ ", fail: false, inputRefused: false, throwOpen: false };
  const sent: Message[] = [];
  let link!: MacLink;
  const status = () => ({ t: "status", grant: state.grant, binding: "binding", requests: ["status", "list", "projects", "term_open", "term_input", "term_resize", "term_close"], status: { name: "Mini", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  const backend: MacBackend = { vault, passkeys, timers: clock, now: () => clock.now, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async () => {
    link = { onEvent: null, onEnd: null, close() {}, request: async (request) => {
      sent.push(request);
      if (request.t === "status") return status();
      if (request.t === "list") return { t: "chats", chats: [] };
      if (request.t === "projects") return { t: "projects", projects: [{ id: "shop", name: "Workspace", identity: null }] };
      if (request.t === "term_input" && state.inputRefused) return { t: "refused", reason: "no_terminal" };
      if (request.t === "term_open") {
        if (state.throwOpen) throw new Error("stand-in transport failed");
        if (state.fail) return { t: "refused", reason: "level" };
        if (!request.passkey) return { t: "challenge", binding: "binding", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(3)), expiresAt: clock.now + 60_000,
          option: await answerOption(JSON.stringify(["term_open", { project: request.project, cols: request.cols, rows: request.rows }])) };
        link.onEvent?.({ t: "term_output", terminal: ID, data: toBase64Url(bytes(state.initial)) });
        return { t: "done", terminal: ID };
      }
      return { t: "done" };
    } };
    return { ok: true, link };
  } };
  const remote = new MacRemote(backend);
  await remote.start(); await settle(); await remote.refreshProjects();
  let terminal: MachineTerminal | null = null;
  const original = remote.openTerminal.bind(remote);
  vi.spyOn(remote, "openTerminal").mockImplementation(async (...args) => { terminal = await original(...args); return terminal; });
  function View() {
    const [, redraw] = useState(0);
    useEffect(() => remote.subscribe(() => redraw((n) => n + 1)), []);
    return <><MachineTerminalPanel remote={remote} name="Mini" m={m} />{remote.view.phase === "paired" && <OperationNote m={m} operation={remote.view.operation} />}</>;
  }
  const view = render(<StrictMode>{integrated ? <MacTab s={en} backend={backend} /> : <View />}</StrictMode>);
  const open = async () => { fireEvent.click(screen.getByRole("button", { name: m.terminalOpen })); await waitFor(() => expect(emulator.terms).toHaveLength(1)); await parsed(emulator.terms[0]!); };
  return { ...view, remote, passkeys, sent, state, storage, open, terminal: () => terminal!, term: () => emulator.terms[0]!, push: (message: Message) => act(() => link.onEvent?.(message)), status, backend };
}

it.each<Grant>([{ ...WORK, terminal: false }, { ...WORK, level: "watch" }, { ...WORK, level: "answer" }])("offers no terminal without both Work and Terminal: %j", async (grant) => {
  const s = await stage(grant);
  expect(screen.queryByRole("button", { name: m.terminalOpen })).toBeNull();
  expect(await s.remote.openTerminal(null)).toBeNull();
  expect(s.sent.some((r) => r.t === "term_open")).toBe(false);
  expect(s.passkeys.signed).toEqual([]); s.remote.dispose();
});
it("the machines page actually mounts the terminal card for the selected machine", async () => {
  const s = await stage(WORK, true);
  expect(await screen.findByRole("region", { name: m.terminalTitle("Mini") })).toBeTruthy();
  s.unmount(); s.remote.dispose();
});
it("offers only home and listed projects, and asks a fresh passkey for each opening", async () => {
  const s = await stage();
  expect([...screen.getByLabelText(m.terminalFolder).querySelectorAll("option")].map((o) => o.textContent)).toEqual([m.terminalHome, "Workspace"]);
  fireEvent.change(screen.getByLabelText(m.terminalFolder), { target: { value: "shop" } });
  await s.open();
  expect(s.sent.filter((r) => r.t === "term_open")[0]).toEqual({ t: "term_open", project: "shop", cols: 80, rows: 24 });
  expect(s.passkeys.signed.map((p) => p.purpose)).toEqual(["term_open"]);
  expect(text(s.term())).toContain("earlier output");
  expect(s.terminal().closed).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: m.terminalClose }));
  expect(s.terminal().buffer.bytes()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: m.terminalOpen }));
  await waitFor(() => expect(s.passkeys.signed).toHaveLength(2));
  expect(s.passkeys.signed.map((p) => p.purpose)).toEqual(["term_open", "term_open"]);
  s.unmount(); s.remote.dispose();
});
it("no answered passkey means no terminal: Confirm retries only from the person's tap", async () => {
  const s = await stage(); s.passkeys.refuse.push(new PasskeyCancelled());
  fireEvent.click(screen.getByRole("button", { name: m.terminalOpen }));
  const confirm = await screen.findByRole("button", { name: m.confirm });
  expect(s.sent.filter((r) => r.t === "term_open")).toHaveLength(1);
  expect(emulator.terms).toEqual([]); expect(screen.queryByRole("button", { name: m.terminalClose })).toBeNull();
  expect(confirm.style.minHeight).toBe("44px");
  fireEvent.click(confirm);
  await screen.findByRole("button", { name: m.terminalClose });
  expect(s.sent.filter((r) => r.t === "term_open" && r.passkey)).toHaveLength(1);
  s.unmount(); s.remote.dispose();
});
it("refuses OSC 52 before replay and live output are parsed, and never activates printed links", async () => {
  const s = await stage(); s.state.initial = `a${WRITE}${READ}b\r\n`;
  await s.open();
  act(() => s.terminal().receive(bytes(`${WRITE}${READ}\x1b]8;;https://example.test/\x07link\x1b]8;;\x07`)));
  await parsed(s.term());
  expect(emulator.clipboard).not.toHaveBeenCalled();
  expect(text(s.term())).toContain("ab"); expect(text(s.term())).toContain("link");
  const opened = vi.spyOn(window, "open");
  s.term().options.linkHandler!.activate({} as MouseEvent, "https://example.test/", { start: { x: 1, y: 1 }, end: { x: 4, y: 1 } });
  expect(opened).not.toHaveBeenCalled(); s.unmount(); s.remote.dispose();
});
it("caps a paste at the desktop's 64 KiB backlog, slices in order and never splits a character", async () => {
  const s = await stage(); await s.open();
  const paste = "a".repeat(4095) + "\u{1F600}" + "b".repeat(60_000);
  act(() => s.term().input(paste, true));
  await waitFor(() => expect(s.sent.filter((r) => r.t === "term_input").map((r) => r.data).join("")).toBe(paste));
  const sent = s.sent.filter((r) => r.t === "term_input");
  expect(sent.every((r) => String(r.data).length <= 4096 && !String(r.data).endsWith("\ud83d"))).toBe(true);
  act(() => s.term().input("z".repeat(65537), true)); await settle();
  expect(s.sent.filter((r) => r.t === "term_input")).toHaveLength(sent.length);
  s.unmount(); s.remote.dispose();
});
it.each(["machine", "permission", "session", "unmount"])("erases the emulator and memory scrollback on %s, without persisting terminal content", async (why) => {
  const s = await stage(); await s.open();
  const terminal = s.terminal(), dispose = vi.spyOn(s.term(), "dispose");
  const screenNode = screen.getByTestId("machine-terminal-screen");
  if (why === "machine") s.push({ t: "term_closed", terminal: ID, reason: "idle" });
  else if (why === "permission") { s.state.grant = { ...WORK, terminal: false }; s.push(s.status()); }
  else if (why === "session") act(() => s.remote.setOnline(false));
  else s.unmount();
  expect(terminal.closed).toBe(true); expect(terminal.buffer.bytes()).toHaveLength(0);
  expect(dispose).toHaveBeenCalledOnce(); expect(screenNode.childNodes).toHaveLength(0);
  expect(text(s.term())).not.toContain("earlier output");
  expect(s.storage.writes).toEqual([]); expect(localStorage.length + sessionStorage.length).toBe(0);
  if (why === "machine") expect(screen.getByText(m.terminalClosed).getAttribute("role")).toBe("status");
  s.unmount(); s.remote.dispose();
});
it("closes an opening that finishes after its card went away", async () => {
  const s = await stage();
  const sign = s.passkeys.get.bind(s.passkeys);
  let release!: () => void;
  s.passkeys.get = async (request) => { await new Promise<void>((resolve) => { release = resolve; }); return sign(request); };
  fireEvent.click(screen.getByRole("button", { name: m.terminalOpen }));
  await waitFor(() => expect(release).toBeTypeOf("function"));
  s.unmount(); release();
  await waitFor(() => expect(s.terminal()?.closed).toBe(true));
  expect(s.sent.filter((r) => r.t === "term_close")).toHaveLength(1); s.remote.dispose();
});
it("ends and explains an input failure, with no later queued typing sent", async () => {
  const s = await stage(); await s.open(); s.state.inputRefused = true;
  act(() => { s.term().input("a".repeat(10_000), true); s.term().input("later", true); });
  await screen.findByText(m.terminalInputFailed);
  expect(s.terminal().closed).toBe(true);
  expect(s.sent.filter((r) => r.t === "term_input")).toHaveLength(1);
  expect(s.terminal().buffer.bytes()).toHaveLength(0);
  s.unmount(); s.remote.dispose();
});
it("shows an opening failure and gives every terminal button a 44px target", async () => {
  const s = await stage(); s.state.fail = true;
  expect(screen.getByRole("button", { name: m.terminalOpen }).style.minHeight).toBe("44px");
  fireEvent.click(screen.getByRole("button", { name: m.terminalOpen }));
  await screen.findByText(m.terminalFailed);
  s.state.fail = false; await s.open();
  expect(screen.getByRole("button", { name: m.terminalClose }).style.minHeight).toBe("44px");
  s.unmount(); s.remote.dispose();
});
it("releases a failed opening so a transport exception can be retried", async () => {
  const s = await stage(); s.state.throwOpen = true;
  fireEvent.click(screen.getByRole("button", { name: m.terminalOpen }));
  await screen.findByText(m.terminalFailed);
  expect((screen.getByRole("button", { name: m.terminalOpen }) as HTMLButtonElement).disabled).toBe(false);
  s.state.throwOpen = false; await s.open();
  s.unmount(); s.remote.dispose();
});
