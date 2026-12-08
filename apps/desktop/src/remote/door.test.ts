// The page's side of the Tailscale door (item 78f-2b): what it tells the shell when it opens and as devices and the Mac's
// state change, how the shell's events become the host's (frames decoded from base64), and that a stopped door asks the shell
// to stop serving and hands the host nothing more.
import { describe, expect, it } from "vitest";
import { DoorLink, fromBase64, openInOrder, toBase64, type DoorEvent, type DoorShell } from "./door";

function stand(fail?: string) {
  const calls: string[] = [];
  let emit: (e: DoorEvent) => void = () => {};
  const shell: DoorShell = {
    async on(hostId, origin, onEvent) {
      calls.push(`on ${hostId} ${origin}`);
      if (fail) throw new Error(fail);
      emit = onEvent;
      return { name: "mac.tail1234.ts.net", port: 47100 };
    },
    async off() {
      calls.push("off");
    },
    async devices(list) {
      calls.push(`devices ${list.map((d) => `${d.id}=${d.tokenHash}`).join(",")}`);
      return true;
    },
    async status(state) {
      calls.push(`status ${state}`);
      return true;
    },
    async send(stream, data) {
      calls.push(`send ${stream} ${data}`);
      return true;
    },
    async close(stream) {
      calls.push(`close ${stream}`);
      return true;
    },
  };
  return { shell, calls, emit: (e: DoorEvent) => emit(e) };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the Tailscale door, from the page", () => {
  it("opens with the devices and the Mac's state as they are, and keeps the shell told as they change", async () => {
    const s = stand();
    const heard: string[] = [];
    const door = new DoorLink({ shell: s.shell, hostId: "H", origin: "https://dev.manut.xyz", events: { onOpen: (st, d) => heard.push(`open ${st} ${d}`), onFrame: (st, p) => heard.push(`frame ${st} ${new TextDecoder().decode(p)}`), onClose: (st, r) => heard.push(`close ${st} ${r}`) } });
    door.allowDevice("D1", "h1");
    door.setPresence("paused", 1);
    expect(s.calls).toEqual([]);
    expect(await door.open()).toEqual({ name: "mac.tail1234.ts.net", port: 47100 });
    expect(s.calls).toEqual(["on H https://dev.manut.xyz", "devices D1=h1", "status paused"]);
    door.allowDevice("D2", "h2");
    door.revokeDevice("D1");
    door.setPresence("available", 2);
    await tick();
    expect(s.calls.slice(3)).toEqual(["devices D1=h1,D2=h2", "devices D2=h2", "status available"]);
    // the shell's events become the host's, a frame decoded from base64
    s.emit({ t: "open", stream: 7, device: "D2" });
    s.emit({ t: "frame", stream: 7, data: toBase64(new TextEncoder().encode("sealed")) });
    s.emit({ t: "frame", stream: 7, data: "%%not base64%%" });
    s.emit({ t: "close", stream: 7, reason: "replaced" });
    expect(heard).toEqual(["open 7 D2", "frame 7 sealed", "close 7 replaced"]);
    expect(door.sendFrame(7, new Uint8Array([1, 2, 3]))).toBe(true);
    door.closeStream(7);
    await tick();
    expect(s.calls.slice(6)).toEqual(["send 7 AQID", "close 7"]);
    // stopped: the shell stops serving, and nothing more reaches the host or the shell
    door.stop();
    s.emit({ t: "frame", stream: 7, data: "AQID" });
    expect(door.sendFrame(7, new Uint8Array([1]))).toBe(false);
    await tick();
    expect(s.calls.at(-1)).toBe("off");
    expect(heard).toHaveLength(3);
  });

  it("says why when the shell did not start it", async () => {
    const s = stand("Tailscale is not ready on this Mac");
    const door = new DoorLink({ shell: s.shell, hostId: "H", origin: "https://dev.manut.xyz", events: { onOpen: () => {}, onFrame: () => {}, onClose: () => {} } });
    await expect(door.open()).rejects.toThrow("Tailscale is not ready on this Mac");
    expect(door.sendFrame(1, new Uint8Array([1]))).toBe(false);
  });

  it("carries a frame of any byte through base64 and back", () => {
    const all = new Uint8Array(70000).map((_, i) => i % 256);
    expect(fromBase64(toBase64(all))).toEqual(all);
    expect(fromBase64("!")).toBeNull();
  });
});

