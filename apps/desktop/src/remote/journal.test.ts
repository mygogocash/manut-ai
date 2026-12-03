// The journal a phone catches up from (journal.ts, ported from GoSpark's RemoteEventJournal): numbered events per chat,
// at most 500 or 1 MB, replayed after a cursor only when every event since it is still kept, and the whole chat again
// for anything else. Item 278a's changes are built from it: for any run of a chat's changes, a copy kept at a cursor and
// the changes since it make the Mac's own view.
import { type ChatView as KeptView, applyChanges, applyEvent, readChanges, readEvent, readView } from "@manut/machine-client";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { type Cursor, EventJournal, MAX_BYTES, MAX_EVENTS, eventBytes } from "./journal";
import { type ChatEvent, type ChatSource, type SourceApproval, type SourceItem, type SourceQuestion, Projector, chatChanges, chatEvents } from "./project";

let ids = 0;
const journal = (options: { maxEvents?: number; maxBytes?: number } = {}) => new EventJournal<string>({ newId: () => `j${++ids}`, ...options });

describe("the event journal", () => {
  it("keeps GoSpark's bounds: 500 events or 1 MB a chat", () => {
    expect(MAX_EVENTS).toBe(500);
    expect(MAX_BYTES).toBe(1024 * 1024);
  });

  it("numbers only the chats a phone watches, from where the snapshot stood", () => {
    const j = journal();
    expect(j.record("buddy", "a")).toBeNull();
    const start = j.open("buddy");
    expect(start.seq).toBe(0);
    expect(j.record("buddy", "a")).toEqual({ journal: start.journal, seq: 1 });
    expect(j.record("buddy", "b")).toEqual({ journal: start.journal, seq: 2 });
    // Opening again keeps the journal and says where it stands.
    expect(j.open("buddy")).toEqual({ journal: start.journal, seq: 2 });
  });

  it("replays exactly what came after a cursor, and nothing for a phone that holds everything", () => {
    const j = journal();
    const start = j.open("buddy");
    for (const e of ["a", "b", "c"]) j.record("buddy", e);
    expect(j.catchUp("buddy", start)).toEqual({
      kind: "replay",
      events: [
        { event: "a", cursor: { journal: start.journal, seq: 1 } },
        { event: "b", cursor: { journal: start.journal, seq: 2 } },
        { event: "c", cursor: { journal: start.journal, seq: 3 } },
      ],
    });
    expect(j.catchUp("buddy", { journal: start.journal, seq: 2 })).toEqual({ kind: "replay", events: [{ event: "c", cursor: { journal: start.journal, seq: 3 } }] });
    expect(j.catchUp("buddy", { journal: start.journal, seq: 3 })).toEqual({ kind: "replay", events: [] });
  });

  it("sends the whole chat for no cursor, another journal's, one ahead, a malformed one, and a closed journal", () => {
    const j = journal();
    const start = j.open("buddy");
    j.record("buddy", "a");
    for (const cursor of [null, { journal: "other", seq: 0 }, { journal: start.journal, seq: 2 }, { journal: start.journal, seq: -1 }, { journal: start.journal, seq: 0.5 }]) {
      expect(j.catchUp("buddy", cursor)).toEqual({ kind: "snapshot" });
    }
    expect(j.catchUp("kit", { journal: start.journal, seq: 0 })).toEqual({ kind: "snapshot" });
    j.close("buddy");
    expect(j.catchUp("buddy", start)).toEqual({ kind: "snapshot" });
    // A new watch is a new journal, which no earlier cursor matches.
    const again = j.open("buddy");
    expect(again.journal).not.toBe(start.journal);
    expect(j.catchUp("buddy", { journal: start.journal, seq: 0 })).toEqual({ kind: "snapshot" });
  });

  it("trims the oldest events past the count, and then sends the whole chat to a phone that far behind", () => {
    const j = journal({ maxEvents: 3 });
    const start = j.open("buddy");
    for (const e of ["a", "b", "c", "d"]) j.record("buddy", e);
    expect(j.catchUp("buddy", start)).toEqual({ kind: "snapshot" });
    const kept = j.catchUp("buddy", { journal: start.journal, seq: 1 });
    expect(kept.kind === "replay" && kept.events.map((e) => e.event)).toEqual(["b", "c", "d"]);
  });

  it("trims past the bytes too, counting each event as it is sent", () => {
    expect(eventBytes({ k: "message", text: "ไทย" })).toBe(new TextEncoder().encode(JSON.stringify({ k: "message", text: "ไทย" })).length);
    const j = new EventJournal<{ text: string }>({ newId: () => "j", maxBytes: 100 });
    const start = j.open("buddy");
    const big = { text: "x".repeat(60) };
    j.record("buddy", big);
    j.record("buddy", big);
    // Two of 72 bytes are over 100: only the newest is kept.
    expect(j.catchUp("buddy", start)).toEqual({ kind: "snapshot" });
    const last = j.catchUp("buddy", { journal: "j", seq: 1 });
    expect(last.kind === "replay" && last.events).toHaveLength(1);
  });

  it("drops every journal when the switch goes off", () => {
    const j = journal();
    j.open("buddy");
    j.open("kit");
    expect(j.chats()).toEqual(["buddy", "kit"]);
    j.clear();
    expect(j.chats()).toEqual([]);
  });
});

