// The gate in the Rust core (item 206): serve.ts asks it beside its own checks, so a request goes on only when both say
// yes and the stricter passkey of the two is asked. The core's own rules are tested in remote_gate.rs; here a stand-in
// core that a test steers shows that the page obeys it, keeps every check of its own, and tells it of each act and each
// channel's end. `shellGate` is tested over a fake `invoke`.
import { decisionChallenge, fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { describe, expect, it, vi } from "vitest";
import { type CoreForm, type CoreGate, shellGate, stricter } from "./coreGate";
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

  it("orders passkeys none, session, each", () => {
    expect(stricter("none", "session")).toBe("session");
    expect(stricter("each", "session")).toBe("each");
    expect(stricter("session", "none")).toBe("session");
  });
});
