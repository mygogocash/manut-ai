// Item 341f: two findings CodeRabbit raised on item 341e's cloud reads. A send whose exchange does not follow the last
// message held (another device wrote in between, or the segment rolled over) reads the missing messages and merges by id;
// and reads started together on an expired session share one renewal of it instead of each spending the same refresh grant.
import { describe, expect, it } from "vitest";
import { cloudClient, companionApi, openCompanion, sendToCompanion, type CloudReply, type CloudRequest } from "../src";

const at = (n: number) => new Date(Date.UTC(2026, 11, 5, 1, 0, n)).toISOString();
const msg = (n: number) => ({ id: `m${n}`, from: n % 2 ? "owner" : "buddy", text: `text ${n}`, at: at(n) });

/** A companion with segments of messages; `send` appends the owner's words and an answer after whatever is there. */
function world(segments: Record<string, number[]>, live: string) {
  const calls: string[] = [];
  const names = Object.keys(segments);
  const answer = (r: CloudRequest): CloudReply => {
    if (r.path === "/v1/web/chat/companion") {
      return { status: 200, body: { current: { id: live, segment: names.indexOf(live) + 1 }, earlier: names.filter((n) => n !== live).map((n) => ({ id: n, segment: names.indexOf(n) + 1 })) } };
    }
    if (r.method === "POST" && r.path === "/v1/web/chat/messages") {
      calls.push("send");
      const held = segments[live]!;
      const first = (held.at(-1) ?? 0) + 1;
      held.push(first, first + 1);
      return { status: 200, body: { thread: { id: live, segment: names.indexOf(live) + 1 }, message: msg(first), answer: msg(first + 1) } };
    }
    const id = decodeURIComponent(r.path.split("/").pop()!);
    calls.push(`read ${id}`);
    const all = segments[id]!;
    const end = r.query?.before ? all.indexOf(Number(r.query.before.slice(1))) : all.length;
    const start = Math.max(0, end - Number(r.query?.limit ?? 50));
    return { status: 200, body: { messages: all.slice(start, end).map(msg), next: start > 0 ? `m${all[start]}` : null } };
  };
  const client = cloudClient({ send: async (r) => answer(r), forget: async () => true });
  return { api: companionApi(client), calls, segments };
}

const order = (messages: { key: string }[]) => messages.map((m) => m.key);

