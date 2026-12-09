// What the team made, in Practice (item 237q; host.ts `made.list`, seed.ts `made`): read from the sample jobs, each with its job's
// status and chat, and nothing of the sample team's in another workspace the person views.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MADE_KINDS } from "../made";
import { AgentBuddy } from "./buddy";
import { StandInBuddyHost } from "./buddyKit";
import { MockHost, MockRuntime } from "./index";
import { HELPED_SHOP, OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;

async function open() {
  const agent = new StandInBuddyHost();
  const rt = new MockRuntime(new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent) }));
  await rt.connect();
  return rt;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("what the sample team made", () => {
  it("lists a post, a page, a sheet and a file, newest first, each with its job's chat, and misses no kind", async () => {
    const rt = await open();
    const r = await rt.request("made.list", {});
    expect(r.shop).toBe(OWN_SHOP);
    expect(r.missing).toEqual([]);
    expect(r.next).toBeNull();
    expect(new Set(r.items.map((i) => i.kind))).toEqual(new Set(MADE_KINDS));
    expect(r.items.map((i) => i.at)).toEqual([...r.items.map((i) => i.at)].sort((a, b) => b - a));
    const post = r.items.find((i) => i.kind === "post");
    expect(post).toMatchObject({ title: "Spring launch teaser post", who: "pim", status: "draft", chat: { bot: "pim", job: "teaser-post" } });
    // a job still working shows its page as being made, with nothing to copy or share yet
    expect(r.items.find((i) => i.id === "teaser-draft:0")).toMatchObject({ kind: "page", status: "making", body: null });
    // Ton's price list, kept privately as Connected's price_sheet job keeps one (item 237q3): done, with its job's chat
    expect(r.items.find((i) => i.kind === "sheet")).toMatchObject({ title: "Design packages", status: "done", who: "ton",
      chat: { bot: "ton", job: "price-list" } });
  });

  it("lists nothing of the sample team's in a workspace the person only helps at, and lists it again back home", async () => {
    const rt = await open();
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    const there = await rt.request("made.list", {});
    expect(there).toMatchObject({ shop: HELPED_SHOP, items: [], next: null });
    await rt.request("shops.switch", { shop: OWN_SHOP });
    expect((await rt.request("made.list", {})).items.length).toBeGreaterThan(0);
  });

  it("answers a copy, so a page that changes what it holds changes nothing kept", async () => {
    const rt = await open();
    const first = await rt.request("made.list", {});
    const sheet = first.items.find((i) => i.kind === "sheet");
    if (sheet?.body?.format === "rows") sheet.body.rows[0][0] = "changed";
    const again = await rt.request("made.list", {});
    const kept = again.items.find((i) => i.kind === "sheet");
    expect(kept?.body?.format === "rows" && kept.body.rows[0][0]).toBe("Package");
  });
});

describe("Practice's Rename and Delete (item 237q2)", () => {
  it("renames a sample item only while its name is the one the person saw, by the one rule for a name", async () => {
    const rt = await open();
    const [first] = (await rt.request("made.list", {})).items;
    expect(first.changeable).toBe(true);
    expect(await rt.request("made.rename", { shop: OWN_SHOP, id: first.id, name: " Renamed ", was: first.title })).toEqual({ id: first.id, name: "Renamed" });
    expect((await rt.request("made.list", {})).items.find((i) => i.id === first.id)?.title).toBe("Renamed");
    await expect(rt.request("made.rename", { shop: OWN_SHOP, id: first.id, name: "Late", was: first.title })).rejects.toMatchObject({ code: "made_changed" });
    await expect(rt.request("made.rename", { shop: OWN_SHOP, id: first.id, name: "", was: "Renamed" })).rejects.toMatchObject({ code: "invalid_name" });
    await expect(rt.request("made.rename", { shop: HELPED_SHOP, id: first.id, name: "X", was: "Renamed" })).rejects.toMatchObject({ code: "shop_moved" });
  });

  it("deletes a sample item only after the ask's yes, once, and a no deletes nothing", async () => {
    const rt = await open();
    const items = (await rt.request("made.list", {})).items;
    const live = items.find((i) => i.status === "live") ?? items[0];
    const approval = await rt.request("made.removal", { shop: OWN_SHOP, id: live.id, name: live.title });
    await expect(rt.request("made.remove", { ask: approval.id })).rejects.toMatchObject({ code: "not_settled" });
    await rt.request("made.removalDecision", { approval, approve: true });
    await expect(rt.request("made.removalDecision", { approval, approve: false })).rejects.toMatchObject({ code: "already_decided" });
    expect(await rt.request("made.remove", { ask: approval.id })).toEqual({ id: live.id });
    await expect(rt.request("made.remove", { ask: approval.id })).rejects.toMatchObject({ code: "not_settled" });
    const after = (await rt.request("made.list", {})).items;
    expect(after.map((i) => i.id)).toEqual(items.filter((i) => i.id !== live.id).map((i) => i.id));
    const other = after[0];
    const no = await rt.request("made.removal", { shop: OWN_SHOP, id: other.id, name: other.title });
    await rt.request("made.removalDecision", { approval: no, approve: false });
    await expect(rt.request("made.remove", { ask: no.id })).rejects.toMatchObject({ code: "not_settled" });
    expect((await rt.request("made.list", {})).items).toHaveLength(after.length);
  });

  it("brings every item back as seeded when the same host resets, and refuses an ask opened before", async () => {
    const agent = new StandInBuddyHost();
    const host = new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent) });
    const rt = new MockRuntime(host);
    await rt.connect();
    const seeded = (await rt.request("made.list", {})).items;
    const [renamed, gone, asked] = seeded;
    await rt.request("made.rename", { shop: OWN_SHOP, id: renamed.id, name: "Renamed", was: renamed.title });
    const approval = await rt.request("made.removal", { shop: OWN_SHOP, id: gone.id, name: gone.title });
    await rt.request("made.removalDecision", { approval, approve: true });
    await rt.request("made.remove", { ask: approval.id });
    const open = await rt.request("made.removal", { shop: OWN_SHOP, id: asked.id, name: asked.title });
    await rt.request("made.removalDecision", { approval: open, approve: true });
    host.reset();
    expect((await rt.request("made.list", {})).items.map((i) => [i.id, i.title])).toEqual(seeded.map((i) => [i.id, i.title]));
    await expect(rt.request("made.remove", { ask: open.id })).rejects.toMatchObject({ code: "not_settled" });
    // The asks that follow the reset never reuse an id an older ask had, so replaying the old approval settles none of them.
    const [first, second] = [seeded[3] ?? seeded[0], seeded[1]];
    const a = await rt.request("made.removal", { shop: OWN_SHOP, id: first.id, name: first.title });
    const b = await rt.request("made.removal", { shop: OWN_SHOP, id: second.id, name: second.title });
    expect(new Set([a.id, b.id, open.id, approval.id]).size).toBe(4);
    await rt.request("made.removalDecision", { approval: open, approve: true }).catch(() => undefined);
    await expect(rt.request("made.remove", { ask: b.id })).rejects.toMatchObject({ code: "not_settled" });
    expect((await rt.request("made.list", {})).items.map((i) => i.id)).toContain(second.id);
  });
});
