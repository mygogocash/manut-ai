// @vitest-environment jsdom
// Fail-first tests for return-in-context stack (UX E05, #1119):
// - Restores prior lane, active file, text selection, scroll position, unsubmitted draft, and prior focused control
// - Safely skips focus restoration if the prior control was unmounted or disabled
// - Enforces workspace scope boundaries, bounded stack eviction, and sign-out cleanup via onDraftGen
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import {
  clearReturnContext,
  MAX_RETURN_STACK,
  peekReturnContext,
  popReturnContext,
  pushReturnContext,
  restoreReturnContext,
} from "./returnContext";

describe("return-in-context stack (UX E05, #1119)", () => {
  beforeEach(() => {
    clearReturnContext();
  });

  afterEach(() => {
    clearReturnContext();
  });

  it("captures and restores prior lane, file, selection, scroll position, unsubmitted draft, and focused control", () => {
    const scroller = document.createElement("div");
    const textarea = document.createElement("textarea");
    textarea.value = "Draft check";
    textarea.dataset.testid = "prior-control";
    document.body.append(scroller, textarea);

    pushReturnContext({
      fromLaneId: "lane-orig",
      fromLabel: "Checkout lane",
      filePath: "src/pay.ts",
      selection: { start: 2, end: 7 },
      scrollTop: 340,
      draftText: "Finish tax rounding test",
      focusTestId: "prior-control",
      scopeKey: "ws-1",
    });

    const popped = popReturnContext("ws-1");
    expect(popped).not.toBeNull();
    expect(popped!.fromLaneId).toBe("lane-orig");
    expect(popped!.filePath).toBe("src/pay.ts");
    expect(popped!.draftText).toBe("Finish tax rounding test");

    const openLane = vi.fn();
    const restoreFile = vi.fn();
    const restoreDraft = vi.fn();

    const restored = restoreReturnContext(popped!, {
      openLane,
      restoreFile,
      restoreDraft,
      getScrollElement: () => scroller,
      getSelectionElement: () => textarea,
      root: document.body,
    });

    expect(restored.focused).toBe(true);
    expect(openLane).toHaveBeenCalledWith("lane-orig");
    expect(restoreFile).toHaveBeenCalledWith("src/pay.ts");
    expect(restoreDraft).toHaveBeenCalledWith("lane-orig", "Finish tax rounding test");
    expect(scroller.scrollTop).toBe(340);
    expect(textarea.selectionStart).toBe(2);
    expect(textarea.selectionEnd).toBe(7);
    expect(document.activeElement).toBe(textarea);

    scroller.remove();
    textarea.remove();
  });

  it("does not throw or focus a removed or disabled prior control", () => {
    const gone = document.createElement("button");
    gone.dataset.testid = "disabled-btn";
    gone.disabled = true;
    document.body.appendChild(gone);

    pushReturnContext({
      fromLaneId: null,
      fromLabel: "Code",
      filePath: null,
      selection: null,
      scrollTop: 0,
      draftText: null,
      focusTestId: "disabled-btn",
      scopeKey: "ws-1",
    });

    const snap = popReturnContext("ws-1")!;
    const openCode = vi.fn();
    const res = restoreReturnContext(snap, {
      openLane: vi.fn(),
      openCode,
      root: document.body,
    });
    expect(openCode).toHaveBeenCalledTimes(1);
    expect(res.focused).toBe(false);
    expect(document.activeElement).not.toBe(gone);
    gone.remove();
  });

  it("refuses cross-workspace restoration and clears private snapshots on deliberate sign-out", () => {
    pushReturnContext({
      fromLaneId: "lane-a",
      fromLabel: "Shop A lane",
      filePath: "src/secret.ts",
      selection: null,
      scrollTop: 100,
      draftText: "Private draft",
      focusTestId: null,
      scopeKey: "ws-a",
    });

    // Different workspace cannot pop ws-a's snapshot.
    expect(peekReturnContext("ws-b")).toBeNull();
    expect(popReturnContext("ws-b")).toBeNull();
    expect(peekReturnContext("ws-a")?.fromLaneId).toBe("lane-a");

    // Deliberate sign-out wipes the stack completely.
    raiseDraftGen();
    announceDraftGen();
    expect(peekReturnContext("ws-a")).toBeNull();
    expect(popReturnContext("ws-a")).toBeNull();
  });

  it("evicts the oldest snapshot deterministically past MAX_RETURN_STACK", () => {
    for (let i = 0; i < MAX_RETURN_STACK + 1; i += 1) {
      pushReturnContext({
        fromLaneId: `lane-${i}`,
        fromLabel: `Lane ${i}`,
        filePath: null,
        selection: null,
        scrollTop: i,
        draftText: null,
        focusTestId: null,
        scopeKey: "ws-1",
      });
    }
    const poppedIds: (string | null)[] = [];
    while (peekReturnContext("ws-1")) {
      poppedIds.push(popReturnContext("ws-1")!.fromLaneId);
    }
    expect(poppedIds).toHaveLength(MAX_RETURN_STACK);
    expect(poppedIds).not.toContain("lane-0");
    expect(poppedIds[0]).toBe(`lane-${MAX_RETURN_STACK}`);
    expect(poppedIds[poppedIds.length - 1]).toBe("lane-1");
  });
});
