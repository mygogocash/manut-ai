import { afterEach, describe, expect, it, vi } from "vitest";
import { raiseDraftGen } from "./draftScope";
import {
  canonicalizeDraftMap,
  canonicalizeKeptBoxes,
  canonicalizeLeftOut,
  durableThreadId,
  isPreparedThreadId,
  MAX_DURABLE_THREAD_ALIASES,
  onDurableThreadChange,
  recordDurableThread,
  resetDurableThreads,
} from "./durableThreads";

afterEach(() => resetDurableThreads());

describe("durableThreads (item 383c4e)", () => {
  it("recognizes prepared thread ids and omits unlinked prepared ids from persistence", () => {
    expect(isPreparedThreadId("chat-new-m5abc-1")).toBe(true);
    expect(isPreparedThreadId("cht-000000001-abc-00000001")).toBe(false);
    expect(durableThreadId("shop-a", "buddy", "chat-new-m5abc-1")).toBeNull();
    expect(durableThreadId("shop-a", "buddy", "cht-000000001-abc-00000001")).toBe("cht-000000001-abc-00000001");
    expect(durableThreadId("shop-a", "buddy", null)).toBeNull();
  });

  it("isolates aliases by workspace and bot, and notifies only when an alias changes", () => {
    const heard = vi.fn();
    const off = onDurableThreadChange(heard);
    try {
      recordDurableThread("shop-a", "buddy", "chat-new-1-1", "cht-a1");
      expect(heard).toHaveBeenCalledTimes(1);
      // Recording the exact same mapping again is a no-op.
      recordDurableThread("shop-a", "buddy", "chat-new-1-1", "cht-a1");
      expect(heard).toHaveBeenCalledTimes(1);

      expect(durableThreadId("shop-a", "buddy", "chat-new-1-1")).toBe("cht-a1");
      expect(durableThreadId("shop-b", "buddy", "chat-new-1-1")).toBeNull();
      expect(durableThreadId("shop-a", "nam", "chat-new-1-1")).toBeNull();
    } finally {
      off();
    }
  });

  it("clears all aliases when draftGen advances on deliberate sign-out", () => {
    recordDurableThread("shop-a", "buddy", "chat-new-2-1", "cht-a2");
    expect(durableThreadId("shop-a", "buddy", "chat-new-2-1")).toBe("cht-a2");
    raiseDraftGen();
    expect(durableThreadId("shop-a", "buddy", "chat-new-2-1")).toBeNull();
  });

  it("bounds stored aliases at MAX_DURABLE_THREAD_ALIASES with FIFO eviction at limit plus one", () => {
    for (let i = 0; i < MAX_DURABLE_THREAD_ALIASES + 1; i += 1) {
      recordDurableThread("shop-a", "buddy", `chat-new-x-${i}`, `cht-${i}`);
    }
    expect(durableThreadId("shop-a", "buddy", "chat-new-x-0")).toBeNull();
    expect(durableThreadId("shop-a", "buddy", "chat-new-x-1")).toBe("cht-1");
    expect(durableThreadId("shop-a", "buddy", `chat-new-x-${MAX_DURABLE_THREAD_ALIASES}`)).toBe(`cht-${MAX_DURABLE_THREAD_ALIASES}`);
  });

  it("canonicalizes draft maps, leftOut keys, and other-workspace boxes safely with live-alias collision preference", () => {
    recordDurableThread("shop-a", "buddy", "chat-new-3-1", "cht-a3");

    // Live aliased key wins over an existing durable key regardless of property order.
    expect(
      canonicalizeDraftMap("shop-a", {
        "fold:buddy:chat-new-3-1": "live draft",
        "fold:buddy:cht-a3": "stale draft",
        buddy: "main draft",
      }),
    ).toEqual({
      "fold:buddy:cht-a3": "live draft",
      buddy: "main draft",
    });
    expect(
      canonicalizeDraftMap("shop-a", {
        "fold:buddy:cht-a3": "stale draft",
        "fold:buddy:chat-new-3-1": "live draft",
      }),
    ).toEqual({
      "fold:buddy:cht-a3": "live draft",
    });

    // Does not rewrite drafts belonging to another workspace.
    expect(canonicalizeDraftMap("shop-b", { "fold:buddy:chat-new-3-1": "b draft" })).toEqual({
      "fold:buddy:chat-new-3-1": "b draft",
    });

    // Prototype keys are handled safely without mutating Object.prototype or matching prototype properties.
    const unsafe = JSON.parse('{"__proto__":"bad","constructor":"ok","fold:buddy:chat-new-3-1":"good"}') as Record<string, string>;
    const safe = canonicalizeDraftMap("shop-a", unsafe);
    expect(Object.prototype.hasOwnProperty.call(safe, "__proto__")).toBe(false);
    expect(safe.constructor).toBe("ok");
    expect(safe["fold:buddy:cht-a3"]).toBe("good");
    recordDurableThread("shop-a", "buddy", "__proto__", "cht-bad");
    recordDurableThread("shop-a", "buddy", "chat-new-bad-1", "__proto__");
    expect(durableThreadId("shop-a", "buddy", "chat-new-bad-1")).toBeNull();

    // leftOut and KeptBoxes canonicalize and deduplicate cleanly.
    expect(canonicalizeLeftOut("shop-a", ["fold:buddy:chat-new-3-1", "fold:buddy:cht-a3", "buddy"])).toEqual([
      "fold:buddy:cht-a3",
      "buddy",
    ]);
    expect(
      canonicalizeKeptBoxes("shop-a", {
        drafts: { "fold:buddy:chat-new-3-1": "follow-up" },
        leftOut: ["fold:buddy:chat-new-3-1", "fold:buddy:missing"],
        unsent: { "fold:buddy:chat-new-3-1": "attached text" },
      }),
    ).toEqual({
      drafts: { "fold:buddy:cht-a3": "follow-up" },
      leftOut: ["fold:buddy:cht-a3"],
      unsent: { "fold:buddy:cht-a3": "attached text" },
    });
  });
});
