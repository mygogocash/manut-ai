// API-level test of the mock bridge (no page): Node's global WebSocket talks the protocol directly.
import { expect, test } from "@playwright/test";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const URL = (token: string) => `ws://127.0.0.1:${MOCK}/?token=${token}`;

type Ev = { event: string; bot: string; [k: string]: any };

class Client {
  ws!: WebSocket;
  events: Ev[] = [];
  private seq = 0;
  private waiting = new Map<string, (m: any) => void>();
  private watchers: (() => void)[] = [];

  static async open(token = "e2e", port = MOCK): Promise<Client> {
    const c = new Client();
    c.ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
    c.ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.event) {
        c.events.push(msg);
        c.watchers.slice().forEach((w) => w());
      } else if (msg.id && c.waiting.has(msg.id)) {
        c.waiting.get(msg.id)!(msg);
        c.waiting.delete(msg.id);
      }
    };
    await new Promise<void>((res, rej) => {
      c.ws.onopen = () => res();
      c.ws.onerror = () => rej(new Error("websocket error"));
    });
    return c;
  }

  req(op: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = `t${++this.seq}`;
    return new Promise((res) => {
      this.waiting.set(id, res);
      this.ws.send(JSON.stringify({ id, op, ...params }));
    });
  }
  async ok(op: string, params: Record<string, unknown> = {}) {
    const r = await this.req(op, params);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.result;
  }
  waitFor(pred: (e: Ev) => boolean, ms = 8000): Promise<Ev> {
    return new Promise((res, rej) => {
      const check = () => {
        const hit = this.events.find(pred);
        if (hit) {
          this.watchers = this.watchers.filter((w) => w !== check);
          clearTimeout(timer);
          res(hit);
        }
      };
      const timer = setTimeout(() => {
        this.watchers = this.watchers.filter((w) => w !== check);
        rej(new Error(`timed out; saw ${this.events.map((e) => e.event).join(",")}`));
      }, ms);
      this.watchers.push(check);
      check();
    });
  }
  close() {
    this.ws.close();
  }
}

test.describe.configure({ mode: "serial" });

let c: Client;
test.beforeEach(async () => {
  c = await Client.open();
  await c.ok("mock.reset");
  c.events.length = 0;
});
test.afterEach(() => c.close());

test("hello, bots and seeded data", async () => {
  const hello = await c.ok("hello");
  expect(hello).toMatchObject({ bridge: "mock", version: "0.1.0" });
  const { bots } = await c.ok("bots.list");
  expect(bots.map((b: any) => [b.name, b.display_name])).toEqual([["kami", "Kami"], ["friren", "Friren"], ["default", "Hermes"], ["omh-tui", "OMH TUI"]]);
  expect(bots[0]).toMatchObject({ model: "Opus 5.5", provider: "claude-proxy", running: true, status: "online" });

  const chat = await c.ok("chat.open", { bot: "kami" });
  expect(chat.messages.length).toBeGreaterThanOrEqual(2);
  expect(chat.messages.length).toBeLessThanOrEqual(7); // the mention answer and the three link-chip messages included
  expect(chat.messages[0]).toMatchObject({ role: "user" });
  expect(chat).toMatchObject({ model: "Opus 5.5", provider: "claude-proxy", running: false });

  const { sessions } = await c.ok("elsewhere.list", { bot: "kami" });
  expect(sessions.map((s: any) => [s.source, s.place, s.title])).toEqual([
    ["slack", "#og-dev", "gateway 502 on /v1/responses"],
    ["discord", "#cron", "OpenMausBot 조사후 브리핑"],
    ["discord", "#oh-my-hermes", "PR #2657 review"],
  ]);
  expect(sessions.every((s: any) => typeof s.url === "string" && s.url)).toBe(true);
  expect(sessions[0].running).toBe(true);
  expect(sessions.every((s: any) => s.label)).toBe(true);

  const peek = await c.ok("elsewhere.peek", { bot: "kami", session_id: sessions[0].id });
  expect(peek.messages).toHaveLength(4);
  expect(peek.total).toBeGreaterThan(4);

  // link chips: channel names by id, as the bridge reads them from the bot's own sessions
  const { places } = await c.ok("links.places", { bot: "kami" });
  expect(places.slack).toMatchObject({ C0BLC924P1P: "#docs-agent" });
  expect(places.discord).toEqual({ "1544259371528232980": "#cron" });
  expect((await c.ok("links.places", { bot: "friren" })).places).toEqual({ slack: {}, discord: {} });

  const { routines } = await c.ok("routines.list", { bot: "kami" });
  expect(routines.map((r: any) => [r.name, r.schedule])).toEqual([["Repo watch", "Daily 09:00"], ["OG digest", "Weekly (Mon 09:00)"]]);

  const opts = await c.ok("models.options", { bot: "kami" });
  expect(opts.reasoning_levels).toEqual(["none", "low", "medium", "high", "xhigh"]);
  const set = await c.ok("chat.set_model", { bot: "kami", reasoning: "low" });
  expect(set).toMatchObject({ model: "Opus 5.5", reasoning: "low" });
});