/** One change to a chat in the store, as a generated run makes them. `at` picks among the items of its kind, wrapping. */
type Step =
  | { k: "say"; role: "user" | "assistant"; text: string }
  | { k: "edit"; at: number; text: string }
  | { k: "drop"; at: number }
  | { k: "ask"; question: boolean; text: string }
  | { k: "settle"; at: number }
  | { k: "reword"; at: number; text: string }
  | { k: "state"; working: boolean; step: string | null; title: string }
  | { k: "keep" };

// Few words, so that messages come and go from the view (an empty or blank one is not shown) and edits collide.
const words = fc.constantFrom("", " ", "Sent", "Refunded", "ไทย", "Checked the stock");
const shown = fc.constantFrom("Sent", "Refunded", "ไทย", "Checked the stock");
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ k: fc.constant("say" as const), role: fc.constantFrom("user" as const, "assistant" as const), text: words }) },
  { weight: 3, arbitrary: fc.record({ k: fc.constant("edit" as const), at: fc.nat(), text: words }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("drop" as const), at: fc.nat() }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("ask" as const), question: fc.boolean(), text: shown }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("settle" as const), at: fc.nat() }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("reword" as const), at: fc.nat(), text: shown }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("state" as const), working: fc.boolean(), step: fc.option(shown, { nil: null }), title: shown }) },
  { weight: 2, arbitrary: fc.constant({ k: "keep" as const }) },
);
/** A chat to start from: a few messages, some blank, or 98 to 110 shown ones, at the newest 100 or past them, so a run
 *  pushes some out and brings them back; and up to 24 settled asks, past the 20 a view keeps. fast-check makes an array
 *  only as long as its `size` allows ("small", about ten, unless asked), so the long chats ask for "max". */
const start = fc.record({
  messages: fc.oneof(fc.array(words, { maxLength: 12 }), fc.array(shown, { minLength: 98, maxLength: 110, size: "max" })),
  settled: fc.nat({ max: 24 }),
});

/** The store's chat after `steps`, from `first`, numbering new items in order. */
class GeneratedChat {
  items: SourceItem[] = [];
  meta = { title: "Shop launch plan", working: true, step: null as string | null };
  #next = 0;

