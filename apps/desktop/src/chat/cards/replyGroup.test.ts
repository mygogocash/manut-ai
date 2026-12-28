// Pure grouping rules for up to three replies prepared together by one member for different customers (item 383d).
import { describe, expect, it } from "vitest";
import type { ApprovalItem } from "../../state/store";
import {
  customerKey,
  isGroupableReply,
  MAX_KEPT_BATCHES,
  MAX_REPLY_GROUP,
  planReplyGroups,
  replyBatchKey,
  type KeptBatches,
} from "./replyGroup";

const AT = 1_700_000_000;

function replyItem(over: Partial<ApprovalItem> = {}): ApprovalItem {
  const id = over.id ?? "a1";
  return {
    kind: "approval",
    id,
    request_id: over.request_id ?? `req-${id}`,
    title: "Reply to a customer",
    command: 'Send on LINE: "Yes, we deliver."',
    how: "Send on LINE",
    words: "Yes, we deliver.",
    revision: 1,
    choices: ["once", "deny"],
    approvalKind: "reply",
    member: "Nam",
    memberId: "nam",
    recipient: "Khun Anong",
    batchId: "batch-1",
    ts: AT,
    ...over,
  };
}

interface Entry {
  readonly key: string;
  readonly bot: string;
  readonly item?: ApprovalItem;
  readonly open?: boolean;
  readonly barred?: boolean;
}

const approvalEntry = (item: ApprovalItem, over: Partial<Omit<Entry, "item">> = {}): Entry => ({
  key: over.key ?? item.id,
  bot: over.bot ?? "buddy",
  item,
  open: over.open ?? (!item.resolved && !item.expired),
  barred: over.barred,
});

const extract = (e: Entry) => (e.item ? { key: e.key, bot: e.bot, item: e.item, open: !!e.open, barred: e.barred } : null);

describe("isGroupableReply and replyBatchKey", () => {
  it("accepts an open team reply with words, recipient, once choice, and batchId", () => {
    const it1 = replyItem();
    expect(isGroupableReply(it1, true)).toBe(true);
    expect(isGroupableReply(it1, false)).toBe(false);
    expect(replyBatchKey("buddy", it1)).not.toBeNull();
  });

  it("refuses money, public_post, command, payment_confirmation, message, unknown, outdated, passOn, tool, plan, whole, and missing fields", () => {
    const refused: Partial<ApprovalItem>[] = [
      { approvalKind: "money" },
      { approvalKind: "public_post" },
      { approvalKind: "command" },
      { approvalKind: "payment_confirmation" },
      { approvalKind: "message" },
      { approvalKind: undefined },
      { approvalKind: "refund_partial" },
      { outdated: true },
      { passOn: true },
      { passedOn: { name: "Mint", note: "Looks fine", at: AT } },
      { whole: true },
      { tool: { kind: "command", line: "echo hi" } },
      { plan: "1. Step one" },
      { choices: ["deny"] },
      { choices: [] },
      { words: "", copyText: "" },
      { recipient: "   " },
      { batchId: "" },
      { batchId: undefined },
      { resolved: "once" },
      { expired: "timeout" },
    ];
    for (const over of refused) {
      expect(isGroupableReply(replyItem(over), true), JSON.stringify(over)).toBe(false);
    }
  });

  it("keys batches by chat, workspace, member, and batchId, and refuses coding-agent chats", () => {
    const a = replyItem({ id: "a1", memberId: "nam", member: "Nam", shop: { id: "s1", name: "Shop A", owner: "Fon", role: "owner" }, batchId: "b1" });
    const sameMember = replyItem({ id: "a2", memberId: "nam", member: "Nam", shop: { id: "s1", name: "Shop A", owner: "Fon", role: "owner" }, batchId: "b1" });
    const otherMember = replyItem({ id: "a3", memberId: "pim", member: "Pim", shop: { id: "s1", name: "Shop A", owner: "Fon", role: "owner" }, batchId: "b1" });
    const otherShop = replyItem({ id: "a4", memberId: "nam", member: "Nam", shop: { id: "s2", name: "Shop B", owner: "Fon", role: "owner" }, batchId: "b1" });
    const otherBatch = replyItem({ id: "a5", memberId: "nam", member: "Nam", shop: { id: "s1", name: "Shop A", owner: "Fon", role: "owner" }, batchId: "b2" });

    expect(replyBatchKey("buddy", a)).toBe(replyBatchKey("buddy", sameMember));
    expect(replyBatchKey("buddy", a)).not.toBe(replyBatchKey("buddy", otherMember));
    expect(replyBatchKey("buddy", a)).not.toBe(replyBatchKey("buddy", otherShop));
    expect(replyBatchKey("buddy", a)).not.toBe(replyBatchKey("buddy", otherBatch));
    expect(replyBatchKey("buddy", a)).not.toBe(replyBatchKey("nam", a));
    expect(replyBatchKey("agent:lane-1", a)).toBeNull();
  });

  it("normalizes customer names so case, spacing, and compatibility width differences match", () => {
    expect(customerKey("Khun Anong")).toBe(customerKey("  khun   anong "));
    expect(customerKey("Ｋｈｕｎ Anong")).toBe(customerKey("Khun Anong"));
  });
});

