// The free allowance over the connected runtime (item 304b, hostedLink.ts): the message and the read go with the owner session
// of the workspace shown when they started, a helper or a person in no workspace is refused with nothing sent, nothing goes
// while only a kept read is shown or after Stop, and an answer that says nothing certain is "unknown", never "off".
import { describe, expect, it, vi } from "vitest";
import { OpError } from "../mock/host";
import type { ShopRole } from "../../lib/protocol";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";
import { hostedLink } from "./hostedLink";

type Sent = { method: "read" | "write"; shop: string | null; path: string; body?: unknown };

function owner(
  opts: {
    viewed?: { shop: string; role: ShopRole } | null;
    live?: () => void;
    answer?: ShopAnswer;
    answers?: Record<string, ShopAnswer>;
    viewedGate?: Promise<void>;
  } = {},
) {
  const sent: Sent[] = [];
  const departed = vi.fn((shop: string) => new OpError("left", shop));
  let viewing = opts.viewed === undefined ? { shop: "shop-a", role: "owner" as ShopRole } : opts.viewed;
  const answer = opts.answer ?? { kind: "ok", status: 200, json: { text: "Hi" } };
  const replyFor = (path: string) => opts.answers?.[path] ?? answer;
  const link = {
    live: opts.live ?? (() => {}),
    viewed: async () => {
      const at = viewing;
      await opts.viewedGate;
      return at;
    },
    roleAt: () => "owner",
    inShops: () => true,
    read: async (shop: string | null, path: string) => (sent.push({ method: "read", shop, path }), replyFor(path)),
    write: async (shop: string | null, path: string, body: unknown) => (sent.push({ method: "write", shop, path, body }), replyFor(path)),
    put: async () => answer,
    writeOnce: async () => answer,
    writeVia: async () => answer,
    departed,
  } as unknown as OwnerLink;
  return { link, sent, departed, move: (v: typeof viewing) => (viewing = v) };
}

const body = { system: "You are Buddy.", messages: [{ role: "user" as const, text: "hello" }] };
const live = () => new AbortController().signal;

describe("a message to the allowance", () => {
  it("goes once with the shown workspace's session, as the route takes it, and its words come back", async () => {
    const o = owner();
    expect(await hostedLink(o.link).chat(body, live())).toEqual({ kind: "ok", text: "Hi" });
    expect(o.sent).toEqual([{ method: "write", shop: "shop-a", path: "/v1/buddy/hosted/chat", body }]);
  });

  it("goes to the workspace shown when it started, though the switcher moves while it is on its way", async () => {
    let open: () => void = () => {};
    const o = owner({ viewedGate: new Promise((r) => (open = r)) });
    const pending = hostedLink(o.link).chat(body, live());
    o.move({ shop: "shop-b", role: "owner" });
    open();
    await pending;
    expect(o.sent.map((s) => s.shop)).toEqual(["shop-a"]);
  });

  it("refuses a workspace the person helps at, and a person in none, with nothing sent", async () => {
    const helper = owner({ viewed: { shop: "shop-a", role: "helper" } });
    expect(await hostedLink(helper.link).chat(body, live())).toEqual({ kind: "refused", status: 403, code: "owner_only" });
    const none = owner({ viewed: null });
    expect(await hostedLink(none.link).chat(body, live())).toEqual({ kind: "no_shop" });
    expect([...helper.sent, ...none.sent]).toEqual([]);
  });

  it("checks the live state again after reading the workspace, so a read that fell back to a kept copy sends nothing", async () => {
    let kept = false;
    const o = owner({
      live: () => {
        if (kept) throw new OpError("offline", "offline");
      },
      viewedGate: Promise.resolve().then(() => {
        kept = true;
      }),
    });
    expect(await hostedLink(o.link).chat(body, live())).toEqual({ kind: "refused", status: 0, code: "not_sent" });
    expect(o.sent).toEqual([]);
  });

  it("sends nothing while only a kept read is shown, or once Stop came while the workspace was read", async () => {
    const kept = owner({
      live: () => {
        throw new OpError("offline", "offline");
      },
    });
    expect(await hostedLink(kept.link).chat(body, live())).toEqual({ kind: "refused", status: 0, code: "not_sent" });
    const o = owner();
    const stop = new AbortController();
    stop.abort();
    expect(await hostedLink(o.link).chat(body, stop.signal)).toEqual({ kind: "refused", status: 0, code: "not_sent" });
    expect([...kept.sent, ...o.sent]).toEqual([]);
  });

  it("reads each answer: a refusal by its code, a lost one or a malformed one as unknown, a sign-out, a workspace left", async () => {
    const cases: [ShopAnswer, unknown][] = [
      [{ kind: "refused", status: 402, code: "allowance_used", json: {} }, { kind: "refused", status: 402, code: "allowance_used" }],
      [{ kind: "ok", status: 200, json: { words: "x" } }, { kind: "unknown" }],
      [{ kind: "ok", status: 200, json: null }, { kind: "unknown" }],
      [{ kind: "offline" }, { kind: "unknown" }],
      [{ kind: "unavailable", status: 503, code: "hosted_unavailable" }, { kind: "unknown" }],
      [{ kind: "signed_out" }, { kind: "signed_out" }],
    ];
    for (const [answer, reply] of cases) expect(await hostedLink(owner({ answer }).link).chat(body, live())).toEqual(reply);
    const left = owner({ answer: { kind: "left", departure: { why: "removed" } as never } });
    expect(await hostedLink(left.link).chat(body, live())).toEqual({ kind: "no_shop" });
    expect(left.departed).toHaveBeenCalledWith("shop-a", { why: "removed" });
  });
});