test("errors are replies, not crashes", async () => {
  expect((await c.req("nope")).error.code).toBe("unknown_op");
  expect((await c.req("chat.open", { bot: "ghost" })).error.code).toBe("unknown_bot");
  expect((await c.req("chat.send", { bot: "kami" })).error.code).toBe("bad_request");
  c.ws.send("not json");
  await c.ok("hello"); // still alive
});

test("a wrong token is refused", async () => {
  const bad = new WebSocket(URL("wrong"));
  const outcome = await new Promise<string>((res) => {
    bad.onopen = () => res("open");
    bad.onerror = () => res("refused");
    bad.onclose = () => res("refused");
  });
  expect(outcome).toBe("refused");
});

// mock.move: the bridge goes and comes back on a new port, and the first port then takes no WebSocket. The way back is a plain GET on the first
// port, which needs no WebSocket and no memory of the port the bridge moved to, so a Playwright worker started again after a failure, which
// has neither (it starts with nothing, against the same stand-in bridge), can still put the bridge back before its first call
// (CodeRabbit, 5 Dec 2026).
const unmoveUrl = (token: string) => `http://127.0.0.1:${MOCK}/mock/unmove?token=${token}`;
/** The status of a plain GET, with its body read so the connection is let go. */
const statusOf = async (url: string) => {
  const reply = await fetch(url);
  await reply.text();
  return reply.status;
};
/** Whether a WebSocket to `url` opens: a server that drops the upgrade, or is not listening, is "refused". */
const connects = (url: string) =>
  new Promise<"open" | "refused">((res) => {
    const ws = new WebSocket(url);
    ws.onopen = () => {
      ws.close();
      res("open");
    };
    ws.onerror = () => res("refused");
    ws.onclose = () => res("refused");
  });

test("a plain GET on the first port brings the bridge back after mock.move, with no WebSocket and no memory of the port it moved to", async () => {
  await c.ok("mock.team", { on: true }); // some state, to see that the way back keeps it as `mock.move {on: false}` does (a reset would not)
  const { port } = await c.ok("mock.move", { on: true });
  const moved = `ws://127.0.0.1:${port}/?token=e2e`;
  try {
    // the bridge has gone from the first port, which takes no WebSocket, and is on the new one
    expect(await connects(URL("e2e"))).toBe("refused");
    expect(await connects(moved)).toBe("open");
    // the way back wants the bridge's token, as a WebSocket does, and a wrong one moves nothing
    expect(await statusOf(unmoveUrl("wrong"))).toBe(403);
    expect(await connects(URL("e2e"))).toBe("refused");
    // the right one puts it back, and answers that it did
    expect(await statusOf(unmoveUrl("e2e"))).toBe(200);
  } finally {
    // whatever failed above, the bridge must not stay moved for the specs after this one, which could not reach it to put it back
    await statusOf(unmoveUrl("e2e"));
  }
  // a WebSocket control call on the first port answers again, with the state the bridge had before it moved
  const again = await Client.open();
  try {
    expect((await again.ok("team.state")).members).toContain("kami");
  } finally {
    again.close();
  }
  // and the listener it moved to is let go
  await expect.poll(() => connects(moved)).toBe("refused");
});

test("a plain GET /mock/unmove on a bridge that was not moved changes nothing: it answers 200, drops no connection and keeps the state", async () => {
  await c.ok("mock.team", { on: true });
  expect(await statusOf(unmoveUrl("e2e"))).toBe(200);
  // the connection this spec holds was not dropped, and the team is still on
  expect((await c.ok("team.state")).members).toContain("kami");
  // anything else asked of the first port without a WebSocket is still told that it takes WebSockets only, and the way back wants its token
  expect(await statusOf(`http://127.0.0.1:${MOCK}/`)).toBe(426);
  expect(await statusOf(unmoveUrl("wrong"))).toBe(403);
});

test("chat.send plays the scripted turn", async () => {
  const { input_id } = await c.ok("chat.send", { bot: "kami", text: "check the gateway logs" });
  expect(input_id).toBeTruthy();
  await c.waitFor((e) => e.event === "turn.end");
  const names = c.events.map((e) => e.event);
  expect(names[0]).toBe("bot.status");
  expect(names).toContain("turn.start");
  expect(names).toContain("status");
  expect(names.filter((n) => n === "tool.start")).toHaveLength(4);
  expect(names.filter((n) => n === "tool.end")).toHaveLength(4);
  expect(names.filter((n) => n === "skill")).toEqual(["skill"]);
  expect(c.events.find((e) => e.event === "skill")!.name).toBe("plan");
  expect(names.filter((n) => n === "delta").length).toBeGreaterThanOrEqual(2);
  const msg = c.events.find((e) => e.event === "message")!;
  const streamed = c.events.filter((e) => e.event === "delta").map((e) => e.text).join("");
  expect(msg.text).toBe(streamed);
  expect(c.events.find((e) => e.event === "turn.end")).toMatchObject({ bot: "kami", outcome: "done" });
  expect(names.indexOf("turn.start")).toBeLessThan(names.indexOf("tool.start"));
  expect(names.indexOf("message")).toBeLessThan(names.indexOf("turn.end"));
  for (const t of c.events.filter((e) => e.event === "tool.start")) {
    expect(c.events.some((e) => e.event === "tool.end" && e.tool_id === t.tool_id)).toBe(true);
  }

  const chat = await c.ok("chat.open", { bot: "kami" });
  expect(chat.messages.at(-2)).toMatchObject({ role: "user", text: "check the gateway logs" });
  expect(chat.messages.at(-1)).toMatchObject({ role: "assistant", id: msg.id });
});