  constructor(first: { messages: readonly string[]; settled: number }) {
    for (const text of first.messages) this.items.push(this.#message("assistant", text));
    for (let i = 0; i < first.settled; i++) this.items.push({ ...this.#ask(i % 2 === 0, "Checked the stock"), open: false });
  }

  #message(role: "user" | "assistant", text: string): SourceItem {
    const id = `m${++this.#next}`;
    return { kind: "message", id, role, text, ts: this.#next };
  }

  #ask(question: boolean, text: string): SourceApproval | SourceQuestion {
    const id = `a${++this.#next}`;
    return question
      ? { kind: "clarify", id, ts: this.#next, open: true, question: text }
      : { kind: "approval", id, ts: this.#next, open: true, title: text, command: `refund --order ${this.#next}`, choices: ["once", "deny"] };
  }

  /** The `at`-th item that `which` takes, wrapping, or -1 when it takes none. */
  #pick(at: number, which: (item: SourceItem) => boolean): number {
    const places = this.items.flatMap((item, i) => (which(item) ? [i] : []));
    return places.length ? places[at % places.length]! : -1;
  }

  apply(s: Step): void {
    if (s.k === "say") this.items.push(this.#message(s.role, s.text));
    else if (s.k === "ask") this.items.push(this.#ask(s.question, s.text));
    else if (s.k === "state") this.meta = { title: s.title, working: s.working, step: s.step };
    else if (s.k === "drop") {
      const i = this.#pick(s.at, () => true);
      if (i >= 0) this.items.splice(i, 1);
    } else if (s.k === "edit") {
      const i = this.#pick(s.at, (item) => item.kind === "message");
      if (i >= 0) this.items[i] = { ...(this.items[i] as Extract<SourceItem, { kind: "message" }>), text: s.text };
    } else if (s.k === "settle") {
      const i = this.#pick(s.at, (item) => item.kind !== "message" && item.open);
      const item = this.items[i];
      if (item?.kind === "approval") this.items[i] = { ...item, open: false, resolved: "once" };
      else if (item?.kind === "clarify") this.items[i] = { ...item, open: false, answered: true };
    } else if (s.k === "reword") {
      const i = this.#pick(s.at, (item) => item.kind !== "message");
      const item = this.items[i];
      if (item?.kind === "approval") this.items[i] = { ...item, title: `${s.text} ${item.title}` };
      else if (item?.kind === "clarify") this.items[i] = { ...item, question: `${s.text} ${item.question}` };
    }
  }

  source(): ChatSource {
    return { key: "buddy", title: this.meta.title, working: this.meta.working, step: this.meta.step, updatedAt: this.#next, items: [...this.items] };
  }
}

/** Through JSON, as the channel carries it, and read as a client reads it. */
const wire = <T>(value: unknown, read: (v: unknown) => T | null): T => {
  const got = read(JSON.parse(JSON.stringify(value)));
  if (got === null) throw new Error(`unreadable: ${JSON.stringify(value)}`);
  return got;
};

describe("a chat's changes since a cursor (item 278a)", () => {
  it("build the Mac's own view from a copy kept at any cursor, for generated runs of events", () => {
    fc.assert(
      fc.property(start, fc.array(step, { maxLength: 40, size: "max" }), (first, steps) => {
        const chat = new GeneratedChat(first);
        const projector = new Projector();
        const j = new EventJournal<ChatEvent>();
        // What the Mac does (serve.ts `#advance`): project the chat at each change and number the events between views.
        let view = projector.view(chat.source());
        // A client that opened the chat at the start: the whole view, then every event applied in order as it is sent.
        let live: KeptView = wire(view, readView);
        const kept: { cursor: Cursor; exact: KeptView; live: KeptView }[] = [{ cursor: j.open("buddy"), exact: live, live }];
        for (const s of steps) {
          if (s.k === "keep") {
            kept.push({ cursor: j.cursor("buddy")!, exact: wire(view, readView), live });
            continue;
          }
          chat.apply(s);
          const next = projector.view(chat.source());
          for (const event of chatEvents(view, next)) {
            j.record("buddy", event);
            live = applyEvent(live, wire(event, readEvent));
          }
          view = next;
        }
        const machine = wire(view, readView);
        for (const copy of kept) {
          const caught = j.catchUp("buddy", copy.cursor);
          // A run is never long enough to trim the journal, so every cursor is still a replay.
          expect(caught.kind).toBe("replay");
          if (caught.kind !== "replay") return;
          const changes = wire(chatChanges(view, caught.events.map((e) => e.event)), readChanges);
          // A copy that was the Mac's view at its cursor, as an `open` or a whole chat leaves it, always builds the view now.
          expect(applyChanges(copy.exact, changes)).toEqual(machine);
          // A copy built by applying each event as it came may have lost a message a replay put out of place: it builds the
          // view now or asks for the whole chat, and never builds anything else.
          const fromLive = applyChanges(copy.live, changes);
          if (fromLive !== null) expect(fromLive).toEqual(machine);
        }
      }),
      propertyOptions,
    );
  });

  it("put a message back where the Mac has it when it returns to the newest 100, where a replay puts it last", () => {
    const chat = new GeneratedChat({ messages: Array.from({ length: 101 }, () => "Sent"), settled: 0 });
    const projector = new Projector();
    const j = new EventJournal<ChatEvent>();
    const before = projector.view(chat.source());
    const cursor = j.open("buddy");
    expect(before.messages[0]?.id).toBe("m2");
    // The newest message is emptied, so it is shown no more and the oldest comes back first.
    chat.apply({ k: "edit", at: 100, text: "" });
    const after = projector.view(chat.source());
    const events = chatEvents(before, after);
    for (const event of events) j.record("buddy", event);
    expect(after.messages[0]?.id).toBe("m1");
    const replayed = events.reduce((v, event) => applyEvent(v, wire(event, readEvent)), wire(before, readView));
    expect(replayed.messages.at(-1)?.id).toBe("m1");
    const caught = j.catchUp("buddy", cursor);
    const changes = wire(chatChanges(after, caught.kind === "replay" ? caught.events.map((e) => e.event) : []), readChanges);
    expect(changes.messages.map((m) => m.id)).toEqual(["m1"]);
    expect(applyChanges(wire(before, readView), changes)).toEqual(wire(after, readView));
  });
});
