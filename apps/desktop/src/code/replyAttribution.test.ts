// Regression tests for reply-scoped change attribution (UX E09, #1123):
// per-reply extraction from ChatItem[], zero false attribution across multiple replies and human edits,
// coverage gap labeling (missing/oversized patches, rebases, later agent/human edits), and store bounds/sign-out cleanup.
import { afterEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen, resetDraftShop, setDraftShop } from "../app/draftScope";
import type { DiffFile } from "../lib/protocol";
import type { ChatItem } from "../state/types";
import type { LaneReview } from "./laneFolder";
import { SCOPES, replySectionOf, sectionsOf } from "./paneReview";
import {
  MAX_REPLY_SELECTIONS,
  attributeReplyChanges,
  clearReplyAttribution,
  extractReplyTurns,
  getSelectedReplyAttribution,
  resetReplyAttribution,
  selectReplyAttribution,
  setReplyAttributionError,
  type ReplyTurnRecord,
} from "./replyAttribution";

const diff = (path: string, lines: string[], extra: Partial<DiffFile> = {}): DiffFile => ({
  path,
  kind: "update",
  lines: ["@@ -1,2 +1,2 @@", ...lines],
  added: lines.filter((l) => l.startsWith("+")).length,
  removed: lines.filter((l) => l.startsWith("-")).length,
  ...extra,
});

const turnChat = (): ChatItem[] => [
  { kind: "user", id: "u1", ts: 100, text: "Add PromptPay QR to checkout" },
  {
    kind: "activity",
    id: "act-1",
    ts: 101,
    turn: {
      id: "turn-1",
      startedAt: 101_000,
      endedAt: 102_000,
      outcome: "done",
      status: "",
      skills: [],
      streaming: "",
      steps: [
        {
          id: "s1",
          name: "patch",
          detail: "src/checkout.tsx",
          startedAt: 101_100,
          endedAt: 101_500,
          ok: true,
          diff: [diff("src/checkout.tsx", ["-  return <PayByTransfer />;", "+  return <PromptPayQR />;"])],
        },
      ],
    },
  },
  { kind: "assistant", id: "reply-1", ts: 102, text: "Added PromptPay QR to checkout.\nCheck the preview." },
  { kind: "user", id: "u2", ts: 200, text: "Also add the QR label and receipt helper" },
  {
    kind: "activity",
    id: "act-2",
    ts: 201,
    turn: {
      id: "turn-2",
      startedAt: 201_000,
      endedAt: 202_000,
      outcome: "done",
      status: "",
      skills: [],
      streaming: "",
      steps: [
        {
          id: "s2",
          name: "patch",
          detail: "src/checkout.tsx",
          startedAt: 201_100,
          endedAt: 201_300,
          ok: true,
          diff: [diff("src/checkout.tsx", ["-  return <PromptPayQR />;", "+  return <PromptPayQR label=\"Scan\" />;"])],
        },
        {
          id: "s3",
          name: "write_file",
          detail: "src/receipt.ts",
          startedAt: 201_400,
          endedAt: 201_600,
          ok: true,
          diff: [diff("src/receipt.ts", ["+export const receiptTitle = 'QR';"], { kind: "add" })],
        },
      ],
    },
  },
  { kind: "assistant", id: "reply-2", ts: 202, text: "Updated checkout label and created receipt helper." },
];

afterEach(() => {
  resetReplyAttribution();
  resetDraftShop();
});

