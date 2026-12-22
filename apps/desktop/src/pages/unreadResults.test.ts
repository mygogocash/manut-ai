// Tests for workspace-keyed unread results tracking and list focus/scroll return memory (UX C01, #1155).
import { afterEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import {
  clearUnreadResults,
  countUnreadResults,
  isResultUnread,
  markResultRead,
  MAX_READ_IDS_PER_SHOP,
  MAX_UNREAD_SHOPS,
  rememberListReturn,
  takeListReturn,
} from "./unreadResults";

afterEach(() => {
  clearUnreadResults();
});

describe("unreadResults (UX C01, #1155)", () => {
  it("tracks unread result ids strictly per shopId and collapses duplicate ids", () => {
    expect(countUnreadResults("shop-a", ["r1", "r1", "r2"])).toBe(2);
    expect(isResultUnread("shop-a", "r1")).toBe(true);

    expect(markResultRead("shop-a", "r1")).toBe(true);
    expect(markResultRead("shop-a", "r1")).toBe(false);
    expect(isResultUnread("shop-a", "r1")).toBe(false);
    expect(countUnreadResults("shop-a", ["r1", "r1", "r2"])).toBe(1);

    // Another shop with identical results remains unaffected.
    expect(isResultUnread("shop-b", "r1")).toBe(true);
    expect(countUnreadResults("shop-b", ["r1", "r2"])).toBe(2);
  });

  it("preserves and consumes focus and scroll offset per (shopId, surface)", () => {
    rememberListReturn("shop-a", "tasks", "tasks-job-open-j12", 420);
    rememberListReturn("shop-b", "tasks", "tasks-job-open-j99", 180);

    expect(takeListReturn("shop-a", "tasks")).toEqual({ focusId: "tasks-job-open-j12", scrollTop: 420 });
    expect(takeListReturn("shop-a", "tasks")).toBeNull();
    expect(takeListReturn("shop-b", "tasks")).toEqual({ focusId: "tasks-job-open-j99", scrollTop: 180 });
  });

  it("clears all read markers and saved return positions on deliberate sign-out", () => {
    markResultRead("shop-a", "r1");
    rememberListReturn("shop-a", "tasks", "tasks-job-open-j1", 100);
    expect(isResultUnread("shop-a", "r1")).toBe(false);

    raiseDraftGen();
    announceDraftGen();

    expect(isResultUnread("shop-a", "r1")).toBe(true);
    expect(takeListReturn("shop-a", "tasks")).toBeNull();
  });

  it("enforces MAX_UNREAD_SHOPS + 1 and MAX_READ_IDS_PER_SHOP + 1 bounds", () => {
    for (let i = 0; i < MAX_UNREAD_SHOPS + 1; i += 1) {
      markResultRead(`shop-${i}`, "r1");
    }
    // shop-0 was evicted so r1 is treated as unread again; newest shop remains read.
    expect(isResultUnread("shop-0", "r1")).toBe(true);
    expect(isResultUnread(`shop-${MAX_UNREAD_SHOPS}`, "r1")).toBe(false);

    clearUnreadResults();
    for (let i = 0; i < MAX_READ_IDS_PER_SHOP + 1; i += 1) {
      markResultRead("shop-cap", `res-${i}`);
    }
    expect(isResultUnread("shop-cap", "res-0")).toBe(true);
    expect(isResultUnread("shop-cap", `res-${MAX_READ_IDS_PER_SHOP}`)).toBe(false);
  });
});
