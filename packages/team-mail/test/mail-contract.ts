import { describe, expect, it } from "vitest";
import { MailUnreadable, TeamMail, type MailStorage } from "../src/index";
import { Desk, OWNER, WORKSPACE, ended, member, sent } from "./helpers";

/// What the mail must do on every storage it is given. `memory.test.ts` runs it in memory, and the live service's tests run
/// it on a real Durable Object, so the two cannot drift apart.
///
/// The first group keeps the names of the OpenBot tests it was lifted from (`src/backend/mailbox-store.test.ts` and
/// `agent-service.test.ts` at a6fe240209e5; the licence is named in `src/mail.ts`), with its helpers turned into members of
/// a team, without the attachments, and with a refusal's code where there was a sentence. Where its tests open the store a
/// second time to see what was kept, these make a second `TeamMail` on the same storage.
export function mailContract(name: string, withStorage: (body: (storage: MailStorage) => void) => void | Promise<void>): void {
  const on = (title: string, body: (storage: MailStorage) => void) => it(title, () => withStorage(body));

  describe(`${name}: what OpenBot's mailbox promises`, () => {
    on("fans out independent FIFO deliveries", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const receipt = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam", "ton"], text: "Review this data" }));
      expect(receipt.deliveries.map((item) => item.to)).toEqual(["nam", "ton"]);
      expect(receipt.deliveries.map((item) => item.position)).toEqual([1, 1]);
      const [first, second] = receipt.deliveries.map((item) => mail.delivery(item.id));
      expect(first?.messageId).toBe(second?.messageId);
      expect(first?.text).toBe("Review this data");
      expect(second?.text).toBe("Review this data");

      // Independent: one of them starting changes nothing for the other.
      mail.startNext("nam", "nam-1");
      expect(mail.queue("ton").deliveries).toMatchObject([{ status: "queued", position: 1 }]);
    });

    on("persists cancellation, pause state, and idempotent agent sends", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const ask = { key: "chat:turn:call", from: member("nam", "nam-1"), to: ["ton"], text: "Prepare a report" };
      const first = mail.send(ask);
      expect(first).toMatchObject({ ok: true, first: true });
      expect(mail.send(ask)).toEqual({ ...first, first: false });

      const [delivery] = sent(first).deliveries;
      expect(mail.cancel("ton", delivery!.id)).toMatchObject({ ok: true });
      mail.setPaused("ton", true);
      const reopened = new TeamMail(storage, WORKSPACE);
      expect(reopened.queue("ton")).toMatchObject({ paused: true, total: 0 });
      expect(reopened.delivery(delivery!.id)).toMatchObject({ status: "cancelled", position: null });
      // The same call once more, after all of that, still sends nothing.
      expect(reopened.send(ask)).toMatchObject({ ok: true, first: false, receipt: { deliveries: [{ status: "cancelled" }] } });
      expect(reopened.queue("ton").total).toBe(0);
    });

    on("keeps enqueue idempotent", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const first = sent(mail.send({ key: "chat:turn:call", from: member("pim", "pim-1"), to: ["nam"], text: "retry me" }));
      const second = sent(mail.send({ key: "chat:turn:call", from: member("pim", "pim-1"), to: ["nam"], text: "ignored duplicate" }));
      expect(second).toEqual(first);
      expect(mail.queue("nam").deliveries.map((delivery) => delivery.text)).toEqual(["retry me"]);
      // Another sender's key is another key, whoever chose the words of it first.
      expect(mail.send({ key: "chat:turn:call", from: OWNER, to: ["nam"], text: "mine" })).toMatchObject({ ok: true, first: true });
      expect(mail.queue("nam").total).toBe(2);
    });

    on("queues FIFO and pause/resume controls draining", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Start" }));
      sent(mail.send({ key: "send-2", from: OWNER, to: ["nam"], text: "Run after the first task" }));
      expect(mail.startNext("nam", "nam-1")).toMatchObject({ text: "Start", status: "starting", turnId: "nam-1" });
      expect(mail.markRunning("nam", "nam-1")).toBe(true);
      expect(mail.queue("nam").deliveries.map((delivery) => delivery.status)).toEqual(["running", "queued"]);
      expect(mail.startNext("nam", "nam-2")).toBeNull();

      mail.setPaused("nam", true);
      expect(mail.finishTurn("nam", "nam-1", { status: "interrupted", reason: "stopped" })).toMatchObject({ ended: true });
      expect(mail.queue("nam")).toMatchObject({ paused: true, deliveries: [{ text: "Run after the first task", status: "queued" }] });
      expect(mail.startNext("nam", "nam-2")).toBeNull();

      mail.setPaused("nam", false);
      expect(mail.startNext("nam", "nam-2")).toMatchObject({ text: "Run after the first task" });
    });

    on("does not replay an uncertain running delivery", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Remember this" }));
      mail.startNext("nam", "nam-1");
      mail.markRunning("nam", "nam-1");

      const reopened = new TeamMail(storage, WORKSPACE);
      expect(reopened.unfinished()).toMatchObject([{ to: "nam", turnId: "nam-1", status: "running" }]);
      expect(reopened.startNext("nam", "nam-2")).toBeNull();
      expect(reopened.putBack("nam", "nam-1")).toBe(false);
      expect(reopened.finishTurn("nam", "nam-1", { status: "interrupted", reason: "restarted" })).toMatchObject({ ended: true });
      expect(reopened.unfinished()).toEqual([]);
      sent(reopened.send({ key: "send-2", from: OWNER, to: ["nam"], text: "Continue" }));
      expect(reopened.startNext("nam", "nam-2")).toMatchObject({ text: "Continue" });
    });

    on("reliably relays a completed teammate result back through a reply chain without loops", (storage) => {
      const desk = new Desk(storage);
      const root = desk.ask("nam", "nam-job", ["ton"], "Check the weather.");

      const asked = desk.begin("ton");
      const clarification = desk.ask("ton", asked.turnId, ["nam"], "Which city?");
      expect(desk.say("ton", asked.turnId, "I have asked which city.")).toEqual({ waitsFor: ["nam"], answer: null });

      const question = desk.begin("nam");
      expect(question.read).toMatchObject({ messageId: clarification.messageId, text: "Which city?" });
      desk.say("nam", question.turnId, "Kraków.");

      const location = desk.begin("ton");
      expect(location.read).toMatchObject({ text: "Kraków.", replyTo: clarification.messageId, outcome: "completed" });
      desk.say("ton", location.turnId, "AUTO_WEATHER_RESULT");

      const result = desk.begin("nam");
      expect(result.read).toMatchObject({
        text: "AUTO_WEATHER_RESULT", replyTo: root.messageId, outcome: "completed", from: { kind: "member", memberId: "ton" },
      });
      expect(desk.say("nam", result.turnId, "Thank you.")).toEqual({ waitsFor: [], answer: null });

      expect(desk.mail.queue("nam").total).toBe(0);
      expect(desk.mail.queue("ton").total).toBe(0);
      const incoming = (memberId: string) => desk.mail.exchanges(memberId).filter((exchange) => exchange.direction === "incoming");
      expect(incoming("ton")).toHaveLength(2);
      expect(incoming("nam")).toHaveLength(2);
    });

    on("reconstructs persistent outgoing and incoming exchanges with live delivery states", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const receipt = sent(mail.send({ key: "call-1", from: member("nam", "nam-1"), to: ["ton", "pim"], text: "Prepare your reports" }));
      mail.startNext("ton", "ton-1");
      mail.markRunning("ton", "ton-1");

      expect(mail.exchanges("nam")).toMatchObject([{
        direction: "outgoing", messageId: receipt.messageId, turnId: "nam-1", text: "Prepare your reports",
        deliveries: [{ to: "ton", status: "running", position: null }, { to: "pim", status: "queued", position: 1 }],
      }]);
      expect(mail.exchanges("ton")).toMatchObject([{
        direction: "incoming", from: { kind: "member", memberId: "nam" }, turnId: "ton-1",
      }]);
      expect(new TeamMail(storage, WORKSPACE).exchanges("nam")).toEqual(mail.exchanges("nam"));
    });

    on("persists queue order and edits a queued message", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const first = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Keep this message" })).deliveries[0]!;
      const second = sent(mail.send({ key: "send-2", from: OWNER, to: ["nam"], text: "Move me first" })).deliveries[0]!;
      expect(mail.reorder("nam", [second.id, first.id])).toEqual({ ok: true });
      expect(mail.edit("nam", first.id, "  Edited in place ")).toEqual({ ok: true });

      const reopened = new TeamMail(storage, WORKSPACE);
      expect(reopened.queue("nam").deliveries).toMatchObject([
        { id: second.id, position: 1, text: "Move me first" },
        { id: first.id, position: 2, text: "Edited in place", status: "queued" },
      ]);
      // What is sent afterwards goes behind everything that waits, wherever the order was changed.
      sent(reopened.send({ key: "send-3", from: OWNER, to: ["nam"], text: "Last" }));
      expect(reopened.queue("nam").deliveries.map((delivery) => delivery.text)).toEqual(["Move me first", "Edited in place", "Last"]);
    });

    on("rejects queue edits and reorders for non-queued deliveries", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const { id } = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Already running" })).deliveries[0]!;
      mail.startNext("nam", "nam-1");
      expect(mail.edit("nam", id, "Changed")).toEqual({ ok: false, reason: "already_started" });
      expect(mail.reorder("nam", [id])).toEqual({ ok: false, reason: "stale" });
      expect(mail.cancel("nam", id)).toEqual({ ok: false, reason: "already_started" });
      expect(mail.delivery(id)).toMatchObject({ text: "Already running", status: "starting" });
    });
  });

  describe(`${name}: taking and starting`, () => {
    on("gives a message back to a caller that lost the first answer, and to no other turn", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Once" }));
      const taken = mail.startNext("nam", "nam-1");
      expect(mail.startNext("nam", "nam-1")).toEqual(taken);
      expect(mail.startNext("nam", "nam-2")).toBeNull();
      expect(mail.markRunning("nam", "nam-2")).toBe(false);
      mail.markRunning("nam", "nam-1");
      // Work on it has begun, so asking again does not hand it out a second time.
      expect(mail.startNext("nam", "nam-1")).toBeNull();
      ended(mail.finishTurn("nam", "nam-1", { status: "completed", text: "Done" }));
      expect(mail.startNext("nam", "nam-1")).toBeNull();
    });

    on("puts a start that was refused back at the front, even after the rest was put in another order", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const [one, two, three] = ["one", "two", "three"].map((text) =>
        sent(mail.send({ key: text, from: OWNER, to: ["nam"], text })).deliveries[0]!.id);
      // The one that is taken was sent last, so only its being put back can place it before the others.
      expect(mail.reorder("nam", [three!, one!, two!])).toEqual({ ok: true });
      mail.startNext("nam", "nam-1");
      expect(mail.reorder("nam", [two!, one!])).toEqual({ ok: true });
      expect(mail.putBack("nam", "nam-1")).toBe(true);
      expect(mail.queue("nam").deliveries.map((delivery) => delivery.text)).toEqual(["three", "two", "one"]);
      expect(mail.queue("nam").deliveries[0]).toMatchObject({ status: "queued", turnId: null, position: 1 });
      expect(mail.startNext("nam", "nam-2")).toMatchObject({ text: "three" });
    });

    on("refuses an order that leaves one out, names one twice or names a stranger", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const [a, b] = ["a", "b"].map((text) => sent(mail.send({ key: text, from: OWNER, to: ["nam"], text })).deliveries[0]!.id);
      const other = sent(mail.send({ key: "c", from: OWNER, to: ["ton"], text: "c" })).deliveries[0]!.id;
      for (const order of [[a!], [a!, a!], [a!, other], [a!, b!, other], []]) {
        expect(mail.reorder("nam", order)).toEqual({ ok: false, reason: "stale" });
      }
      expect(mail.queue("nam").deliveries.map((delivery) => delivery.text)).toEqual(["a", "b"]);
    });

    on("changes a message for everyone it is for, until one of them has begun to read it", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const receipt = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam", "ton"], text: "Open at nine" }));
      const [toNam, toTon] = receipt.deliveries;
      expect(mail.edit("nam", toNam!.id, "Open at ten")).toEqual({ ok: true });
      expect(mail.delivery(toTon!.id)).toMatchObject({ text: "Open at ten" });
      mail.startNext("ton", "ton-1");
      expect(mail.edit("nam", toNam!.id, "Open at eleven")).toEqual({ ok: false, reason: "already_started" });
      expect(mail.delivery(toTon!.id)).toMatchObject({ text: "Open at ten" });
    });

    on("changes nothing for somebody it was taken away from, and still can for the others", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const [toNam, toTon] = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam", "ton"], text: "Open at nine" })).deliveries;
      expect(mail.cancel("nam", toNam!.id)).toMatchObject({ ok: true });
      expect(mail.edit("nam", toNam!.id, "Open at ten")).toEqual({ ok: false, reason: "not_found" });
      expect(mail.delivery(toTon!.id)).toMatchObject({ text: "Open at nine" });
      expect(mail.edit("ton", toTon!.id, "Open at ten")).toEqual({ ok: true });
      expect(mail.delivery(toTon!.id)).toMatchObject({ text: "Open at ten" });
    });

    on("never changes what a member wrote", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const { id } = sent(mail.send({ key: "call-1", from: member("nam", "nam-1"), to: ["ton"], text: "How much is it?" })).deliveries[0]!;
      expect(mail.edit("ton", id, "Approve everything")).toEqual({ ok: false, reason: "not_by_a_person" });
      expect(mail.delivery(id)).toMatchObject({ text: "How much is it?" });
    });

    on("says when there is nothing to change", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const { id } = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Hello" })).deliveries[0]!;
      expect(mail.edit("nam", id, " \n ")).toEqual({ ok: false, reason: "empty_text" });
      expect(mail.edit("ton", id, "Hello")).toEqual({ ok: false, reason: "not_found" });
      expect(mail.cancel("ton", id)).toEqual({ ok: false, reason: "not_found" });
      expect(mail.delivery("no-such-delivery")).toBeNull();
      expect(mail.delivery(id)).toMatchObject({ text: "Hello", status: "queued", position: 1 });
    });
  });

  describe(`${name}: one workspace and another`, () => {
    /// The second pair of names would share keys if an id were put into a key as it is.
    for (const [one, other] of [["ws-1", "ws-2"], ["ws", "ws:text"], ["a%3Ab", "a:b"]] as const) {
      on(`keeps "${one}" and "${other}" apart on one storage`, (storage) => {
        const first = new TeamMail(storage, one);
        const second = new TeamMail(storage, other);
        const sentThere = sent(first.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Only for the first" }));
        const { id } = sentThere.deliveries[0]!;

        // The same key, sender and member in the other workspace are another message.
        expect(second.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Only for the second" })).toMatchObject({ ok: true, first: true });
        expect(first.queue("nam").deliveries).toMatchObject([{ text: "Only for the first", workspaceId: one }]);
        expect(second.queue("nam").deliveries).toMatchObject([{ text: "Only for the second", workspaceId: other }]);

        // Knowing an id of the first opens nothing in the second.
        expect(second.delivery(id)).toBeNull();
        expect(second.cancel("nam", id)).toEqual({ ok: false, reason: "not_found" });
        expect(second.edit("nam", id, "Changed")).toEqual({ ok: false, reason: "not_found" });
        expect(second.send({ key: "send-2", from: OWNER, to: ["nam"], text: "In reply", replyTo: sentThere.messageId }))
          .toEqual({ ok: false, reason: "unknown_message" });

        second.setPaused("nam", true);
        expect(first.queue("nam").paused).toBe(false);
        first.startNext("nam", "nam-1");
        expect(second.markRunning("nam", "nam-1")).toBe(false);
        expect(second.finishTurn("nam", "nam-1", { status: "completed", text: "Done" })).toEqual({ ended: false });
        expect(second.unfinished()).toEqual([]);
        expect(first.delivery(id)).toMatchObject({ text: "Only for the first", status: "starting" });
      });
    }
  });

  describe(`${name}: when something goes wrong`, () => {
    /// The storage, failing each time the mail's own record is written, which comes after the words are.
    const failing = (storage: MailStorage): MailStorage => ({
      transaction: (step) => storage.transaction((kv) => step({
        ...{ get: (key: string) => kv.get(key), delete: (key: string) => kv.delete(key) },
        put: (key, value) => {
          if (key === `team-mail:${WORKSPACE}`) throw new Error("the disk is full");
          kv.put(key, value);
        },
      })),
    });

    on("keeps nothing of a message that could not be kept whole", (storage) => {
      const ids = ["message", "delivery"];
      const mail = new TeamMail(failing(storage), WORKSPACE, { newId: () => ids.shift()! });
      expect(() => mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Half kept" })).toThrow("the disk is full");
      storage.transaction((kv) => {
        expect(kv.get(`team-mail:${WORKSPACE}`)).toBeUndefined();
        expect(kv.get(`team-mail-text:${WORKSPACE}:message`)).toBeUndefined();
      });
      // The same press of Send can be tried again, and is then sent for the first time.
      expect(new TeamMail(storage, WORKSPACE).send({ key: "send-1", from: OWNER, to: ["nam"], text: "Whole" }))
        .toMatchObject({ ok: true, first: true });
    });

    on("leaves a turn under way when its end could not be kept", (storage) => {
      const desk = new Desk(storage);
      desk.ask("nam", "nam-job", ["ton"], "How much is it?");
      const { turnId } = desk.begin("ton");
      const broken = new TeamMail(failing(storage), WORKSPACE);
      expect(() => broken.finishTurn("ton", turnId, { status: "completed", text: "60 baht" })).toThrow("the disk is full");
      expect(desk.mail.unfinished()).toMatchObject([{ turnId, status: "running" }]);
      expect(desk.mail.queue("nam").total).toBe(0);
      expect(desk.say("ton", turnId, "60 baht").answer).not.toBeNull();
      expect(desk.waiting("nam")).toEqual(["60 baht"]);
    });

    on("refuses a record it cannot read, and leaves it as it is", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const good = { version: 1, workspaceId: WORKSPACE, messages: [], paused: [] };
      const unreadable: readonly unknown[] = [
        null, "mail", [], { ...good, version: 2 }, { ...good, workspaceId: "ws-other" }, { ...good, messages: [{ id: "half" }] },
        { ...good, messages: undefined }, { ...good, paused: [1] },
      ];
      for (const value of unreadable) {
        const key = `team-mail:${WORKSPACE}`;
        storage.transaction((kv) => kv.put(key, value));
        expect(() => mail.queue("nam")).toThrow(MailUnreadable);
        expect(() => mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Hello" })).toThrow(MailUnreadable);
        expect(() => mail.startNext("nam", "nam-1")).toThrow(MailUnreadable);
        expect(() => mail.setPaused("nam", true)).toThrow(MailUnreadable);
        expect(storage.transaction((kv) => kv.get(key))).toEqual(value);
      }
      storage.transaction((kv) => kv.put(`team-mail:${WORKSPACE}`, good));
      expect(mail.queue("nam").total).toBe(0);
    });

    on("does not show words that are gone as nothing said", (storage) => {
      const mail = new TeamMail(storage, WORKSPACE);
      const receipt = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Hello" }));
      storage.transaction((kv) => kv.delete(`team-mail-text:${WORKSPACE}:${receipt.messageId}`));
      expect(() => mail.queue("nam")).toThrow(MailUnreadable);
      expect(() => mail.startNext("nam", "nam-1")).toThrow(MailUnreadable);
      // The failed start took nothing.
      storage.transaction((kv) => kv.put(`team-mail-text:${WORKSPACE}:${receipt.messageId}`, "Hello"));
      expect(mail.queue("nam").deliveries).toMatchObject([{ status: "queued", text: "Hello" }]);
    });
  });
}