describe("extractReplyTurns and attributeReplyChanges (#1123)", () => {
  it("extracts per-reply recorded diffs and links the recorded revision without mixing replies", () => {
    const turns = extractReplyTurns(turnChat(), { "reply-1": "3f2a1bcd9e0123456789abcdef0123456789abcd", "reply-2": "9c8d7e6f5a43210987654321fedcba9876543210" });
    expect(turns).toHaveLength(2);
    expect(turns[0].replyId).toBe("reply-1");
    expect(turns[0].label).toBe("Added PromptPay QR to checkout.");
    expect(turns[0].files.map((f) => f.path)).toEqual(["src/checkout.tsx"]);
    expect(turns[1].replyId).toBe("reply-2");
    expect(turns[1].files.map((f) => f.path)).toEqual(["src/receipt.ts", "src/checkout.tsx"]);

    // Inspecting reply-1 attributes ONLY reply-1's lines on src/checkout.tsx, never reply-2's lines or src/receipt.ts
    const attr1 = attributeReplyChanges(turns[0], {
      laterTurns: turns.slice(1),
      currentHead: "9c8d7e6f5a43210987654321fedcba9876543210",
      review: {
        uncommitted: { files: [], moreFiles: 0 },
        commits: [
          { id: "9c8d7e6f5a43", subject: "Update label", files: turns[1].files, moreFiles: 0, unread: false },
          { id: "3f2a1bcd9e01", subject: "Add QR", files: turns[0].files, moreFiles: 0, unread: false },
        ],
        moreCommits: 0,
      },
    });
    expect(attr1.shortRevision).toBe("3f2a1bc");
    expect(attr1.files.map((f) => f.path)).toEqual(["src/checkout.tsx"]);
    expect(attr1.files[0].lines.join("\n")).toContain("PromptPayQR />");
    expect(attr1.files[0].lines.join("\n")).not.toContain('label="Scan"');
    expect(attr1.gaps).toEqual([{ kind: "later_agent_edit", paths: ["src/checkout.tsx"] }]);
    expect(attr1.coverage).toBe("partial");

    // Inspecting reply-2 attributes reply-2's files cleanly with complete coverage when head matches and no later edits exist
    const attr2 = attributeReplyChanges(turns[1], {
      laterTurns: [],
      currentHead: "9c8d7e6f5a43210987654321fedcba9876543210",
      review: {
        uncommitted: { files: [], moreFiles: 0 },
        commits: [{ id: "9c8d7e6f5a43", subject: "Update label", files: turns[1].files, moreFiles: 0, unread: false }],
        moreCommits: 0,
      },
    });
    expect(attr2.shortRevision).toBe("9c8d7e6");
    expect(attr2.files.map((f) => f.path)).toEqual(["src/receipt.ts", "src/checkout.tsx"]);
    expect(attr2.gaps).toEqual([]);
    expect(attr2.coverage).toBe("complete");
  });

  it("never attributes subsequent human working-tree edits to the reply and explicitly labels later_human_edit", () => {
    const turns = extractReplyTurns(turnChat().slice(0, 3));
    const humanCheckout = diff("src/checkout.tsx", ["-  return <PayByTransfer />;", "+  return <PromptPayQR size='lg' />;"]);
    const humanOnly = diff("src/human-notes.md", ["+Manual note from reviewer"], { kind: "add" });
    const review: LaneReview = {
      uncommitted: { files: [humanCheckout, humanOnly], moreFiles: 0 },
      commits: [],
      moreCommits: 0,
    };

    const attr = attributeReplyChanges(turns[0], { review });
    // Zero false attribution: human-notes.md is absent, and checkout.tsx retains only the reply's recorded patch
    expect(attr.files.map((f) => f.path)).toEqual(["src/checkout.tsx"]);
    expect(attr.files[0].lines.join("\n")).not.toContain("size='lg'");
    expect(attr.gaps).toEqual([{ kind: "later_human_edit", paths: ["src/checkout.tsx"] }]);
    expect(attr.coverage).toBe("partial");

    // When the working tree holds the exact same uncommitted lines recorded by the reply (and no commit revision mismatch), do not falsely flag later_human_edit
    const exactMatch = attributeReplyChanges(turns[0], {
      review: { uncommitted: { files: [turns[0].files[0]], moreFiles: 0 }, commits: [], moreCommits: 0 },
    });
    expect(exactMatch.gaps).toEqual([]);
    expect(exactMatch.coverage).toBe("complete");
  });

  it("labels rebase or revision mismatch when the recorded revision is no longer on the current branch history", () => {
    const record: ReplyTurnRecord = {
      replyId: "reply-rebased",
      turnId: "turn-rebased",
      label: "Refactored parser",
      revision: "aaaa1111bbbb2222cccc3333dddd4444eeee5555",
      files: [diff("src/parser.ts", ["+export const ok = true;"])],
      unrecordedEditSteps: [],
    };
    const attr = attributeReplyChanges(record, {
      currentHead: "ffff9999eeee8888dddd7777cccc6666bbbb5555",
      review: {
        uncommitted: { files: [], moreFiles: 0 },
        commits: [{ id: "ffff9999eeee", subject: "Rebased work", files: [], moreFiles: 0, unread: false }],
        moreCommits: 0,
      },
    });
    expect(attr.shortRevision).toBe("aaaa111");
    expect(attr.gaps).toEqual([{ kind: "rebased", paths: [] }]);
    expect(attr.coverage).toBe("partial");

    // Non-hex or malformed revision is rejected safely
    const badRev = attributeReplyChanges({ ...record, revision: "not-a-sha!!" });
    expect(badRev.revision).toBeNull();
    expect(badRev.shortRevision).toBe("");
  });

  it("labels missing, left_out, too_large, binary and truncated patches as partial evidence", () => {
    const items: ChatItem[] = [
      {
        kind: "activity",
        id: "act-gaps",
        ts: 300,
        turn: {
          id: "turn-gaps",
          startedAt: 300_000,
          endedAt: 301_000,
          outcome: "done",
          status: "",
          skills: [],
          streaming: "",
          steps: [
            {
              id: "s-unrecorded",
              name: "patch",
              detail: "src/secret-missing.ts",
              startedAt: 300_100,
              endedAt: 300_200,
              ok: true,
            },
            {
              id: "s-diff",
              name: "patch",
              detail: "src/big.ts",
              startedAt: 300_300,
              endedAt: 300_400,
              ok: true,
              diff: [
                diff("src/big.ts", ["+line"], { note: "too_large" }),
                diff("src/truncated.ts", ["+line"], { more: 120 }),
                diff("src/omitted.ts", [], { note: "left_out" }),
                diff("assets/logo.png", [], { note: "binary" }),
              ],
            },
          ],
        },
      },
      { kind: "assistant", id: "reply-gaps", ts: 301, text: "Applied large asset and code edits." },
    ];
    const [turn] = extractReplyTurns(items);
    expect(turn.unrecordedEditSteps).toEqual(["src/secret-missing.ts"]);

    const attr = attributeReplyChanges(turn);
    expect(attr.coverage).toBe("partial");
    expect(attr.gaps.map((g) => g.kind)).toEqual(["missing_patch", "oversized_patch", "partial_evidence"]);
    expect(attr.gaps[0].paths).toEqual(["src/omitted.ts", "src/secret-missing.ts"]);
    expect(attr.gaps[1].paths).toEqual(["src/big.ts", "src/truncated.ts", "assets/logo.png"]);
  });

  it("collects subagent recorded diffs inside the same turn and reports honest none coverage when no edits happened", () => {
    const items: ChatItem[] = [
      {
        kind: "activity",
        id: "act-sub",
        ts: 400,
        turn: {
          id: "turn-sub",
          startedAt: 400_000,
          endedAt: 401_000,
          outcome: "done",
          status: "",
          skills: [],
          streaming: "",
          steps: [{ id: "st1", name: "delegate_task", detail: "Helper", startedAt: 400_100, endedAt: 400_900, ok: true }],
          fanouts: [
            {
              key: "f1",
              count: 1,
              startedAt: 400_100,
              updatedAt: 400_900,
              subs: [
                {
                  id: "sub1",
                  index: 0,
                  goal: "Update helper",
                  state: "done",
                  startedAt: 400_100,
                  endedAt: 400_900,
                  steps: [{ tool: "patch", text: "src/helper.ts", diff: [diff("src/helper.ts", ["+export const h = 1;"])] }],
                },
              ],
            },
          ],
        },
      },
      { kind: "assistant", id: "reply-sub", ts: 401, text: "Subagent finished." },
      {
        kind: "activity",
        id: "act-empty",
        ts: 410,
        turn: {
          id: "turn-empty",
          startedAt: 410_000,
          endedAt: 410_500,
          outcome: "done",
          status: "",
          skills: [],
          streaming: "",
          steps: [{ id: "st2", name: "read_file", detail: "README.md", startedAt: 410_100, endedAt: 410_200, ok: true }],
        },
      },
      { kind: "assistant", id: "reply-empty", ts: 411, text: "Only read README." },
    ];
    const turns = extractReplyTurns(items);
    expect(turns).toHaveLength(2);
    expect(turns[0].files.map((f) => f.path)).toEqual(["src/helper.ts"]);
    const emptyAttr = attributeReplyChanges(turns[1]);
    expect(emptyAttr.files).toEqual([]);
    expect(emptyAttr.gaps).toEqual([]);
    expect(emptyAttr.coverage).toBe("none");
  });

  it("keeps the three Git scopes untouched in paneReview and builds a separate read-only reply section", () => {
    expect(SCOPES).toEqual(["all", "uncommitted", "commits"]);
    const file = diff("src/checkout.tsx", ["+const ok = 1;"]);
    expect(sectionsOf("all", { files: [file], moreFiles: 0 }, null)).toEqual([{ id: "all", files: [file], moreFiles: 0 }]);

    const section = replySectionOf({ replyId: "reply-1", files: [file] });
    expect(section).toEqual({ id: "reply:reply-1", files: [file], moreFiles: 0 });
  });

  it("enforces bounded selection cache and clears selections on deliberate sign-out or workspace switch", () => {
    const sample = attributeReplyChanges({
      replyId: "r-0",
      turnId: "t-0",
      files: [diff("src/a.ts", ["+a"])],
      unrecordedEditSteps: [],
    });

    for (let i = 0; i < MAX_REPLY_SELECTIONS + 3; i++) {
      selectReplyAttribution({ ...sample, replyId: `r-${i}` }, `lane-${i}`);
    }
    // Oldest entries beyond MAX_REPLY_SELECTIONS are evicted
    expect(getSelectedReplyAttribution("lane-0")).toBeNull();
    expect(getSelectedReplyAttribution("lane-1")).toBeNull();
    expect(getSelectedReplyAttribution("lane-2")).toBeNull();
    expect(getSelectedReplyAttribution(`lane-${MAX_REPLY_SELECTIONS + 2}`)?.attribution?.replyId).toBe(`r-${MAX_REPLY_SELECTIONS + 2}`);

    // Deliberate sign-out clears all active selections and errors
    setReplyAttributionError("r-err", "Could not read reply changes", undefined, "lane-err");
    expect(getSelectedReplyAttribution("lane-err")?.error?.message).toBe("Could not read reply changes");
    raiseDraftGen();
    announceDraftGen();
    expect(getSelectedReplyAttribution(`lane-${MAX_REPLY_SELECTIONS + 2}`)).toBeNull();
    expect(getSelectedReplyAttribution("lane-err")).toBeNull();

    // Workspace switch clears active selections too so one workspace's reply never leaks into another
    setDraftShop("ws-one");
    selectReplyAttribution(sample, "lane-active");
    expect(getSelectedReplyAttribution("lane-active")?.attribution?.replyId).toBe("r-0");
    setDraftShop("ws-two");
    expect(getSelectedReplyAttribution("lane-active")).toBeNull();

    // Explicit clear removes only the requested scope
    selectReplyAttribution(sample, "lane-a");
    selectReplyAttribution({ ...sample, replyId: "r-b" }, "lane-b");
    clearReplyAttribution("lane-a");
    expect(getSelectedReplyAttribution("lane-a")).toBeNull();
    expect(getSelectedReplyAttribution("lane-b")?.attribution?.replyId).toBe("r-b");
  });
});