describe("planReplyGroups", () => {
  it("groups 2 or 3 eligible replies from one member for different customers at the first item's slot", () => {
    const note: Entry = { key: "msg-1", bot: "buddy" };
    const r1 = approvalEntry(replyItem({ id: "r1", recipient: "Khun Anong" }));
    const between: Entry = { key: "msg-2", bot: "buddy" };
    const r2 = approvalEntry(replyItem({ id: "r2", recipient: "Khun Beam" }));
    const r3 = approvalEntry(replyItem({ id: "r3", recipient: "Khun Mali" }));

    const planned = planReplyGroups([note, r1, between, r2, r3], extract);
    expect(planned.slots.map((s) => (s.kind === "group" ? ["group", s.entries.map((e) => e.key)] : ["single", s.entry.key]))).toEqual([
      ["single", "msg-1"],
      ["group", ["r1", "r2", "r3"]],
      ["single", "msg-2"],
    ]);
    expect(planned.nextKept.size).toBe(1);
  });

  it("never groups a single reply and caps a batch at MAX_REPLY_GROUP (3), leaving a 4th standalone", () => {
    const solo = planReplyGroups([approvalEntry(replyItem({ id: "r1", recipient: "Khun Anong" }))], extract);
    expect(solo.slots).toHaveLength(1);
    expect(solo.slots[0].kind).toBe("single");

    const four = ["Anong", "Beam", "Mali", "Dao"].map((name, i) => approvalEntry(replyItem({ id: `r${i + 1}`, recipient: `Khun ${name}` })));
    const planned = planReplyGroups(four, extract);
    expect(MAX_REPLY_GROUP).toBe(3);
    expect(planned.slots).toHaveLength(2);
    expect(planned.slots[0]).toMatchObject({ kind: "group", entries: [four[0], four[1], four[2]] });
    expect(planned.slots[1]).toMatchObject({ kind: "single", entry: four[3] });
  });

  it("never merges two asks for the same customer, even with a third customer in the same batch", () => {
    const dupPair = [
      approvalEntry(replyItem({ id: "r1", recipient: "Khun Anong" })),
      approvalEntry(replyItem({ id: "r2", recipient: "  khun anong  " })),
    ];
    expect(planReplyGroups(dupPair, extract).slots.every((s) => s.kind === "single")).toBe(true);

    const dupTriple = [
      approvalEntry(replyItem({ id: "r1", recipient: "Khun Anong" })),
      approvalEntry(replyItem({ id: "r2", recipient: "Khun Beam" })),
      approvalEntry(replyItem({ id: "r3", recipient: "KHUN ANONG" })),
    ];
    expect(planReplyGroups(dupTriple, extract).slots.every((s) => s.kind === "single")).toBe(true);
  });

  it("never groups replies across different members, workspaces, or barred helper rows", () => {
    const mixedMembers = [
      approvalEntry(replyItem({ id: "r1", memberId: "nam", member: "Nam", recipient: "Khun Anong" })),
      approvalEntry(replyItem({ id: "r2", memberId: "pim", member: "Pim", recipient: "Khun Beam" })),
    ];
    expect(planReplyGroups(mixedMembers, extract).slots.every((s) => s.kind === "single")).toBe(true);

    const mixedShops = [
      approvalEntry(replyItem({ id: "r1", shop: { id: "s1", name: "A", owner: "Fon", role: "owner" }, recipient: "Khun Anong" })),
      approvalEntry(replyItem({ id: "r2", shop: { id: "s2", name: "B", owner: "Fon", role: "owner" }, recipient: "Khun Beam" })),
    ];
    expect(planReplyGroups(mixedShops, extract).slots.every((s) => s.kind === "single")).toBe(true);

    const barred = [
      approvalEntry(replyItem({ id: "r1", recipient: "Khun Anong" }), { barred: true }),
      approvalEntry(replyItem({ id: "r2", recipient: "Khun Beam" }), { barred: true }),
    ];
    expect(planReplyGroups(barred, extract).slots.every((s) => s.kind === "single")).toBe(true);
  });

  it("keeps a latched batch mounted as items settle or expire, freezes once settlement starts, and breaks an open latch on duplicate customer", () => {
    const r1 = replyItem({ id: "r1", recipient: "Khun Anong" });
    const r2 = replyItem({ id: "r2", recipient: "Khun Beam" });
    const first = planReplyGroups([approvalEntry(r1), approvalEntry(r2)], extract);
    expect(first.slots[0].kind).toBe("group");

    // While both are open, a 3rd distinct customer joins the open batch.
    const r3 = replyItem({ id: "r3", recipient: "Khun Mali" });
    const grew = planReplyGroups([approvalEntry(r1), approvalEntry(r2), approvalEntry(r3)], extract, first.nextKept);
    expect(grew.slots).toHaveLength(1);
    expect(grew.slots[0]).toMatchObject({ kind: "group", entries: [expect.objectContaining({ key: "r1" }), expect.objectContaining({ key: "r2" }), expect.objectContaining({ key: "r3" })] });

    // If a duplicate customer arrives while the batch is still open, break the open latch so nothing for that customer merges.
    const dupR3 = replyItem({ id: "r3d", recipient: "khun anong" });
    const broken = planReplyGroups([approvalEntry(r1), approvalEntry(r2), approvalEntry(dupR3)], extract, first.nextKept);
    expect(broken.slots.every((s) => s.kind === "single")).toBe(true);

    // Once r1 settles and r2 expires, the latched batch stays mounted as one group so the card shows partial results,
    // and a late arrival r4 cannot join a settling/settled batch.
    const r1Done = { ...r1, resolved: "once" as const };
    const r2Expired = { ...r2, expired: "timeout" as const };
    const r4 = replyItem({ id: "r4", recipient: "Khun Dao" });
    const after = planReplyGroups(
      [approvalEntry(r1Done, { open: false }), approvalEntry(r2Expired, { open: false }), approvalEntry(r3), approvalEntry(r4)],
      extract,
      grew.nextKept,
    );
    expect(after.slots).toHaveLength(2);
    expect(after.slots[0]).toMatchObject({ kind: "group", entries: [expect.objectContaining({ key: "r1" }), expect.objectContaining({ key: "r2" }), expect.objectContaining({ key: "r3" })] });
    expect(after.slots[1]).toMatchObject({ kind: "single", entry: expect.objectContaining({ key: "r4" }) });

    // Once all items of the batch leave the list, the latch is dropped.
    const empty = planReplyGroups([], extract, after.nextKept);
    expect(empty.nextKept.size).toBe(0);
  });

  it("evicts only settled latches past MAX_KEPT_BATCHES and stays stable past 32 open batches", () => {
    // 35 open batches must reach a fixed point when nextKept is fed back in (no evict-and-reform loop).
    const openEntries: Entry[] = [];
    for (let i = 0; i < MAX_KEPT_BATCHES + 3; i += 1) {
      openEntries.push(
        approvalEntry(replyItem({ id: `oa${i}`, batchId: `ob${i}`, recipient: `Open A${i}` })),
        approvalEntry(replyItem({ id: `ob${i}`, batchId: `ob${i}`, recipient: `Open B${i}` })),
      );
    }
    const pass1 = planReplyGroups(openEntries, extract);
    const pass2 = planReplyGroups(openEntries, extract, pass1.nextKept);
    expect(pass1.nextKept.size).toBe(MAX_KEPT_BATCHES + 3);
    expect([...pass2.nextKept.entries()]).toEqual([...pass1.nextKept.entries()]);

    // Settled/frozen batches ARE bounded to MAX_KEPT_BATCHES.
    const settledEntries: Entry[] = [];
    let kept: KeptBatches = new Map();
    for (let i = 0; i < MAX_KEPT_BATCHES + 5; i += 1) {
      const a = replyItem({ id: `sa${i}`, batchId: `sb${i}`, recipient: `Settled A${i}` });
      const b = replyItem({ id: `sb${i}`, batchId: `sb${i}`, recipient: `Settled B${i}` });
      kept = new Map([...kept, [replyBatchKey("buddy", a)!, [a.id, b.id]]]);
      settledEntries.push(
        approvalEntry({ ...a, resolved: "once" }, { open: false }),
        approvalEntry({ ...b, resolved: "once" }, { open: false }),
      );
    }
    const bounded = planReplyGroups(settledEntries, extract, kept);
    expect(bounded.nextKept.size).toBe(MAX_KEPT_BATCHES);
  });

  it("ungroups an unstarted batch when a reply loses its choices, and never regroups a standalone ask while Change is open", () => {
    const r1 = replyItem({ id: "r1", recipient: "Khun Anong" });
    const r2 = replyItem({ id: "r2", recipient: "Khun Beam" });
    const latched = planReplyGroups([approvalEntry(r1), approvalEntry(r2)], extract).nextKept;

    // r2 loses "once" choice (helper role cannot decide): nothing settled yet, so ungroup.
    const lostChoices = planReplyGroups(
      [approvalEntry(r1), approvalEntry({ ...r2, choices: [] })],
      extract,
      latched,
    );
    expect(lostChoices.slots.every((s) => s.kind === "single")).toBe(true);

    // Standalone r1 with inline Change open: r2 arriving must not pull r1 into a new group and wipe the draft.
    const editingExtract = (e: Entry & { editing?: boolean }) =>
      e.item ? { key: e.key, bot: e.bot, item: e.item, open: !!e.open, barred: e.barred, editing: e.editing } : null;
    const whileEditing = planReplyGroups(
      [{ ...approvalEntry(r1), editing: true }, approvalEntry(r2)],
      editingExtract,
    );
    expect(whileEditing.slots.every((s) => s.kind === "single")).toBe(true);

    // Inside an already-latched batch, editing keeps the batch mounted instead of unmounting the editor.
    const inGroupEditing = planReplyGroups(
      [{ ...approvalEntry(r1), editing: true }, approvalEntry(r2)],
      editingExtract,
      latched,
    );
    expect(inGroupEditing.slots).toHaveLength(1);
    expect(inGroupEditing.slots[0].kind).toBe("group");
  });
});
