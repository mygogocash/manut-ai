import { describe, expect, it } from "vitest";
import {
  MAX_DELIVERIES, MAX_ID_CHARS, MAX_LISTED, MAX_PAUSED, MAX_RECIPIENTS, MAX_TEXT_CHARS, MAX_UNATTENDED,
  MAX_WORKSPACE_ID_CHARS, TeamMail, memoryMailStorage,
} from "../src/index";
import { Desk, OWNER, WORKSPACE, largestRecord, member, sent, watched } from "./helpers";

const open = () => new Desk(memoryMailStorage());
const names = (count: number, prefix = "member") => Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

describe("a message that cannot be taken", () => {
  const long = "x".repeat(MAX_ID_CHARS + 1);
  const most = "x".repeat(MAX_ID_CHARS);

  it.each([
    ["nobody to read it", { to: [] }, "no_recipient"],
    ["one recipient too many", { to: names(MAX_RECIPIENTS + 1) }, "too_many_recipients"],
    ["a recipient without a name", { to: ["ton", ""] }, "invalid_id"],
    ["a recipient's name that is too long", { to: [long] }, "invalid_id"],
    ["an empty key", { key: "" }, "invalid_id"],
    ["a key that is too long", { key: long }, "invalid_id"],
    ["a turn without a name", { from: member("nam", "") }, "invalid_id"],
    ["only spaces", { text: " \n\t " }, "empty_text"],
    ["one letter too many", { text: "ก".repeat(MAX_TEXT_CHARS + 1) }, "text_too_long"],
    ["the member itself among those it asks", { to: ["ton", "nam"] }, "to_itself"],
  ] as const)("says why: %s", (_, change, reason) => {
    const { mail } = open();
    const message = { key: "call-1", from: member("nam", "nam-1"), to: ["ton"], text: "Hello" };
    expect(mail.send({ ...message, ...change })).toEqual({ ok: false, reason });
    // Nothing of it was kept, so the same call can be made again in a shape that can be taken.
    expect(mail.exchanges("nam")).toEqual([]);
    expect(mail.send(message)).toMatchObject({ ok: true, first: true });
  });

  it("is not one that is exactly at each limit", () => {
    const { mail } = open();
    const text = "🍞".repeat(MAX_TEXT_CHARS);
    const to = names(MAX_RECIPIENTS - 1).concat(most);
    const receipt = sent(mail.send({ key: most, from: member(`${most.slice(1)}y`, most), to, text }));
    expect(receipt.deliveries).toHaveLength(MAX_RECIPIENTS);
    expect(mail.delivery(receipt.deliveries[0]!.id)?.text === text).toBe(true);
  });

  it("counts a recipient named twice once", () => {
    const { mail } = open();
    expect(sent(mail.send({ key: "send-1", from: OWNER, to: ["nam", "nam"], text: "Hello" })).deliveries).toHaveLength(1);
  });
});

describe("an id the caller made up wrongly", () => {
  it("fails aloud before it can get into the record", () => {
    const storage = memoryMailStorage();
    expect(() => new TeamMail(storage, "")).toThrow(TypeError);
    expect(() => new TeamMail(storage, "w".repeat(MAX_WORKSPACE_ID_CHARS + 1))).toThrow(TypeError);
    const mail = new TeamMail(storage, "w".repeat(MAX_WORKSPACE_ID_CHARS));
    const long = "x".repeat(MAX_ID_CHARS + 1);
    sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Hello" }));
    expect(() => mail.startNext("nam", long)).toThrow(TypeError);
    expect(() => mail.startNext("nam", "")).toThrow(TypeError);
    expect(() => mail.setPaused(long, true)).toThrow(TypeError);
    expect(mail.queue("nam").deliveries).toMatchObject([{ status: "queued", turnId: null }]);
  });
});

