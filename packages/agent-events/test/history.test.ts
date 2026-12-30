import { describe, expect, it } from "vitest";
import {
  HISTORY_ENDED,
  HISTORY_PLACES,
  HISTORY_ROADS,
  HISTORY_VERSION,
  decodeHistoryEntries,
  decodeHistoryEntry,
  encodeHistoryEntry,
  historyEntryVersion,
  isHistoryMessage,
  isHistoryUnknownWhat,
  type HistoryEntryV1,
} from "../src/index";

const baseOwner = {
  v: 1,
  id: "e-1",
  chat: "main-buddy",
  seq: 1,
  at: 1_735_257_600_000,
  place: "computer",
  by: { kind: "owner" },
  what: { type: "message", text: "Draft a price list" },
};

const baseMember = {
  v: 1,
  id: "e-2",
  chat: "main-buddy",
  seq: 2,
  at: 1_735_257_605_000,
  place: "computer",
  by: { kind: "member", id: "buddy" },
  what: { type: "message", text: "Here is your draft.", ended: "whole" },
  model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" },
};

describe("HistoryEntryV1 decoder and encoder (item 400)", () => {
  it("decodes owner, helper, and member message entries across every place, road, and ending", () => {
    const owner = decodeHistoryEntry(baseOwner);
    expect(owner).toEqual(baseOwner);
    expect(owner && isHistoryMessage(owner)).toBe(true);

    const member = decodeHistoryEntry(baseMember);
    expect(member).toEqual(baseMember);
    expect(member && isHistoryMessage(member)).toBe(true);

    const helper = decodeHistoryEntry({
      ...baseOwner,
      id: "e-3",
      seq: 3,
      place: "web",
      by: { kind: "helper", id: "h-1" },
    });
    expect(helper?.by).toEqual({ kind: "helper", id: "h-1" });
    expect(helper?.place).toBe("web");

    for (const place of HISTORY_PLACES) {
      expect(decodeHistoryEntry({ ...baseOwner, place })?.place).toBe(place);
    }
    for (const ended of HISTORY_ENDED) {
      const got = decodeHistoryEntry({ ...baseMember, what: { type: "message", text: "hi", ended } });
      expect(got && isHistoryMessage(got) ? got.what.ended : undefined).toBe(ended);
    }
    for (const road of HISTORY_ROADS) {
      const got = decodeHistoryEntry({ ...baseMember, model: { road, maker: "manut", name: "claude" } });
      expect(got?.model?.road).toBe(road);
    }
  });

  it("refuses any version other than 1 rather than guessing", () => {
    expect(historyEntryVersion({ ...baseOwner, v: 2 })).toBe(2);
    for (const badV of [0, 2, 99, -1, 1.5, "1", null, undefined]) {
      expect(decodeHistoryEntry({ ...baseOwner, v: badV })).toBeUndefined();
    }
    expect(decodeHistoryEntries([baseOwner, { ...baseMember, v: 2 }])).toBeUndefined();
  });

  it("keeps unknown what.type entries intact so readers draw nothing for them without a new version", () => {
    const rawJob = { type: "job", taskId: "t-42", kind: "price_sheet" };
    const decoded = decodeHistoryEntry({
      ...baseMember,
      id: "e-job",
      seq: 3,
      what: rawJob,
    });
    expect(decoded).toBeDefined();
    expect(isHistoryMessage(decoded!)).toBe(false);
    expect(isHistoryUnknownWhat(decoded!.what)).toBe(true);
    expect(decoded!.what.type).toBe("job");
    if (isHistoryUnknownWhat(decoded!.what)) {
      expect(decoded!.what.raw).toEqual(rawJob);
    }
    expect(encodeHistoryEntry(decoded!)).toEqual({
      ...baseMember,
      id: "e-job",
      seq: 3,
      what: rawJob,
    });

    const rawApproval = { type: "approval", requestId: "req-1", status: "pending" };
    const decodedApproval = decodeHistoryEntry({ ...baseMember, id: "e-app", seq: 4, what: rawApproval });
    expect(decodedApproval?.what.type).toBe("approval");
    expect(isHistoryMessage(decodedApproval!)).toBe(false);
  });

  it("tolerates unknown optional ended or malformed/misplaced model without losing the message", () => {
    const unknownEnded = decodeHistoryEntry({
      ...baseMember,
      what: { type: "message", text: "Answer text", ended: "paused_by_future" },
    });
    expect(unknownEnded).toBeDefined();
    expect(isHistoryMessage(unknownEnded!) && unknownEnded.what).toEqual({ type: "message", text: "Answer text" });

    // model on an owner entry is omitted (model belongs only on answers)
    const ownerWithModel = decodeHistoryEntry({
      ...baseOwner,
      model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" },
    });
    expect(ownerWithModel).toEqual(baseOwner);

    // malformed model on member entry is omitted without losing the message
    const badModel = decodeHistoryEntry({
      ...baseMember,
      model: { road: "future_road", maker: "x", name: "y" },
    });
    expect(badModel?.model).toBeUndefined();
    expect(badModel && isHistoryMessage(badModel) ? badModel.what.text : "").toBe("Here is your draft.");
  });

  it("refuses malformed required fields and prototype keys", () => {
    expect(decodeHistoryEntry(null)).toBeUndefined();
    expect(decodeHistoryEntry([])).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, id: "" })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, chat: "" })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, seq: 0 })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, seq: 1.5 })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, at: -1 })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, at: 12.3 })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, place: "mars" })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, by: { kind: "member", id: "" } })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, by: { kind: "helper" } })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, by: { kind: "robot" } })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, what: { type: "" } })).toBeUndefined();
    expect(decodeHistoryEntry({ ...baseOwner, what: { type: "message", text: 123 } })).toBeUndefined();
    expect(decodeHistoryEntries("not-an-array")).toBeUndefined();
    expect(HISTORY_VERSION).toBe(1);

    const encoded = encodeHistoryEntry(baseMember as HistoryEntryV1);
    expect(decodeHistoryEntry(encoded)).toEqual(baseMember);
  });

  it("decodes and encodes omit entries with ids only, and refuses malformed omit payloads", () => {
    const omitEntry = {
      ...baseOwner,
      id: "o-1",
      seq: 3,
      what: { type: "omit", ids: ["e-1", "e-2"] },
    };
    const decoded = decodeHistoryEntry(omitEntry);
    expect(decoded).toBeDefined();
    expect(isHistoryMessage(decoded!)).toBe(false);
    expect(isHistoryUnknownWhat(decoded!.what)).toBe(false);
    expect(decoded!.what).toEqual({ type: "omit", ids: ["e-1", "e-2"] });
    expect(encodeHistoryEntry(decoded!)).toEqual(omitEntry);

    // Extra keys on omit are stripped (ids only, no text) and invalid ids fail decoding.
    const withExtra = decodeHistoryEntry({
      ...omitEntry,
      what: { type: "omit", ids: ["e-1"], text: "should not survive" },
    });
    expect(withExtra?.what).toEqual({ type: "omit", ids: ["e-1"] });

    for (const badWhat of [
      { type: "omit" },
      { type: "omit", ids: [] },
      { type: "omit", ids: [""] },
      { type: "omit", ids: [123] },
      { type: "omit", ids: "e-1" },
    ]) {
      expect(decodeHistoryEntry({ ...omitEntry, what: badWhat })).toBeUndefined();
    }
  });
});