// Item 206g: the shell answers a paired phone's session on the door, as on the relay, and hands the page the open session and
// each whole message; the page sends whole messages back, each named for its session.
describe("a door whose sessions the shell holds", () => {
  const PHONE = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
  const encode = (text: string) => new TextEncoder().encode(text);

  function shellDoor() {
    const s = stand();
    const sent: string[] = [];
    let refuse: string | null = null;
    s.shell.message = async (stream, session, data) => {
      if (refuse) throw refuse;
      sent.push(`${stream} ${session} ${new TextDecoder().decode(fromBase64(data)!)}`);
    };
    const heard: string[] = [];
    const door = new DoorLink({ shell: s.shell, hostId: "H", origin: "https://dev.manut.xyz", events: {
      onOpen: (st, d) => heard.push(`open ${st} ${d}`),
      onFrame: (st, p) => heard.push(`frame ${st} ${new TextDecoder().decode(p)}`),
      onClose: (st, r) => heard.push(`close ${st} ${r}`),
      onSession: (st, d, id) => heard.push(`session ${st} ${d} ${id}`),
      onMessage: (st, m) => heard.push(`message ${st} ${new TextDecoder().decode(m)}`),
    } });
    return { s, door, heard, sent, refuse: (word: string | null) => { refuse = word; } };
  }

  it("hands the host the open session and each whole message, and sends each answer whole for exactly that session", async () => {
    const d = shellDoor();
    await d.door.open();
    d.s.emit({ t: "session", stream: 4, device: PHONE, session: 9 });
    d.s.emit({ t: "message", stream: 4, message: toBase64(encode("{\"t\":\"status\"}")) });
    expect(d.heard).toEqual([`session 4 ${PHONE} 9`, "message 4 {\"t\":\"status\"}"]);
    await d.door.sendMessage(4, 9, encode("ok"));
    expect(d.sent).toEqual(["4 9 ok"]);
    // A message named for another session on that number, or a number with none, is never sent.
    await expect(d.door.sendMessage(4, 10, encode("x"))).rejects.toThrow("closed");
    await expect(d.door.sendMessage(5, 9, encode("x"))).rejects.toThrow("closed");
    // The shell's refusal reaches the host, which then ends the stream.
    d.refuse("busy");
    await expect(d.door.sendMessage(4, 9, encode("x"))).rejects.toBe("busy");
    expect(d.sent).toEqual(["4 9 ok"]);
    // Closed: its session is forgotten, and a late message for it reaches nothing.
    d.s.emit({ t: "close", stream: 4, reason: "closed" });
    d.s.emit({ t: "message", stream: 4, message: toBase64(encode("late")) });
    await expect(d.door.sendMessage(4, 9, encode("x"))).rejects.toThrow("closed");
    expect(d.heard.at(-1)).toBe("close 4 closed");
  });

  it("drops events not of the shell's shapes, and ends a stream whose message is not base64", async () => {
    const d = shellDoor();
    await d.door.open();
    for (const bad of [
      { t: "session", stream: 4, device: "not-a-device", session: 9 },
      { t: "session", stream: 4, device: PHONE, session: 0 },
      { t: "session", stream: -1, device: PHONE, session: 9 },
      { t: "session", stream: 1.5, device: PHONE, session: 9 },
      { t: "message", stream: 4, message: toBase64(encode("no session")) },
      { t: "nonsense", stream: 4 },
      null,
      "text",
    ]) d.s.emit(bad as DoorEvent);
    expect(d.heard).toEqual([]);
    d.s.emit({ t: "session", stream: 4, device: PHONE, session: 9 });
    d.s.emit({ t: "message", stream: 4, message: "%%not base64%%" });
    await tick();
    expect(d.heard).toEqual([`session 4 ${PHONE} 9`, "close 4 closed"]);
    expect(d.s.calls.at(-1)).toBe("close 4");
  });

  it("hands the page no raw stream, the pairing door's included, and sends no frame through the shell (item 206h)", async () => {
    const d = shellDoor();
    // The shell's door has no command for a raw frame.
    delete d.s.shell.send;
    await d.door.open();
    d.s.emit({ t: "open", stream: 6, device: "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D" });
    d.s.emit({ t: "frame", stream: 6, data: toBase64(encode("pairing")) });
    expect(d.heard).toEqual([]);
    expect(d.door.sendFrame(6, encode("reply"))).toBe(false);
    await tick();
    expect(d.s.calls.filter((c) => c.startsWith("send"))).toEqual([]);
  });

  it("sends no whole message through a shell that holds no sessions, the page-session path", async () => {
    const s = stand();
    const door = new DoorLink({ shell: s.shell, hostId: "H", origin: "https://dev.manut.xyz", events: { onOpen: () => {}, onFrame: () => {}, onClose: () => {} } });
    await door.open();
    await expect(door.sendMessage(4, 9, encode("x"))).rejects.toThrow("closed");
  });

  it("hands what the shell's answer carries before what the channel said meanwhile, so no message comes before its session", async () => {
    const heard: unknown[] = [];
    const answer = await openInOrder(async (listen) => {
      // The channel speaks before the answer comes.
      listen({ t: "message", stream: 4, message: "bGl2ZQ==" });
      return { served: true, attached: { sessions: [{ stream: 4, device: PHONE, session: 9 }, "junk"], queued: [{ t: "message", stream: 4, message: "cXVldWVk" }] } };
    }, (e) => heard.push(e));
    expect(answer.served).toBe(true);
    expect(heard).toEqual([
      { stream: 4, device: PHONE, session: 9, t: "session" },
      { t: "message", stream: 4, message: "cXVldWVk" },
      { t: "message", stream: 4, message: "bGl2ZQ==" },
    ]);
    // Refused: what the channel said is dropped with the attempt.
    const after: unknown[] = [];
    await expect(openInOrder(async (listen) => {
      listen({ t: "open", stream: 1, device: PHONE });
      throw new Error("off");
    }, (e) => after.push(e))).rejects.toThrow("off");
    expect(after).toEqual([]);
  });
});
