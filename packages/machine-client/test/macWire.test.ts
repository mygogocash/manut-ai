// How the phone reads an approval from the Mac (packages/machine-client/src/wire.ts `readAsk`), item 117: the command whole with its line
// breaks, and a command the Mac marked too long for a phone never offers Allow once here, whatever the offers say.
import { describe, expect, it } from "vitest";
import { type ChatView, applyChanges, readAsk, readChanges } from "../src/wire";

const approval = (over: Record<string, unknown> = {}) => ({ kind: "approval", id: "r", revision: 1, open: true, ts: 1, title: "Run this command?", command: "pnpm test\ngit push origin main", offers: ["once", "deny"], ...over });

describe("an approval as the phone reads it", () => {
  it("keeps the command whole, its line breaks too", () => {
    expect(readAsk(approval())).toMatchObject({ command: "pnpm test\ngit push origin main", offers: ["once", "deny"] });
    expect(readAsk(approval())).not.toHaveProperty("long");
  });

  it("never offers Allow once for a command the Mac could not send whole", () => {
    expect(readAsk(approval({ long: true }))).toMatchObject({ long: true, offers: ["deny"] });
    // only `true` marks it: anything else is read as an ordinary command
    expect(readAsk(approval({ long: "yes" }))).not.toHaveProperty("long");
  });

  it("never offers Allow once for a command the Mac keeps because it may hold a key (item 121)", () => {
    expect(readAsk(approval({ command: "", keyed: true }))).toMatchObject({ keyed: true, command: "", offers: ["deny"] });
    expect(readAsk(approval({ keyed: 1 }))).not.toHaveProperty("keyed");
  });

  it("keeps the Mac's mark that a command holds hidden characters, which it shows as marks (item 121)", () => {
    expect(readAsk(approval({ command: "rm -rf build⟨U+202E⟩src", hidden: true }))).toMatchObject({ hidden: true, offers: ["once", "deny"] });
    expect(readAsk(approval({ hidden: "yes" }))).not.toHaveProperty("hidden");
  });
});

// A chat's changes since a cursor (item 278a; the Mac's `chatChanges` in apps/desktop/src/remote/project.ts, where a
// property checks these against the Mac's own view for generated runs).
describe("a chat's changes, as the client reads and applies them", () => {
  const message = (id: string, text: string) => ({ id, role: "assistant" as const, text, ts: 1 });
  const kept: ChatView = { chat: "buddy", title: "Shop launch plan", state: "working", step: "Reading", messages: [message("m1", "Hello"), message("m2", "Sent")], asks: [{ ...approval(), id: "r1" } as ChatView["asks"][number]] };
  const changes = (over: Record<string, unknown> = {}) => ({
    chat: "buddy", title: "Shop launch plan", state: "done", step: null,
    order: { messages: ["m0", "m1", "m3"], asks: [] }, messages: [message("m0", "Back"), message("m3", "Refunded")], asks: [], ...over,
  });

  it("builds the chat in the Mac's order from the kept copy and what was touched, dropping what left", () => {
    expect(applyChanges(kept, readChanges(changes())!)).toEqual({
      chat: "buddy", title: "Shop launch plan", state: "done", step: null, messages: [message("m0", "Back"), message("m1", "Hello"), message("m3", "Refunded")], asks: [],
    });
  });

  it("takes a touched message over the kept one", () => {
    const built = applyChanges(kept, readChanges(changes({ order: { messages: ["m1"], asks: ["r1"] }, messages: [message("m1", "Edited")] }))!);
    expect(built?.messages).toEqual([message("m1", "Edited")]);
    expect(built?.asks.map((a) => a.id)).toEqual(["r1"]);
  });

  it("asks for the whole chat rather than guess, for an id in neither and for another chat's changes", () => {
    expect(applyChanges(kept, readChanges(changes({ order: { messages: ["m1", "m9"], asks: [] } }))!)).toBeNull();
    expect(applyChanges(kept, readChanges(changes({ order: { messages: [], asks: ["r9"] } }))!)).toBeNull();
    expect(applyChanges(kept, readChanges(changes({ chat: "kit" }))!)).toBeNull();
  });

  it("drops a changes answer whole when any part of it is not of its shape", () => {
    expect(readChanges(changes())).not.toBeNull();
    for (const bad of [{ order: null }, { order: { messages: [1], asks: [] } }, { order: { messages: [] } }, { state: "busy" }, { step: 3 }, { messages: [{ id: "m1" }] }, { asks: [{ kind: "approval" }] }, { title: undefined }]) {
      expect(readChanges(changes(bad)), JSON.stringify(bad)).toBeNull();
    }
    expect(readChanges(null)).toBeNull();
    expect(readChanges([])).toBeNull();
  });
});