test("approval: deny ends the turn interrupted, with no tool.end", async () => {
  await c.ok("chat.send", { bot: "kami", text: "/approve clean up" });
  const ask = await c.waitFor((e) => e.event === "approval.request");
  expect(ask).toMatchObject({ bot: "kami", command: "rm -rf ./build" });
  expect(ask.choices).toContain("deny");
  await c.ok("approval.respond", { bot: "kami", request_id: ask.request_id, choice: "deny" });
  const end = await c.waitFor((e) => e.event === "turn.end");
  expect(end.outcome).toBe("interrupted");
  await new Promise((r) => setTimeout(r, 800));
  expect(c.events.some((e) => e.event === "tool.end")).toBe(false);
  expect(c.events.filter((e) => e.event === "turn.end")).toHaveLength(1);
  expect((await c.req("approval.respond", { bot: "kami", request_id: ask.request_id, choice: "deny" })).error.code).toBe("not_found");
});

test("approval: allow runs the command and finishes", async () => {
  await c.ok("chat.send", { bot: "kami", text: "/approve" });
  const ask = await c.waitFor((e) => e.event === "approval.request");
  await c.ok("approval.respond", { bot: "kami", request_id: ask.request_id, choice: "once" });
  const end = await c.waitFor((e) => e.event === "turn.end");
  expect(end.outcome).toBe("done");
  expect(c.events.some((e) => e.event === "tool.end")).toBe(true);
});

test("clarify asks, then continues on the answer", async () => {
  await c.ok("chat.send", { bot: "friren", text: "/clarify" });
  const q = await c.waitFor((e) => e.event === "clarify.request");
  expect(q).toMatchObject({ bot: "friren", choices: ["staging", "production"] });
  await c.ok("clarify.respond", { bot: "friren", request_id: q.request_id, answer: "staging" });
  const msg = await c.waitFor((e) => e.event === "message");
  expect(msg.text).toContain("staging");
  await c.waitFor((e) => e.event === "turn.end");
});

test("interrupt ends a running turn", async () => {
  await c.ok("chat.send", { bot: "kami", text: "long job" });
  await c.waitFor((e) => e.event === "tool.start");
  await c.ok("chat.interrupt", { bot: "kami" });
  const end = await c.waitFor((e) => e.event === "turn.end");
  expect(end.outcome).toBe("interrupted");
  await new Promise((r) => setTimeout(r, 600));
  expect(c.events.some((e) => e.event === "message")).toBe(false);
});

test("mock.calls records chat.send without any session id; mock.emit broadcasts", async () => {
  await c.ok("chat.send", { bot: "default", text: "hello there" });
  await c.ok("elsewhere.list", { bot: "kami" });
  const { calls } = await c.ok("mock.calls");
  const sends = calls.filter((x: any) => x.op === "chat.send");
  expect(sends).toHaveLength(1);
  expect(sends[0].params).toEqual({ bot: "default", text: "hello there" });
  expect(Object.keys(sends[0].params).some((k) => /session/i.test(k))).toBe(false);
  expect(calls.map((x: any) => x.op)).toEqual(["chat.send", "elsewhere.list"]);

  await c.ok("mock.emit", { events: [{ event: "elsewhere.update", bot: "kami" }] });
  await c.waitFor((e) => e.event === "elsewhere.update");

  await c.ok("mock.reset");
  expect((await c.ok("mock.calls")).calls).toEqual([]);
});

// My team (item 327): what a spec leans on when it takes a member off the team, brings it back, or has two shops. The team ops are the
// connected runtime's, and the bridge stands in for them, so the stand-in has to behave as they do or a spec proves nothing.
const approvedRemoval = async (member: string) => {
  const approval = await c.ok("team.removal", { member });
  await c.ok("team.removalDecision", { approval, approve: true });
  await c.ok("team.remove", { member, approval: approval.id });
};
const botNamed = async (name: string) => ((await c.ok("bots.list")).bots as any[]).find((b) => b.name === name);

