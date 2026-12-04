// Stop and Revoke keep their own fixed 20 seconds (item 278d, CodeRabbit on #351). Part 13 lets an ordinary request wait
// again at each frame from the machine, up to 2 minutes, but these two are safety controls: a person who pressed Stop or
// Revoke needs to hear within 20 seconds that it did not land, whatever else the machine is sending meanwhile. The remote
// states the allowance (`ms`) on each of these requests, and the session honours an `ms` exactly, so the first half of
// this file checks what the remote asks for; what a session does with an allowance is in macSession.test.ts.
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { MacRemote, type MacBackend, type MacView } from "../src/remote";
import { REQUEST_MS } from "../src/session";
import type { MacLink, Message } from "../src/session";
import { memoryVault } from "../src/vault";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const WORK: Grant = { level: "work", terminal: false, manage: false };
const DEVICE = "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D";
const SERVED = ["status", "list", "open", "catchup", "stop", "revoke", "reply"];
const BUDDY = { chat: "buddy", title: "Shop", state: "working", step: null, messages: [], asks: [] };

/// A paired machine that records each request with the allowance the remote gave it, and answers `stop` and `revoke` as the
/// test chooses (a challenge first for revoke, as the real machine does).
async function setup() {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  const sent: { message: Message; ms: number | undefined }[] = [];
  await vault.save({ hostId: "one", deviceId: DEVICE, doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
  const status = (): Message => ({ t: "status", grant: WORK, requests: SERVED, binding: "channel:one", status: { name: "one", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => {
      const link: MacLink = { onEvent: null, onEnd: null, close() {}, request: async (message, ms) => {
        sent.push({ message, ms });
        if (message.t === "status") return status();
        if (message.t === "list") return { t: "chats", chats: [{ chat: "buddy", title: "Shop", state: "working", updatedAt: 1 }] };
        if (message.t === "open" || message.t === "catchup") return { t: "chat", view: BUDDY, cursor: { journal: "j1", seq: 0 } };
        if (message.t === "stop") return { t: "done" };
        if (message.t === "revoke") {
          if (message.passkey) return { t: "done" };
          const { t, ...payload } = message;
          return { t: "challenge", binding: "channel:one", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(3)), expiresAt: clock.now + 60_000, option: await answerOption(JSON.stringify([t, payload])) };
        }
        return null;
      } };
      return { ok: true, link };
    } };
  const remote = new MacRemote(backend);
  await remote.start();
  await settle();
  return { remote, sent, ms: (name: string) => sent.filter((s) => s.message.t === name).map((s) => s.ms) };
}

const paired = (view: MacView) => {
  if (view.phase !== "paired") throw new Error(`not paired: ${view.phase}`);
  return view;
};

describe("what the remote asks for", () => {
  it("gives Stop exactly 20 seconds, and an ordinary request no allowance of its own so it follows the machine's frames", async () => {
    const { remote, ms } = await setup();
    await remote.openChat("buddy");
    await remote.stop();
    expect(ms("stop")).toEqual([REQUEST_MS]);
    expect(ms("open")).toEqual([undefined]);
    expect(ms("list")).toEqual([undefined]);
    expect(paired(remote.view).open!.stopNote).toBe("stopped");
  });

  it("gives Revoke exactly 20 seconds on the request and on the one that carries the passkey", async () => {
    const { remote, ms } = await setup();
    const answer = await remote.revoke(DEVICE);
    expect(answer).toEqual({ t: "done" });
    expect(ms("revoke")).toEqual([REQUEST_MS, REQUEST_MS]);
  });

  it("gives the Revoke inside Forget this Mac the same 20 seconds", async () => {
    const { remote, ms } = await setup();
    expect(await remote.forget()).toBe(true);
    expect(ms("revoke")).toEqual([REQUEST_MS]);
  });
});