describe("a send after a gap", () => {
  it("ends with every message in order and none twice when the exchange skips ids", async () => {
    const w = world({ cmp1: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, "cmp1");
    const open = await openCompanion(w.api, "t_1", 30);
    if (!open.ok) throw new Error(open.why);
    // Another device writes m11 and m12 after the phone read through m10.
    w.segments.cmp1!.push(11, 12);
    const sent = await sendToCompanion(w.api, "t_1", "hello", open.value);
    if (!sent.ok) throw new Error(sent.why);
    expect(order(sent.value.messages)).toEqual(Array.from({ length: 14 }, (_, i) => `cmp1/m${i + 1}`));
  });

  it("keeps order when the refresh page reaches back past the first message held", async () => {
    const w = world({ cmp1: Array.from({ length: 300 }, (_, i) => i + 1) }, "cmp1");
    const open = await openCompanion(w.api, "t_1", 30);
    if (!open.ok) throw new Error(open.why);
    expect(open.value.messages).toHaveLength(30);
    w.segments.cmp1!.push(301, 302);
    const sent = await sendToCompanion(w.api, "t_1", "hello", open.value);
    if (!sent.ok) throw new Error(sent.why);
    expect(order(sent.value.messages)).toEqual(Array.from({ length: 34 }, (_, i) => `cmp1/m${i + 271}`));
  });

  it("appends a contiguous send directly, with no read of the thread", async () => {
    const w = world({ cmp1: [1, 2, 3, 4] }, "cmp1");
    const open = await openCompanion(w.api, "t_1", 30);
    if (!open.ok) throw new Error(open.why);
    w.calls.length = 0;
    const sent = await sendToCompanion(w.api, "t_1", "hello", open.value);
    if (!sent.ok) throw new Error(sent.why);
    expect(w.calls).toEqual(["send"]);
    expect(order(sent.value.messages)).toEqual(["m1", "m2", "m3", "m4", "m5", "m6"].map((m) => `cmp1/${m}`));
  });

  it("fills the old segment's tail and the new segment's start at a rollover, with nothing twice", async () => {
    const w = world({ cmp1: [1, 2, 3, 4], cmp2: [] }, "cmp1");
    const open = await openCompanion(w.api, "t_1", 30);
    if (!open.ok) throw new Error(open.why);
    // The old segment grew by two on another device, then the live one became cmp2, which another device also wrote to.
    w.segments.cmp1!.push(5, 6);
    w.segments.cmp2!.push(1, 2);
    const rolled = world({ cmp1: w.segments.cmp1!, cmp2: w.segments.cmp2! }, "cmp2");
    const sent = await sendToCompanion(rolled.api, "t_1", "hello", open.value);
    if (!sent.ok) throw new Error(sent.why);
    expect(order(sent.value.messages)).toEqual(["cmp1/m1", "cmp1/m2", "cmp1/m3", "cmp1/m4", "cmp1/m5", "cmp1/m6", "cmp2/m1", "cmp2/m2", "cmp2/m3", "cmp2/m4"]);
    expect(sent.value.live).toBe("cmp2");
  });

  it("keeps the written exchange when the refresh read fails", async () => {
    const w = world({ cmp1: [1, 2, 3, 4] }, "cmp1");
    const open = await openCompanion(w.api, "t_1", 30);
    if (!open.ok) throw new Error(open.why);
    w.segments.cmp1!.push(5, 6);
    const flaky = { ...w.api, thread: async () => { throw new Error("network"); } };
    const sent = await sendToCompanion(flaky, "t_1", "hello", open.value);
    if (!sent.ok) throw new Error(sent.why);
    expect(order(sent.value.messages).slice(-2)).toEqual(["cmp1/m7", "cmp1/m8"]);
  });
});

/** A web proxy's session: the access cookie has run out and the sign-in cookie holds one refresh grant, spent by the first
 *  request that renews it. A request that presents a spent grant is answered as signed out. */
function proxy(options: { renewalWorks?: boolean } = {}) {
  const renewalWorks = options.renewalWorks ?? true;
  const state = { access: "expired", grant: 1, renewals: 0, refused: 0 };
  let jarGrant = 1;
  let jarAccess = "expired";
  const send = async (request: CloudRequest): Promise<CloudReply> => {
    // The request carries the jar as it was when it left, as a browser sends its cookies.
    const sentAccess = jarAccess;
    const sentGrant = jarGrant;
    await Promise.resolve();
    if (sentAccess === "live") return { status: 200, body: request.path.endsWith("/feed") ? { posts: [] } : { threads: [] } };
    if (!renewalWorks || sentGrant !== state.grant) {
      state.refused += 1;
      return { status: 401, body: { error: "signed_out" } };
    }
    state.renewals += 1;
    state.grant += 1;
    state.access = "live";
    jarGrant = state.grant;
    jarAccess = "live";
    return { status: 200, body: request.path.endsWith("/feed") ? { posts: [] } : { threads: [] } };
  };
  return { client: cloudClient({ send, forget: async () => true }), state };
}

describe("reads started together on an expired session", () => {
  it("renew it once and both succeed", async () => {
    const { client, state } = proxy();
    const [threads, feed] = await Promise.all([client.threads("t_1"), client.feed("t_1")]);
    expect(threads.ok && threads.value.status).toBe(200);
    expect(feed.ok && feed.value.status).toBe(200);
    expect(state.renewals).toBe(1);
    expect(state.refused).toBe(0);
  });

  it("read the later ones in parallel once the first has been answered", async () => {
    const { client, state } = proxy();
    await client.threads("t_1");
    const answers = await Promise.all([client.threads("t_1"), client.feed("t_1"), client.approvals("t_1", "open")]);
    expect(answers.every((one) => one.ok && one.value.status === 200)).toBe(true);
    expect(state.renewals).toBe(1);
  });

  it("still read as signed out when the renewal itself fails", async () => {
    const { client } = proxy({ renewalWorks: false });
    const [threads, feed] = await Promise.all([client.threads("t_1"), client.feed("t_1")]);
    for (const one of [threads, feed]) {
      expect(one.ok && one.value).toEqual({ status: 401, body: { error: "signed_out" } });
    }
  });

  it("never ask a write again after a 401", async () => {
    let posts = 0;
    const client = cloudClient({ send: async (r) => (r.method === "POST" && (posts += 1), { status: 401, body: { error: "signed_out" } }), forget: async () => true });
    const sent = await client.companionSend("t_1", "hi");
    expect(sent.ok && sent.value.status).toBe(401);
    expect(posts).toBe(1);
  });
});