describe("talk with no person in between", () => {
  it("stops at the limit, counts a message to three members three times, and goes on when a person writes in it", () => {
    const { mail } = open();
    const ask = (key: string, to: readonly string[]) => mail.send({ key, from: member("nam", "nam-job"), to, text: "And now?" });
    let asked = 0;
    let talk = "";
    let last = "";
    for (; asked + 3 <= MAX_UNATTENDED; asked += 3) {
      const receipt = sent(ask(`call-${asked}`, ["ton", "pim", "kit"]));
      talk ||= receipt.talkId;
      last = receipt.messageId;
      expect(receipt.talkId).toBe(talk);
    }
    // 18 of 20: three more do not fit, two do, and then not even one.
    expect(ask("three-more", ["ton", "pim", "kit"])).toEqual({ ok: false, reason: "person_needed" });
    expect(ask("two-more", ["ton", "pim"])).toMatchObject({ ok: true });
    expect(ask("one-more", ["ton"])).toEqual({ ok: false, reason: "person_needed" });

    // A person's word in another talk changes nothing here; in this one it lets them go on.
    sent(mail.send({ key: "send-1", from: OWNER, to: ["ton"], text: "Good morning" }));
    expect(ask("one-more", ["ton"])).toEqual({ ok: false, reason: "person_needed" });
    expect(sent(mail.send({ key: "send-2", from: OWNER, to: ["nam"], text: "Go on", replyTo: last })).talkId).toBe(talk);
    expect(ask("one-more", ["ton"])).toMatchObject({ ok: true, first: true });
  });

  it("counts answers, and still lets the last one through", () => {
    const desk = open();
    // A question of Nam's and Ton's answer, over and over, in one job. An answer is read in a turn of its own, so the turn
    // that asked ends first.
    let turnId = "nam-job";
    for (let round = 1; round <= MAX_UNATTENDED / 2; round += 1) {
      desk.ask("nam", turnId, ["ton"], `Question ${round}`);
      if (round > 1) desk.say("nam", turnId, "Asked again.");
      expect(desk.say("ton", desk.begin("ton").turnId, `Answer ${round}`).answer).not.toBeNull();
      const next = desk.begin("nam");
      expect(next.read.text).toBe(`Answer ${round}`);
      turnId = next.turnId;
    }
    // That was the twentieth message. It arrived, and an eleventh question is refused.
    expect(desk.mail.send({ key: "one-more", from: member("nam", turnId), to: ["ton"], text: "And?" }))
      .toEqual({ ok: false, reason: "person_needed" });
  });

  it("is one talk through every member it passes, so handing it on is no way round the limit", () => {
    const desk = open();
    let from = member("nam", "nam-job");
    for (let step = 1; step <= MAX_UNATTENDED; step += 1) {
      const next = `member-${step}`;
      desk.ask(from.memberId, from.turnId, [next], "You do it.");
      from = member(next, desk.begin(next).turnId);
    }
    expect(desk.mail.send({ key: "one-more", from, to: ["somebody-new"], text: "You do it." }))
      .toEqual({ ok: false, reason: "person_needed" });
  });
});

