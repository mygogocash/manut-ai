import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { MAX_UNATTENDED, TeamMail, memoryMailStorage, type MailStorage } from "../src/index";
import type { StoredMail, StoredMessage } from "../src/records";
import { OWNER, member } from "./helpers";

const TEAM = ["nam", "ton", "pim", "kit"] as const;

const step = fc.record({
  act: fc.constantFrom(
    "start", "start", "start", "start", "ask", "ask", "ask", "ask", "end", "end", "end",
    "putBack", "cancel", "clear", "hold", "letGo", "reorder", "person",
  ),
  who: fc.constantFrom(...TEAM),
  /// Mostly one colleague, as when somebody asks for one thing, so that work often waits for a single answer.
  to: fc.oneof({ weight: 2, arbitrary: fc.constantFrom(...TEAM).map((one) => [one]) }, { weight: 1, arbitrary: fc.subarray([...TEAM], { minLength: 1 }) }),
  how: fc.constantFrom("completed", "completed", "completed", "failed", "interrupted"),
  pick: fc.nat({ max: 200 }),
  /// Whether a member that is on a message asks from a job of its own all the same.
  ownJob: fc.constantFrom(false, false, false, true),
});
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

/// A run is up to this many steps. Without `size` fast-check makes them about five long, in which hardly any work is handed
/// on. A long run tests more than several short ones and takes as long, so there are fewer of them.
const RUN = { maxLength: 80, size: "max" } as const;
const options = { ...propertyOptions, numRuns: propertyOptions.numRuns / 4 };
/// How long a test of random teams may take, by how many teams it runs, so a deep run gets its time too. Nearly all of it is
/// the mail being copied on every read and write, as a real store copies it: 12 ms a team on a fast computer, and 120 on
/// GitHub's while it tests every package at once, where the five seconds vitest gives were too few. It is not what stops a
/// talk that goes round for ever: `settle` counts the messages and throws.
const LIMIT = options.numRuns * 600;

/// A team at work in one workspace. It does each step if it can be done then, and nothing otherwise, as people and programs
/// that act at the wrong moment would.
class Team {
  readonly mail: TeamMail;
  readonly #storage: MailStorage;
  readonly #workspaceId: string;
  readonly #on = new Map<string, string>();
  #count = 0;

  constructor(storage: MailStorage, workspaceId: string) {
    this.#storage = storage;
    this.#workspaceId = workspaceId;
    let id = 0;
    let time = 0;
    this.mail = new TeamMail(storage, workspaceId, { newId: () => `id-${(id += 1)}`, now: () => (time += 1) });
  }

  get record(): StoredMail {
    const kept = this.#storage.transaction((kv) => kv.get(`team-mail:${this.#workspaceId}`)) as StoredMail | undefined;
    return kept ?? { version: 1, workspaceId: this.#workspaceId, messages: [], paused: [] };
  }

  #fresh(name: string): string {
    this.#count += 1;
    return `${name}-${this.#count}`;
  }

  start(who: string): boolean {
    const turnId = this.#fresh("turn");
    if (!this.mail.startNext(who, turnId)) return false;
    this.#on.set(who, turnId);
    this.mail.markRunning(who, turnId);
    return true;
  }

