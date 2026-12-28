// What one press of Send came to when the owner's words are read as a request first (item 383c3c; docs/pilot-api.md, "A job asked for in the
// chat"): every answer the contract has, for a press sent once and for one sent again, and how often and how long a press is asked about.
import { describe, expect, it } from "vitest";
import { AGAIN_MS, AWAY_TRIES, CHAT_JOBS_PATH, ChatPresses, GIVE_UP_MS, KEEP_MS, MAX_OPEN, MAX_REQUEST_CHARS, OFF_MS, OPEN_MS, readPress } from "./chatAsk";
import type { ShopAnswer } from "./shops";

const PIM = { kind: "post", member: "pim" };
const TASK = "worker-task-00000000-0000-4000-8000-000000000001";
const ok = (json: unknown): ShopAnswer => ({ kind: "ok", status: 200, json });
/** A refusal as the session reads one: a 4xx is refused, a 5xx unavailable, each with the API's code and its whole answer. */
const no = (status: number, error: string, more: Record<string, unknown> = {}): ShopAnswer =>
  status < 500 ? { kind: "refused", status, code: error, json: { error, ...more } } : { kind: "unavailable", status, code: error, json: { error, ...more } };
const LOST: ShopAnswer = { kind: "offline" };
const NEVER_LEFT: ShopAnswer = { kind: "offline", unsent: true };
const ALREADY_SENT = no(409, "already_sent");
const given = (more: Record<string, unknown> = {}) => ok({ job: PIM, taskId: TASK, costSatang: 2, ...more });

