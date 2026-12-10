// Buddy on Manut AI's free allowance (item 304b, hosted.ts): an answer said once, each refusal in plain words, what the route
// would refuse refused here with nothing sent, the conversation cut to the route's limits, and Stop dropping a late answer.
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import type { BuddyLine, BuddyOut, BuddyTurn } from "./mock/buddy";
import { HOSTED_MAX_BODY_BYTES, HOSTED_MAX_LINE_BYTES, HOSTED_MAX_MESSAGES, HOSTED_MAX_STREAM_BYTES, HOSTED_MAX_SYSTEM_CHARS, HOSTED_MAX_TEXT_CHARS, HOSTED_MODEL, HostedBuddy, HostedLines, hostedLines, hostedSaid, type HostedChat, type HostedEnd, type HostedLink, type HostedReply } from "./hosted";

afterEach(() => setLang("en"));

function recorder() {
  const seen: { steps: string[]; said: string[]; end: string | null; ends: number } = { steps: [], said: [], end: null, ends: 0 };
  let done: () => void = () => {};
  const ended = new Promise<void>((r) => (done = r));
  const out: BuddyOut = {
    step: (_e, f) => seen.steps.push(String(f.text)),
    say: (s) => seen.said.push(s),
    ask: () => {
      throw new Error("the allowance's road never asks");
    },
    question: () => {
      throw new Error("the allowance's road never asks");
    },
    withdrawn: () => {},
    end: (o) => {
      seen.end = o;
      seen.ends += 1;
      done();
    },
  };
  return { seen, out, ended };
}

const turn = (text = "hello", before: BuddyLine[] = [], prompt = "You are Buddy."): BuddyTurn => ({ key: "buddy", text, before, prompt });

