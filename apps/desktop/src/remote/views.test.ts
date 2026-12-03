import { expect, it, vi } from "vitest";
import { DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type Grant } from "@manut/remote-channel";
import { MachineViews, VIEW_LEASE_MS, viewQuiet, type ViewTarget } from "./views";
import { Server } from "./serve";
import { FakeChats } from "./testkit/chats";
import { ManualClock } from "./testkit/clock";
import { RP } from "./testkit/harness";
import { TestAuthenticator } from "./testkit/phone";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const B = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const PNG = Uint8Array.of(137,80,78,71,13,10,26,10,1);
async function setup() {
  const clock = new ManualClock();
  const auth = new TestAuthenticator(1), challenge = new Uint8Array(32).fill(9);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { challenge, rp: RP });
  if (!key.ok) throw new Error(key.refused);
  let raw = { mime: "image/png", data: toBase64Url(PNG), width: 100, height: 80 };
  const native = crypto.randomUUID();
  const host = { open: vi.fn(async (_target: ViewTarget): Promise<{view:string}> => ({ view: native })),
    picture: vi.fn(async (_view: string) => raw), control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}) };
  const views = new MachineViews(host, clock, () => clock.now);
  const grants = new Map<string, Grant>([A,B].map((id) => [id, { level: "work", terminal: false, manage: false }]));
  const chats = new FakeChats();
  const challenges = new DecisionChallenges();
  const server = new Server({ chats, actions: chats.actions, phones: { has: () => true, grant: (id) => grants.get(id), passkey: () => key.passkey, seen: async () => {} },
    challenges, rp: RP, now: () => clock.now, push: () => {}, views });
  let seq = 0;
  const send = async (p: Record<string, unknown>, device = A, session = "one") => (await server.handle(device, new TextEncoder().encode(JSON.stringify({ ...p, id: ++seq })), session))[0]!;
  const sign = async (c: Record<string, unknown>) => {
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await auth.get(RP, signed);
    return { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  const act = async (p: Record<string, unknown>) => { const c = await send(p); return c.t === "challenge" ? send({ ...p, passkey: await sign(c) }) : c; };
  const opened = async () => String((await act({ t: "view_open", port: 3000 })).view);
  const input = (view: string, action: Record<string, unknown>) => act({ t: "view_input", view, action });
  const picture = (view: string, frame: string | null = null, offset = 0) => input(view, { kind: "picture", frame, offset });
  return { clock,native,host,views,grants,server,challenges,send,sign,act,opened,input,picture,setRaw: (r: typeof raw) => { raw = r; } };
}
/** Watches a view for 14 minutes 50 seconds, a served picture every ten, so its lease holds, then lets 10 seconds more pass:
 *  Work's 15 minutes since the last act have just passed, and the view is still there. */
async function lapse(s: Awaited<ReturnType<typeof setup>>, view: string) {
  for (let seconds = 10; seconds <= 890; seconds += 10) {
    s.clock.advance(10_000);
    expect(await s.send({ t: "view_input", view, action: { kind: "picture", frame: null, offset: 0 } }), `${seconds} s`).toMatchObject({ t: "done" });
  }
  s.clock.advance(10_000);
}

it("offers views only with a store and checks Work before any native opening", async () => {
  const s = await setup();
  expect(s.server.requests).toEqual(expect.arrayContaining(["view_open","view_input","view_close"]));
  for (const level of ["watch","answer"] as const) {
    s.grants.set(A, { level, terminal: false, manage: false });
    for (const req of [{t:"view_open",port:3000},{t:"view_input",view:"v",action:{kind:"control",held:true}},{t:"view_close",view:"v"}])
      expect(await s.send(req)).toMatchObject({t:"refused",reason:"level"});
  }
  expect(s.host.open).not.toHaveBeenCalled();
});
it("binds the passkey to the exact preview port and session and renews Work only on actions", async () => {
  const s = await setup();
  const c = await s.send({t:"view_open",port:3000});
  expect(c.t).toBe("challenge");
  const proof = await s.sign(c);
  expect(await s.send({t:"view_open",port:3001,passkey:proof})).toMatchObject({t:"refused"});
  expect(s.host.open).not.toHaveBeenCalled();
  const view = await s.opened();
  expect(await s.input(view,{kind:"control",held:true})).toMatchObject({t:"done"});
  // Another channel session has no view of that name and is not asked either: a close never asks, so it is the plain answer.
  expect(await s.send({t:"view_close",view},A,"other")).toMatchObject({t:"refused",reason:"not_taken"});
  expect(s.host.close).not.toHaveBeenCalled();
});
it("rejects addresses, unknown fields, invalid ports and arbitrary scripts before a challenge", async () => {
  const s = await setup();
  for (const port of [0,65536,3.5,"3000",null]) expect(await s.send({t:"view_open",port})).toMatchObject({t:"refused",reason:"malformed"});
  for (const field of ["url","host","path","script","title","controlTitle"]) expect(await s.send({t:"view_open",port:3000,[field]:"x"})).toMatchObject({t:"refused",reason:"malformed"});
  for (const action of [{kind:"control",held:true,script:"x"},{kind:"text",text:"x",held:true},{kind:"click",x:1,y:0},{kind:"click",x:-1,y:0},{kind:"text",text:"x".repeat(4097)},{kind:"picture",frame:null,offset:1}])
    expect(await s.send({t:"view_input",view:"v",action})).toMatchObject({t:"refused",reason:"malformed"});
  expect(s.host.open).not.toHaveBeenCalled();
});
it("a port the shell says none of this machine's previews listen on is refused, opens nothing and leaves nothing to act on", async () => {
  const s = await setup();
  // Which ports its own previews listen on is the shell's to say (preview_view.rs), and it answers a stranger's with a word.
  s.host.open.mockRejectedValueOnce("no_preview");
  expect(await s.act({ t: "view_open", port: 22 })).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(s.host.open).toHaveBeenCalledWith({ port: 22 });
  expect(s.host.close).not.toHaveBeenCalled();
  // No view exists, so there is nothing to take control of or to look at, under any name. Taking control asks first and is then
  // told there is nothing; a picture asks nothing, and this session has not acted yet, so it is refused for want of that.
  expect(await s.input("11111111-2222-4333-8444-555555555555", { kind: "control", held: true })).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(await s.input("11111111-2222-4333-8444-555555555555", { kind: "picture", frame: null, offset: 0 })).toMatchObject({ t: "refused", reason: "passkey_required" });
  expect(s.host.control).not.toHaveBeenCalled();
  expect(s.host.picture).not.toHaveBeenCalled();
  // The refusal leaves the machine as it was: the next opening, of a port its previews do listen on, is served.
  expect(await s.opened()).toMatch(/^[0-9a-f-]{36}$/);
});
it("drops clicks and typing unless Take control is held, and rejects other devices and channels", async () => {
  const s = await setup(), view = await s.opened();
  for (const action of [{kind:"click",x:0.5,y:0.5},{kind:"text",text:"hello"}]) await s.input(view,action);
  expect(s.host.input).not.toHaveBeenCalled();
  await s.input(view,{kind:"control",held:true});
  await s.input(view,{kind:"click",x:0.5,y:0.5});
  await s.input(view,{kind:"text",text:"hello"});
  expect(s.host.input).toHaveBeenCalledTimes(2);
  await s.input(view,{kind:"control",held:false});
  await s.input(view,{kind:"text",text:"ignored"});
  expect(s.host.input).toHaveBeenCalledTimes(2);
  expect(await s.views.action(B,"one",view,{kind:"control",held:true})).toBeNull();
  expect(await s.views.action(A,"other",view,{kind:"control",held:true})).toBeNull();
});
it("sends no second picture within a second, skips unchanged bytes and sends changed content", async () => {
  const s = await setup(), view = await s.opened();
  expect((await s.picture(view)).picture).toMatchObject({mime:"image/png",offset:0,total:PNG.length});
  expect((await s.picture(view)).picture).toBeNull();
  s.clock.advance(999); expect((await s.picture(view)).picture).toBeNull();
  expect(s.host.picture).toHaveBeenCalledTimes(1);
  s.clock.advance(1); expect((await s.picture(view)).picture).toBeNull();
  s.setRaw({mime:"image/png",data:toBase64Url(Uint8Array.of(...PNG,2)),width:100,height:80});
  s.clock.advance(1000); expect((await s.picture(view)).picture).toMatchObject({total:PNG.length+1});
});
it("refuses SVG, a lying MIME, oversize rasters and excessive dimensions", async () => {
  // One byte over 4 MiB, with a real PNG signature: only its size can refuse it.
  const overCap = new Uint8Array(4*1024*1024+1); overCap.set(PNG);
  for (const raw of [{mime:"image/svg+xml",data:toBase64Url(new TextEncoder().encode("<svg/>")),width:1,height:1},
    {mime:"image/png",data:toBase64Url(new TextEncoder().encode("<svg/>")),width:1,height:1},
    {mime:"image/png",data:toBase64Url(overCap),width:1,height:1},
    {mime:"image/png",data:toBase64Url(PNG),width:100000,height:100000}]) {
    const s=await setup(),view=await s.opened();s.setRaw(raw);
    expect(await s.picture(view)).toMatchObject({t:"refused",reason:"not_taken"});
  }
});
it("chunks one stable frame, bounds every offset and closes with session, permission, switch and missing viewer", async () => {
  const s=await setup(),view=await s.opened();
  const bytes=new Uint8Array(40000);bytes.set(PNG);s.setRaw({mime:"image/png",data:toBase64Url(bytes),width:100,height:80});
  const first=(await s.picture(view)).picture as Record<string,unknown>;
  expect(fromBase64Url(String(first.data)).length).toBe(32768);
  expect((await s.picture(view,String(first.frame),32768)).picture).toMatchObject({frame:first.frame,offset:32768,total:40000});
  expect(await s.picture(view,"wrong",32768)).toMatchObject({t:"refused"});
  s.server.endSession(A,"one");expect(s.host.close).toHaveBeenCalledWith(s.native);
  for (const end of ["level","off","lease","left"] as const) {
    const t=await setup();await t.opened();
    if(end==="level"){t.grants.set(A,{level:"watch",terminal:false,manage:false});t.server.publishStatus();}
    if(end==="off")t.server.clear();
    if(end==="left")t.server.left(A);
    if(end==="lease")t.clock.advance(VIEW_LEASE_MS);
    expect(t.host.close).toHaveBeenCalledWith(t.native);
  }
});
it("closes an opening or capture that completes after the channel leaves", async () => {
  const s=await setup();
  let release!:()=>void;const hold=new Promise<void>((r)=>{release=r;});
  s.host.open.mockImplementationOnce(async()=>{await hold;return {view:"late"};});
  const pending=s.act({t:"view_open",port:3000});
  await vi.waitFor(()=>expect(s.host.open).toHaveBeenCalled());
  s.server.endSession(A,"one");release();
  expect(await pending).toMatchObject({t:"refused"});expect(s.host.close).toHaveBeenCalledWith("late");
  const t=await setup(),view=await t.opened();
  let finish!:(p:{mime:string;data:string;width:number;height:number})=>void;
  t.host.picture.mockImplementationOnce(()=>new Promise((r)=>{finish=r;}));
  const capture=t.picture(view);
  await vi.waitFor(()=>expect(t.host.picture).toHaveBeenCalled());
  t.server.endSession(A,"one");finish({mime:"image/png",data:toBase64Url(PNG),width:100,height:80});
  expect(await capture).toMatchObject({t:"refused"});
});
it("a picture that finishes after its viewer's lease ran out is not sent, though the channel itself is still there", async () => {
  const s=await setup(),view=await s.opened();
  let finish!:(p:{mime:string;data:string;width:number;height:number})=>void;
  s.host.picture.mockImplementationOnce(()=>new Promise((r)=>{finish=r;}));
  const capture=s.picture(view);
  await vi.waitFor(()=>expect(s.host.picture).toHaveBeenCalled());
  // Nothing else asked for 15 seconds, so the view and its window go; the session is untouched, so only the view's own check can stop the late picture.
  s.clock.advance(VIEW_LEASE_MS);
  expect(s.host.close).toHaveBeenCalledWith(s.native);
  finish({mime:"image/png",data:toBase64Url(PNG),width:100,height:80});
  expect(await capture).toMatchObject({t:"refused",reason:"not_taken"});
});
it("spaces pictures from a slow capture and never overlaps snapshot calls", async () => {
  const s=await setup(),view=await s.opened();
  let finish!:(p:{mime:string;data:string;width:number;height:number})=>void;
  s.host.picture.mockImplementationOnce(()=>new Promise((r)=>{finish=r;}));
  // Only Take control, a click or typing can be refused by a word of their own: a picture's answer is never one.
  const read=async()=>{const answer=await s.views.action(A,"one",view,{kind:"picture",frame:null,offset:0});if(typeof answer==="string")throw new Error(`a picture was refused as ${answer}`);return answer;};
  const first=read();
  await vi.waitFor(()=>expect(s.host.picture).toHaveBeenCalled());
  s.clock.advance(2000);
  expect((await read())?.picture).toBeNull();
  expect(s.host.picture).toHaveBeenCalledTimes(1);
  finish({mime:"image/png",data:toBase64Url(PNG),width:100,height:80});await first;
  s.clock.advance(999);expect((await read())?.picture).toBeNull();
  expect(s.host.picture).toHaveBeenCalledTimes(1);
  s.clock.advance(1);await read();expect(s.host.picture).toHaveBeenCalledTimes(2);
});
it("release drops queued input before a pending native control change completes", async () => {
  const s=await setup(),view=await s.opened();
  let finish!:()=>void;
  s.host.control.mockImplementationOnce(()=>new Promise<void>((r)=>{finish=r;}));
  const take=s.views.action(A,"one",view,{kind:"control",held:true});
  await vi.waitFor(()=>expect(s.host.control).toHaveBeenCalled());
  const typing=s.views.action(A,"one",view,{kind:"text",text:"dropped"});
  const release=s.views.action(A,"one",view,{kind:"control",held:false});
  finish();const [,typed,released]=await Promise.all([take,typing,release]);
  expect(s.host.input).not.toHaveBeenCalled();
  expect(s.host.control).toHaveBeenLastCalledWith(s.native,false);
  // What the release dropped is refused, not reported as typed; the release itself is done.
  expect(typed).toBeNull();expect(released).toEqual({});
});
it("input sent without a hold is refused, never reported done, and renews nothing", async () => {
  const s = await setup(), view = await s.opened();
  const typed = { kind: "text", text: "hello" }, click = { kind: "click", x: 0.5, y: 0.5 };
  // Never held, and held then let go: the machine says nothing landed.
  for (const action of [typed, click]) expect(await s.input(view, action), JSON.stringify(action)).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
  expect(await s.input(view, typed)).toMatchObject({ t: "done" });
  expect(await s.input(view, { kind: "control", held: false })).toMatchObject({ t: "done" });
  for (const action of [typed, click]) expect(await s.input(view, action), JSON.stringify(action)).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(s.host.input).toHaveBeenCalledTimes(1);
  // A refused input did nothing, so it does not count as an act: past Work's 15 minutes it asks, and is refused, and the next
  // one still asks, which a grace it had renewed would not.
  await lapse(s, view);
  const refused = await s.input(view, click);
  expect(refused).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(await s.send({ t: "view_input", view, action: click })).toMatchObject({ t: "challenge" });
});
it("does not acknowledge input the native window refused", async () => {
  const s=await setup(),view=await s.opened();
  await s.input(view,{kind:"control",held:true});
  s.host.input.mockResolvedValueOnce(false);
  expect(await s.input(view,{kind:"text",text:"keep this text"})).toMatchObject({t:"refused",reason:"not_taken"});
  await s.input(view,{kind:"text",text:"still unarmed"});
  expect(s.host.input).toHaveBeenCalledTimes(1);
});
it("a click or typing that meets a loading page is refused as loading, and the hold stands in the window to take the next one", async () => {
  // Tauri hands the shell's word back as the rejection itself, so both forms of it are read the same way.
  for (const loading of ["loading", new Error("loading")]) {
    for (const action of [{ kind: "click", x: 0.5, y: 0.5 }, { kind: "text", text: "hello" }]) {
      const s = await setup(), view = await s.opened();
      expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
      s.host.input.mockRejectedValueOnce(loading);
      // Its own word and not `not_taken`, which tells the viewer that no hold stands: the view stays, and so does the hold.
      expect(await s.input(view, action), JSON.stringify(action)).toMatchObject({ t: "refused", reason: "loading" });
      expect(s.host.close).not.toHaveBeenCalled();
      expect(s.host.control).toHaveBeenCalledTimes(1);
      // The page has loaded: the same hold takes the next one, and nobody pressed Take control again.
      expect(await s.input(view, action), JSON.stringify(action)).toMatchObject({ t: "done" });
      expect(s.host.input).toHaveBeenCalledTimes(2);
      expect(s.host.control).toHaveBeenCalledTimes(1);
    }
  }
});
it("typing into a phone simulator that did not finish is refused as uncertain, and the view and its hold stand (item 110)", async () => {
  for (const uncertain of ["uncertain", new Error("uncertain")]) {
    const s = await setup(), view = await s.opened();
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
    s.host.input.mockRejectedValueOnce(uncertain);
    // Its own word, so the viewer can say some of it may have arrived; not `not_taken`, which would say no hold stands.
    expect(await s.input(view, { kind: "text", text: "hello" })).toMatchObject({ t: "refused", reason: "uncertain" });
    expect(s.host.close).not.toHaveBeenCalled();
    // The same hold takes the next one, and nobody pressed Take control again.
    expect(await s.input(view, { kind: "text", text: "again" })).toMatchObject({ t: "done" });
    expect(s.host.control).toHaveBeenCalledTimes(1);
  }
});
it("an input refused because the page is loading is no act: it renews Work's 15 minutes no more than any other refusal", async () => {
  const s = await setup(), view = await s.opened(), click = { kind: "click", x: 0.5, y: 0.5 };
  expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
  await lapse(s, view);
  // Past the 15 minutes the click asks first, and once answered it reaches a page that is still loading.
  s.host.input.mockRejectedValueOnce("loading");
  expect(await s.input(view, click)).toMatchObject({ t: "refused", reason: "loading" });
  // Nothing landed, so the next one asks again, which a grace it had renewed would not.
  expect(await s.send({ t: "view_input", view, action: click })).toMatchObject({ t: "challenge" });
});
it("an input refused as loading by a view that ended meanwhile is refused as not taken, since no hold stands there", async () => {
  const s = await setup(), view = await s.opened();
  expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
  let fail!: (word: string) => void;
  s.host.input.mockImplementationOnce(() => new Promise<boolean>((_, reject) => { fail = reject; }));
  const clicking = s.input(view, { kind: "click", x: 0.5, y: 0.5 });
  await vi.waitFor(() => expect(s.host.input).toHaveBeenCalled());
  // Nothing asked for 15 seconds, so the viewer's lease ran out and the window went; the channel itself is still there.
  s.clock.advance(VIEW_LEASE_MS);
  expect(s.host.close).toHaveBeenCalledWith(s.native);
  fail("loading");
  expect(await clicking).toMatchObject({ t: "refused", reason: "not_taken" });
});
it("a Take control pressed while the page loads is refused and the view stays, to be pressed again", async () => {
  // Tauri hands the shell's word back as the rejection itself, so both forms of it are read the same way.
  for (const loading of ["loading", new Error("loading")]) {
    const s = await setup(), view = await s.opened();
    s.host.control.mockRejectedValueOnce(loading);
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "refused", reason: "not_taken" });
    expect(s.host.close).not.toHaveBeenCalled();
    // Not armed by the failed press: input is still dropped, and the next press works.
    await s.input(view, { kind: "text", text: "dropped" });
    expect(s.host.input).not.toHaveBeenCalled();
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
    await s.input(view, { kind: "text", text: "kept" });
    expect(s.host.input).toHaveBeenCalledTimes(1);
  }
});
it("a session holds one view of each preview and simulator: a second opening is refused as busy and opens nothing (item 110a)", async () => {
  const s = await setup(), view = await s.opened();
  for (const target of [{ port: 3000 }, { simulator: "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9" }]) {
    if ("simulator" in target) expect(await s.act({ t: "view_open", ...target })).toMatchObject({ t: "done" });
    const opens = s.host.open.mock.calls.length;
    expect(await s.act({ t: "view_open", ...target }), JSON.stringify(target)).toMatchObject({ t: "refused", reason: "busy" });
    expect(s.host.open).toHaveBeenCalledTimes(opens);
  }
  // Another preview, and the same one on another session, are views of their own.
  expect(await s.act({ t: "view_open", port: 3001 })).toMatchObject({ t: "done" });
  const other = await s.send({ t: "view_open", port: 3000 }, A, "two");
  expect(await s.send({ t: "view_open", port: 3000, passkey: await s.sign(other) }, A, "two")).toMatchObject({ t: "done" });
  // Once the first is closed, or its lease has run out, the session may open that preview again.
  expect(await s.send({ t: "view_close", view })).toMatchObject({ t: "done" });
  const again = String((await s.act({ t: "view_open", port: 3000 })).view);
  s.clock.advance(VIEW_LEASE_MS);
  expect(s.host.close).toHaveBeenCalledTimes(5);
  expect(await s.act({ t: "view_open", port: 3000 })).toMatchObject({ t: "done", view: expect.not.stringMatching(again) });
});
it("two openings of one thing that arrive together on one session open it once, and a failed opening keeps nothing back (item 110a)", async () => {
  const s = await setup();
  let finish!: () => void;
  s.host.open.mockImplementationOnce(async () => { await new Promise<void>((r) => { finish = r; }); return { view: "slow" }; });
  const first = s.views.open(A, "one", { port: 3000 }, () => null);
  await vi.waitFor(() => expect(s.host.open).toHaveBeenCalledTimes(1));
  // The first is still opening, so the second is refused before anything is awaited.
  expect(await s.views.open(A, "one", { port: 3000 }, () => null)).toBe("busy");
  finish();
  expect(await first).toEqual({ view: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  expect(s.host.open).toHaveBeenCalledTimes(1);
  // An opening the shell refuses gives its place back: the next opening of that simulator is served.
  const sim = { simulator: "android:Pixel_Test_API_36" };
  s.host.open.mockRejectedValueOnce("not_on");
  await expect(s.views.open(A, "one", sim, () => null)).rejects.toBe("not_on");
  expect(await s.views.open(A, "one", sim, () => null)).toEqual({ view: expect.stringMatching(/^[0-9a-f-]{36}$/) });
});
it("a preview the Mac refuses because its one preview window is open is refused as one_preview, never as not taken, and keeps nothing back (item 110b)", async () => {
  // The shell's word for it is `busy` (`prepare` in preview_view.rs), which Tauri hands back as the rejection itself; the
  // page's own code would throw it as an Error. Another port on this session, and any port on another, meet that one window.
  for (const busy of ["busy", new Error("busy")]) {
    const s = await setup();
    await s.opened();
    const actOn = async (p: Record<string, unknown>, session: string) => {
      const c = await s.send(p, A, session);
      return c.t === "challenge" ? s.send({ ...p, passkey: await s.sign(c) }, A, session) : c;
    };
    for (const [target, session] of [[{ port: 3001 }, "one"], [{ port: 3000 }, "two"]] as const) {
      s.host.open.mockRejectedValueOnce(busy);
      // Its own word, so the phone says the Mac shows one preview at a time: `not_taken` said the Mac could not do it.
      expect(await actOn({ t: "view_open", ...target }, session), `${JSON.stringify(target)} ${session}`).toMatchObject({ t: "refused", reason: "one_preview" });
    }
    // Nothing was opened or kept back: once the window is free, that port opens on this session.
    expect(s.host.close).not.toHaveBeenCalled();
    expect(await s.act({ t: "view_open", port: 3001 })).toMatchObject({ t: "done", view: expect.any(String) });
    // A simulator's host has no one window, and refuses no opening so: one that did is not a word this knows.
    s.host.open.mockRejectedValueOnce(busy);
    expect(await s.act({ t: "view_open", simulator: "android:Pixel_Test_API_36" })).toMatchObject({ t: "refused", reason: "not_taken" });
  }
});
it("a device narrowed while the shell refused its preview for the one window learns nothing of the window (CodeRabbit on #183)", async () => {
  const s = await setup();
  let narrowed = false;
  s.host.open.mockImplementationOnce(() => { narrowed = true; return Promise.reject(new Error("busy")); });
  // Asked again once the shell has answered, as after every wait: one that may no longer open it is refused as any other
  // failure is, which the server says as `not_taken`, never as `one_preview`.
  await expect(s.views.open(A, "one", { port: 3001 }, () => (narrowed ? "level" : null))).rejects.toThrow("busy");
  // It kept nothing back: the same opening is served for a device that may.
  expect(await s.views.open(A, "one", { port: 3001 }, () => null)).toEqual({ view: expect.stringMatching(/^[0-9a-f-]{36}$/) });
});
it("a Take control the machine refuses because another view holds the simulator is refused as busy, and the view stays, armed with nothing (item 110a)", async () => {
  // Tauri hands the shell's word back as the rejection itself, so both forms of it are read the same way.
  for (const busy of ["busy", new Error("busy")]) {
    const s = await setup(), view = await s.opened();
    s.host.control.mockRejectedValueOnce(busy);
    // Its own word, not `not_taken`, which would end the view for a preview: the view stays and is still watched.
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "refused", reason: "busy" });
    expect(s.host.close).not.toHaveBeenCalled();
    expect(await s.picture(view)).toMatchObject({ t: "done", picture: { offset: 0 } });
    // Armed with nothing: typing is dropped.
    expect(await s.input(view, { kind: "text", text: "dropped" })).toMatchObject({ t: "refused", reason: "not_taken" });
    expect(s.host.input).not.toHaveBeenCalled();
    // The other let go: the same view takes control when it is pressed again.
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
    expect(await s.input(view, { kind: "text", text: "kept" })).toMatchObject({ t: "done" });
  }
});
it("typing the machine refuses as busy or with too many %s is refused by its own word, and the hold stands for the next (item 110a)", async () => {
  for (const word of ["busy", "too_long", new Error("busy"), new Error("too_long")]) {
    const s = await setup(), view = await s.opened();
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
    s.host.input.mockRejectedValueOnce(word);
    const reason = typeof word === "string" ? word : word.message;
    expect(await s.input(view, { kind: "text", text: "hello" }), reason).toMatchObject({ t: "refused", reason });
    // Nothing was let go of: the window was told nothing, and the same hold takes the next one.
    expect(s.host.control).toHaveBeenCalledTimes(1);
    expect(s.host.close).not.toHaveBeenCalled();
    expect(await s.input(view, { kind: "text", text: "again" })).toMatchObject({ t: "done" });
  }
});
it("any other failure of a click or typing is refused as not taken, and the machine lets go of the hold as the viewer does (item 110a)", async () => {
  for (const action of [{ kind: "click", x: 0.5, y: 0.5 }, { kind: "text", text: "hello" }]) {
    const s = await setup(), view = await s.opened();
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
    s.host.input.mockRejectedValueOnce("not_taken");
    expect(await s.input(view, action), JSON.stringify(action)).toMatchObject({ t: "refused", reason: "not_taken" });
    // The window is told at once, so the band and the preview's title stop saying a phone has control.
    expect(s.host.control).toHaveBeenLastCalledWith(s.native, false);
    // The view stands with no hold: the next one is dropped until Take control is pressed again.
    expect(s.host.close).not.toHaveBeenCalled();
    expect(await s.input(view, action)).toMatchObject({ t: "refused", reason: "not_taken" });
    expect(s.host.input).toHaveBeenCalledTimes(1);
    expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
    expect(await s.input(view, action)).toMatchObject({ t: "done" });
  }
});
it("any other failure to arm Take control ends the view and leaves nothing armed", async () => {
  const s = await setup(), view = await s.opened();
  s.host.control.mockRejectedValueOnce("no_preview");
  expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(s.host.close).toHaveBeenCalledWith(s.native);
  expect(await s.input(view, { kind: "text", text: "late" })).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(s.host.input).not.toHaveBeenCalled();
});
it("watching does not renew Work's 15 minutes: a view only watched is refused a picture at the 15th minute, asked nothing, and closes with its lease", async () => {
  const s = await setup(), view = await s.opened();
  const poll = () => s.send({ t: "view_input", view, action: { kind: "picture", frame: null, offset: 0 } });
  // A picture every ten seconds for 14 minutes 50 seconds: each is served, and the lease is renewed by each.
  await lapse(s, view);
  // The 15th minute: refused plainly, with no challenge for anyone to answer.
  expect(await poll()).toMatchObject({ t: "refused", reason: "passkey_required" });
  expect(s.challenges.size).toBe(0);
  expect(s.host.close).not.toHaveBeenCalled();
  // The refused picture requests renew nothing, so the window goes with the lease.
  s.clock.advance(15_000);
  expect(s.host.close).toHaveBeenCalledWith(s.native);
});
it("a client that keeps polling after Work's 15 minutes fills no challenge, so Allow and Start are never locked out", async () => {
  const s = await setup(), view = await s.opened();
  await lapse(s, view);
  // Far more than all the places that requests asking for a passkey share: none is issued for a picture.
  for (let poll = 1; poll <= 40; poll++) {
    expect(await s.send({ t: "view_input", view, action: { kind: "picture", frame: null, offset: 0 } }), `poll ${poll}`).toMatchObject({ t: "refused", reason: "passkey_required" });
  }
  expect(s.challenges.size).toBe(0);
  // A request that does ask is still asked, which a full table would have refused.
  expect(await s.send({ t: "view_open", port: 3000 })).toMatchObject({ t: "challenge" });
  expect(s.challenges.size).toBe(1);
});
it("letting go of control and closing a view are done after Work's 15 minutes, asking nobody, and the hold goes down at once", async () => {
  const s = await setup(), view = await s.opened();
  expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
  await lapse(s, view);
  expect(await s.send({ t: "view_input", view, action: { kind: "control", held: false } })).toMatchObject({ t: "done" });
  // The shell is told now, not when the viewer's lease would have ended, and input is dropped from here on.
  expect(s.host.control).toHaveBeenLastCalledWith(s.native, false);
  expect(await s.send({ t: "view_input", view, action: { kind: "text", text: "late" } })).toMatchObject({ t: "challenge" });
  expect(s.host.input).not.toHaveBeenCalled();
  expect(await s.send({ t: "view_close", view })).toMatchObject({ t: "done" });
  expect(s.host.close).toHaveBeenCalledWith(s.native);
  // The one challenge there is was issued for the typing, which is an act and asks; the release and the close issued none.
  expect(s.challenges.size).toBe(1);
});
it("a release and a close are done whatever passkey they carry, even a wrong one, so a refusal can never leave control held", async () => {
  const s = await setup(), view = await s.opened();
  expect(await s.input(view, { kind: "control", held: true })).toMatchObject({ t: "done" });
  const wrong = { challengeId: "x", credentialId: "x", clientDataJSON: "x", authenticatorData: "x", signature: "x" };
  expect(await s.send({ t: "view_input", view, action: { kind: "control", held: false }, passkey: wrong })).toMatchObject({ t: "done" });
  expect(s.host.control).toHaveBeenLastCalledWith(s.native, false);
  expect(await s.send({ t: "view_close", view, passkey: wrong })).toMatchObject({ t: "done" });
  expect(s.host.close).toHaveBeenCalledWith(s.native);
});
it("letting go of control does not renew Work's 15 minutes: a lapsed device still asks before Take control, a click or typing", async () => {
  const s = await setup(), view = await s.opened();
  await lapse(s, view);
  expect(await s.send({ t: "view_input", view, action: { kind: "control", held: false } })).toMatchObject({ t: "done" });
  // The release asked nobody and re-armed nothing: each act still asks, as the first act of a session does.
  for (const action of [{ kind: "control", held: true }, { kind: "click", x: 0.5, y: 0.5 }, { kind: "text", text: "hi" }]) {
    expect(await s.send({ t: "view_input", view, action }), JSON.stringify(action)).toMatchObject({ t: "challenge" });
  }
  expect(await s.send({ t: "view_open", port: 3000 })).toMatchObject({ t: "challenge" });
  expect(s.host.input).not.toHaveBeenCalled();
  expect(s.host.open).toHaveBeenCalledTimes(1);
});
it("only a picture, a release and a close may never ask: the rest of the view requests are acts", () => {
  const picture = { kind: "picture", frame: null, offset: 0 } as const;
  expect(viewQuiet("view_input", picture)).toBe("look");
  expect(viewQuiet("view_input", { kind: "control", held: false })).toBe("release");
  expect(viewQuiet("view_close")).toBe("release");
  // Taking control, a click and typing act on the person's behalf; an opening is not input at all.
  expect(viewQuiet("view_input", { kind: "control", held: true })).toBeNull();
  expect(viewQuiet("view_input", { kind: "click", x: 0.5, y: 0.5 })).toBeNull();
  expect(viewQuiet("view_input", { kind: "text", text: "x" })).toBeNull();
  expect(viewQuiet("view_open")).toBeNull();
  // Any other request, and an input that names no action, is not quiet.
  for (const name of ["start", "send", "term_open", "update", "status", "constructor", "__proto__", ""]) expect(viewQuiet(name, picture), name).toBeNull();
  expect(viewQuiet("view_input")).toBeNull();
});
