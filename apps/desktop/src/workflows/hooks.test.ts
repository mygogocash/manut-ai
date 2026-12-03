// The Mac's side of webhook addresses (item 109): what binds an address to a workflow, the deliveries already taken, and the
// address and secret makers. Every value here is made for the test.
import { beforeEach, describe, expect, it } from "vitest";
import {
  bindingOf,
  forgetTakenForTests,
  hookAddress,
  hookKind,
  HOOK_SETTLES_MAX,
  HOOKS_MAX,
  localHookSettleStore,
  parseHookSettles,
  newGitHubSecret,
  newHookId,
  noteDelivery,
  parseDelivery,
  parseHookBindings,
  readHookBindings,
  saveHookBindings,
  SEEN_MS,
  stripeSecretOk,
} from "./hooks";

const ID = "A".repeat(42) + "w";
const OTHER = "B".repeat(42) + "g";
const good = { file: "pr.json", event: "github.pull_request.opened", at: 1, kept: true };

/** This computer's storage, in memory, as the runner's tests have it. */
beforeEach(() => {
  forgetTakenForTests();
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
  };
});

describe("the new secrets whose rotation is left to finish (item 109c)", () => {
  const ASK = "C".repeat(21) + "w";
  const LATER = "D".repeat(21) + "g";

  it("are kept in the app's storage by address and version only, so they outlive the app, and go when none is left", () => {
    const store = localHookSettleStore();
    const left = { [ID]: [{ ask: ASK, kind: "github" as const, by: "confirm" as const }, { ask: LATER, kind: "github" as const }] };
    store.write(left);
    expect(JSON.parse(localStorage.getItem("manut.workflows.hookSettles") ?? "null")).toEqual(left);
    // a later life of the app reads them back as they were
    expect(localHookSettleStore().read()).toEqual(left);
    store.write({});
    expect(localStorage.getItem("manut.workflows.hookSettles")).toBeNull();
  });

  it("read back only what is exactly one, at most HOOK_SETTLES_MAX for an address, the newest", () => {
    const text = JSON.stringify({
      [ID]: [
        { ask: ASK, kind: "github", by: "revert" },
        { ask: "short", kind: "github" },
        { ask: LATER, kind: "ftp" },
        { ask: LATER, kind: "stripe", by: "maybe" },
        "x",
      ],
      "not-an-address": [{ ask: ASK, kind: "github" }],
      [OTHER]: "x",
    });
    expect(parseHookSettles(text)).toEqual({ [ID]: [{ ask: ASK, kind: "github", by: "revert" }] });
    expect([parseHookSettles("{not json"), parseHookSettles(null), parseHookSettles("[]")]).toEqual([{}, {}, {}]);
    const many = Array.from({ length: HOOK_SETTLES_MAX + 2 }, (_, i) => ({ ask: String.fromCharCode(65 + i).repeat(21) + "w", kind: "stripe" }));
    expect(parseHookSettles(JSON.stringify({ [ID]: many }))[ID]).toEqual(many.slice(-HOOK_SETTLES_MAX));
  });
});

describe("what binds an address to a workflow", () => {
  it("reads exactly a binding, and leaves out anything else, so it binds nothing", () => {
    expect(parseHookBindings(JSON.stringify({ [ID]: good }))).toEqual({ [ID]: good });
    for (const bad of [
      { ["short"]: good },
      { [ID]: { ...good, file: "../pr.json" } },
      { [ID]: { ...good, file: "pr.txt" } },
      { [ID]: { ...good, event: "github.pull_request.closed" } },
      { [ID]: { ...good, kept: "yes" } },
      { [ID]: { ...good, at: "now" } },
      { [ID]: null },
      { [ID]: [good] },
    ]) {
      expect(parseHookBindings(JSON.stringify(bad))).toEqual({});
    }
    for (const text of [null, "", "{", "[]", "7", JSON.stringify([good])]) expect(parseHookBindings(text)).toEqual({});
  });

  it("holds at most as many addresses as the relay keeps for one Mac", () => {
    const many = Object.fromEntries(Array.from({ length: HOOKS_MAX + 5 }, (_, i) => [`${String(i).padStart(2, "0")}${"C".repeat(40)}w`, good]));
    expect(Object.keys(parseHookBindings(JSON.stringify(many)))).toHaveLength(HOOKS_MAX);
  });

  it("is kept with the app's settings and read back as kept, and an unreadable record binds nothing", () => {
    saveHookBindings({ [ID]: good as never });
    expect(readHookBindings()).toEqual({ [ID]: good });
    localStorage.setItem("manut.workflows.hooks", "{not json");
    expect(readHookBindings()).toEqual({});
  });

  it("finds a workflow's one address", () => {
    const bindings = parseHookBindings(JSON.stringify({ [ID]: good, [OTHER]: { ...good, file: "pay.json", event: "stripe.payment_intent.succeeded" } }));
    expect(bindingOf(bindings, "pay.json")?.id).toBe(OTHER);
    expect(bindingOf(bindings, "none.json")).toBeNull();
    expect(hookKind("github.pull_request.opened")).toBe("github");
    expect(hookKind("stripe.payment_intent.succeeded")).toBe("stripe");
  });
});