describe("what a press came to", () => {
  it("is a job the team has, by its kind, its member and its task, however often the press was sent", () => {
    for (const again of [false, true]) {
      const chat = { thread: { id: "cht-1" }, message: { id: "m1" }, answer: { id: "m2" } };
      expect(readPress(given(chat), again)).toEqual({ kind: "given", job: PIM, taskId: TASK, notKept: null, json: { job: PIM, taskId: TASK, costSatang: 2, ...chat }, costSatang: 2 });
      // what else the API says of the job is its own, and a later delivery has no cost
      expect(readPress(ok({ job: { kind: "reply", member: "nam", customer: { name: "Ploy", messageId: "in-1" } }, taskId: TASK, already: true, ...chat }), again))
        .toMatchObject({ kind: "given", job: { kind: "reply", member: "nam" }, taskId: TASK, notKept: null });
      expect(readPress(ok({ job: PIM, taskId: TASK, already: true, ...chat }), again)).not.toHaveProperty("costSatang");
      expect(readPress(given({ notKept: "thread_full" }), again)).toMatchObject({ kind: "given", notKept: "thread_full" });
    }
  });

  it("is a message for Manut when no job could be told from the words, for every reason", () => {
    for (const unclear of ["none", "several", "about", "later", "customer", "answer", "a_reason_of_a_later_api"]) {
      expect(readPress(ok({ unclear, costSatang: 2 }), false)).toEqual({ kind: "talk", read: true, costSatang: 2 });
      expect(readPress(ok({ unclear, already: true }), true)).toEqual({ kind: "talk", read: true });
    }
  });

  it("is not known from a success this build cannot read, and asking again would say the same", () => {
    for (const json of [null, {}, [], "ok", { taskId: TASK }, { job: PIM }, { job: { kind: "post" }, taskId: TASK }, { job: { ...PIM, member: "<b>" }, taskId: TASK }, { job: { ...PIM, member: "<b>" }, taskId: TASK, unclear: "none" }, { job: PIM, taskId: "../../me" }, { job: "post", taskId: TASK }, { unclear: 3 }]) {
      expect(readPress(ok(json), false), JSON.stringify(json)).toEqual({ kind: "unknown", retry: false, away: false });
    }
    // a page in place of an answer, from something between the app and the API
    expect(readPress({ kind: "unavailable", status: 200 }, false)).toEqual({ kind: "unknown", retry: true, away: false });
  });

  it("says a cost only when the API gave a whole number of satang", () => {
    for (const costSatang of [1.5, -1, "2", null, Number.NaN]) {
      expect(readPress(ok({ unclear: "none", costSatang }), false)).toEqual({ kind: "talk", read: true });
      expect(readPress(given({ costSatang }), false)).not.toHaveProperty("costSatang");
    }
  });

  // Each refusal of the contract, with what it means for a press sent once, and for one sent again whose first delivery nobody heard from.
  const TALK = { kind: "talk", read: false };
  const OFF = { kind: "talk", read: false, off: true };
  const OPEN = { kind: "unknown", retry: true, away: false };
  const refused = (code: string, job: typeof PIM | null = PIM) => ({ kind: "refused", code, job });
  const REFUSALS: [ShopAnswer, object, object][] = [
    // the door, who is asking, and the method
    [no(429, "rate_limited"), TALK, OPEN],
    [no(503, "rate_limit_unavailable"), TALK, OPEN],
    [no(503, "people_unavailable"), TALK, OPEN],
    [no(403, "owner_only"), TALK, OPEN],
    [no(405, "method_not_allowed"), TALK, OPEN],
    // the words themselves, which the same words are refused for however often they come
    [no(400, "invalid_request"), TALK, TALK],
    [no(400, "invalid_json"), TALK, TALK],
    [no(413, "body_too_large"), TALK, TALK],
    [no(400, "invalid_text"), TALK, TALK],
    [no(400, "text_too_long", { maxChars: 500 }), TALK, TALK],
    [no(409, "shop_mismatch"), refused("shop_mismatch", null), refused("shop_mismatch", null)],
    // a switch, the workspace and its consent say nothing of a press that may have started before them
    [no(403, "feature_disabled", { feature: "chatJobs" }), OFF, OPEN],
    [no(404, "not_found"), OFF, OPEN],
    [no(403, "consent_required"), TALK, OPEN],
    // its chat, which is looked at only for a press that was never sent before
    [no(404, "thread_not_found"), TALK, TALK],
    [no(409, "thread_full", { maxMessages: 1000 }), TALK, TALK],
    [no(409, "threads_full"), TALK, TALK],
    [no(409, "chats_full"), TALK, TALK],
    [no(409, "companion_full"), TALK, TALK],
    // the hour, which counts a press once
    [no(429, "rate_limited", { retryAfter: 60, perHour: 60 }), TALK, TALK],
    // the gateway's, before a job was asked of anybody
    [no(402, "budget_exceeded"), TALK, TALK],
    [no(403, "not_counted_in"), TALK, TALK],
    [no(502, "provider_error"), TALK, TALK],
    [no(503, "provider_error", { retryable: true }), TALK, TALK],
    [no(503, "not_configured"), TALK, OPEN],
    [no(503, "meter_unavailable"), TALK, OPEN],
    [no(503, "chat_unavailable"), TALK, OPEN],
    // after the reading each names the job, and none has started
    [no(409, "team_paused", { job: PIM, costSatang: 2 }), refused("team_paused"), refused("team_paused")],
    [no(409, "member_paused", { job: PIM, costSatang: 2 }), refused("member_paused"), refused("member_paused")],
    [no(409, "member_off", { job: PIM, costSatang: 2 }), refused("member_off"), refused("member_off")],
    [no(403, "feature_disabled", { feature: "officeCloud", job: PIM, costSatang: 2 }), refused("feature_disabled"), refused("feature_disabled")],
    [no(403, "consent_required", { job: PIM, costSatang: 2 }), refused("consent_required"), refused("consent_required")],
    [no(503, "team_unavailable", { job: PIM, costSatang: 2 }), refused("team_unavailable"), refused("team_unavailable")],
    [no(503, "chat_unavailable", { job: PIM, callId: "c", costSatang: 2 }), refused("chat_unavailable"), refused("chat_unavailable")],
    [no(404, "message_not_found", { job: PIM, costSatang: 2 }), refused("message_not_found"), refused("message_not_found")],
    [no(503, "meter_unavailable", { job: PIM, costSatang: 2 }), refused("meter_unavailable"), refused("meter_unavailable")],
    // it may have started, and its reading was paid for, which no later answer says
    [no(503, "start_unconfirmed", { job: PIM, taskId: TASK, costSatang: 2 }), { ...OPEN, costSatang: 2 }, { ...OPEN, costSatang: 2 }],
    [no(503, "start_unconfirmed", { job: PIM, taskId: TASK, costSatang: 1.5 }), OPEN, OPEN],
    [ALREADY_SENT, OPEN, OPEN],
    // a code this build does not know: a refusal of the 4xx kind did nothing, and a failure of the 5xx kind may have
    [no(409, "a_code_of_a_later_api"), TALK, OPEN],
    [no(500, "a_code_of_a_later_api"), OPEN, OPEN],
    // no code at all, as something between the app and the API answers
    [{ kind: "refused", status: 400, code: "", json: null }, TALK, OPEN],
    [{ kind: "unavailable", status: 502 }, OPEN, OPEN],
    [{ kind: "unavailable" }, OPEN, OPEN],
    [LOST, { ...OPEN, away: true }, { ...OPEN, away: true }],
  ];
  it.each(REFUSALS.map(([answer, first, later]) => [JSON.stringify(answer), answer, first, later] as const))("from %s", (_said, answer, first, later) => {
    expect(readPress(answer, false), "sent once").toEqual(first);
    expect(readPress(answer, true), "sent again").toEqual(later);
  });

  it("is what the API kept of it when a refusal says the press was sent before", () => {
    // the first delivery of this app can be a second one to the API: its session had to be opened again on the way (shops.ts)
    for (const again of [false, true]) {
      expect(readPress(no(503, "provider_error", { already: true }), again)).toEqual(TALK);
      expect(readPress(no(403, "consent_required", { already: true }), again)).toEqual(TALK);
      expect(readPress(no(409, "team_paused", { job: PIM, already: true }), again)).toEqual(refused("team_paused"));
    }
  });

  it("is the chat's own refusal when the person's place or session ended, or when the first delivery never left this computer", () => {
    const signedOut: ShopAnswer = { kind: "signed_out" };
    const left: ShopAnswer = { kind: "left", departure: { why: "removed", at: null } };
    for (const again of [false, true]) {
      expect(readPress(signedOut, again)).toEqual({ kind: "stopped", answer: signedOut });
      expect(readPress(left, again)).toEqual({ kind: "stopped", answer: left });
    }
    expect(readPress(NEVER_LEFT, false)).toEqual({ kind: "stopped", answer: NEVER_LEFT });
    const notOpened: ShopAnswer = { kind: "unavailable", unsent: true };
    expect(readPress(notOpened, false)).toEqual({ kind: "stopped", answer: notOpened });
    // a later one that never left says nothing of the first, which did
    expect(readPress(NEVER_LEFT, true)).toEqual({ ...OPEN, away: true });
    expect(readPress(notOpened, true)).toEqual(OPEN);
  });
});

