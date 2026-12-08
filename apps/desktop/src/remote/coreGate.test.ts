// The gate in the Rust core (item 206): serve.ts asks it beside its own checks, so a request goes on only when both say
// yes and the stricter passkey of the two is asked. The core's own rules are tested in remote_gate.rs; here a stand-in
// core that a test steers shows that the page obeys it, keeps every check of its own, and tells it of each act and each
// channel's end. `shellGate` is tested over a fake `invoke`.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DecisionChallenges, RemoteChannelError, decisionChallenge, fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { describe, expect, it, vi } from "vitest";
import { type Challenges, type CoreForm, type CoreGate, shellChallenges, shellGate, stricter } from "./coreGate";
import type { Passkey } from "./levels";
import { macHarness, pairPhone, RP, turnOn, waitFor } from "./testkit/harness";
import type { TestPhone } from "./testkit/phone";
import type { MachineWork } from "./work";

const IDLE = 15 * 60_000;

/** A core a test steers: what it refuses, the passkey it asks, and a clock of its own for the grace, apart from the
 *  page's. Every call is noted. */
interface StandInCore extends CoreGate {
  now: number;
  readonly refuse: Map<string, string>;
  readonly passkey: Map<string, Passkey>;
  readonly forms: [string, CoreForm][];
  readonly calls: string[];
  /** The shell's count of grant changes; a test raises it to say a grant changed. */
  epoch: number;
  /** Runs while the shell is answering an admission, as a channel that closes in the wait would. */
  duringAdmit: (() => void) | null;
}

function standInCore(): StandInCore {
  const calls: string[] = [];
  const graces = new Map<string, number>();
  const refuse = new Map<string, string>();
  const passkey = new Map<string, Passkey>();
  const forms: [string, CoreForm][] = [];
  const core: StandInCore = {
    now: 0,
    refuse,
    passkey,
    forms,
    calls,
    epoch: 0,
    duringAdmit: null,
    async admit(_device: string, name: string, form: CoreForm) {
      forms.push([name, form]);
      const read = core.epoch;
      core.duringAdmit?.();
      await Promise.resolve();
      const refused = refuse.get(name);
      return refused ? { refused } : { passkey: passkey.get(name) ?? "none", epoch: read };
    },
    async grace(device: string, session: string) {
      const last = graces.get(`${device} ${session}`);
      return last !== undefined && core.now >= last && core.now - last < IDLE;
    },
    async renew(device: string, session: string, epoch: number) {
      if (epoch !== core.epoch) return false;
      calls.push(`renew ${session}`);
      graces.set(`${device} ${session}`, core.now);
      return true;
    },
    end(device: string, session: string) {
      calls.push(`end ${session}`);
      graces.delete(`${device} ${session}`);
    },
    reset() {
      calls.push("reset");
      graces.clear();
    },
  };
  return core;
}

async function proof(phone: TestPhone, challenge: Record<string, unknown>) {
  const signed = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: phone.deviceId!, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
  const got = await phone.authenticator.get(RP, signed);
  return { challengeId: challenge.nonce, credentialId: toBase64Url(got.credentialId), clientDataJSON: toBase64Url(got.clientDataJSON), authenticatorData: toBase64Url(got.authenticatorData), signature: toBase64Url(got.signature) };
}

function workDeps() {
  const start = vi.fn<MachineWork["start"]>(async () => ({ ok: true, chat: "agent:s1" }));
  const work: MachineWork = { start, status: async () => ({ name: "Mini", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] }), projects: async () => [], send: async () => null, picture: async () => null };
  return { start, work };
}

const START = { t: "start", project: "p1", agent: "claude", title: "Receipt", message: "hello" };

/** A Mac with a stand-in core and one phone at Work, connected. */
async function workPhone() {
  const core = standInCore();
  const { start, work } = workDeps();
  const h = macHarness({ work, core });
  await turnOn(h);
  const phone = (await pairPhone(h)).phone;
  await h.remote.setLevel(phone.deviceId!, "work");
  const session = await phone.connect();
  return { core, start, h, phone, session };
}