describe("a delivery", () => {
  it("is read only as exactly what the relay sends: an address, an id, one of the two events and a time", () => {
    const d = { t: "delivery", v: 1, hook: ID, id: "72d3162e-cc78-11e3-81ab-4c9367dc0958", event: "github.pull_request.opened", at: 1_800_000_000 };
    expect(parseDelivery(d)).toEqual({ hook: ID, id: d.id, event: d.event, at: d.at });
    for (const bad of [
      { ...d, hook: "short" }, { ...d, id: "" }, { ...d, id: "has space" }, { ...d, id: "x".repeat(129) },
      { ...d, event: "github.push" }, { ...d, at: -1 }, { ...d, at: 1.5 }, { ...d, at: "now" },
    ]) {
      expect(parseDelivery(bad)).toBeNull();
    }
  });

  it("is taken once: a second copy is not new, under its own address, until it is forgotten after four days", () => {
    // as long as the API remembers one (apps/api/src/hook-object.ts SEEN_MS), past Stripe's three days of retries
    expect(SEEN_MS).toBe(4 * 86_400_000);
    const now = Date.UTC(2026, 11, 2);
    expect(noteDelivery({ hook: ID, id: "evt_1" }, now)).toBe(true);
    expect(noteDelivery({ hook: ID, id: "evt_1" }, now + 1000)).toBe(false);
    // one Stripe event sent to two addresses is two deliveries
    expect(noteDelivery({ hook: OTHER, id: "evt_1" }, now)).toBe(true);
    expect(noteDelivery({ hook: ID, id: "evt_1" }, now + SEEN_MS - 1)).toBe(false);
    expect(noteDelivery({ hook: ID, id: "evt_1" }, now + SEEN_MS + 1)).toBe(true);
  });

  it("starts nothing when storage refuses to keep its id, so neither a resend nor a restart can start it twice", () => {
    const now = Date.UTC(2026, 11, 2);
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    expect(noteDelivery({ hook: ID, id: "evt_1" }, now)).toBe(false);
    // the relay sends it again (its taken was lost): still nothing starts, in this run of the app or after a restart
    expect(noteDelivery({ hook: ID, id: "evt_1" }, now + 60_000)).toBe(false);
    forgetTakenForTests();
    expect(noteDelivery({ hook: ID, id: "evt_1" }, now + 120_000)).toBe(false);
  });

  it("remembers at most five hundred ids, the oldest going first", () => {
    const now = Date.UTC(2026, 11, 2);
    for (let i = 0; i < 510; i++) noteDelivery({ hook: ID, id: `d-${i}` }, now + i);
    const kept = JSON.parse(localStorage.getItem("manut.workflows.deliveries") ?? "{}") as Record<string, number>;
    expect(Object.keys(kept)).toHaveLength(500);
    expect(kept[`${ID}:d-0`]).toBeUndefined();
    expect(kept[`${ID}:d-509`]).toBeDefined();
  });
});

describe("the address and its secret", () => {
  it("is this app's API origin and the address's id, never anything else of the origin", () => {
    expect(hookAddress("https://dev.manut.xyz", ID)).toBe(`https://dev.manut.xyz/v1/inbound/hook/${ID}`);
    expect(hookAddress("https://manut.xyz/some/path?q=1", ID)).toBe(`https://manut.xyz/v1/inbound/hook/${ID}`);
    expect(hookAddress("http://localhost:8787", ID)).toBe(`http://localhost:8787/v1/inbound/hook/${ID}`);
    for (const origin of [null, "", "http://manut.xyz", "ftp://manut.xyz", "not a url"]) expect(hookAddress(origin, ID)).toBeNull();
    expect(hookAddress("https://manut.xyz", "short")).toBeNull();
  });

  it("is 32 random bytes each, as 43 base64url characters", () => {
    const zeros = (n: number) => new Uint8Array(n);
    expect(newHookId(zeros)).toBe("A".repeat(43));
    expect(newGitHubSecret(() => new Uint8Array(32).fill(255))).toBe("_".repeat(42) + "8");
    const a = newHookId();
    const b = newHookId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(newGitHubSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("takes a Stripe signing secret only as Stripe writes one", () => {
    // Made here, not written out, so no scanner reads this file as holding a live Stripe signing secret (item 203).
    expect(stripeSecretOk(`whsec_${"aB3".repeat(8)}`)).toBe(true);
    for (const bad of ["", "whsec_", "whsec_short", "sk_live_0123456789abcdef", "whsec_has space inside it", `whsec_${"x".repeat(251)}`]) {
      expect(stripeSecretOk(bad)).toBe(false);
    }
  });
});
