import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { Machines } from "../src/machines";
import { MachinePreview, PREVIEW_MAX_BYTES, PREVIEW_PART, validateRaster } from "../src/preview";
import type { MacBackend } from "../src/remote";
import type { MacLink, Message } from "../src/session";
import { memoryVault } from "../src/vault";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
const PNG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const bytesOf = (text: string) => new TextEncoder().encode(text);
const picture = (changes: Message = {}): Message => ({ frame: ID, mime: "image/png", data: toBase64Url(PNG), total: PNG.length, offset: 0, width: 1100, height: 760, ...changes });
it("accepts only bounded raster types with their own signatures, never SVG even under a PNG label", () => {
  expect([PREVIEW_MAX_BYTES, PREVIEW_PART]).toEqual([4 * 1024 * 1024, 32 * 1024]);
  expect(validateRaster("image/png", PNG)).toBe(true);
  expect(validateRaster("image/jpeg", Uint8Array.of(255, 216, 255))).toBe(true);
  expect(validateRaster("image/webp", bytesOf("RIFF1234WEBP"))).toBe(true);
  expect(validateRaster("image/svg+xml", bytesOf("<svg onload='alert(1)'/>"))).toBe(false);
  expect(validateRaster("image/png", bytesOf("<svg onload='alert(1)'/>"))).toBe(false);
  // One byte over the cap with a real signature: only its size refuses it, and the same bytes at the cap are a raster.
  const over = new Uint8Array(PREVIEW_MAX_BYTES + 1); over.set(PNG);
  expect(validateRaster("image/png", over)).toBe(false);
  expect(validateRaster("image/png", over.subarray(0, PREVIEW_MAX_BYTES))).toBe(true);
});
it("drops input until control is acknowledged, bounds it, and drops it synchronously on release", async () => {
  const sent: [string, Message][] = []; let release!: (m: Message) => void;
  const p = new MachinePreview(ID, async (name, fields) => { sent.push([name, fields]); return { t: "done" }; });
  expect(await p.click(0.5, 0.5)).toBe(false); expect(await p.text("x")).toBe(false); expect(sent).toEqual([]);
  await p.control(true); expect(p.held).toBe(true);
  expect(await p.click(0.25, 0.75)).toBe(true); expect(await p.text("hello")).toBe(true);
  for (const [x,y] of [[-1,0], [1,0], [0,1], [NaN,0]]) expect(await p.click(x!,y!)).toBe(false);
  expect(await p.text("é".repeat(2049))).toBe(false);
  const stalled = new MachinePreview(ID, async () => new Promise((r) => { release = r; }));
  const taking = stalled.control(true); release({ t: "done" }); await taking;
  const dropping = stalled.control(false); expect(stalled.held).toBe(false); expect(await stalled.text("late")).toBe(false);
  release({ t: "done" }); await dropping;
  await p.close(); expect(p.closed).toBe(true); expect(await p.text("after")).toBe(false);
  expect(sent.map((s) => s[0])).toEqual(["view_input","view_input","view_input","view_close"]);
});
it("a Take control the machine refused is not held, so no click or typing is sent", async () => {
  const sent: string[] = [];
  const p = new MachinePreview(ID, async (name) => { sent.push(name); return { t: "refused", reason: "not_taken" }; });
  expect(await p.control(true)).toBe(false); expect(p.held).toBe(false);
  expect(await p.click(0.5, 0.5)).toBe(false); expect(await p.text("x")).toBe(false);
  expect(sent).toEqual(["view_input"]);
});
it("input the machine refuses means no hold stands there, so it is not delivered and the local hold is dropped to match", async () => {
  for (const send of ["click", "text"] as const) {
    const sent: Message[] = []; let refuse = false;
    const p = new MachinePreview(ID, async (_, f) => { sent.push(f.action as Message); return refuse ? { t: "refused", reason: "not_taken" } : { t: "done" }; });
    let changes = 0; p.subscribe(() => { changes++; });
    await p.control(true); expect(p.held).toBe(true); changes = 0;
    refuse = true;
    expect(await (send === "click" ? p.click(0.5, 0.5) : p.text("hello"))).toBe(false);
    // The screen is told, so it stops offering a hold that does nothing, and nothing more is sent from it.
    expect([p.held, changes], send).toEqual([false, 1]);
    expect(await p.click(0.5, 0.5)).toBe(false); expect(await p.text("x")).toBe(false);
    // The machine is told too, with a release (item 110a): one that kept its hold would go on saying a phone is in control.
    expect(sent.map((a) => a.kind)).toEqual(["control", send, "control"]);
    expect(sent.at(-1)).toEqual({ kind: "control", held: false });
  }
});
it("a hold the machine kept through a refused input stands here too, and nothing lets go of it (item 110a)", async () => {
  // Busy (the simulator was doing another press) and too long (more `%s` than one typing takes) leave the machine's hold as it
  // was, as loading and uncertain do: the person tries again with the hold they have.
  for (const reason of ["busy", "too_long", "loading", "uncertain"]) {
    const sent: Message[] = []; let refuse = true;
    const p = new MachinePreview(ID, async (_, f) => {
      const action = f.action as Message; sent.push(action);
      return action.kind !== "control" && refuse ? { t: "refused", reason } : { t: "done" };
    });
    await p.control(true);
    expect(await p.text("hello"), reason).toBe(false);
    expect(p.held, reason).toBe(true);
    refuse = false;
    expect(await p.click(0.5, 0.5), reason).toBe(true);
    // No release went: the only control sent is the first Take control.
    expect(sent.filter((a) => a.kind === "control"), reason).toEqual([{ kind: "control", held: true }]);
  }
});
it("a release sent for a refused input makes a Take control still on its way stale (item 110a)", async () => {
  // Take control was pressed again while held, and its answer is still on its way when an input is refused: the hold ends here
  // and is let go of on the machine. The press's late `done` is of the hold that ended, so it arms nothing here, and the machine
  // is told to let go after it as well.
  let answerTake!: (m: Message) => void; const sent: Message[] = []; let takes = 0;
  const p = new MachinePreview(ID, async (_, f) => {
    const action = f.action as Message; sent.push(action);
    if (action.kind === "control" && action.held === true && ++takes === 2) return new Promise<Message>((r) => { answerTake = r; });
    return action.kind === "control" ? { t: "done" } : { t: "refused", reason: "not_taken" };
  });
  await p.control(true);
  const again = p.control(true);
  expect(await p.text("hello")).toBe(false);
  expect(p.held).toBe(false);
  answerTake({ t: "done" });
  expect(await again).toBe(false);
  expect(p.held).toBe(false);
  expect(sent.map((a) => (a.kind === "control" ? `control:${String(a.held)}` : a.kind))).toEqual(["control:true", "control:true", "text", "control:false", "control:false"]);
});
it("typing a phone simulator may have taken in part keeps the hold, which the machine kept too (item 110)", async () => {
  let first = true;
  const p = new MachinePreview(ID, async (_, f) => {
    const kind = (f.action as Message).kind as string;
    if (kind === "text" && first) { first = false; return { t: "refused", reason: "uncertain" }; }
    return { t: "done" };
  });
  await p.control(true);
  expect(await p.text("hello")).toBe(false);
  expect(p.held).toBe(true);
  expect(await p.text("again")).toBe(true);
});
it("input the machine refuses only because the page is loading keeps the hold, which stands on the machine too, and the next input goes", async () => {
  for (const send of ["click", "text"] as const) {
    const sent: string[] = []; let loading = true;
    const p = new MachinePreview(ID, async (_, f) => {
      const kind = (f.action as Message).kind as string; sent.push(kind);
      return kind === "control" || !loading ? { t: "done" } : { t: "refused", reason: "loading" };
    });
    let changes = 0; p.subscribe(() => { changes++; });
    await p.control(true); expect(p.held).toBe(true); changes = 0;
    expect(await (send === "click" ? p.click(0.5, 0.5) : p.text("hello"))).toBe(false);
    // This input was lost, but nothing about the hold changed, so the screen is told nothing and keeps offering it.
    expect([p.held, changes], send).toEqual([true, 0]);
    // The page has loaded: the same hold takes the next one, and nobody pressed Take control again.
    loading = false;
    expect(await (send === "click" ? p.click(0.5, 0.5) : p.text("hello"))).toBe(true);
    expect([p.held, sent], send).toEqual([true, ["control", send, send]]);
  }
});
it("an answer to no input at all says nothing about the hold, and only a refusal drops it", async () => {
  for (const [reply, held] of [[null, true], [{ t: "challenge" }, true], [{ t: "refused", reason: "not_taken" }, false]] as [Message | null, boolean][]) {
    let input = false;
    const p = new MachinePreview(ID, async (_, f) => ((f.action as Message).kind === "control" ? { t: "done" } : (input = true, reply)));
    await p.control(true); expect(await p.click(0.5, 0.5)).toBe(false);
    expect([input, p.held], JSON.stringify(reply)).toEqual([true, held]);
  }
});
it("a refusal that comes after the person pressed Take control or let go again is of an older hold and changes nothing", async () => {
  let answer!: (m: Message) => void;
  const p = new MachinePreview(ID, (_, f) => (f.action as Message | undefined)?.kind === "click" ? new Promise((r) => { answer = r; }) : Promise.resolve({ t: "done" }));
  await p.control(true);
  const clicking = p.click(0.5, 0.5);
  // The person lets go and takes control again while the click is on its way: a new hold, and the old click's refusal is not about it.
  await p.control(false); await p.control(true);
  answer({ t: "refused", reason: "not_taken" });
  expect(await clicking).toBe(false);
  expect(p.held).toBe(true);
  // Closing while it waits leaves nothing to drop.
  const closing = p.click(0.25, 0.25); await p.close(); answer({ t: "refused", reason: "not_taken" });
  expect(await closing).toBe(false); expect([p.held, p.closed]).toEqual([false, true]);
});
it("a late Take control acknowledgement cannot restore a released hold", async () => {
  const answers: ((m: Message) => void)[] = [];
  const states: boolean[] = [];
  const p = new MachinePreview(ID, async (_, fields) => {
    const held = (fields.action as { held: boolean }).held;
    if (answers.length === 2) { states.push(held); return { t: "done" }; }
    const answer = await new Promise<Message>((r) => answers.push(r)); if (answer.t === "done") states.push(held); return answer;
  });
  const take = p.control(true), drop = p.control(false);
  answers[1]!({ t: "challenge" }); await drop; answers[0]!({ t: "done" }); await take;
  expect(p.held).toBe(false); expect(states).toEqual([true,false]);
});
it("assembles one frame in bounded chunks into a memory blob and keeps no bytes on the preview", async () => {
  const image = new Uint8Array(PREVIEW_PART + 8); image.set(PNG); const offsets: number[] = [];
  const p = new MachinePreview(ID, async (_, f) => {
    const a = f.action as Message, offset = a.offset as number; offsets.push(offset);
    expect(a.frame).toBe(offset ? ID : null);
    return { t: "done", picture: picture({ total: image.length, offset, data: toBase64Url(image.slice(offset,offset + PREVIEW_PART)) }) };
  });
  const blob = await p.nextPicture(); expect(blob?.type).toBe("image/png"); expect(blob?.size).toBe(image.length);
  expect(new Uint8Array(await blob!.arrayBuffer()).slice(0,8)).toEqual(PNG);
  expect(offsets).toEqual([0,PREVIEW_PART]); expect([p.width,p.height]).toEqual([1100,760]);
  p.ended(); expect([p.width,p.height,p.held,p.closed]).toEqual([0,0,false,true]); expect(await p.nextPicture()).toBeNull();
});
it.each([
  { mime: "image/svg+xml" }, { data: toBase64Url(bytesOf("<svg/>")), total: 6 }, { total: PREVIEW_MAX_BYTES+1 }, { offset: 1 },
  { frame: "not-a-frame" }, { data: "@@@@" }, { data: toBase64Url(PNG.slice(1)) }, { width: 0 }, { height: 4097 },
])("refuses malformed or executable pictures: %j", async (change) => {
  const p = new MachinePreview(ID, async () => ({ t: "done", picture: picture(change) }));
  await expect(p.nextPicture()).rejects.toThrow("preview_invalid");
});
it("refuses a frame whose metadata changes after its first chunk", async () => {
  const p = new MachinePreview(ID, async (_, f) => {
    const offset = (f.action as Message).offset as number;
    const first = new Uint8Array(PREVIEW_PART); first.set(PNG);
    return { t: "done", picture: picture({ total: PREVIEW_PART+8, offset, width: offset ? 1 : 1100, data: toBase64Url(offset ? PNG : first) }) };
  });
  await expect(p.nextPicture()).rejects.toThrow("preview_invalid");
});
it("unchanged means no blob, unavailable means an explicit error, and concurrent reads do not duplicate a capture", async () => {
  let answer!: (m: Message) => void; const p = new MachinePreview(ID, () => new Promise((r) => { answer = r; }));
  const pending = p.nextPicture(); expect(await p.nextPicture()).toBeNull(); answer({ t: "done", picture: null }); expect(await pending).toBeNull();
  const unavailable = new MachinePreview(ID, async () => ({ t: "refused", reason: "not_taken" }));
  await expect(unavailable.nextPicture()).rejects.toThrow("preview_unavailable");
});
it("a picture refused for want of a passkey ends the view as idle, whether a machine says it plainly or asks, and any other refusal is only unavailable", async () => {
  // Item 108l: a machine no longer asks for a passkey on a poll, so it says `passkey_required`; one built before it asked with a challenge.
  const cases: [Message | null, string][] = [
    [{ t: "refused", reason: "passkey_required" }, "preview_idle"], [{ t: "challenge" }, "preview_idle"],
    [{ t: "refused", reason: "not_taken" }, "preview_unavailable"], [{ t: "refused", reason: "level" }, "preview_unavailable"],
    [{ t: "refused" }, "preview_unavailable"], [null, "preview_unavailable"],
  ];
  for (const [reply, end] of cases) {
    const p = new MachinePreview(ID, async () => reply);
    await expect(p.nextPicture(), JSON.stringify(reply)).rejects.toThrow(end);
  }
});