describe("a workspace's mail that is full", () => {
  /// Talks of ten copies each, so that fifty of them fill the mail to its last place.
  const fill = (desk: Desk, finish: (talk: number) => boolean) => {
    const talks: string[] = [];
    for (let talk = 0; talk < MAX_DELIVERIES / MAX_RECIPIENTS; talk += 1) {
      const to = names(MAX_RECIPIENTS, `talk-${talk}`);
      const receipt = sent(desk.mail.send({ key: `send-${talk}`, from: OWNER, to, text: `Talk ${talk}` }));
      talks.push(receipt.messageId);
      if (finish(talk)) for (const memberId of to) desk.say(memberId, desk.begin(memberId).turnId, "Done");
    }
    return talks;
  };
  const held = (desk: Desk, messageId: string) =>
    desk.mail.send({ key: desk.fresh("probe"), from: OWNER, to: ["nam"], text: "Still there?", replyTo: messageId });

  it("drops the oldest talk that is over, whole, and never one that is not", () => {
    const storage = memoryMailStorage();
    const desk = new Desk(storage);
    const talks = fill(desk, (talk) => talk === 1 || talk === 3);
    expect(desk.mail.send({ key: "new", from: OWNER, to: ["nam"], text: "One more" })).toMatchObject({ ok: true });
    // Talk 1 was the oldest that was over. Its words went with it, and talk 0, which is older and not over, stayed.
    expect(held(desk, talks[1]!)).toEqual({ ok: false, reason: "unknown_message" });
    expect(storage.transaction((kv) => kv.get(`team-mail-text:${WORKSPACE}:${talks[1]}`))).toBeUndefined();
    expect(desk.mail.queue("talk-0-0").deliveries).toMatchObject([{ text: "Talk 0" }]);
    expect(held(desk, talks[3]!)).toMatchObject({ ok: true });
  });

  it("knows a key for as long as its message is kept, and for the sender who used it", () => {
    const desk = open();
    fill(desk, (talk) => talk === 1);
    const again = (key: string, personId: string = OWNER.personId) =>
      desk.mail.send({ key, from: { kind: "person", personId }, to: ["nam"], text: "Again" });
    expect(again("send-1")).toMatchObject({ ok: true, first: false });
    // Another person's message needs room, which talk 1 makes by going. Its key is then new again.
    expect(again("send-1", "helper")).toMatchObject({ ok: true, first: true });
    expect(again("send-1")).toMatchObject({ ok: true, first: true });
  });

  it("drops the talk that has been quiet for longest, not the one that began first", () => {
    const desk = open();
    const talks = fill(desk, (talk) => talk <= 2);
    // A new word in talk 0, which began first, takes the room that talk 1 had. It is read, so talk 0 is over again.
    sent(held(desk, talks[0]!));
    desk.say("nam", desk.begin("nam").turnId, "Yes");
    // Nothing has been said in talk 2 since, so the next to need room gets talk 2's.
    sent(desk.mail.send({ key: "ten-more", from: OWNER, to: names(MAX_RECIPIENTS), text: "Ten more" }));
    expect(held(desk, talks[2]!)).toEqual({ ok: false, reason: "unknown_message" });
    expect(held(desk, talks[0]!)).toMatchObject({ ok: true });
  });

  it("refuses a message when no talk is over, and loses nothing", () => {
    const desk = open();
    const talks = fill(desk, () => false);
    expect(desk.mail.send({ key: "new", from: OWNER, to: ["nam"], text: "One more" })).toEqual({ ok: false, reason: "mail_full" });
    expect(desk.mail.queue("nam").total).toBe(0);
    for (const [talk] of talks.entries()) expect(desk.mail.queue(`talk-${talk}-0`).total).toBe(1);
    // One talk ends, and there is room again.
    for (const memberId of names(MAX_RECIPIENTS, "talk-7")) desk.say(memberId, desk.begin(memberId).turnId, "Done");
    expect(desk.mail.send({ key: "new", from: OWNER, to: ["nam"], text: "One more" })).toMatchObject({ ok: true, first: true });
  });

  it("does not drop the talk that is being written in", () => {
    const desk = open();
    const talks = fill(desk, (talk) => talk === 0);
    expect(held(desk, talks[0]!)).toEqual({ ok: false, reason: "mail_full" });
    const other = open();
    const over = fill(other, (talk) => talk <= 1);
    expect(held(other, over[0]!)).toMatchObject({ ok: true });
    expect(held(other, over[1]!)).toEqual({ ok: false, reason: "unknown_message" });
  });

  it("still takes an answer, because whoever asked must hear back", () => {
    const desk = open();
    const question = desk.ask("nam", "nam-job", ["ton"], "How much is it?");
    for (let left = MAX_DELIVERIES - question.deliveries.length; left > 0; left -= MAX_RECIPIENTS) {
      const to = names(Math.min(left, MAX_RECIPIENTS));
      sent(desk.mail.send({ key: `send-${left}`, from: OWNER, to, text: "Wait" }));
    }
    expect(desk.mail.send({ key: "new", from: OWNER, to: ["nam"], text: "One more" })).toEqual({ ok: false, reason: "mail_full" });
    expect(desk.say("ton", desk.begin("ton").turnId, "60 baht").answer).not.toBeNull();
    expect(desk.waiting("nam")).toEqual(["60 baht"]);
  });
});

