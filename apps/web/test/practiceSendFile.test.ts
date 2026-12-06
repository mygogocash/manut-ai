// Practice's pretend Mac (src/app/mac/practice.ts) and item 343b: it lists `send_file` as the real Mac does, refuses a file the
// real Mac would refuse before any passkey, and a message it is sent waits Queued until its pretend agent takes it, which is
// the read acknowledgement the phone shows as Seen. Its waits run on a clock the test moves.
import type { MacLink, Message, MessageView, Timers } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import { PRACTICE_TAKES_MS, practiceBackend } from "../src/app/mac/practice";

/** A clock the test moves: each wait runs once the clock passes it. */
function manualTimers() {
  let now = 0;
  const due: { at: number; run: () => void }[] = [];
  const timers: Timers = { set: (run, ms) => { const t = { at: now + ms, run }; due.push(t); return t; }, clear: (h) => { const i = due.indexOf(h as never); if (i >= 0) due.splice(i, 1); } };
  const advance = async (ms: number) => {
    const until = now + ms;
    for (;;) {
      due.sort((a, b) => a.at - b.at);
      const next = due[0];
      if (!next || next.at > until) break;
      due.shift();
      now = next.at;
      next.run();
      await Promise.resolve();
    }
    now = until;
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { timers, advance };
}

async function connected() {
  const clock = manualTimers();
  const practice = practiceBackend({ paired: true, grant: { level: "work", terminal: false, manage: false }, timers: clock.timers });
  const relay = practice.relay();
  await clock.advance(0);
  await relay;
  const [mac] = await practice.vault.list();
  const connecting = practice.connect(mac!);
  await clock.advance(300);
  const got = await connecting;
  if (!got.ok) throw new Error("not connected");
  const events: Message[] = [];
  got.link.onEvent = (message) => void events.push(message);
  const ask = async (link: MacLink, message: Message) => {
    const answer = link.request(message);
    await clock.advance(200);
    return answer;
  };
  const reconnect = async () => {
    const again = practice.connect(mac!);
    await clock.advance(300);
    const next = await again;
    if (!next.ok) throw new Error("not reconnected");
    return { link: next.link, ask: (message: Message) => ask(next.link, message) };
  };
  return { link: got.link, clock, events, reconnect, ask: (message: Message) => ask(got.link, message) };
}

const passkey = { challengeId: "x", credentialId: "x", clientDataJSON: "x", authenticatorData: "x", signature: "x" };

describe("Practice's pretend Mac and a file with a message (item 343b)", () => {
  it("lists send_file and refuses a file the real Mac would refuse, before any passkey", async () => {
    const s = await connected();
    const status = await s.ask({ t: "status", id: 1 });
    expect(status?.requests).toContain("send_file");
    expect(await s.ask({ t: "send_file", id: 2, chat: "launch", message: "see", file: { name: "a.txt", text: "x".repeat(20_001) } })).toMatchObject({ t: "refused", reason: "file_too_long" });
    expect(await s.ask({ t: "send_file", id: 3, chat: "launch", message: "see", file: { name: "a\"b", text: "x" } })).toMatchObject({ t: "refused", reason: "bad_file" });
  });

  it("holds a message Queued, then says Seen once its pretend agent takes it, and names the file without its words", async () => {
    const s = await connected();
    await s.ask({ t: "open", id: 1, chat: "launch" });
    const request = { t: "send_file", chat: "launch", message: "Use these prices", file: { name: "prices.txt", text: "Rice 40" } };
    expect((await s.ask({ ...request, id: 2 }))?.t).toBe("challenge");
    expect((await s.ask({ ...request, id: 3, passkey }))?.t).toBe("done");
    await s.clock.advance(150);
    const messages = () => s.events.filter((e) => e.t === "event").map((e) => (e.event as { message?: MessageView }).message).filter((m): m is MessageView => !!m);
    expect(messages().at(-1)).toMatchObject({ role: "user", text: "Use these prices", files: [{ name: "prices.txt" }], queued: true });
    expect(messages().at(-1)!.seenAt).toBeUndefined();
    expect(JSON.stringify(s.events)).not.toContain("Rice 40");
    await s.clock.advance(PRACTICE_TAKES_MS - 200);
    expect(messages().at(-1)!.seenAt).toBeUndefined();
    await s.clock.advance(400);
    expect(messages().at(-1)).toMatchObject({ text: "Use these prices", seenAt: expect.any(Number) });
    expect(messages().at(-1)!.queued).toBeUndefined();
  });

  it("takes a message left Queued by a link that closed first, on the reconnected link's own clock (CodeRabbit, PR 537)", async () => {
    const s = await connected();
    await s.ask({ t: "open", id: 1, chat: "launch" });
    expect((await s.ask({ t: "send", id: 2, chat: "launch", message: "Hello", passkey }))?.t).toBe("done");
    s.link.close();
    // The first link's wait ends after it closed, so it marks nothing.
    await s.clock.advance(PRACTICE_TAKES_MS + 100);
    const again = await s.reconnect();
    const view = async () => ((await again.ask({ t: "open", id: 3, chat: "launch" }))?.view as { messages: MessageView[] }).messages.find((m) => m.text === "Hello");
    expect((await view())?.queued).toBe(true);
    await s.clock.advance(PRACTICE_TAKES_MS + 100);
    expect(await view()).toMatchObject({ seenAt: expect.any(Number) });
  });
});