async function setup() {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys(), sent: Message[] = [];
  const state = { grant: { level: "work", terminal: false, manage: false } as Grant, wait: null as Promise<void> | null, challengeInput: false };
  const status = (): Message => ({ t: "status", grant: state.grant, requests: ["list","status","projects","view_open","view_input","view_close"], binding: "channel:one",
    status: { name: "one", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  await vault.save({ hostId: "one", deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
  let link!: MacLink;
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async () => {
    link = { onEvent: null, onEnd: null, close() {}, request: async (m) => {
      sent.push(m); if (m.t === "status") return status(); if (m.t === "list") return { t: "chats", chats: [] }; if (m.t === "projects") return { t: "projects", projects: [] };
      if (m.t === "view_open") {
        if (!m.passkey) return { t: "challenge", binding: "channel:one", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(3)), expiresAt: clock.now+60_000, option: await answerOption(JSON.stringify(["view_open", { port: m.port }])) };
        await state.wait; return { t: "done", view: ID };
      }
      if (m.t === "view_input") {
        if (state.challengeInput && !m.passkey) return { t: "challenge", binding: "channel:one", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(4)), expiresAt: clock.now+60_000, option: await answerOption(JSON.stringify(["view_input", { view: m.view, action: m.action }])) };
        return { t: "done", picture: picture() };
      } return { t: "done" };
    } }; return { ok: true, link };
  } };
  const machines = new Machines(backend); await machines.start(); await settle();
  return { machines, remote: machines.entries[0]!.remote, state, sent, passkeys, link: () => link, status };
}
it("opens only at Work, signs the exact port challenge, and closes on hiding", async () => {
  const s = await setup();
  try {
    const p = await s.remote.openPreview(5173); expect(p).toBeInstanceOf(MachinePreview); expect(s.passkeys.signed).toHaveLength(1); expect(s.passkeys.signed[0]?.purpose).toBe("view_open");
    expect(s.sent.filter((m) => m.t === "view_open")[0]).toEqual({ t: "view_open", port: 5173 });
    s.remote.setVisible(false); expect(p?.closed).toBe(true); await settle(); expect(s.sent.at(-1)).toEqual({ t: "view_close", view: ID });
    s.remote.setVisible(true); await settle(); s.state.grant = { level: "answer", terminal: false, manage: false }; s.link().onEvent?.(s.status()); await settle();
    const count = s.sent.length; expect(await s.remote.openPreview(5173)).toBeNull(); expect(s.sent).toHaveLength(count);
  } finally { s.machines.dispose(); }
});
it("lost channels, narrowed grants and disposal end the preview", async () => {
  for (const how of ["lost","narrow","dispose"] as const) {
    const s = await setup();
    try {
      const p = (await s.remote.openPreview(5173))!;
      if (how === "lost") s.link().onEnd?.({ why: "lost" });
      if (how === "narrow") { s.state.grant = { level: "watch", terminal: false, manage: false }; s.link().onEvent?.(s.status()); }
      if (how === "dispose") s.machines.dispose();
      expect(p.closed,how).toBe(true); expect(await p.text("after")).toBe(false);
    } finally { s.machines.dispose(); }
  }
});
it("closes an opening that arrives after its screen was hidden", async () => {
  const s = await setup(); let release!: () => void;
  try {
    s.state.wait = new Promise((r) => { release = r; });
    const opening = s.remote.openPreview(5173); await settle(); s.remote.setVisible(false); release();
    expect(await opening).toBeNull(); expect(s.sent.at(-1)).toEqual({ t: "view_close", view: ID });
  } finally { s.machines.dispose(); }
});
it("a Take control the person gave up behind a passkey sheet is released after the machine armed it, and that release asks for no passkey", async () => {
  const s = await setup();
  try {
    const p = (await s.remote.openPreview(5173))!; s.state.challengeInput = true;
    // The sheet stays up while the person lets go, as Face ID can outlast a press.
    let signIn!: () => void, sheets = 0; const sheet = new Promise<void>((resolve) => { signIn = resolve; });
    const sign = s.passkeys.get.bind(s.passkeys);
    s.passkeys.get = async (request) => { sheets++; await sheet; return sign(request); };
    const taking = p.control(true);
    await vi.waitFor(() => expect(sheets).toBe(1));
    expect(await p.control(false)).toBe(false);
    signIn();
    // The machine armed the hold behind the sheet, so the hold was not given: nothing is held here, and a release follows it.
    expect(await taking).toBe(false); expect(p.held).toBe(false);
    const inputs = s.sent.filter((m) => m.t === "view_input").map((m) => [(m.action as Message).held, m.passkey !== undefined]);
    expect(inputs).toEqual([[true, false], [false, false], [true, true], [false, false]]);
    // Only the opening's and Take control's passkey were asked for: neither release opened a sheet of its own.
    expect(s.passkeys.signed.map((signed) => signed.purpose)).toEqual(["view_open", "view_input"]);
  } finally { s.machines.dispose(); }
});
it("names preview control in its passkey request, while passive polling and release never prompt",async()=>{
  const s=await setup();
  try {
    const p=(await s.remote.openPreview(5173))!;s.state.challengeInput=true;
    expect(await p.control(true)).toBe(true);expect(s.passkeys.signed.map((signed)=>signed.purpose)).toEqual(["view_open","view_input"]);
    // A passkey asked for on a passive poll means Work's 15 minutes without an act have passed: the end is told as idle, and no sheet opens.
    await expect(p.nextPicture()).rejects.toThrow("preview_idle");
    expect(await p.control(false)).toBe(false);expect(s.passkeys.signed).toHaveLength(2);expect(p.held).toBe(false);
  }finally{s.machines.dispose();}
});