describe("the gate in the core (item 206)", () => {
  it("refuses whatever the core refuses, with its word, before any challenge or act, though the page would allow it", async () => {
    const { core, start, h, session } = await workPhone();
    core.refuse.set("start", "level");
    core.refuse.set("status", "unknown_device");
    expect(await session.request(START)).toMatchObject({ t: "refused", reason: "level" });
    expect(await session.request({ t: "status" })).toMatchObject({ t: "refused", reason: "unknown_device" });
    expect(start).not.toHaveBeenCalled();
    expect(h.remote.challenges.size).toBe(0);
    h.remote.turnOff();
  });

  it("keeps every check of the page's own: a request the core admits is still refused for a level the page's record lacks", async () => {
    const core = standInCore();
    const h = macHarness({ core });
    await turnOn(h);
    const phone = (await pairPhone(h)).phone;
    await h.remote.setLevel(phone.deviceId!, "watch");
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    core.passkey.set("allow", "each");
    expect(await session.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "refused", reason: "level" });
    expect(await session.request({ t: "always", chat: "buddy", ask: "req-1" })).toMatchObject({ t: "refused", reason: "stays_on_mac" });
    expect(h.remote.challenges.size).toBe(0);
    h.remote.turnOff();
  });

  it("challenges a request inside the page's 15 minutes once the core's own clock says they are over", async () => {
    const { core, start, h, phone, session } = await workPhone();
    core.passkey.set("start", "session");
    const challenge = await session.request(START);
    expect(challenge.t).toBe("challenge");
    expect(await session.request({ ...START, passkey: await proof(phone, challenge) })).toMatchObject({ t: "done" });
    // Inside both graces: done with no passkey.
    expect(await session.request(START)).toMatchObject({ t: "done" });
    expect(start).toHaveBeenCalledTimes(2);
    // The page's clock has not moved, but the core's says the 15 minutes are over.
    core.now += IDLE;
    expect(await session.request(START)).toMatchObject({ t: "challenge" });
    expect(start).toHaveBeenCalledTimes(2);
    h.remote.turnOff();
  });

  it("asks the stricter passkey of the two: a start the core says needs one each time is challenged inside the page's grace", async () => {
    const { core, start, h, phone, session } = await workPhone();
    core.passkey.set("start", "each");
    const challenge = await session.request(START);
    expect(await session.request({ ...START, passkey: await proof(phone, challenge) })).toMatchObject({ t: "done" });
    expect(await session.request(START)).toMatchObject({ t: "challenge" });
    // And a status the page needs no passkey for is challenged when the core asks one.
    core.passkey.set("status", "each");
    expect(await session.request({ t: "status" })).toMatchObject({ t: "challenge" });
    expect(start).toHaveBeenCalledTimes(1);
    h.remote.turnOff();
  });

  it("tells the core of each act that renews the grace and of each channel's end, and lets go of its graces as the server begins", async () => {
    const { core, h, phone, session } = await workPhone();
    expect(core.calls).toEqual(["reset"]);
    core.passkey.set("start", "session");
    const challenge = await session.request(START);
    await session.request({ ...START, passkey: await proof(phone, challenge) });
    expect(core.calls.filter((c) => c.startsWith("renew"))).toHaveLength(1);
    session.close();
    await waitFor(() => core.calls.some((c) => c.startsWith("end")));
    const renewed = core.calls.find((c) => c.startsWith("renew"))!.slice("renew ".length);
    expect(core.calls).toContain(`end ${renewed}`);
    h.remote.turnOff();
  });

  it("renews no grace, in the shell or the page, for an act that began before a grant changed, though it reports the act done", async () => {
    const core = standInCore();
    const { start, work } = workDeps();
    start.mockImplementation(async () => { core.epoch += 1; return { ok: true, chat: "agent:s1" }; });
    const h = macHarness({ work, core });
    await turnOn(h);
    const phone = (await pairPhone(h)).phone;
    await h.remote.setLevel(phone.deviceId!, "work");
    const session = await phone.connect();
    core.passkey.set("start", "session");
    const challenge = await session.request(START);
    expect(await session.request({ ...START, passkey: await proof(phone, challenge) })).toMatchObject({ t: "done" });
    expect(core.calls.filter((c) => c.startsWith("renew"))).toHaveLength(0);
    // Neither grace holds, so the next Work request asks for the passkey again.
    expect(await session.request(START)).toMatchObject({ t: "challenge" });
    expect(start).toHaveBeenCalledTimes(1);
    h.remote.turnOff();
  });

  it("starts nothing for a request whose channel closed while the shell was answering", async () => {
    const { core, start, h, session } = await workPhone();
    // The close lands inside the admission wait; the channel's end is noted by the shell as it is made.
    core.duringAdmit = () => { core.duringAdmit = null; session.close(); };
    void session.request(START).catch(() => null);
    await waitFor(() => core.calls.some((c) => c.startsWith("end")));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(start).not.toHaveBeenCalled();
    h.remote.turnOff();
  });

  it("names the form the page read: a No to an ask, and a revoke of the asking phone itself", async () => {
    const core = standInCore();
    const h = macHarness({ core });
    await turnOn(h);
    const phone = (await pairPhone(h)).phone;
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    await session.request({ t: "reply", chat: "buddy", ask: "req-1", revision: 1, no: true });
    await session.request({ t: "reply", chat: "buddy", ask: "req-1", revision: 1, no: true, answer: "yes" });
    // Removing itself closes its own channel before any answer can come back.
    await session.request({ t: "revoke", device: phone.deviceId }).catch(() => null);
    expect(core.forms.filter(([name]) => name === "reply" || name === "revoke")).toEqual([["reply", "no"], ["reply", "full"], ["revoke", "own"]]);
    h.remote.turnOff();
  });
});