  ask(who: string, to: readonly string[], ownJob: boolean): boolean {
    const turnId = ownJob ? undefined : this.#on.get(who);
    const from = member(who, turnId ?? `job-of-${who}`);
    return this.mail.send({ key: this.#fresh("call"), from, to: to.filter((one) => one !== who), text: "What do you think?" }).ok;
  }

  end(who: string, how: Step["how"]): void {
    const turnId = this.#on.get(who);
    if (turnId === undefined) return;
    this.#on.delete(who);
    this.mail.finishTurn(who, turnId, how === "completed" ? { status: how, text: "I think so." } : { status: how, reason: "stopped" });
  }

  do({ act, who, to, how, pick, ownJob }: Step): void {
    const waiting = () => this.mail.queue(who).deliveries.filter((delivery) => delivery.status === "queued");
    if (act === "start") this.start(who);
    if (act === "ask") this.ask(who, to, ownJob);
    if (act === "end") this.end(who, how);
    if (act === "putBack") {
      // Taken and put back before anything ran, as when the team is paused at that moment.
      const turnId = this.#fresh("turn");
      if (this.mail.startNext(who, turnId)) expect(this.mail.putBack(who, turnId)).toBe(true);
    }
    if (act === "cancel") {
      const one = waiting().at(pick % Math.max(1, waiting().length));
      if (one) expect(this.mail.cancel(who, one.id)).toMatchObject({ ok: true });
    }
    // A person who empties a queue takes out the answers in it too, whatever the member is on at that moment.
    if (act === "clear") for (const one of waiting()) expect(this.mail.cancel(who, one.id)).toMatchObject({ ok: true });
    if (act === "hold" || act === "letGo") this.mail.setPaused(who, act === "hold");
    if (act === "reorder") expect(this.mail.reorder(who, waiting().map((delivery) => delivery.id).toReversed())).toEqual({ ok: true });
    if (act === "person") {
      const { messages } = this.record;
      const answered = pick % 2 === 0 ? messages.at(pick % Math.max(1, messages.length)) : undefined;
      this.mail.send({ key: this.#fresh("send"), from: OWNER, to, text: "Go on", ...(answered ? { replyTo: answered.id } : {}) });
    }
  }

  /// Lets everybody go and has them read until nothing is left, doing `also` from each message, and says how many messages
  /// that took. More than `most` is a team that does not come to an end.
  settle(most: number, also: (who: string) => void = () => {}): number {
    let read = 0;
    for (const who of TEAM) {
      this.mail.setPaused(who, false);
      this.end(who, "completed");
    }
    for (let quiet = false; !quiet;) {
      quiet = true;
      for (const who of TEAM) {
        if (!this.start(who)) continue;
        quiet = false;
        read += 1;
        if (read > most) throw new Error(`the team is still reading after ${most} messages`);
        also(who);
        this.end(who, "completed");
      }
    }
    return read;
  }
}

const isQuestion = (message: StoredMessage) => message.from.kind === "member" && message.outcome === null;
const writer = (message: StoredMessage) => (message.from.kind === "member" ? message.from.memberId : "");

/// What holds after every step. Each rule collects what breaks it, since thousands of single checks would be slow.
function checkEveryStep({ messages }: StoredMail): void {
  const onTwoAtOnce = TEAM.filter((who) => messages.flatMap((message) => message.deliveries)
    .filter(({ to, status }) => to === who && (status === "starting" || status === "running")).length > 1);
  expect(onTwoAtOnce).toEqual([]);
  // What was asked stays within the limit for every word from a person, and answers at most double it.
  const tooLong = [...Map.groupBy(messages, (message) => message.talkId).values()].filter((talk) => {
    const words = 1 + talk.filter((message) => message.from.kind === "person").length;
    const asked = talk.filter(isQuestion).reduce((sum, message) => sum + message.deliveries.length, 0);
    const answers = talk.filter((message) => message.outcome !== null).length;
    return asked > words * MAX_UNATTENDED || answers > asked;
  });
  expect(tooLong).toEqual([]);
}

function checkWhenQuiet(team: Team): void {
  const { messages } = team.record;
  expect(team.mail.unfinished()).toEqual([]);
  for (const [index, message] of messages.entries()) {
    if (!isQuestion(message)) continue;
    for (const { to } of message.deliveries) {
      // Everyone who was asked answered once, to whoever asked.
      const answers = messages.filter((one) => one.outcome !== null && one.replyTo === message.id && writer(one) === to);
      expect(answers.map((one) => one.deliveries.map((delivery) => delivery.to))).toEqual([[writer(message)]]);
      // And only after hearing back on all it had asked on the way.
      const answered = messages.indexOf(answers[0]!);
      expect(answered).toBeGreaterThan(index);
      for (const onTheWay of messages.filter((one) => isQuestion(one) && writer(one) === to && one.line === message.id)) {
        const replies = messages.filter((one) => one.outcome !== null && one.replyTo === onTheWay.id);
        expect(replies).toHaveLength(onTheWay.deliveries.length);
        for (const reply of replies) expect(messages.indexOf(reply)).toBeLessThan(answered);
      }
    }
  }
  // Nothing answers an answer.
  for (const answer of messages.filter((message) => message.outcome !== null)) {
    expect(isQuestion(messages.find((message) => message.id === answer.replyTo)!)).toBe(true);
  }
}

describe("whatever a team does", () => {
  it("everyone who asks hears back once, when the work is done, and the talk comes to an end", () => {
    fc.assert(fc.property(fc.array(step, RUN), (steps) => {
      const team = new Team(memoryMailStorage(), "ws-1");
      for (const one of steps) {
        team.do(one);
        checkEveryStep(team.record);
      }
      // A step adds four copies at the most, one for each member, and each copy one answer.
      team.settle(2 * TEAM.length * steps.length);
      checkEveryStep(team.record);
      checkWhenQuiet(team);
    }), options);
  }, LIMIT);

  it("a team that asks everyone else about everything it reads stops by itself", () => {
    const team = new Team(memoryMailStorage(), "ws-1");
    expect(team.ask("nam", TEAM, true)).toBe(true);
    // Each question goes to three members. Six of them make 18 of the 20 there may be, a seventh does not fit, and every
    // copy is answered once.
    expect(MAX_UNATTENDED).toBe(20);
    expect(team.settle(100, (who) => team.ask(who, TEAM, false))).toBe(18 + 18);
    checkWhenQuiet(team);
  });

  it("another workspace's mail on the same storage makes no difference", () => {
    fc.assert(fc.property(fc.array(fc.tuple(step, fc.boolean()), RUN), (steps) => {
      const shared = memoryMailStorage();
      const [one, other, alone] = [new Team(shared, "ws-1"), new Team(shared, "ws-2"), new Team(memoryMailStorage(), "ws-1")];
      for (const [next, here] of steps) {
        (here ? one : other).do(next);
        if (here) alone.do(next);
      }
      expect(one.record).toEqual(alone.record);
    }), options);
  }, LIMIT);
});