test("a member taken off the team stops its turn and what waits behind it, so no timer calls back into a roster it has left", async () => {
  await c.ok("mock.team", { on: true });
  // a recorded answer that, 320 ms into its turn, makes a thread for the bot: a call that needs the bot to be on the roster
  await c.ok("mock.answer", { bot: "friren", text: 'Splitting this off.\n```manut-thread {"title":"Count the candles","task":"Count what is left"}```' });
  // the turn is held where it is until the removal is made, so its 320 ms step cannot fall due first on a slow machine, and the spec then
  // says the same on every one (CodeRabbit, 5 Dec 2026)
  await c.ok("mock.hold", { on: true });
  await c.ok("chat.send", { bot: "friren", text: "split" });
  await c.ok("chat.send", { bot: "friren", text: "and then this" }); // behind the first
  await approvedRemoval("friren");
  const end = await c.waitFor((e) => e.event === "turn.end" && e.bot === "friren");
  expect(end.outcome).toBe("interrupted");
  // the hold ends, and a step of the turn that ended would now be due: past the moment the scripted turn would have made its thread, and
  // past the moment the queued message would have started its own
  await c.ok("mock.hold", { on: false });
  await new Promise((r) => setTimeout(r, 800));
  // the bridge still serves (a timer that threw would have stopped it), the member is not on the roster, and nothing ran for it after the stop
  expect(((await c.ok("bots.list")).bots as any[]).map((b) => b.name)).not.toContain("friren");
  expect(c.events.filter((e) => e.event === "turn.start" && e.bot === "friren")).toHaveLength(1);
  expect(c.events.filter((e) => e.event === "turn.end" && e.bot === "friren")).toHaveLength(1);
  expect(c.events.some((e) => e.event === "thread.split" || e.event === "thread.added")).toBe(false);
  // its history stays for Undo
  await c.ok("team.add", { member: "friren" });
  const chat = await c.ok("chat.open", { bot: "friren" });
  expect(chat.messages.some((m: any) => m.role === "user" && m.text === "split")).toBe(true);
});

// A member taken off the team is told its asks are over, as a thread that is removed tells its own: an ask the app still draws would otherwise
// wait for an answer nobody can give, and `endTurn` forgets an ask without a word, which is right for a turn that ends by itself and not for one
// that is taken away (CodeRabbit, 5 Dec 2026).
test("a member taken off the team has the asks it was holding told they are cancelled, in the main chat and in a folder chat, before their turns end, and no ask's timer fires afterwards", async () => {
  await c.ok("mock.team", { on: true });
  // an ask in a folder chat, which waits for an answer
  const { session } = await c.ok("folder.open", { bot: "friren", cwd: "/tmp/shop" });
  await c.ok("chat.send", { bot: "friren", session, text: "/approve" });
  const inFolder = await c.waitFor((e) => e.event === "approval.request" && e.bot === "friren" && e.session === session);
  // and one in the main chat that would give up by itself if it were left: its moment is held by the test, so the removal, three calls away,
  // is made first on any machine, and the moment is let come after it (CodeRabbit, 5 Dec 2026)
  const { request_id } = await c.ok("mock.ask", { bot: "friren", kind: "approval", timeout_ms: "held" });
  await approvedRemoval("friren");
  const told = c.events.filter((e) => e.event === "prompt.expired");
  expect(told).toHaveLength(2);
  expect(told).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ bot: "friren", request_id, reason: "cancelled" }),
      expect.objectContaining({ bot: "friren", session, request_id: inFolder.request_id, reason: "cancelled" }),
    ]),
  );
  // each is told before the turn that held it ends
  for (const e of told) {
    const sameLane = (x: Ev) => x.bot === e.bot && x.session === e.session;
    expect(c.events.indexOf(e)).toBeLessThan(c.events.findIndex((x) => x.event === "turn.end" && sameLane(x)));
  }
  // the main chat's ask's moment to give up comes now, and finds it cancelled: it says nothing more
  expect((await c.ok("mock.expire", { request_id })).expired).toBe(false);
  expect(c.events.filter((e) => e.event === "prompt.expired")).toHaveLength(2);
  expect(c.events.some((e) => e.event === "message")).toBe(false);
});

test("an ask left pending when its turn is stopped is not told as expired: only a lane that is taken away tells its asks", async () => {
  await c.ok("chat.send", { bot: "kami", text: "/approve clean up" });
  await c.waitFor((e) => e.event === "approval.request");
  await c.ok("chat.interrupt", { bot: "kami" });
  const end = await c.waitFor((e) => e.event === "turn.end" && e.bot === "kami");
  expect(end.outcome).toBe("interrupted");
  expect(c.events.some((e) => e.event === "prompt.expired")).toBe(false);
});

test("a member taken off the team comes back as it left, with its own model; only a member made from its template takes the lead's", async () => {
  await c.ok("mock.team", { on: true });
  const lead = await botNamed("default");
  const before = await botNamed("friren");
  expect(before.model).toBe("Sonnet 5.5");
  expect(before.model).not.toBe(lead.model);
  await approvedRemoval("friren");
  expect(await botNamed("friren")).toBeUndefined();
  await c.ok("team.add", { member: "friren" });
  // the whole record, not the template's and not the lead's
  expect(await botNamed("friren")).toEqual(before);
  // a role added for the first time starts on the lead's model
  await c.ok("team.add", { member: "pim" });
  expect((await botNamed("pim")).model).toBe(lead.model);
  // and keeps what it was given afterwards, through a removal and an Undo
  await c.ok("chat.set_model", { bot: "pim", model: "Opus 5.5" });
  await approvedRemoval("pim");
  await c.ok("team.add", { member: "pim" });
  expect((await botNamed("pim")).model).toBe("Opus 5.5");
});