describe("shellGate", () => {
  it("passes the shell's passkey and its refusal words on, and refuses as not_taken whatever else it says or when it fails", async () => {
    const said: [string, Record<string, unknown> | undefined][] = [];
    let answer: () => Promise<unknown> = async () => "session";
    const gate = shellGate(async <T,>(cmd: string, args?: Record<string, unknown>) => { said.push([cmd, args]); return (cmd === "remote_gate_epoch" ? 7 : await answer()) as T; });
    expect(await gate.admit("D", "start", "full")).toEqual({ passkey: "session", epoch: 7 });
    expect(said[1]).toEqual(["remote_gate_admit", { device: "D", name: "start", form: "full" }]);
    answer = async () => { throw "level"; };
    expect(await gate.admit("D", "start", "full")).toEqual({ refused: "level" });
    answer = async () => { throw "keychain /Users/someone/secret"; };
    expect(await gate.admit("D", "start", "full")).toEqual({ refused: "not_taken" });
    answer = async () => "always";
    expect(await gate.admit("D", "start", "full")).toEqual({ refused: "not_taken" });
  });

  it("reads a grace it cannot ask for as over, and never throws for a renewal, an end or a reset", async () => {
    const gate = shellGate(async () => { throw new Error("gone"); });
    expect(await gate.grace("D", "1")).toBe(false);
    await expect(gate.renew("D", "1", 0)).resolves.toBe(false);
    expect(() => { gate.end("D", "1"); gate.reset(); }).not.toThrow();
    const yes = shellGate(async <T,>() => true as T);
    expect(await yes.grace("D", "1")).toBe(true);
    const odd = shellGate(async <T,>() => "yes" as T);
    expect(await odd.grace("D", "1")).toBe(false);
  });

  it("hands back a send_file's file as the shell checked and masked it, and refuses with its two words or as not_taken (item 343b)", async () => {
    const said: [string, Record<string, unknown> | undefined][] = [];
    let answer: () => Promise<unknown> = async () => ({ name: "notes.txt", text: "key ••••" });
    const gate = shellGate(async <T,>(cmd: string, args?: Record<string, unknown>) => { said.push([cmd, args]); return (await answer()) as T; });
    expect(await gate.file!("notes.txt", "key ghp_x")).toEqual({ name: "notes.txt", text: "key ••••" });
    expect(said).toEqual([["remote_gate_file", { name: "notes.txt", text: "key ghp_x" }]]);
    for (const word of ["file_too_long", "bad_file"]) {
      answer = async () => { throw word; };
      expect(await gate.file!("n", "t")).toEqual({ refused: word });
    }
    answer = async () => { throw "level"; };
    expect(await gate.file!("n", "t")).toEqual({ refused: "not_taken" });
    answer = async () => ({ name: "n" });
    expect(await gate.file!("n", "t")).toEqual({ refused: "not_taken" });
    answer = async () => null;
    expect(await gate.file!("n", "t")).toEqual({ refused: "not_taken" });
  });

  it("offers the shell's passkey check, bound to the origin the shell kept and never one the page names (items 206b, 206d)", async () => {
    const said: string[] = [];
    const gate = shellGate(async <T,>(cmd: string) => { said.push(cmd); return undefined as T; });
    gate.challenges!();
    await Promise.resolve();
    expect(said).toEqual(["remote_passkey_begin"]);
  });

  it("pairs a phone in the shell only where it has a channel for the shell's events (item 206h)", async () => {
    const said: string[] = [];
    const invoke = async <T,>(cmd: string) => { said.push(cmd); throw "busy" as unknown as T; };
    expect(shellGate(invoke).pairing).toBeUndefined();
    const gate = shellGate(invoke, () => ({}));
    const { RemoteVault, memoryKeyring } = await import("./keys");
    const pairing = gate.pairing!({ vault: await RemoteVault.open(memoryKeyring(), false), allowDevice: () => {}, revokeDevice: () => {}, onView: () => {}, onPaired: () => {} });
    expect(await pairing.start()).toBe(false);
    expect(said).toEqual(["remote_pairing_start"]);
  });

  it("orders passkeys none, session, each", () => {
    expect(stricter("none", "session")).toBe("session");
    expect(stricter("each", "session")).toBe("each");
    expect(stricter("session", "none")).toBe("session");
  });
});