/** A link that answers each chat with the next reply, or waits for `release` when given a gate. */
function link(replies: (HostedReply | Error)[]): HostedLink & { sent: HostedChat[]; signals: AbortSignal[] } {
  const l = {
    sent: [] as HostedChat[],
    signals: [] as AbortSignal[],
    chat: async (body: HostedChat, signal: AbortSignal) => {
      l.sent.push(body);
      l.signals.push(signal);
      const next = replies.shift() ?? { kind: "unknown" as const };
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return l;
}

describe("Buddy on the allowance", () => {
  it("says the answer once, with the system prompt and the conversation sent as the route takes them", async () => {
    const l = link([{ kind: "ok", text: "Hi there" }]);
    const r = recorder();
    new HostedBuddy(() => l).send(turn("and now?", [{ role: "user", text: "first" }, { role: "assistant", text: "reply" }]), r.out);
    await r.ended;
    expect(r.seen.said).toEqual(["Hi there"]);
    expect(r.seen.end).toBe("done");
    expect(r.seen.ends).toBe(1);
    expect(l.sent).toEqual([{ system: "You are Buddy.", messages: [{ role: "user", text: "first" }, { role: "assistant", text: "reply" }, { role: "user", text: "and now?" }] }]);
  });

  it("says each refusal in plain words, and never the API's own code", async () => {
    const cases: [HostedReply, string][] = [
      [{ kind: "refused", status: 402, code: "allowance_used" }, t("bai.h.used")],
      [{ kind: "refused", status: 403, code: "consent_required" }, t("bai.h.consent")],
      [{ kind: "refused", status: 403, code: "owner_only" }, t("bai.h.ownerOnly")],
      [{ kind: "refused", status: 404, code: "not_enabled" }, t("bai.hostedSoon")],
      [{ kind: "refused", status: 429, code: "rate_limited" }, t("bai.h.busy")],
      [{ kind: "refused", status: 0, code: "not_sent" }, t("bai.h.notSent")],
      [{ kind: "refused", status: 400, code: "something_new" }, t("bai.h.refused")],
      [{ kind: "signed_out" }, t("bai.h.signedOut")],
      [{ kind: "no_shop" }, t("bai.h.noWorkspace")],
      [{ kind: "unknown" }, t("bai.h.unknown")],
      // an answer with no words is not taken for Buddy's whole word
      [{ kind: "ok", text: "  " }, t("bai.h.unknown")],
    ];
    for (const [reply, words] of cases) {
      const r = recorder();
      new HostedBuddy(() => link([reply])).send(turn(), r.out);
      await r.ended;
      expect(r.seen.said).toEqual([words]);
      expect(r.seen.end).toBe("error");
      expect(r.seen.said[0]).not.toMatch(/allowance_used|consent_required|owner_only|something_new/);
    }
  });

  it("a request that throws is said as not confirmed, and is not sent again", async () => {
    const l = link([new Error("network")]);
    const r = recorder();
    new HostedBuddy(() => l).send(turn(), r.out);
    await r.ended;
    expect(r.seen.said).toEqual([t("bai.h.unknown")]);
    expect(l.sent).toHaveLength(1);
  });

  it("with no way to reach the allowance says it is coming, with nothing sent", async () => {
    const r = recorder();
    new HostedBuddy(() => null).send(turn(), r.out);
    await r.ended;
    expect(r.seen.said).toEqual([t("bai.hostedSoon")]);
  });

  it("refuses a message one character over the route's limit with nothing sent, and takes one at the limit", async () => {
    const over = link([]);
    const r = recorder();
    new HostedBuddy(() => over).send(turn("a".repeat(HOSTED_MAX_TEXT_CHARS + 1)), r.out);
    await r.ended;
    expect(over.sent).toHaveLength(0);
    expect(r.seen.said).toEqual([t("bai.h.tooLong", { max: HOSTED_MAX_TEXT_CHARS })]);
    const at = link([{ kind: "ok", text: "ok" }]);
    const r2 = recorder();
    // counted by character as the route counts them, so Thai counts once per character
    new HostedBuddy(() => at).send(turn("ก".repeat(HOSTED_MAX_TEXT_CHARS)), r2.out);
    await r2.ended;
    expect(at.sent).toHaveLength(1);
  });

  it("refuses instructions over the route's limit with nothing sent", async () => {
    const l = link([]);
    const r = recorder();
    new HostedBuddy(() => l).send(turn("hi", [], "x".repeat(HOSTED_MAX_SYSTEM_CHARS + 1)), r.out);
    await r.ended;
    expect(l.sent).toHaveLength(0);
    expect(r.seen.end).toBe("error");
  });

  it("Stop drops an answer that comes after it, aborts the request, and ends nothing", async () => {
    let answer: (r: HostedReply) => void = () => {};
    const signals: AbortSignal[] = [];
    const slow: HostedLink = { chat: (_b, signal) => (signals.push(signal), new Promise((res) => (answer = res))) };
    const b = new HostedBuddy(() => slow);
    const r = recorder();
    b.send(turn(), r.out);
    await Promise.resolve();
    await Promise.resolve();
    b.interrupt("buddy");
    expect(signals[0]?.aborted).toBe(true);
    answer({ kind: "ok", text: "too late" });
    await new Promise((res) => setTimeout(res, 0));
    expect(r.seen.said).toEqual([]);
    expect(r.seen.end).toBeNull();
  });

  it("a second message drops the first one's answer, which comes last", async () => {
    const answers: ((r: HostedReply) => void)[] = [];
    const slow: HostedLink = { chat: () => new Promise((res) => answers.push(res)) };
    const b = new HostedBuddy(() => slow);
    const first = recorder();
    const second = recorder();
    b.send(turn("one"), first.out);
    await Promise.resolve();
    b.send(turn("two"), second.out);
    await new Promise((res) => setTimeout(res, 0));
    answers[1]({ kind: "ok", text: "answer two" });
    await second.ended;
    answers[0]({ kind: "ok", text: "answer one" });
    await new Promise((res) => setTimeout(res, 0));
    expect(first.seen.said).toEqual([]);
    expect(second.seen.said).toEqual(["answer two"]);
  });

  it("offers one model and no other level, raises no ask, and takes no file", async () => {
    const b = new HostedBuddy(() => null);
    expect(b.box("buddy")).toMatchObject({ model: HOSTED_MODEL, models: [{ id: HOSTED_MODEL }], approvals: ["default"] });
    expect(() => b.set("buddy", { model: "claude-opus-5-5" })).toThrow();
    expect(() => b.set("buddy", { approval: "bypassPermissions" })).toThrow();
    await expect(b.saveFile("a.txt", new Uint8Array())).rejects.toThrow(/coding agent/);
    expect(b.commands()).toEqual([]);
  });
});

describe("the conversation sent to the allowance", () => {
  it("keeps the newest messages within the route's count, starting with the person", () => {
    const before: BuddyLine[] = [];
    for (let i = 0; i < 150; i++) before.push({ role: i % 2 ? "assistant" : "user", text: `m${i}` });
    const lines = hostedLines(before, "new")!;
    expect(lines.length).toBeLessThanOrEqual(HOSTED_MAX_MESSAGES);
    expect(lines[0].role).toBe("user");
    expect(lines[lines.length - 1]).toEqual({ role: "user", text: "new" });
    expect(lines[lines.length - 2]).toEqual({ role: "assistant", text: "m149" });
  });

  it("stops at an earlier line longer than the route takes, keeping what came after it", () => {
    const lines = hostedLines([{ role: "user", text: "x".repeat(HOSTED_MAX_TEXT_CHARS + 1) }, { role: "assistant", text: "a" }, { role: "user", text: "b" }, { role: "assistant", text: "c" }], "new")!;
    expect(lines).toEqual([{ role: "user", text: "b" }, { role: "assistant", text: "c" }, { role: "user", text: "new" }]);
  });

  it("keeps the new message when it joins an older user message that fills the line (also history kept after Stop)", () => {
    const older = "o".repeat(HOSTED_MAX_TEXT_CHARS);
    const lines = hostedLines([{ role: "user", text: older }], "hi")!;
    expect(lines).toHaveLength(1);
    expect([...lines[0].text]).toHaveLength(HOSTED_MAX_TEXT_CHARS);
    expect(lines[0].text.endsWith("\n\nhi")).toBe(true);
    // a new message that fills the line alone leaves no room for the older text
    expect(hostedLines([{ role: "user", text: older }], "n".repeat(HOSTED_MAX_TEXT_CHARS))).toEqual([{ role: "user", text: "n".repeat(HOSTED_MAX_TEXT_CHARS) }]);
  });

  it("keeps the whole serialized request, instructions and joins included, under the body limit", () => {
    const system = "\u0001".repeat(HOSTED_MAX_SYSTEM_CHARS);
    const before: BuddyLine[] = [];
    for (let r = 0; r < 49; r++) {
      for (let i = 0; i < 1000; i++) before.push({ role: "user", text: "a" });
      before.push({ role: "assistant", text: "b" });
    }
    const lines = hostedLines(before, "hi", system)!;
    expect(new TextEncoder().encode(JSON.stringify({ system, messages: lines })).length).toBeLessThanOrEqual(HOSTED_MAX_BODY_BYTES);
    expect(lines[0].role).toBe("user");
    expect(lines[lines.length - 1].text.endsWith("hi")).toBe(true);
  });

  it("says the words for a message that is too long with the limit in them", () => {
    expect(hostedSaid({ kind: "too_long" })).toContain(String(HOSTED_MAX_TEXT_CHARS));
  });
});

/** A link that streams: each call waits for the test to feed it pieces and to say how it ends. */
function streamingLink() {
  type Call = { body: HostedChat & { requestId: string }; signal: AbortSignal; onText: (text: string) => void; end: (e: HostedEnd) => void };
  const calls: Call[] = [];
  let arrived: () => void = () => {};
  const l: HostedLink & { calls: Call[]; next(): Promise<Call> } = {
    calls,
    chat: async () => {
      throw new Error("a link that streams is never asked for a whole answer");
    },
    stream: (body, signal, onText) =>
      new Promise<HostedEnd>((end) => {
        calls.push({ body, signal, onText, end });
        arrived();
      }),
    next: () => (calls.length ? Promise.resolve(calls[calls.length - 1]) : new Promise<void>((r) => (arrived = r)).then(() => calls[calls.length - 1])),
  };
  return l;
}

/** Lets pending promise callbacks run, so a test can assert what did not happen. */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

describe("Buddy on the allowance, streamed (item 304c)", () => {
  it("shows each piece as it comes, then says the whole answer once, with an id of its own", async () => {
    const l = streamingLink();
    const r = recorder();
    new HostedBuddy(() => l).send(turn("hello"), r.out);
    const call = await l.next();
    expect(call.body.requestId).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(call.body.messages).toEqual([{ role: "user", text: "hello" }]);
    call.onText("Hi ");
    expect(r.seen.steps).toEqual(["Hi "]);
    expect(r.seen.said).toEqual([]);
    call.onText("there");
    call.end({ kind: "done" });
    await r.ended;
    expect(r.seen.steps).toEqual(["Hi ", "there"]);
    expect(r.seen.said).toEqual(["Hi there"]);
    expect(r.seen.end).toBe("done");
    expect(r.seen.ends).toBe(1);
  });

  it("makes a new id for each message, never reusing one", async () => {
    const l = streamingLink();
    const buddy = new HostedBuddy(() => l);
    buddy.send(turn("one"), recorder().out);
    const first = await l.next();
    buddy.send({ ...turn("two"), key: "other" }, recorder().out);
    await settle();
    expect(l.calls).toHaveLength(2);
    expect(l.calls[1].body.requestId).not.toBe(first.body.requestId);
  });

  it("drops a piece and the end that come after Stop, and stops the request", async () => {
    const l = streamingLink();
    const r = recorder();
    const buddy = new HostedBuddy(() => l);
    buddy.send(turn(), r.out);
    const call = await l.next();
    call.onText("Hi");
    buddy.interrupt("buddy");
    expect(call.signal.aborted).toBe(true);
    call.onText(" late");
    call.end({ kind: "done" });
    await settle();
    expect(r.seen.steps).toEqual(["Hi"]);
    expect(r.seen.said).toEqual([]);
    expect(r.seen.ends).toBe(0);
  });

  it("drops a late piece after a switch of workspace, and stops the request", async () => {
    const l = streamingLink();
    const r = recorder();
    let shown = "session-1:workspace-a";
    new HostedBuddy(() => l, () => shown).send(turn(), r.out);
    const call = await l.next();
    call.onText("Hi");
    shown = "session-1:workspace-b";
    call.onText(" from the first workspace");
    expect(call.signal.aborted).toBe(true);
    call.end({ kind: "done" });
    await settle();
    expect(r.seen.steps).toEqual(["Hi"]);
    expect(r.seen.said).toEqual([]);
    expect(r.seen.ends).toBe(0);
  });

  it("stays stopped once a switch stopped it, though the workspace is switched back before the next piece (#883)", async () => {
    const l = streamingLink();
    const r = recorder();
    let shown = "session-1:workspace-a";
    const buddy = new HostedBuddy(() => l, () => shown);
    buddy.send(turn(), r.out);
    const call = await l.next();
    call.onText("Hi");
    shown = "session-1:workspace-b";
    call.onText(" seen in b");
    expect(call.signal.aborted).toBe(true);
    shown = "session-1:workspace-a";
    call.onText(" after coming back");
    call.end({ kind: "done" });
    await settle();
    expect(r.seen.steps).toEqual(["Hi"]);
    expect(r.seen.said).toEqual([]);
    expect(r.seen.ends).toBe(0);
    // The conversation is free for a new message: the stopped run no longer holds it.
    buddy.send(turn("again"), recorder().out);
    await settle();
    expect(l.calls).toHaveLength(2);
  });

  it("drops a late piece after a sign-out, and sends nothing while signed out", async () => {
    const l = streamingLink();
    const r = recorder();
    let shown: string | null = "session-1:workspace-a";
    const buddy = new HostedBuddy(() => l, () => shown);
    buddy.send(turn(), r.out);
    const call = await l.next();
    shown = null;
    call.onText("private words");
    call.end({ kind: "done" });
    await settle();
    expect(call.signal.aborted).toBe(true);
    expect(r.seen.steps).toEqual([]);
    expect(r.seen.ends).toBe(0);

    const after = recorder();
    buddy.send(turn(), after.out);
    await after.ended;
    expect(l.calls).toHaveLength(1);
    expect(after.seen.said).toEqual([t("bai.h.signedOut")]);
  });

  it("keeps what came of a broken, cut or limited answer and says why after it, each in its own words", async () => {
    const cases: [HostedEnd, string][] = [
      [{ kind: "broken" }, t("bai.h.broken")],
      [{ kind: "cut" }, t("bai.h.cut")],
      [{ kind: "limit" }, t("bai.h.limit")],
    ];
    for (const [end, why] of cases) {
      const l = streamingLink();
      const r = recorder();
      new HostedBuddy(() => l).send(turn(), r.out);
      const call = await l.next();
      call.onText("Half an answer");
      call.end(end);
      await r.ended;
      expect(r.seen.said).toEqual([`Half an answer\n\n${why}`]);
      expect(r.seen.end).toBe("error");
    }
  });

  it("says a refusal before the answer began in plain words, a second delivery included", async () => {
    const cases: [HostedEnd, string][] = [
      [{ kind: "refused", status: 409, code: "already_sent" }, t("bai.h.alreadySent")],
      [{ kind: "refused", status: 402, code: "allowance_used" }, t("bai.h.used")],
      [{ kind: "unknown" }, t("bai.h.unknown")],
      [{ kind: "done" }, t("bai.h.unknown")],
    ];
    for (const [end, words] of cases) {
      const l = streamingLink();
      const r = recorder();
      new HostedBuddy(() => l).send(turn(), r.out);
      (await l.next()).end(end);
      await r.ended;
      expect(r.seen.said).toEqual([words]);
      expect(r.seen.end).toBe("error");
    }
  });
});

describe("reading the streamed answer's lines", () => {
  const read = (chunks: string[]) => {
    const texts: string[] = [];
    const lines = new HostedLines((text) => texts.push(text));
    const taken = chunks.map((chunk) => lines.push(chunk));
    return { texts, end: lines.end(), taken };
  };
  const text = (value: string) => `${JSON.stringify({ type: "text", text: value })}\n`;
  const end = (outcome: string) => `${JSON.stringify({ type: "end", outcome })}\n`;

  it("joins a line split across chunks and reads several in one, then the end", () => {
    const whole = text("สวัส") + text("ดีค่ะ") + end("done");
    const got = read([whole.slice(0, 5), whole.slice(5, 30), whole.slice(30)]);
    expect(got.texts).toEqual(["สวัส", "ดีค่ะ"]);
    expect(got.end).toBe("done");
  });

  it("reads cut as cut, and anything else, an unknown outcome included, as broken", () => {
    expect(read([text("a") + end("cut")]).end).toBe("cut");
    expect(read([text("a") + end("stopped")]).end).toBe("broken");
    expect(read([text("a")]).end).toBe("broken");
    expect(read([text("a") + "not json\n" + end("done")])).toMatchObject({ texts: ["a"], end: "broken" });
    expect(read([text("a") + `${JSON.stringify({ type: "other" })}\n` + end("done")]).end).toBe("broken");
  });

  it("reads nothing after the end", () => {
    const got = read([end("done") + text("after"), text("later")]);
    expect(got.texts).toEqual([]);
    expect(got.end).toBe("done");
    expect(got.taken).toEqual([false, false]);
  });

  it("takes a line of exactly the line limit, and stops one byte more at the limit", () => {
    const sized = (bytes: number) => {
      const bare = JSON.stringify({ type: "text", text: "" });
      return JSON.stringify({ type: "text", text: "a".repeat(bytes - bare.length) });
    };
    expect(new TextEncoder().encode(sized(HOSTED_MAX_LINE_BYTES)).byteLength).toBe(HOSTED_MAX_LINE_BYTES);
    expect(read([`${sized(HOSTED_MAX_LINE_BYTES)}\n`, end("done")]).end).toBe("done");
    expect(read([`${sized(HOSTED_MAX_LINE_BYTES + 1)}\n`, end("done")])).toMatchObject({ texts: [], end: "limit" });
    // The same, with the line still arriving.
    expect(read([sized(HOSTED_MAX_LINE_BYTES + 1), `\n${end("done")}`]).end).toBe("limit");
  });

  it("stops an answer past the whole stream's limit at the limit", () => {
    const piece = text("a".repeat(60_000));
    const count = Math.floor(HOSTED_MAX_STREAM_BYTES / piece.length);
    const within = read([...Array.from({ length: count }, () => piece), end("done")]);
    expect(within.end).toBe("done");
    const over = read([...Array.from({ length: count + 1 }, () => piece), end("done")]);
    expect(over.end).toBe("limit");
    expect(over.texts).toHaveLength(count);
  });
});