test("a held ask gives up only when the test says, once, as an ask with a timer does (CodeRabbit, 5 Dec 2026)", async () => {
  const { request_id } = await c.ok("mock.ask", { bot: "kami", kind: "approval", timeout_ms: "held" });
  await new Promise((r) => setTimeout(r, 200));
  expect(c.events.some((e) => e.event === "prompt.expired")).toBe(false);
  expect((await c.ok("mock.expire", { request_id })).expired).toBe(true);
  const told = await c.waitFor((e) => e.event === "prompt.expired" && e.request_id === request_id);
  expect(told.reason).toBe("timeout");
  await c.waitFor((e) => e.event === "turn.end" && e.bot === "kami");
  // a second word for the same moment finds nothing left to give up
  expect((await c.ok("mock.expire", { request_id })).expired).toBe(false);
});

test("a member added from its template and renamed to nothing goes back to its template's name, not to a name that is not one (CodeRabbit, 5 Dec 2026)", async () => {
  await c.ok("mock.team", { on: true });
  await c.ok("team.add", { member: "pim" });
  expect((await c.ok("bots.rename", { bot: "pim", name: "Mali" })).display_name).toBe("Mali");
  expect((await c.ok("bots.rename", { bot: "pim", name: "" })).display_name).toBe("Pim");
  expect((await botNamed("pim")).display_name).toBe("Pim");
  // a seeded member keeps the fallback it had
  expect((await c.ok("bots.rename", { bot: "friren", name: "" })).display_name).toBe("Friren");
});

test("a member made from its template starts on the lead's model as it is now, which chat.set_model moves, not the one the lead began with", async () => {
  await c.ok("mock.team", { on: true });
  const began = (await botNamed("default")).model;
  const moved = began === "Opus 5.5" ? "Sonnet 5.5" : "Opus 5.5";
  await c.ok("chat.set_model", { bot: "default", model: moved });
  expect((await botNamed("default")).model).toBe(moved);
  await c.ok("team.add", { member: "pim" });
  expect((await botNamed("pim")).model).toBe(moved);
  expect((await botNamed("pim")).model).not.toBe(began);
});

// A turn that ends by itself takes the next message off the queue and starts it a moment later (`mock.startDelay`). An interrupt is not that:
// it drops what waits, as a person pressing Stop does. So these specs let the first turn end on its own, with the hold on until both
// messages are in and the first has its short recorded answer. The start of the message taken off the queue then waits at the gate
// (`mock.startHold`) from the moment its delay is over, so the removal and the Undo are made while it waits, whatever the speed of the
// machine, and not inside a delay that a slow one could outrun; the spec then lets it go and reads whether it ran (CodeRabbit, 5 Dec 2026).
/** How many messages wait at the gate now; asking also closes it. */
const startsWaiting = async () => (await c.ok("mock.startHold", { on: true })).waiting as number;
const queuedBehindOne = async (member: string, answers = ["Done."]) => {
  await c.ok("mock.startHold", { on: true });
  await c.ok("mock.hold", { on: true });
  for (const text of answers) await c.ok("mock.answer", { bot: member, text });
  await c.ok("chat.send", { bot: member, text: "first" });
  await c.ok("chat.send", { bot: member, text: "second" }); // behind the first
  await c.ok("mock.hold", { on: false });
  // the first turn runs to its end, which takes the second off the queue, and its start waits at the gate once its delay is over
  await expect.poll(startsWaiting).toBe(1);
};
const turnsStarted = (member: string) => c.events.filter((e) => e.event === "turn.start" && e.bot === member);

test("a message taken off the queue starts its own turn when the gate lets it go, while its member stays on the team", async () => {
  await queuedBehindOne("friren");
  expect(turnsStarted("friren")).toHaveLength(1);
  await c.ok("mock.startHold", { on: false });
  await c.waitFor(() => turnsStarted("friren").length === 2);
});

test("mock.startDelay is how long a message taken off the queue waits before its own turn starts, with no gate", async () => {
  await c.ok("mock.startDelay", { ms: 300 });
  await c.ok("mock.hold", { on: true });
  await c.ok("mock.answer", { bot: "friren", text: "Done." });
  await c.ok("chat.send", { bot: "friren", text: "first" });
  await c.ok("chat.send", { bot: "friren", text: "second" });
  await c.ok("mock.hold", { on: false });
  await c.waitFor(() => turnsStarted("friren").length === 2);
  // the wait is read from the bridge, which measured it, and not from when this worker happened to look (CodeRabbit, 5 Dec 2026)
  const { ms, waited } = await c.ok("mock.startDelay");
  expect(ms).toBe(300);
  expect(waited).toBeGreaterThanOrEqual(300);
});