const DEVICE = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
const BINDING = { deviceId: DEVICE, requestId: "req-1", revision: 2, optionId: "once" };
const NONCE = toBase64Url(new Uint8Array(32).fill(5));
const ANSWER = { challengeId: NONCE, ...BINDING, credentialId: Uint8Array.of(1), clientDataJSON: Uint8Array.of(2), authenticatorData: Uint8Array.of(3), signature: Uint8Array.of(4) };
const CONTEXT = { deviceId: DEVICE, passkey: { credentialId: Uint8Array.of(9), publicKey: new Uint8Array(65), signCount: 0 }, rp: RP, now: 0 };

/** A shell over a fake `invoke` that answers each command as the test says, and notes every call. */
function fakeShell(answers: Record<string, (args: Record<string, unknown> | undefined) => unknown>) {
  const said: [string, Record<string, unknown> | undefined][] = [];
  const invoke = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    said.push([cmd, args]);
    const answer = answers[cmd];
    return (answer ? await answer(args) : undefined) as T;
  };
  return { said, invoke };
}

describe("shellChallenges (item 206b)", () => {
  it("tells the shell the server's origin before anything, and issues nothing when it refused it", async () => {
    const ok = fakeShell({ remote_passkey_issue: () => ({ id: NONCE, expiresAt: 61_000 }) });
    const challenges = shellChallenges(ok.invoke);
    const issued = await challenges.issue(BINDING, 0);
    expect(ok.said.map(([cmd]) => cmd)).toEqual(["remote_passkey_begin", "remote_passkey_issue"]);
    // The page names no origin: the shell binds the check to the one it kept when the switch turned on (item 206d).
    expect(ok.said[0]![1]).toBeUndefined();
    expect(ok.said[1]![1]).toEqual({ binding: BINDING });
    // The nonce is the shell's, and the bytes the phone signs are recomputed from it as the phone does.
    expect(issued).toEqual({ id: NONCE, nonce: fromBase64Url(NONCE), challenge: await decisionChallenge(fromBase64Url(NONCE), BINDING), expiresAt: 61_000 });
    const refused = fakeShell({ remote_passkey_begin: () => { throw "invalid"; } });
    const none = shellChallenges(refused.invoke);
    await expect(none.issue(BINDING, 0)).rejects.toThrow(RemoteChannelError);
    expect(refused.said.map(([cmd]) => cmd)).toEqual(["remote_passkey_begin"]);
    expect(await none.verify(ANSWER, CONTEXT)).toEqual({ ok: false, refused: "unknown" });
  });

  it("says busy when the shell's share is full, and invalid for anything else it says or a reply that is no challenge", async () => {
    for (const [thrown, problem] of [["busy", "busy"], ["invalid", "invalid"], ["unknown_device", "invalid"], [new Error("ipc"), "invalid"]] as const) {
      const shell = fakeShell({ remote_passkey_issue: () => { throw thrown; } });
      const error = await shellChallenges(shell.invoke).issue(BINDING, 0).catch((e: unknown) => e);
      expect(error instanceof RemoteChannelError && error.problem).toBe(problem);
    }
    const odd = fakeShell({ remote_passkey_issue: () => ({ id: 42 }) });
    await expect(shellChallenges(odd.invoke).issue(BINDING, 0)).rejects.toThrow(RemoteChannelError);
  });

  it("sends the answer's bytes as base64url with the device its channel proved, never the page's passkey, and passes the shell's verdict on", async () => {
    const shell = fakeShell({ remote_passkey_verify: () => ({ binding: BINDING, signCount: 7 }) });
    const challenges = shellChallenges(shell.invoke);
    expect(await challenges.verify(ANSWER, CONTEXT)).toEqual({ ok: true, binding: BINDING, signCount: 7 });
    const sent = shell.said.find(([cmd]) => cmd === "remote_passkey_verify")![1]!;
    expect(sent).toEqual({ device: DEVICE, answer: { challengeId: NONCE, requestId: "req-1", revision: 2, optionId: "once", credentialId: "AQ", clientDataJSON: "Ag", authenticatorData: "Aw", signature: "BA" } });
    expect(JSON.stringify(sent)).not.toContain("publicKey");
  });

  it("passes each refusal word on, and refuses as unknown, spending the challenge, whatever else the shell says or does", async () => {
    for (const word of ["expired", "other_choice", "bad_signature", "no_verification", "counter", "unknown_device"]) {
      const shell = fakeShell({ remote_passkey_verify: () => { throw word; } });
      expect(await shellChallenges(shell.invoke).verify(ANSWER, CONTEXT)).toEqual({ ok: false, refused: word });
      expect(shell.said.some(([cmd]) => cmd === "remote_passkey_spend")).toBe(false);
    }
    for (const said of [() => { throw "keychain /Users/someone"; }, () => ({ binding: BINDING }), () => ({ signCount: 1 }), () => null]) {
      const shell = fakeShell({ remote_passkey_verify: said });
      expect(await shellChallenges(shell.invoke).verify(ANSWER, CONTEXT)).toEqual({ ok: false, refused: "unknown" });
    }
    const unread = fakeShell({ remote_passkey_verify: () => { throw "invalid args `answer`"; } });
    await shellChallenges(unread.invoke).verify(ANSWER, CONTEXT);
    expect(unread.said.at(-1)).toEqual(["remote_passkey_spend", { id: NONCE, device: DEVICE }]);
    // Fields that are not bytes never reach the shell's check, and still spend the challenge.
    const garbled = fakeShell({});
    expect(await shellChallenges(garbled.invoke).verify({ ...ANSWER, signature: "MEUC" as unknown as Uint8Array }, CONTEXT)).toEqual({ ok: false, refused: "malformed" });
    expect(garbled.said.map(([cmd]) => cmd)).toEqual(["remote_passkey_begin", "remote_passkey_spend"]);
  });

  it("spends and revokes in the shell, and never throws for either", async () => {
    const shell = fakeShell({ remote_passkey_spend: () => { throw new Error("gone"); }, remote_passkey_revoke: () => { throw new Error("gone"); } });
    const challenges = shellChallenges(shell.invoke);
    expect(() => { challenges.spend(NONCE, DEVICE); challenges.revoke(DEVICE); }).not.toThrow();
    await Promise.resolve();
    expect(shell.said.slice(1)).toEqual([["remote_passkey_spend", { id: NONCE, device: DEVICE }], ["remote_passkey_revoke", { device: DEVICE }]]);
  });
});

