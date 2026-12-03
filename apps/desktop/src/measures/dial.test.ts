// Item 212's count of asks a person answered that Kit's dial would have answered alone: counted when the person's answer was taken,
// never when the ask arrived, once per ask, and by what the dial's rules said of it when it arrived.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEEP, askReachedWithoutDial, personAnswered, resetDial } from "./dial";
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

  it("keeps a bounded number of asks, the oldest going first, so a long replay cannot grow it without end", () => {
    for (let i = 0; i < KEEP + 5; i++) askReachedWithoutDial("agent:1", `r${i}`, "allow");
    personAnswered("agent:1", "r0");
    personAnswered("agent:1", "r4");
    expect(told).toEqual([]);
    personAnswered("agent:1", "r5");
    personAnswered("agent:1", `r${KEEP + 4}`);
    expect(told).toEqual(["allow", "allow"]);
  });
});