test("a message taken off the queue starts no turn for a member who was taken off the team and put back before it was due: it left with the member's lane", async () => {
  await c.ok("mock.team", { on: true });
  await queuedBehindOne("friren");
  await approvedRemoval("friren");
  await c.ok("team.add", { member: "friren" }); // Undo: the member is back, as another record
  // the removal took the waiting start with the rest of what the lane had waiting, so there is nothing for the gate to let go
  expect(await startsWaiting()).toBe(0);
  await c.ok("mock.startHold", { on: false });
  expect(turnsStarted("friren")).toHaveLength(1);
  // the bridge still serves, and the member is on the team as the Undo left it
  expect(await botNamed("friren")).toBeDefined();
});

test("a message taken off the queue starts no turn for a member who is off the team when it is due", async () => {
  await c.ok("mock.team", { on: true });
  await queuedBehindOne("friren");
  await approvedRemoval("friren");
  expect(await startsWaiting()).toBe(0);
  await c.ok("mock.startHold", { on: false });
  expect(turnsStarted("friren")).toHaveLength(1);
  expect(await botNamed("friren")).toBeUndefined();
});

// The lane belongs to the message taken off the queue from that moment until its turn starts. With the lane free in between, a message sent
// then started at once, before the one that was taken off the queue ahead of it, and that one's start then came on top of it and left it
// with no end (CodeRabbit, 5 Dec 2026). A folder chat's answer names the message it answers, so there the order is read from the answers.
test("a message sent after another was taken off the queue and before that one's turn starts waits behind it: a folder chat's turns run in the order its messages were sent", async () => {
  const { session } = await c.ok("folder.open", { bot: "friren", cwd: "/tmp/shop" });
  const answered = () => c.events.filter((e) => e.event === "message" && e.session === session).map((e) => String(e.text).split(": ").pop());
  await c.ok("mock.startHold", { on: true });
  // the first turn is held until both are sent, so it cannot end in between and leave the second to start directly (CodeRabbit, 5 Dec 2026)
  await c.ok("mock.hold", { on: true });
  await c.ok("chat.send", { bot: "friren", session, text: "first" });
  await c.ok("chat.send", { bot: "friren", session, text: "second", queued: true });
  await c.ok("mock.hold", { on: false });
  // the first turn ends by itself, which takes the second off the queue, and its start waits at the gate
  await expect.poll(startsWaiting).toBe(1);
  await c.ok("chat.send", { bot: "friren", session, text: "third", queued: true });
  // the lane is the second's: nothing started for the third, which waits in the queue behind it
  expect(turnsStarted("friren")).toHaveLength(1);
  await c.ok("mock.startHold", { on: false });
  const lane = () => c.events.filter((e) => e.session === session && (e.event === "turn.start" || e.event === "turn.end")).map((e) => e.event);
  await c.waitFor(() => lane().length === 6, 5000);
  expect(answered()).toEqual(["first", "second", "third"]);
  // one turn at a time on the lane: each ended before the next started
  expect(lane()).toEqual(["turn.start", "turn.end", "turn.start", "turn.end", "turn.start", "turn.end"]);
});

test("a message sent after another was taken off the queue and before that one's turn starts waits behind it in the main chat too: three turns, each answered once, one after another", async () => {
  await queuedBehindOne("friren", ["Answer 1.", "Answer 2.", "Answer 3."]);
  await c.ok("chat.send", { bot: "friren", text: "third" });
  expect(turnsStarted("friren")).toHaveLength(1);
  await c.ok("mock.startHold", { on: false });
  await c.waitFor(() => c.events.filter((e) => e.event === "turn.end" && e.bot === "friren").length === 3, 5000);
  // the recorded answers go to the turns in the order the turns start, and a turn that another started on top of loses its end and its answer
  expect(c.events.filter((e) => e.event === "message" && e.bot === "friren").map((e) => e.text)).toEqual(["Answer 1.", "Answer 2.", "Answer 3."]);
  const lane = c.events.filter((e) => e.bot === "friren" && (e.event === "turn.start" || e.event === "turn.end")).map((e) => e.event);
  expect(lane).toEqual(["turn.start", "turn.end", "turn.start", "turn.end", "turn.start", "turn.end"]);
});

// What a lane has waiting goes when the lane's queue is dropped, and the message taken off the queue whose start waits at the gate is part of it.
// Without that it would start a turn after Stop, in a folder chat that was closed, on a thread that was removed, or on a bridge that was reset
// (CodeRabbit, 5 Dec 2026).
const behindOneInAFolder = async (kind: "folder" | "thread") => {
  const opened = kind === "folder" ? await c.ok("folder.open", { bot: "friren", cwd: "/tmp/shop" }) : await c.ok("thread.create", { bot: "friren", title: "Count the candles" });
  const session = (kind === "folder" ? opened.session : opened.thread) as string;
  await c.ok("mock.startHold", { on: true });
  // held while both are sent, as above, so the first cannot end before the second is queued
  await c.ok("mock.hold", { on: true });
  await c.ok("chat.send", { bot: "friren", session, text: "first" });
  await c.ok("chat.send", { bot: "friren", session, text: "second", queued: true });
  await c.ok("mock.hold", { on: false });
  await expect.poll(startsWaiting).toBe(1);
  return session;
};
/** The lane's waiting message is gone: nothing is at the gate, and lifting it starts no turn. */
const nothingStarts = async () => {
  expect(await startsWaiting()).toBe(0);
  await c.ok("mock.startHold", { on: false });
  expect(turnsStarted("friren")).toHaveLength(1);
};