describe("the size of what is stored", () => {
  /// What a structured clone of a plain value takes, a little over: a string is stored with one byte a letter, or two when
  /// any letter of it is outside Latin-1, and every value has a few bytes of its own.
  const size = (value: unknown): number => {
    if (typeof value === "string") return 6 + value.length * (/^[\u0000-\u00ff]*$/.test(value) ? 1 : 2);
    if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + size(item), 12);
    if (value !== null && typeof value === "object") {
      return Object.entries(value).reduce((sum, [key, item]) => sum + size(key) + size(item), 8);
    }
    return 10;
  };

  it("stays under 2 MB for the record without the words, at the very most it can hold", () => {
    const { value } = largestRecord();
    // Each message is one of its own, since a clone would store the same one twice as if it were one.
    expect(new Set(value.messages).size).toBe(2 * MAX_DELIVERIES);
    expect(value.paused).toHaveLength(MAX_PAUSED);
    expect(size(value)).toBeLessThan(2_000_000);
  });

  it("writes a message's words once, whatever happens to its copies", () => {
    const { storage, written } = watched();
    const mail = new TeamMail(storage, WORKSPACE);
    const { messageId } = sent(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Hello" }));
    mail.startNext("nam", "nam-1");
    mail.putBack("nam", "nam-1");
    mail.startNext("nam", "nam-2");
    mail.markRunning("nam", "nam-2");
    mail.finishTurn("nam", "nam-2", { status: "completed", text: "Hi" });
    expect(written.filter((key) => key.startsWith("team-mail-text:"))).toEqual([`team-mail-text:${WORKSPACE}:${messageId}`]);
    // Reading, and asking for what is already so, write nothing.
    const before = written.length;
    mail.queue("nam");
    mail.exchanges("nam");
    mail.unfinished();
    mail.setPaused("nam", false);
    expect(mail.markRunning("nam", "nam-2")).toBe(false);
    expect(mail.startNext("nam", "nam-3")).toBeNull();
    expect(mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "Hello" })).toMatchObject({ first: false });
    expect(written).toHaveLength(before);
  });
});

describe("the names the records are kept under", () => {
  /// Wiping or exporting one workspace goes by the beginning of its records' names, so those of "ws" must not begin those
  /// of "ws:text".
  it("never begin with another workspace's", () => {
    const { storage, written } = watched();
    for (const workspaceId of ["ws", "ws:text"]) {
      sent(new TeamMail(storage, workspaceId).send({ key: "send-1", from: OWNER, to: ["nam"], text: "Hello" }));
    }
    expect(written).toHaveLength(4);
    expect(written.filter((key) => /^team-mail(-text)?:ws(:|$)/.test(key))).toHaveLength(2);
    expect(written.filter((key) => /^team-mail(-text)?:ws%3Atext(:|$)/.test(key))).toHaveLength(2);
  });
});

describe("how much one reading hands back", () => {
  it("lists the first of a long queue and says how many there are in all", () => {
    const { mail } = open();
    for (let n = 0; n <= MAX_LISTED; n += 1) sent(mail.send({ key: `send-${n}`, from: OWNER, to: ["nam"], text: `Message ${n}` }));
    mail.startNext("nam", "nam-1");
    const queue = mail.queue("nam");
    expect(queue.total).toBe(MAX_LISTED + 1);
    expect(queue.deliveries).toHaveLength(MAX_LISTED);
    expect(queue.deliveries[0]).toMatchObject({ text: "Message 0", status: "starting", position: null });
    expect(queue.deliveries.at(-1)).toMatchObject({ text: `Message ${MAX_LISTED - 1}`, position: MAX_LISTED - 1 });
    // The one that did not fit is among the ids all the same, so the whole queue can be put in another order.
    expect(queue.waiting).toHaveLength(MAX_LISTED);
    expect(queue.waiting.slice(0, -1)).toEqual(queue.deliveries.slice(1).map((delivery) => delivery.id));
    expect(mail.reorder("nam", queue.waiting.toReversed())).toEqual({ ok: true });
    expect(mail.queue("nam").deliveries[1]).toMatchObject({ text: `Message ${MAX_LISTED}`, position: 1 });
    const exchanges = mail.exchanges("nam");
    expect(exchanges).toHaveLength(MAX_LISTED);
    expect([exchanges[0]?.text, exchanges.at(-1)?.text]).toEqual(["Message 1", `Message ${MAX_LISTED}`]);
  });

  it("holds as many queues as it says, and fails aloud at one more", () => {
    const { mail } = open();
    for (const memberId of names(MAX_PAUSED)) mail.setPaused(memberId, true);
    expect(() => mail.setPaused("one-more", true)).toThrow(RangeError);
    expect(mail.queue("one-more").paused).toBe(false);
    // Holding one that is held already is not one more, and letting one go makes room.
    mail.setPaused("member-0", true);
    mail.setPaused("member-0", false);
    mail.setPaused("one-more", true);
    expect(mail.queue("one-more").paused).toBe(true);
  });
});
