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
    // the summary went only to the owner: done, not live
    expect(r.items.find((i) => i.kind === "sheet")).toMatchObject({ status: "done", who: "ton" });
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
    expect(kept?.body?.format === "rows" && kept.body.rows[0][0]).toBe("Invoice");
  });
});