test("Stop in the main chat drops the message taken off the queue whose turn has not started, as it drops the queue", async () => {
  await queuedBehindOne("friren");
  await c.ok("chat.interrupt", { bot: "friren" });
  await nothingStarts();
});

test("Stop in a folder chat drops the message taken off the queue whose turn has not started", async () => {
  const session = await behindOneInAFolder("folder");
  await c.ok("chat.interrupt", { bot: "friren", session });
  await nothingStarts();
});

test("closing a folder chat drops the message taken off the queue whose turn has not started", async () => {
  const session = await behindOneInAFolder("folder");
  await c.ok("folder.close", { bot: "friren", session });
  await nothingStarts();
});

test("removing a thread drops the message taken off the queue whose turn has not started", async () => {
  const thread = await behindOneInAFolder("thread");
  await c.ok("thread.remove", { bot: "friren", thread });
  await nothingStarts();
});

test("a reset drops the message taken off the queue whose turn has not started", async () => {
  await queuedBehindOne("friren");
  await c.ok("mock.reset");
  c.events.length = 0;
  expect(await startsWaiting()).toBe(0);
  await c.ok("mock.startHold", { on: false });
  expect(turnsStarted("friren")).toHaveLength(0);
});

test("mock.hold keeps a scripted turn where it is, past the moment its steps are due, and the turn goes on when the hold ends", async () => {
  await c.ok("mock.answer", { bot: "friren", text: "Done." });
  await c.ok("mock.hold", { on: true });
  await c.ok("chat.send", { bot: "friren", text: "hello" });
  await c.waitFor((e) => e.event === "turn.start" && e.bot === "friren");
  await new Promise((r) => setTimeout(r, 600)); // past the 320 ms the recorded answer ends at
  expect(c.events.some((e) => ["delta", "message", "turn.end"].includes(e.event) && e.bot === "friren")).toBe(false);
  await c.ok("mock.hold", { on: false });
  await c.waitFor((e) => e.event === "turn.end" && e.bot === "friren");
  expect(c.events.some((e) => e.event === "message" && e.bot === "friren")).toBe(true);
});

// A step that falls due while the hold is on waits, and the steps that waited run when it ends in the order they fell due. Each one used to look
// again on a timer of its own, so the one whose timer came first after the hold ended ran first, whatever its time: a last step that ends the
// turn could run before the steps ahead of it and take them with it, or two steps could swap places (CodeRabbit, 5 Dec 2026). A delegating
// turn has eight steps in its first 600 ms, which is enough for the old order to be lost almost every time.
test("mock.hold keeps the steps that waited in the order they fell due: when it ends the turn goes on as scripted, and no later step runs before an earlier one", async () => {
  const shape = () => {
    const own = c.events.filter((e) => e.bot === "kami");
    const from = own.findIndex((e) => e.event === "turn.start");
    const to = own.findIndex((e) => e.event === "turn.end");
    return own.slice(from, to < 0 ? undefined : to + 1).map((e) => (e.state ? `${e.event}:${e.state}` : e.event));
  };
  await c.ok("mock.hold", { on: true });
  await c.ok("chat.send", { bot: "kami", text: "/delegate" });
  await c.waitFor((e) => e.event === "turn.start" && e.bot === "kami");
  await new Promise((r) => setTimeout(r, 750)); // past the 600 ms at which the last of the turn's eight steps falls due, so every one of them waits
  expect(shape()).toEqual(["turn.start"]);
  await c.ok("mock.hold", { on: false });
  await c.waitFor((e) => e.event === "turn.end" && e.bot === "kami");
  expect(shape()).toEqual([
    "turn.start",
    "tool.start",
    "subagent:queued",
    "subagent:queued",
    "subagent:running",
    "subagent:running",
    "tool.end",
    "subagent:thinking",
    "subagent:thinking",
    "subagent:running",
    "subagent:running",
    "message",
    "turn.end",
  ]);
});

test("mock.hold, mock.startHold and mock.startDelay: a reset lifts both holds and puts the delay back, and a delay is a whole number of milliseconds", async () => {
  await c.ok("mock.hold", { on: true });
  await c.ok("mock.startHold", { on: true });
  await c.ok("mock.startDelay", { ms: 5000 });
  expect((await c.req("mock.startDelay", { ms: -1 })).error.code).toBe("bad_request");
  expect((await c.req("mock.startDelay", { ms: 1.5 })).error.code).toBe("bad_request");
  await c.ok("mock.reset");
  c.events.length = 0;
  // the delay is back to 50 ms, read from the bridge: a test that only waited for the start would pass a kept 5 seconds too (CodeRabbit, 5 Dec 2026)
  expect(await c.ok("mock.startDelay")).toEqual({ ms: 50, waited: null });
  // and a message taken off a queue starts by itself, with no gate, after about that
  await c.ok("mock.hold", { on: true });
  await c.ok("mock.answer", { bot: "friren", text: "Done." });
  await c.ok("chat.send", { bot: "friren", text: "first" });
  await c.ok("chat.send", { bot: "friren", text: "second" });
  await c.ok("mock.hold", { on: false });
  await c.waitFor(() => turnsStarted("friren").length === 2);
  expect((await c.ok("mock.startDelay")).waited).toBeLessThan(5000);
  // a turn that is not held runs to its end by itself
  await c.ok("chat.send", { bot: "kami", text: "check the gateway logs" });
  await c.waitFor((e) => e.event === "turn.end" && e.bot === "kami");
});