describe("asking about one press", () => {
  const SHOP = "pilot:shop-a";
  const WORDS = "Write a post about the rainy day sale";
  type Body = { requestId: string; expectedShop: string; words: string; thread?: string };
  type Step = ShopAnswer | { after: number; answer: ShopAnswer };

  /** The API as a list of answers, the last one again for every later request, over a clock that only its waits and slow answers move. */
  function over(...steps: Step[]) {
    let at = 1_800_000_000_000;
    const sent: { shop: string; path: string; body: Body; at: number }[] = [];
    const waits: number[] = [];
    const presses = new ChatPresses({
      write: async (shop, path, body) => {
        sent.push({ shop, path, body: body as Body, at });
        const step = steps.length > 1 ? steps.shift()! : steps[0];
        if (!("after" in step)) return step;
        at += step.after;
        return step.answer;
      },
      wait: async (ms) => {
        waits.push(ms);
        at += ms;
      },
      now: () => at,
    });
    const ask = (over: Partial<{ shop: string; words: string; thread: string | null; look: () => boolean }> = {}) =>
      presses.ask({ shop: SHOP, words: WORDS, thread: null, look: () => true, ...over });
    return { presses, ask, sent, waits, ids: () => sent.map((s) => s.body.requestId), pass: (ms: number) => (at += ms), answers: (...more: Step[]) => steps.splice(0, steps.length, ...more) };
  }

  it("sends exactly what the route takes, the chat only when there is one, and an id of its own for each press", async () => {
    const api = over(ok({ unclear: "none", costSatang: 2 }));
    expect(await api.ask()).toEqual({ kind: "talk", press: api.ids()[0], costSatang: 2 });
    await api.ask({ thread: "cht-1" });
    expect(api.sent.map(({ shop, path, body }) => [shop, path, body])).toEqual([
      [SHOP, CHAT_JOBS_PATH, { requestId: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/), expectedShop: SHOP, words: WORDS }],
      [SHOP, CHAT_JOBS_PATH, { requestId: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/), expectedShop: SHOP, words: WORDS, thread: "cht-1" }],
    ]);
    expect(new Set(api.ids()).size).toBe(2);
    expect(api.waits).toEqual([]);
  });

  it("names the press for the message only when its words were read as a request", async () => {
    expect(await over(no(402, "budget_exceeded")).ask()).toEqual({ kind: "talk", press: null });
  });

  it("sends the same press again after a lost answer until the API says what it came to, and never a new one", async () => {
    const api = over(LOST, ALREADY_SENT, given({ already: true, costSatang: undefined, thread: { id: "cht-1" } }));
    expect(await api.ask()).toMatchObject({ kind: "given", job: PIM, taskId: TASK, notKept: null });
    expect(api.sent).toHaveLength(3);
    expect(new Set(api.ids()).size).toBe(1);
    expect(api.sent.every((s) => JSON.stringify(s.body) === JSON.stringify(api.sent[0].body))).toBe(true);
    expect(api.waits).toEqual(AGAIN_MS.slice(0, 2));
  });

  it("reads what comes after a lost answer as a second delivery's: what is not about the press leaves it open", async () => {
    const api = over(LOST, no(403, "feature_disabled", { feature: "chatJobs" }), ok({ unclear: "about", already: true }));
    expect(await api.ask()).toEqual({ kind: "talk", press: api.ids()[0] });
    expect(api.sent).toHaveLength(3);
  });

  it("asks for longer than the API can take over one press, and then says that it is not known", async () => {
    const api = over(LOST, ALREADY_SENT);
    expect(await api.ask()).toEqual({ kind: "unknown" });
    expect(api.waits).toEqual([...AGAIN_MS]);
    expect(api.sent).toHaveLength(AGAIN_MS.length + 1);
    // 15 seconds to read it, 10 to start it, and at most 30 once the app has gone
    const asked = api.sent[api.sent.length - 1].at - api.sent[0].at;
    expect(asked).toBeGreaterThanOrEqual(30_000);
    expect(asked).toBeLessThanOrEqual(GIVE_UP_MS);
  });

  it("does not go on and on while every answer takes as long as this computer waits for one", async () => {
    const slow = { after: 30_000, answer: { kind: "unavailable" } as ShopAnswer };
    const api = over(slow);
    expect(await api.ask()).toEqual({ kind: "unknown" });
    expect(api.sent).toHaveLength(2);
  });

  it("stops after a few tries that never got through, and starts to count again when one does", async () => {
    const away = over(LOST, NEVER_LEFT);
    expect(await away.ask()).toEqual({ kind: "unknown" });
    expect(away.sent).toHaveLength(AWAY_TRIES);
    const flaky = over(LOST, NEVER_LEFT, ALREADY_SENT, NEVER_LEFT, NEVER_LEFT, given({ already: true }));
    expect(await flaky.ask()).toMatchObject({ kind: "given" });
    expect(flaky.sent).toHaveLength(6);
  });

  it("sends nothing after a first delivery that never left, or a success it cannot read", async () => {
    const never = over(NEVER_LEFT);
    expect(await never.ask()).toEqual({ kind: "stopped", answer: NEVER_LEFT });
    expect(never.sent).toHaveLength(1);
    const odd = over(ok({ later: "api" }));
    expect(await odd.ask()).toEqual({ kind: "unknown" });
    expect(odd.sent).toHaveLength(1);
  });

  it("looks after every answer and every wait whether it may go on: sends nothing more when it may not, and ends at once when it must", async () => {
    const no = over(LOST, given({ already: true }));
    let looks = 0;
    expect(await no.ask({ look: () => (looks += 1) < 2 })).toEqual({ kind: "unknown" });
    expect(no.sent).toHaveLength(1);
    // a sign-out while the first answer was on its way, and one during the wait after it
    for (const at of [1, 2]) {
      const gone = over(LOST, given({ already: true }));
      let seen = 0;
      const look = () => {
        seen += 1;
        if (seen === at) throw new Error("signed out");
        return true;
      };
      await expect(gone.ask({ look })).rejects.toThrow("signed out");
      expect(gone.sent).toHaveLength(1);
    }
  });

  describe("again, for a press whose end is not known", () => {
    it("goes under the same id when the same words are sent, in whatever chat, and is told what it came to", async () => {
      const api = over(LOST);
      expect(await api.ask()).toEqual({ kind: "unknown" });
      const first = api.ids()[0];
      const sent = api.sent.length;
      api.answers(given({ already: true }));
      expect(await api.ask({ thread: "cht-2" })).toMatchObject({ kind: "given", taskId: TASK });
      expect(api.sent[sent].body).toEqual({ requestId: first, expectedShop: SHOP, words: WORDS, thread: "cht-2" });
      expect(api.sent).toHaveLength(sent + 1);
      // it is known now, so the same words are a new press from here
      await api.ask();
      expect(api.ids().at(-1)).not.toBe(first);
    });

    it("is read as a second delivery from its first request on, so a switch turned off since says nothing of it", async () => {
      const api = over(LOST);
      await api.ask();
      api.answers(no(403, "feature_disabled"));
      expect(await api.ask()).toEqual({ kind: "unknown" });
      expect(new Set(api.ids()).size).toBe(1);
      // and it may still be asked about, though the switch was seen off
      expect(api.presses.takes(SHOP, WORDS)).toBe(true);
    });

    it("is a new press for other words, for another workspace, after an hour, and after a sign-out", async () => {
      const lost = async () => {
        const api = over(LOST);
        await api.ask();
        const first = api.ids()[0];
        api.answers(given());
        return { api, first };
      };
      const other = await lost();
      await other.api.ask({ words: "Write a post about the summer sale" });
      expect(other.api.ids().at(-1)).not.toBe(other.first);
      await other.api.ask({ shop: "pilot:shop-c" });
      expect(other.api.ids().at(-1)).not.toBe(other.first);
      await other.api.ask();
      expect(other.api.ids().at(-1)).toBe(other.first);

      // the API keeps why a press started nothing for an hour, so past it the same id would only ever be told that it was sent
      const old = await lost();
      const took = old.api.waits.reduce((sum, ms) => sum + ms, 0);
      old.api.pass(OPEN_MS - took - 1);
      old.api.answers(LOST);
      await old.api.ask();
      expect(old.api.ids().at(-1)).toBe(old.first);
      old.api.pass(1);
      old.api.answers(given());
      await old.api.ask();
      expect(old.api.ids().at(-1)).not.toBe(old.first);

      const gone = await lost();
      gone.api.presses.forget();
      await gone.api.ask();
      expect(gone.api.ids().at(-1)).not.toBe(gone.first);
    });

    it("is a new press after an end that is known, a refusal too", async () => {
      for (const end of [given(), ok({ unclear: "none" }), no(409, "team_paused", { job: PIM }), no(402, "budget_exceeded")]) {
        const api = over(end);
        await api.ask();
        await api.ask();
        expect(new Set(api.ids()).size, JSON.stringify(end)).toBe(2);
      }
    });

    it("holds a few of them at most, the newest", async () => {
      const api = over(ok({}));
      for (let n = 0; n <= MAX_OPEN; n += 1) await api.ask({ words: `Request ${n}` });
      const ids = api.ids();
      api.answers(given({ already: true }));
      await api.ask({ words: "Request 0" });
      expect(api.ids().at(-1)).not.toBe(ids[0]);
      await api.ask({ words: "Request 1" });
      expect(api.ids().at(-1)).toBe(ids[1]);
    });

    it("holds one that was asked about again longer than those that were not", async () => {
      const api = over(ok({}));
      for (let n = 0; n < MAX_OPEN; n += 1) await api.ask({ words: `Request ${n}` });
      const ids = api.ids();
      await api.ask({ words: "Request 0" });
      await api.ask({ words: "One more" });
      api.answers(given({ already: true }));
      await api.ask({ words: "Request 0" });
      expect(api.ids().at(-1)).toBe(ids[0]);
      await api.ask({ words: "Request 1" });
      expect(api.ids().at(-1)).not.toBe(ids[1]);
    });
  });

  describe("that cost something before its end was known", () => {
    const UNCONFIRMED = no(503, "start_unconfirmed", { job: PIM, taskId: TASK, costSatang: 2 });

    it("says that cost with the end, which the API tells without one", async () => {
      const started = over(UNCONFIRMED, ALREADY_SENT, ok({ job: PIM, taskId: TASK, already: true }));
      expect(await started.ask()).toMatchObject({ kind: "given", taskId: TASK, costSatang: 2 });
      expect(started.sent).toHaveLength(3);
      const none = over(UNCONFIRMED, ok({ unclear: "none", already: true }));
      expect(await none.ask()).toEqual({ kind: "talk", press: none.ids()[0], costSatang: 2 });
    });

    it("says it when the same words are sent again later, and only then", async () => {
      const api = over(UNCONFIRMED, ALREADY_SENT);
      expect(await api.ask()).toEqual({ kind: "unknown" });
      api.answers(ALREADY_SENT);
      expect(await api.ask()).toEqual({ kind: "unknown" });
      api.answers(ok({ job: PIM, taskId: TASK, already: true }));
      expect(await api.ask({ thread: "cht-2" })).toMatchObject({ kind: "given", costSatang: 2 });
      expect(new Set(api.ids()).size).toBe(1);
      // the next press of these words has a reading of its own
      api.answers(given({ costSatang: 3 }));
      expect(await api.ask()).toMatchObject({ kind: "given", costSatang: 3 });
    });

    it("says it once when two chats ask about it at the same time", async () => {
      const api = over(UNCONFIRMED, ALREADY_SENT);
      await api.ask();
      api.answers(ok({ job: PIM, taskId: TASK, already: true }));
      const both = await Promise.all([api.ask({ thread: "cht-1" }), api.ask({ thread: "cht-2" })]);
      expect(both.map((end) => end.kind)).toEqual(["given", "given"]);
      expect(both.map((end) => ("costSatang" in end ? end.costSatang : 0)).reduce((sum, cost) => (sum ?? 0) + (cost ?? 0), 0)).toBe(2);
    });
  });

  describe("of a job whose chat could not be written", () => {
    it("asks a moment later, so that its chat gets it, and says what the reading cost", async () => {
      const api = over(given({ notKept: "chat_unavailable" }), given({ already: true, costSatang: undefined, thread: { id: "cht-1" } }));
      expect(await api.ask()).toMatchObject({ kind: "given", notKept: null, json: { thread: { id: "cht-1" } }, costSatang: 2 });
      expect(new Set(api.ids()).size).toBe(1);
      expect(api.waits).toEqual(KEEP_MS.slice(0, 1));
    });

    it("asks a few times at most, and never loses the job over it", async () => {
      const still = over(given({ notKept: "chat_unavailable" }));
      expect(await still.ask()).toMatchObject({ kind: "given", taskId: TASK, notKept: "chat_unavailable", costSatang: 2 });
      expect(still.waits).toEqual([...KEEP_MS]);
      for (const answer of [LOST, ALREADY_SENT, no(403, "feature_disabled"), ok({ unclear: "none" })]) {
        const api = over(given({ notKept: "chat_unavailable" }), answer);
        expect(await api.ask(), JSON.stringify(answer)).toMatchObject({ kind: "given", taskId: TASK, notKept: "chat_unavailable", costSatang: 2 });
      }
      // and once it may not go on, it does not
      const stopped = over(given({ notKept: "chat_unavailable" }));
      let looks = 0;
      expect(await stopped.ask({ look: () => (looks += 1) < 2 })).toMatchObject({ kind: "given", notKept: "chat_unavailable" });
      expect(stopped.sent).toHaveLength(1);
    });

    it("takes the API's word for a chat that is gone or full", async () => {
      for (const notKept of ["thread_not_found", "thread_full", "threads_full", "chats_full", "companion_full"]) {
        const api = over(given({ notKept }));
        expect(await api.ask()).toMatchObject({ kind: "given", notKept });
        expect(api.sent).toHaveLength(1);
      }
    });
  });

  describe("only for words that can be a request", () => {
    it("takes at most what the route takes, counted by character", () => {
      const { presses } = over(given());
      const ideograph = String.fromCodePoint(0x20bb7);
      expect(presses.takes(SHOP, "ก".repeat(MAX_REQUEST_CHARS))).toBe(true);
      expect(presses.takes(SHOP, ideograph.repeat(MAX_REQUEST_CHARS))).toBe(true);
      expect(presses.takes(SHOP, "ก".repeat(MAX_REQUEST_CHARS + 1))).toBe(false);
    });

    it("leaves a workspace alone for a while once its API said that this is not on, and no other workspace", async () => {
      for (const off of [no(403, "feature_disabled", { feature: "chatJobs" }), no(404, "not_found")]) {
        const api = over(off);
        expect(await api.ask()).toEqual({ kind: "talk", press: null });
        expect(api.presses.takes(SHOP, WORDS)).toBe(false);
        expect(api.presses.takes("pilot:shop-c", WORDS)).toBe(true);
        api.pass(OFF_MS - 1);
        expect(api.presses.takes(SHOP, WORDS)).toBe(false);
        api.pass(1);
        expect(api.presses.takes(SHOP, WORDS)).toBe(true);
      }
      // a refusal that is about the press, and not about the switch, does not
      const busy = over(no(429, "rate_limited"));
      await busy.ask();
      expect(busy.presses.takes(SHOP, WORDS)).toBe(true);
      // nor does it keep words from being asked about whose press may have started a job, for as long as the API keeps how it ended
      const open = over(LOST);
      await open.ask();
      const took = open.waits.reduce((sum, ms) => sum + ms, 0);
      open.pass(OPEN_MS - took - 1);
      open.answers(no(403, "feature_disabled", { feature: "chatJobs" }));
      expect(await open.ask({ words: "Write a post about the summer sale" })).toEqual({ kind: "talk", press: null });
      expect(open.presses.takes(SHOP, "Write a post about the summer sale")).toBe(false);
      expect(open.presses.takes("pilot:shop-c", WORDS)).toBe(true);
      expect(open.presses.takes(SHOP, WORDS)).toBe(true);
      open.pass(1);
      expect(open.presses.takes(SHOP, WORDS)).toBe(false);
      // nor does what the last person signed in was told
      const next = over(no(404, "not_found"));
      await next.ask();
      next.presses.forget();
      expect(next.presses.takes(SHOP, WORDS)).toBe(true);
    });
  });
});
