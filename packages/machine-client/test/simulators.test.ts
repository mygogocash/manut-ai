// A machine's phone simulators as every client reads them (item 110, docs/phone-simulators.md): `sim_list`'s answer read as
// `unknown`, `sim_power` and a simulator's view signed for exactly what they name, and nothing asked of a machine that does
// not offer them or of a connection without Work.
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { Machines } from "../src/machines";
import { MachinePreview } from "../src/preview";
import { RETRY_FIRST_MS, type MacBackend } from "../src/remote";
import type { MacLink, Message } from "../src/session";
import { SIM_ID, SIM_LIST_MS, SIM_POWER_MS, SIM_TEXT_PARTS, readSimDevice, readSimListing, simTakesInput, simTextRefusal, simTypable } from "../src/simulators";
import { memoryVault } from "../src/vault";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
/** A view's name as the shell gives it since item 206j: a UUID of version 8 (remote_sim_acts/views.rs `uuid`). */
const SHELL_VIEW = "01234567-89ab-8def-8123-456789abcdef";
const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_Test_API_36";
const LISTING = { ios: "ready", android: "ready", devices: [
  { id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on" },
  { id: PIXEL, name: "Pixel_Test_API_36", platform: "android", system: "Android", state: "off" },
] };

describe("reading a listing", () => {
  it("keeps only devices with a known id, name, system and state", () => {
    expect(readSimListing(LISTING)).toEqual(LISTING);
    expect(readSimDevice({ ...LISTING.devices[0], platform: "android" })).toBeNull();
    expect(readSimDevice({ ...LISTING.devices[0], id: "ios:booted" })).toBeNull();
    expect(readSimDevice({ ...LISTING.devices[0], name: "" })).toBeNull();
    expect(readSimDevice({ ...LISTING.devices[0], name: "a\u0000b" })).toBeNull();
    expect(readSimDevice({ ...LISTING.devices[0], state: "on fire" })).toBeNull();
    expect(readSimDevice({ ...LISTING.devices[0], system: "x".repeat(41) })).toBeNull();
    // a name is counted in characters as the shell counts them, not in UTF-16 units
    expect(readSimDevice({ ...LISTING.devices[0], name: "\u{1D49C}".repeat(100) })?.name).toBe("\u{1D49C}".repeat(100));
    expect(readSimDevice({ ...LISTING.devices[0], name: "\u{1D49C}".repeat(101) })).toBeNull();
    expect(readSimListing({ ios: "ready", android: "unknown", devices: "many" })).toEqual({ ios: "ready", android: "failed", devices: [] });
    expect(readSimListing({ devices: Array.from({ length: 300 }, () => LISTING.devices[0]) }).devices).toHaveLength(200);
  });

  it("names a device only by an id a machine gives, and gives taps only to Android", () => {
    for (const bad of ["ios:all", "android:-no-window", "android:x y", "ios:", ""]) expect(SIM_ID.test(bad), bad).toBe(false);
    expect(simTakesInput(PIXEL)).toBe(true);
    expect(simTakesInput(IPHONE)).toBe(false);
  });

  it("says before sending what an Android device can be given to type", () => {
    expect(simTypable("hello world 100%sure ~")).toBe(true);
    for (const bad of ["", "สวัสดี", "café", "smile \u{1F600}", "tab\t", "a".repeat(4097)]) expect(simTypable(bad), bad).toBe(false);
  });

  it("counts a text's %s as the machine splits it, so more than seven are refused before sending (item 110a)", () => {
    // The machine types a text in parts split before each `s` after a `%`, at most eight parts in one typing (`MAX_PARTS`).
    expect(SIM_TEXT_PARTS).toBe(8);
    for (const fits of ["%s".repeat(7), `a${"%s".repeat(7)}b`, "100%%sure ".repeat(7), "%".repeat(50), "s".repeat(50), "% s".repeat(20)]) {
      expect(simTextRefusal(fits), fits).toBeNull();
      expect(simTypable(fits), fits).toBe(true);
    }
    // Eight `%s` is nine parts, which the machine refuses as too long: said here first, with its own word.
    for (const over of ["%s".repeat(8), `x${"%s".repeat(8)}`, "100%%sure ".repeat(8), "%s%%s%%%s%s%s%s%s%s"]) {
      expect(simTextRefusal(over), over).toBe("too_long");
      expect(simTypable(over), over).toBe(false);
    }
    // Text the keyboard cannot type is said as that first, as the machine checks it first.
    expect(simTextRefusal(`สวัสดี${"%s".repeat(8)}`)).toBe("ascii");
    expect(simTextRefusal("")).toBe("ascii");
  });
});

async function setup(requests = ["list", "status", "view_open", "view_input", "view_close", "sim_list", "sim_power"]) {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys(), sent: Message[] = [], waits: [unknown, number | undefined][] = [];
  const state = { grant: { level: "work", terminal: false, manage: false } as Grant };
  const status = (): Message => ({ t: "status", grant: state.grant, requests, binding: "channel:one",
    status: { name: "one", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  await vault.save({ hostId: "one", deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
  let link!: MacLink;
  const challenge = async (words: unknown) => ({ t: "challenge", binding: "channel:one", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(5)), expiresAt: clock.now + 60_000, option: await answerOption(JSON.stringify(words)) });
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async () => {
    link = { onEvent: null, onEnd: null, close() {}, request: async (m, ms) => {
      sent.push(m); waits.push([m.t, ms]);
      if (m.t === "status") return status();
      if (m.t === "list") return { t: "chats", chats: [] };
      if (m.t === "sim_list") return { t: "simulators", simulators: LISTING };
      if (m.t === "sim_power") return m.passkey ? { t: "done" } : challenge(["sim_power", { simulator: m.simulator, action: m.action }]);
      if (m.t === "view_open") return m.passkey ? { t: "done", view: SHELL_VIEW } : challenge(["view_open", { simulator: m.simulator }]);
      return { t: "done" };
    } };
    return { ok: true, link };
  } };
  const machines = new Machines(backend); await machines.start(); await settle();
  return { machines, remote: machines.entries[0]!.remote, state, sent, waits, passkeys, link: () => link, status, clock };
}

/** Holds each `sim_list` on the link open now until the test answers it; everything else is answered as before. */
function holdListings(s: Awaited<ReturnType<typeof setup>>) {
  const link = s.link(), asked = link.request.bind(link), held: ((m: Message) => void)[] = [];
  link.request = async (m, ms) => {
    if (m.t !== "sim_list") return asked(m, ms);
    s.sent.push(m);
    return new Promise<Message>((resolve) => { held.push(resolve); });
  };
  return { held, answerAll: () => { for (const answer of held.splice(0)) answer({ t: "simulators", simulators: LISTING }); } };
}

describe("on a machine", () => {
  it("lists its simulators at Work, and asks nothing at Answer or of a machine that does not offer them", async () => {
    const s = await setup();
    try {
      expect(await s.remote.listSimulators()).toEqual(LISTING);
      expect(s.waits.find(([t]) => t === "sim_list")?.[1]).toBe(SIM_LIST_MS);
      s.state.grant = { level: "answer", terminal: false, manage: false }; s.link().onEvent?.(s.status()); await settle();
      const count = s.sent.length;
      expect(await s.remote.listSimulators()).toBeNull();
      expect(s.sent).toHaveLength(count);
    } finally { s.machines.dispose(); }
    const old = await setup(["list", "status", "view_open", "view_input", "view_close"]);
    try {
      const count = old.sent.length;
      expect(await old.remote.listSimulators()).toBeNull();
      expect(old.sent).toHaveLength(count);
    } finally { old.machines.dispose(); }
  });

  it("shares the listing on its way with whatever asks for one meanwhile, and asks anew once it is answered (item 110a)", async () => {
    const s = await setup();
    try {
      const listings = holdListings(s), asked = () => s.sent.filter((m) => m.t === "sim_list").length;
      // The card's tick, the card opened again and a second card, while a slow listing is on its way: the machine is asked
      // once, so they take one of its places beside the line, not three.
      const reads = [s.remote.listSimulators(), s.remote.listSimulators(), s.remote.listSimulators()];
      await settle();
      expect(asked()).toBe(1);
      listings.answerAll();
      expect(await Promise.all(reads)).toEqual([LISTING, LISTING, LISTING]);
      const later = s.remote.listSimulators();
      await settle();
      expect(asked()).toBe(2);
      listings.answerAll();
      expect(await later).toEqual(LISTING);
    } finally { s.machines.dispose(); }
  });

  it("asks again after a Start or Shut down rather than give the listing asked before it was answered (item 110a)", async () => {
    for (const action of ["boot", "shutdown"] as const) {
      const s = await setup();
      try {
        const listings = holdListings(s), asked = () => s.sent.filter((m) => m.t === "sim_list").length;
        const before = s.remote.listSimulators();
        await settle();
        expect(await s.remote.powerSimulator(PIXEL, action)).toMatchObject({ t: "done" });
        // The card's read after the act: the listing on its way may have looked before the act, so it is not shared.
        const after = s.remote.listSimulators();
        await settle();
        expect(asked(), action).toBe(2);
        // Reads after that share the new one.
        const again = s.remote.listSimulators();
        await settle();
        expect(asked(), action).toBe(2);
        listings.answerAll();
        expect(await Promise.all([before, after, again])).toEqual([LISTING, LISTING, LISTING]);
      } finally { s.machines.dispose(); }
    }
  });

  it("asks again on a new session rather than share a listing asked on one that has ended (item 110a)", async () => {
    const s = await setup();
    try {
      const listings = holdListings(s), asked = () => s.sent.filter((m) => m.t === "sim_list").length;
      const lost = s.remote.listSimulators();
      await settle();
      s.link().onEnd?.({ why: "lost" });
      s.clock.advance(RETRY_FIRST_MS); await settle();
      expect(s.remote.view).toMatchObject({ phase: "paired", link: "live" });
      // The new session answers at once; the listing held on the old one is not waited for.
      const fresh = s.remote.listSimulators();
      await settle();
      expect(asked()).toBe(2);
      expect(await fresh).toEqual(LISTING);
      listings.answerAll();
      expect(await lost).toBeNull();
    } finally { s.machines.dispose(); }
  });

  it("starts or shuts down a simulator signed for exactly that device and that act, and never names an erase", async () => {
    const s = await setup();
    try {
      expect(await s.remote.powerSimulator(PIXEL, "boot")).toMatchObject({ t: "done" });
      const sent = s.sent.filter((m) => m.t === "sim_power");
      expect(sent[0]).toEqual({ t: "sim_power", simulator: PIXEL, action: "boot" });
      expect(sent[1]).toMatchObject({ t: "sim_power", simulator: PIXEL, action: "boot", passkey: expect.any(Object) });
      expect(s.passkeys.signed).toHaveLength(1);
      // both legs wait as long as a cold boot may take: within the session's grace the first is the one that acts
      expect(s.waits.filter(([t]) => t === "sim_power").map(([, ms]) => ms)).toEqual([SIM_POWER_MS, SIM_POWER_MS]);
      const count = s.sent.length;
      expect(await s.remote.powerSimulator(PIXEL, "erase" as never)).toBeNull();
      expect(await s.remote.powerSimulator("ios:booted", "boot")).toBeNull();
      expect(s.sent).toHaveLength(count);
    } finally { s.machines.dispose(); }
  });

  it("says a simulator the machine calls busy is in use there, never answers waiting (item 110a)", async () => {
    const s = await setup();
    try {
      const link = s.link(), asked = link.request.bind(link);
      link.request = async (m, ms) => (m.t === "sim_power" && m.passkey ? { t: "refused", request: "sim_power", reason: "busy" } : asked(m, ms));
      expect(await s.remote.powerSimulator(PIXEL, "shutdown")).toMatchObject({ t: "refused", reason: "busy" });
      const view = s.remote.view;
      expect(view.phase === "paired" ? view.operation.note : null).toBe("in_use");
    } finally { s.machines.dispose(); }
  });

  it("says why the machine opened no screen: this connection has it open already, or the machine's one preview window is open (item 110b)", async () => {
    const s = await setup();
    try {
      const link = s.link(), asked = link.request.bind(link);
      let reason = "busy";
      // Within Work's session grace the first leg is the one that acts, so its refusal is the answer.
      link.request = async (m, ms) => (m.t === "view_open" ? { t: "refused", request: "view_open", reason } : asked(m, ms));
      const note = () => (s.remote.view.phase === "paired" ? s.remote.view.operation.note : null);
      expect(await s.remote.openSimulator(IPHONE)).toBeNull();
      expect(note()).toBe("already_open");
      reason = "one_preview";
      expect(await s.remote.openPreview(5173)).toBeNull();
      expect(note()).toBe("one_preview");
    } finally { s.machines.dispose(); }
  });

  it("opens a simulator's screen as a view signed for that simulator", async () => {
    const s = await setup();
    try {
      const p = await s.remote.openSimulator(IPHONE);
      expect(p).toBeInstanceOf(MachinePreview);
      expect(s.sent.filter((m) => m.t === "view_open")[0]).toEqual({ t: "view_open", simulator: IPHONE });
      expect(s.waits.filter(([t]) => t === "view_open").map(([, ms]) => ms)).toEqual([SIM_LIST_MS, SIM_LIST_MS]);
      await p!.close();
      const count = s.sent.length;
      expect(await s.remote.openSimulator("android:-wipe-data")).toBeNull();
      expect(s.sent).toHaveLength(count);
    } finally { s.machines.dispose(); }
  });
});