test("mock.startHold answers how many messages wait at the gate, and lifting it starts them before it answers", async () => {
  expect(await startsWaiting()).toBe(0);
  await queuedBehindOne("friren");
  expect(turnsStarted("friren")).toHaveLength(1);
  // lifting the gate starts the turn inside the call: its events are on the socket before the answer, so nothing here has to wait for them
  expect(await c.ok("mock.startHold", { on: false })).toEqual({ waiting: 0 });
  expect(turnsStarted("friren")).toHaveLength(2);
});

test("an add whose reply is lost makes the member and then refuses, once; a second add of the member is refused as it is there (CodeRabbit, 5 Dec 2026)", async () => {
  await c.ok("mock.team", { on: true });
  await c.ok("mock.teamRefuse", { which: "team.add", code: "unavailable", message: "No reply from the API.", after: true });
  const lost = await c.req("team.add", { member: "pim" });
  expect(lost.ok).toBe(false);
  expect(lost.error).toMatchObject({ code: "unavailable", message: "No reply from the API." });
  // the refusal is the reply's: the team has the member, and the team as read again says so
  expect(await botNamed("pim")).toBeDefined();
  expect((await c.ok("team.state")).members).toContain("pim");
  // the refusal was for one call, and the member is there: a second add is refused as the runtime refuses it
  expect((await c.req("team.add", { member: "pim" })).error.code).toBe("not_found");
});

test("a reply lost after the change is for the add only: any other op is refused when it is asked for", async () => {
  await c.ok("mock.team", { on: true });
  expect((await c.req("mock.teamRefuse", { which: "team.pause", code: "unavailable", after: true })).error.code).toBe("bad_request");
  // and a refusal that is not marked refuses before anything is done, as it always did
  await c.ok("mock.teamRefuse", { which: "team.add", code: "internal", message: "no" });
  expect((await c.req("team.add", { member: "pim" })).error.code).toBe("internal");
  expect(await botNamed("pim")).toBeUndefined();
});

test("the team ops act on the shop the runtime shows: each shop has the pause it was given, and a switch shows the other's", async () => {
  const a = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
  const b = { id: "pilot:b", name: "Ran Dok", owner: "Fon", role: "owner" };
  await c.ok("mock.shops", { shops: [a, b], current: a.id });
  await c.ok("mock.team", { on: true, shops: { [a.id]: { paused: true }, [b.id]: { paused: false } } });
  // A is paused with the members flagged, as a team-wide pause flags them; B is not
  expect(await c.ok("team.state")).toMatchObject({ paused: true, holds: "team" });
  expect(((await c.ok("bots.list")).bots as any[]).filter((x) => x.paused).map((x) => x.name)).toEqual(["kami", "friren"]);
  await c.ok("shops.switch", { shop: b.id });
  expect((await c.ok("team.state")).paused).toBe(false);
  expect(((await c.ok("bots.list")).bots as any[]).some((x) => x.paused)).toBe(false);
  // a pause here is this shop's alone, and a resume there is that shop's alone
  await c.ok("team.pause");
  expect((await c.ok("team.state")).paused).toBe(true);
  await c.ok("shops.switch", { shop: a.id });
  await c.ok("team.resume");
  expect((await c.ok("team.state")).paused).toBe(false);
  await c.ok("shops.switch", { shop: b.id });
  expect((await c.ok("team.state")).paused).toBe(true);
});

test("a pause that holds routines alone says so and flags no member; a shop with no pause of its own shares the team's", async () => {
  const a = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
  const b = { id: "pilot:b", name: "Ran Dok", owner: "Fon", role: "owner" };
  await c.ok("mock.shops", { shops: [a, b], current: a.id });
  await c.ok("mock.team", { on: true, paused: true, holds: "routines" });
  expect(await c.ok("team.state")).toMatchObject({ paused: true, holds: "routines" });
  expect(((await c.ok("bots.list")).bots as any[]).some((x) => x.paused)).toBe(false);
  // no shop is named, so both share the one pause, and a resume ends it for both
  await c.ok("shops.switch", { shop: b.id });
  expect((await c.ok("team.state")).paused).toBe(true);
  await c.ok("team.resume");
  await c.ok("shops.switch", { shop: a.id });
  expect((await c.ok("team.state")).paused).toBe(false);
});