/** The page's `DecisionChallenges` behind the shell's interface, noting each call, as a stand-in for the shell's check. */
function noted(calls: string[]): Challenges {
  calls.push("begin");
  const page = new DecisionChallenges();
  return {
    issue: (binding, now) => { calls.push("issue"); return page.issue(binding, now); },
    verify: (answer, context) => { calls.push("verify"); return page.verify(answer, context); },
    spend: (id, device) => { calls.push("spend"); return page.spend(id, device); },
    revoke: (device) => { calls.push("revoke"); return page.revoke(device); },
  };
}

describe("the passkey check in the core (item 206b)", () => {
  it("issues and checks every challenge through the shell once the server begins, and drops a phone's at Unpair", async () => {
    const core = standInCore();
    const checks: string[] = [];
    core.challenges = () => noted(checks);
    const { start, work } = workDeps();
    const h = macHarness({ work, core });
    await turnOn(h);
    expect(checks).toEqual(["begin"]);
    const phone = (await pairPhone(h)).phone;
    await h.remote.setLevel(phone.deviceId!, "work");
    const session = await phone.connect();
    core.passkey.set("start", "session");
    const challenge = await session.request(START);
    expect(challenge.t).toBe("challenge");
    expect(await session.request({ ...START, passkey: await proof(phone, challenge) })).toMatchObject({ t: "done" });
    expect(start).toHaveBeenCalledTimes(1);
    expect(checks).toEqual(["begin", "issue", "verify"]);
    await h.remote.unpair(phone.deviceId!);
    expect(checks).toContain("revoke");
    h.remote.turnOff();
  });

  it("keeps the page's own checks before the shell's: an answer from a phone the page holds no passkey for never reaches it", async () => {
    const core = standInCore();
    const checks: string[] = [];
    core.challenges = () => noted(checks);
    const h = macHarness({ core });
    await turnOn(h);
    const phone = (await pairPhone(h)).phone;
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    // An answer that is no passkey answer at all is refused as malformed by the page, and only spends in the shell.
    expect(await session.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1, answer: { challengeId: NONCE } })).toMatchObject({ t: "refused" });
    expect(checks).not.toContain("verify");
    h.remote.turnOff();
  });
});

describe("the bytes a phone signs", () => {
  /** Read by `remote_passkey.rs`'s `matches_the_digest_the_page_computes`, so the shell and the page sign the same bytes;
   *  `UPDATE_PASSKEY_VECTOR=1` writes it again. */
  const FILE = fileURLToPath(new URL("../../src-tauri/src/remote_passkey_vector.txt", import.meta.url));

  it("are the same in the shell and the page, for a Work binding and a choice outside ASCII", async () => {
    const binding = { deviceId: "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6", requestId: JSON.stringify(["machine-work", JSON.stringify(["x", "1"])]), revision: 1, optionId: "answer:ก" };
    const want = `${toBase64Url(await decisionChallenge(new Uint8Array(32).fill(7), binding))}\n`;
    if (process.env.UPDATE_PASSKEY_VECTOR === "1") writeFileSync(FILE, want);
    expect(readFileSync(FILE, "utf8")).toBe(want);
  });
});
