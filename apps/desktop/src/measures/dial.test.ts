// Item 212's count of asks a person answered that Kit's dial would have answered alone: counted when the person's answer was taken,
// never when the ask arrived, once per ask, and by what the dial's rules said of it when it arrived.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEEP, KEEP_PER_CHAT, askReachedWithoutDial, personAnswered, replayEnded, resetDial } from "./dial";
import { setMeasures, type DialVerdict } from "./shell";

let told: DialVerdict[] = [];

beforeEach(() => {
  resetDial();
  told = [];
  setMeasures({ mark: async () => {}, ask: async (v) => void told.push(v), read: async () => null });
});
afterEach(() => setMeasures(null));

describe("asks a person answered that the dial was never given", () => {
  it("counts nothing while the ask only waits: arriving is not answering", () => {
    askReachedWithoutDial("agent:1", "r1", "allow");
    expect(told).toEqual([]);
  });

  it("counts a person's answer once, with what the dial's rules said of the ask when it arrived", () => {
    askReachedWithoutDial("agent:1", "r1", "allow");
    askReachedWithoutDial("agent:1", "r2", "refuse");
    askReachedWithoutDial("agent:1", "r3", "ask");
    personAnswered("agent:1", "r2");
    personAnswered("agent:1", "r1");
    personAnswered("agent:1", "r3");
    expect(told).toEqual(["refuse", "allow", "ask"]);
  });

  it("counts an ask once however often its answer is taken, as two surfaces may both report one", () => {
    askReachedWithoutDial("agent:1", "r1", "allow");
    personAnswered("agent:1", "r1");
    personAnswered("agent:1", "r1");
    expect(told).toEqual(["allow"]);
  });

  it("counts an ask the dial did look at for no one: an answer to it is not this count's", () => {
    personAnswered("agent:1", "never-kept");
    expect(told).toEqual([]);
  });

  it("keeps two chats' asks apart when they share a request id", () => {
    askReachedWithoutDial("agent:1", "r1", "allow");
    askReachedWithoutDial("agent:2", "r1", "refuse");
    personAnswered("agent:2", "r1");
    expect(told).toEqual(["refuse"]);
    personAnswered("agent:1", "r1");
    expect(told).toEqual(["refuse", "allow"]);
  });

  it("keeps the newest reading when the same ask arrives again, as a replay may", () => {
    askReachedWithoutDial("agent:1", "r1", "allow");
    askReachedWithoutDial("agent:1", "r1", "ask");
    personAnswered("agent:1", "r1");
    expect(told).toEqual(["ask"]);
  });

  it("does not take a chat id or a request id apart on the characters a joined key would confuse", () => {
    askReachedWithoutDial("a\u0000b", "c", "allow");
    personAnswered("a", "b\u0000c");
    expect(told).toEqual([]);
  });

  it("keeps a bounded number of asks in all, the oldest going first, so replays cannot grow it without end", () => {
    // nine chats of a full table each: 450 asks, and the 50 that arrived first (the first chat's) are the ones that go
    for (let c = 0; c < 9; c++) for (let i = 0; i < KEEP_PER_CHAT; i++) askReachedWithoutDial(`agent:${c}`, `r${i}`, "allow");
    personAnswered("agent:0", "r0");
    personAnswered("agent:0", `r${KEEP_PER_CHAT - 1}`);
    expect(told).toEqual([]);
    personAnswered("agent:1", "r0");
    personAnswered("agent:8", `r${KEEP_PER_CHAT - 1}`);
    expect(told).toEqual(["allow", "allow"]);
    expect(9 * KEEP_PER_CHAT).toBeGreaterThan(KEEP);
  });

  it("keeps a bounded number of asks for one chat, so its long history never pushes out another chat's ask that waits", () => {
    askReachedWithoutDial("agent:a", "waiting", "refuse");
    // chat b replays far more than the whole table holds, all of it history
    for (let i = 0; i < KEEP * 3; i++) askReachedWithoutDial("agent:b", `old${i}`, "allow");
    // its own newest are the ones it keeps, and its oldest are gone
    personAnswered("agent:b", "old0");
    personAnswered("agent:b", `old${KEEP * 3 - KEEP_PER_CHAT - 1}`);
    expect(told).toEqual([]);
    personAnswered("agent:b", `old${KEEP * 3 - KEEP_PER_CHAT}`);
    personAnswered("agent:b", `old${KEEP * 3 - 1}`);
    expect(told).toEqual(["allow", "allow"]);
    // and the ask of chat a that waited all along still counts when its answer is taken
    personAnswered("agent:a", "waiting");
    expect(told).toEqual(["allow", "allow", "refuse"]);
  });
});

describe("what a replay's end lets go of", () => {
  it("lets go of the asks that no longer wait, and only of the chat whose replay ended", () => {
    for (const id of ["r1", "r2", "r3"]) askReachedWithoutDial("agent:1", id, "allow");
    askReachedWithoutDial("agent:2", "r1", "refuse");
    replayEnded("agent:1", (id) => id !== "r2");
    // r1 and r3 were over, so an answer to either counts for nothing; r2 still waited; the other chat's r1 was not asked about
    personAnswered("agent:1", "r1");
    personAnswered("agent:1", "r3");
    expect(told).toEqual([]);
    personAnswered("agent:1", "r2");
    personAnswered("agent:2", "r1");
    expect(told).toEqual(["allow", "refuse"]);
  });

  it("asks about each ask of that chat once, and about no other chat's", () => {
    askReachedWithoutDial("agent:1", "a", "allow");
    askReachedWithoutDial("agent:1", "b", "allow");
    askReachedWithoutDial("agent:2", "c", "allow");
    const asked: string[] = [];
    replayEnded("agent:1", (id) => {
      asked.push(id);
      return false;
    });
    expect(asked).toEqual(["a", "b"]);
  });

  it("leaves everything when the chat has nothing replayed, or when none is over", () => {
    askReachedWithoutDial("agent:1", "a", "allow");
    replayEnded("agent:9", () => true);
    replayEnded("agent:1", () => false);
    personAnswered("agent:1", "a");
    expect(told).toEqual(["allow"]);
  });
});