describe("the allowance's state", () => {
  it("is read with the shown workspace's session and decoded strictly", async () => {
    const on = owner({
      answer: {
        kind: "ok",
        status: 200,
        json: {
          on: true,
          allowanceSatang: 5000,
          spentSatang: 250,
          byFeature: [{ feature: "manut_chat", spentSatang: 250 }],
          byMember: [{ member: "manut", spentSatang: 250 }],
        },
      },
    });
    expect(await hostedLink(on.link).status()).toEqual({
      on: true,
      allowanceSatang: 5000,
      spentSatang: 250,
      byFeature: [{ feature: "manut_chat", spentSatang: 250 }],
      byMember: [{ member: "manut", spentSatang: 250 }],
    });
    expect(on.sent).toEqual([{ method: "read", shop: "shop-a", path: "/v1/buddy/hosted" }]);
    expect(await hostedLink(owner({ answer: { kind: "ok", status: 200, json: { on: false, allowanceSatang: null, spentSatang: null } } }).link).status()).toEqual({ on: false });
  });

  it("a failed or malformed read is unknown, never off", async () => {
    for (const answer of [{ kind: "offline" }, { kind: "unavailable" }, { kind: "ok", status: 200, json: { on: true } }, { kind: "refused", status: 400, code: "invalid_request", json: {} }] as ShopAnswer[]) {
      expect(await hostedLink(owner({ answer }).link).status()).toEqual({ on: "unknown" });
    }
    const kept = owner({
      live: () => {
        throw new OpError("offline", "offline");
      },
    });
    expect(await hostedLink(kept.link).status()).toEqual({ on: "unknown" });
    expect(kept.sent).toEqual([]);
  });

  it("is off for a helper and a person in no workspace, with nothing read", async () => {
    const helper = owner({ viewed: { shop: "shop-a", role: "helper" } });
    const none = owner({ viewed: null });
    expect(await hostedLink(helper.link).status()).toEqual({ on: false });
    expect(await hostedLink(none.link).status()).toEqual({ on: false });
    expect([...helper.sent, ...none.sent]).toEqual([]);
    // a helper's 403 while it is on says the same
    expect(await hostedLink(owner({ answer: { kind: "refused", status: 403, code: "owner_only", json: {} } }).link).status()).toEqual({ on: false });
  });

  it("reads cloud team character names when byMember includes custom characters, and fails soft if that read fails", async () => {
    const hostedOk: ShopAnswer = {
      kind: "ok",
      status: 200,
      json: {
        on: true,
        allowanceSatang: 5000,
        spentSatang: 300,
        byFeature: [{ feature: "manut_chat", spentSatang: 300 }],
        byMember: [
          { member: "ch-mali-1a2b3c4d", spentSatang: 200 },
          { member: "ch-gone-9999bbbb", spentSatang: 100 },
        ],
      },
    };
    const withCloud = owner({
      answers: {
        "/v1/buddy/hosted": hostedOk,
        "/v1/team/characters": {
          kind: "ok",
          status: 200,
          json: {
            characters: [
              { id: "ch-mali-1a2b3c4d", name: "  Mali  " },
              { id: "not-a-character", name: "Ignored" },
            ],
          },
        },
      },
    });
    expect(await hostedLink(withCloud.link).status()).toEqual({
      on: true,
      allowanceSatang: 5000,
      spentSatang: 300,
      byFeature: [{ feature: "manut_chat", spentSatang: 300 }],
      byMember: [
        { member: "ch-mali-1a2b3c4d", spentSatang: 200 },
        { member: "ch-gone-9999bbbb", spentSatang: 100 },
      ],
      memberNames: { "ch-mali-1a2b3c4d": "Mali" },
    });
    expect(withCloud.sent).toEqual([
      { method: "read", shop: "shop-a", path: "/v1/buddy/hosted" },
      { method: "read", shop: "shop-a", path: "/v1/team/characters" },
    ]);

    // Soft-fail when /v1/team/characters is unavailable: status still returns cleanly and flags memberNamesUnread.
    const failedCloud = owner({
      answers: {
        "/v1/buddy/hosted": hostedOk,
        "/v1/team/characters": { kind: "unavailable", status: 503, code: "routines_unavailable" },
      },
    });
    expect(await hostedLink(failedCloud.link).status()).toEqual({
      on: true,
      allowanceSatang: 5000,
      spentSatang: 300,
      byFeature: [{ feature: "manut_chat", spentSatang: 300 }],
      byMember: [
        { member: "ch-mali-1a2b3c4d", spentSatang: 200 },
        { member: "ch-gone-9999bbbb", spentSatang: 100 },
      ],
      memberNamesUnread: true,
    });

    // Malformed /v1/team/characters payload flags memberNamesUnread, while a valid empty list does not.
    const malformedCloud = owner({
      answers: {
        "/v1/buddy/hosted": hostedOk,
        "/v1/team/characters": { kind: "ok", status: 200, json: { characters: "not-an-array" } },
      },
    });
    expect(await hostedLink(malformedCloud.link).status()).toMatchObject({ on: true, memberNamesUnread: true });

    const emptyCloud = owner({
      answers: {
        "/v1/buddy/hosted": hostedOk,
        "/v1/team/characters": { kind: "ok", status: 200, json: { characters: [] } },
      },
    });
    const emptyRead = await hostedLink(emptyCloud.link).status();
    expect(emptyRead).toEqual({
      on: true,
      allowanceSatang: 5000,
      spentSatang: 300,
      byFeature: [{ feature: "manut_chat", spentSatang: 300 }],
      byMember: [
        { member: "ch-mali-1a2b3c4d", spentSatang: 200 },
        { member: "ch-gone-9999bbbb", spentSatang: 100 },
      ],
    });
  });
});
