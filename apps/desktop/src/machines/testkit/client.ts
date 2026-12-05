// These stand-ins drive the desktop backend and the shared client without a socket or a macOS sheet.
import { Machines, type ChatView, type MacLink, type Message } from "@manut/machine-client";
import { answerOption, toBase64Url, type Level } from "@manut/remote-channel";
import { ManualClock, settle } from "../../remote/testkit/clock";
import { desktopBackend } from "../client";
import { memoryMachineKeyring } from "../keys";

export { settle };
export const HOST = "H".repeat(43);
export const DEVICE = "12345678-1234-1234-1234-123456789ABC";
export const OTHER = "87654321-4321-4321-4321-CBA987654321";
export const ORIGIN = "https://dev.manut.xyz";
const CHAT: ChatView = {
  chat: "agent:one", title: "Check the shop", state: "needs_you", step: null,
  messages: [{ id: "m1", role: "assistant", text: "https://example.test stays text", ts: 1 }],
  asks: [
    { kind: "approval", id: "a1", revision: 1, open: true, ts: 1, title: "Run checks", command: "pnpm test", offers: ["once", "deny"] },
    { kind: "question", id: "q1", revision: 1, open: true, ts: 1, question: "Which day?", choices: ["Friday"] },
  ],
};

export async function clientFixture(level: Level = "work") {
  const clock = new ManualClock();
  let person = true;
  const keyring = memoryMachineKeyring({ person: () => person });
  await keyring.setPairing(true);
  const made = await keyring.makePasskey({ rpId: "dev.manut.xyz", origin: ORIGIN, challenge: toBase64Url(new Uint8Array(32)), reason: "test pairing" });
  await keyring.add({ host: HOST, device: DEVICE, token: toBase64Url(new Uint8Array(32).fill(84)), k: "07".repeat(32), credential: made.credentialId, rpId: "dev.manut.xyz", pairedAt: clock.now });
  // `role` is what the machine says it is kept for (item 278f); left out, a machine from before roles. `refuseWith` makes a start refuse with that reason.
  const state = { level, name: "Shop Mac", working: 0, ready: true, disk: "ok", refuse: false, challenge: true, role: undefined as unknown, refuseWith: null as string | null };
  const sent: Message[] = [];
  const link: MacLink = {
    onEnd: null, onEvent: null,
    close: () => {},
    request: async (message) => {
      sent.push(message);
      switch (message.t) {
        case "status": return { t: "status", grant: { level: state.level, terminal: false, manage: false }, requests: ["status", "list", "open", "catchup", "picture", "allow", "reply", "stop", "projects", "start", "send", "revoke"], binding: "test-channel", status: { name: state.name, atOnce: 2, working: state.working, waiting: 0, disk: { level: state.disk, free: 100 }, agents: [{ id: "claude", name: "Claude Code", ready: state.ready }], ...(state.role === undefined ? {} : { role: state.role }) } };
        case "list": return { t: "chats", chats: [{ chat: CHAT.chat, title: CHAT.title, state: CHAT.state, updatedAt: 1 }] };
        case "open": case "catchup": return { t: "chat", view: CHAT, cursor: { journal: "j1", seq: 0 } };
        case "projects": return { t: "projects", projects: [{ id: "shop", name: "Shop", identity: { remote: "github.com/test/shop", first: "first" } }] };
        case "allow": case "reply": {
          if (message.passkey || message.no || (message.t === "allow" && message.answer)) return { t: "done" };
          return { t: "challenge", chat: message.chat, ask: message.ask, revision: 1, option: message.t === "allow" ? "once" : await answerOption(message.answer as string), nonce: toBase64Url(new Uint8Array(32).fill(1)), expiresAt: clock.now + 60_000 };
        }
        case "stop": return { t: "done" };
        case "start": case "send": case "revoke": {
          if (state.refuseWith && message.t === "start") return { t: "refused", reason: state.refuseWith };
          if (state.refuse) return null;
          if (state.challenge && !message.passkey && !(message.t === "revoke" && message.device === DEVICE)) {
            const { t, ...payload } = message;
            return { t: "challenge", binding: "test-channel", revision: 1, option: await answerOption(JSON.stringify([t, payload])), nonce: toBase64Url(new Uint8Array(32).fill(2)), expiresAt: clock.now + 60_000 };
          }
          return { t: "done", ...(message.t === "start" ? { chat: CHAT.chat } : {}) };
        }
        default: return null;
      }
    },
  };
  const backend = { ...desktopBackend({ origin: ORIGIN, keyring, inShell: true, relay: async () => "on", timers: clock, now: () => clock.now, connect: () => { throw new Error("no network in this fixture"); } }), connect: async () => ({ ok: true as const, link }) };
  const machines = new Machines(backend);
  await machines.start();
  await settle();
  const remote = machines.entries[0]!.remote;
  await remote.openChat(CHAT.chat);
  return { machines, remote, keyring, backend, clock, state, sent, link, person: (value: boolean) => { person = value; } };
}
