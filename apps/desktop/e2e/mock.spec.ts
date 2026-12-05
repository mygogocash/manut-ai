// API-level test of the mock bridge (no page): Node's global WebSocket talks the protocol directly.
import { expect, test } from "@playwright/test";

const MOCK = Number(process.env.MANUT_MOCK_PORT || 5308);
const URL = (token: string) => `ws://127.0.0.1:${MOCK}/?token=${token}`;

type Ev = { event: string; bot: string; [k: string]: any };

class Client {
  ws!: WebSocket;
  events: Ev[] = [];
  private seq = 0;
  private waiting = new Map<string, (m: any) => void>();
  private watchers: (() => void)[] = [];

  static async open(token = "e2e"): Promise<Client> {
    const c = new Client();
    c.ws = new WebSocket(URL(token));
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
// messages are in and the first has its short recorded answer, and the removal and the Undo are made inside the delay.
const queuedBehindOne = async (member: string, delayMs: number) => {
  await c.ok("mock.startDelay", { ms: delayMs });
  await c.ok("mock.hold", { on: true });
  await c.ok("mock.answer", { bot: member, text: "Done." });
  await c.ok("chat.send", { bot: member, text: "first" });
  await c.ok("chat.send", { bot: member, text: "second" }); // behind the first
  await c.ok("mock.hold", { on: false });
  // the first turn runs to its end, which takes the second off the queue to start `delayMs` on
  await c.waitFor((e) => e.event === "turn.end" && e.bot === member);
};
const turnsStarted = (member: string) => c.events.filter((e) => e.event === "turn.start" && e.bot === member);

test("a message taken off the queue starts its own turn after the start delay while its member stays on the team", async () => {
  await queuedBehindOne("friren", 150);
  expect(turnsStarted("friren")).toHaveLength(1);
  await c.waitFor(() => turnsStarted("friren").length === 2);
});

test("a message taken off the queue starts no turn for a member who was taken off the team and put back before it was due: it was for the record that left", async () => {
  await c.ok("mock.team", { on: true });
  await queuedBehindOne("friren", 400);
  await approvedRemoval("friren");
  await c.ok("team.add", { member: "friren" }); // Undo: the member is back, as another record
  await new Promise((r) => setTimeout(r, 900));
  expect(turnsStarted("friren")).toHaveLength(1);
  // the bridge still serves, and the member is on the team as the Undo left it
  expect(await botNamed("friren")).toBeDefined();
});

test("a message taken off the queue starts no turn for a member who is off the team when it is due", async () => {
  await c.ok("mock.team", { on: true });
  await queuedBehindOne("friren", 400);
  await approvedRemoval("friren");
  await new Promise((r) => setTimeout(r, 900));
  expect(turnsStarted("friren")).toHaveLength(1);
  expect(await botNamed("friren")).toBeUndefined();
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

test("mock.hold and mock.startDelay: a reset lifts the hold and puts the delay back, and a delay is a whole number of milliseconds", async () => {
  await c.ok("mock.hold", { on: true });
  await c.ok("mock.startDelay", { ms: 5000 });
  expect((await c.req("mock.startDelay", { ms: -1 })).error.code).toBe("bad_request");
  expect((await c.req("mock.startDelay", { ms: 1.5 })).error.code).toBe("bad_request");
  await c.ok("mock.reset");
  c.events.length = 0;
  // a turn that is not held runs to its end by itself
  await c.ok("chat.send", { bot: "kami", text: "check the gateway logs" });
  await c.waitFor((e) => e.event === "turn.end" && e.bot === "kami");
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
  const a = { id: "pilot:a", name: "Baan Mali", owner: "Fon", role: "owner" };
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
  const a = { id: "pilot:a", name: "Baan Mali", owner: "Fon", role: "owner" };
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
