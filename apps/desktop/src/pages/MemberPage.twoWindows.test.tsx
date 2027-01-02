// @vitest-environment jsdom
// Two windows open at once around members and their powers:
// - Two MemberPage windows sharing PracticePowers (localStorage + storage event) converge without lost updates.
// - An in-flight write in Window A suppresses mid-flight refreshes and drops late stale refreshes from Window B.
// - MemberPage (Window A) and Settings MemberPowers (Window B) stay bidirectionally synchronized via storage events.
// - Connected two-window races through real teamPowerHandlers: shop switch (shop_moved), owner->helper demotion
//   (not_owner), and custom working member deletion (not_found -> read-only static with zero fake switches).
// - Setting Never in Window A immediately blocks new asks in Window B's Practice runtime.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CharacterProfile } from "@manut/character-agents";
import { setLang } from "../i18n";
import type { BridgeEvent, ShopRole } from "../lib/protocol";
import type { RuntimeAdapter } from "../runtime";
import type { OwnerLink } from "../runtime/http/connections";
import { teamPowerHandlers } from "../runtime/http/powers";
import type { ShopAnswer } from "../runtime/http/shops";
import { MockHost, MockRuntime } from "../runtime/mock";
import { PRACTICE_POWERS_KEY } from "../runtime/mock/powers";
import { OWN_SHOP } from "../runtime/mock/shops";
import { OpError } from "../runtime/opError";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const missionJobs = vi.fn();
const shown = {
  current: OWN_SHOP as string | null,
  switching: null as string | null,
  list: [
    { id: OWN_SHOP, name: "Studio", owner: "Fon", role: "owner" as "owner" | "helper" },
    { id: "shop-other", name: "Branch", owner: "Fon", role: "owner" as "owner" | "helper" },
  ],
};

vi.mock("../state/store", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../state/store")>();
  return {
    ...orig,
    getStore: () => ({
      actions: { missionJobs, openJob: vi.fn() },
      getState: () => ({ shops: shown }),
    }),
    useStore: () => ({
      shops: shown,
    }),
  };
});

vi.mock("../ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ui")>()),
  Avatar: () => null,
}));

const { MemberPage } = await import("./MemberPage");
const { MemberPowers } = await import("../settings/MemberPowers");

const flush = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

const namRow = { name: "nam", displayName: "Nam", role: "Customer replies", status: "idle" as const };
const pimRow = { name: "pim", displayName: "Pim", role: "Social posts", status: "idle" as const };

const customMali: CharacterProfile = {
  id: "ch-mali-two",
  name: "Mali",
  role: "Draft customer replies",
  look: { colour: "peach", accessory: "headset", head: "mali" },
  soul: {
    persona: "Warm helper.",
    tone: "friendly",
    length: "short",
    boundaries: "Always wait for owner approval before replying.",
    starterPrompts: [],
  },
  skills: [],
  connectors: [],
  powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
  jobKind: "reply",
  sentence: "Draft warm customer replies on LINE.",
  neverPowers: [],
  updatedAt: 1735552800000,
};

/**
 * Shared Storage backing two simulated app windows: writing broadcasts a real StorageEvent on the jsdom window.
 * Note: in jsdom both roots share one window, so the StorageEvent fires synchronously on the writing window too
 * (where MemberPage's activePowerChange guard suppresses self-refresh, matching browser other-window delivery).
 */
function sharedWindowStore() {
  const items = new Map<string, string>();
  const store: Pick<Storage, "getItem" | "setItem"> = {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => {
      const oldValue = items.get(k) ?? null;
      items.set(k, v);
      window.dispatchEvent(new StorageEvent("storage", { key: k, oldValue, newValue: v }));
    },
  };
  return { items, store };
}

async function openMockWindow(store: Pick<Storage, "getItem" | "setItem">) {
  const host = new MockHost({ now: () => 1_800_000_000, powersStore: store });
  const rt = new MockRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((ev) => events.push(ev));
  await rt.connect();
  return { host, rt, events };
}

function asPowersClient(
  fn: (op: string, params: Record<string, unknown>) => Promise<unknown>,
): Pick<RuntimeAdapter, "request"> {
  return {
    request: ((op: string, params: Record<string, unknown> = {}) => fn(op, params)) as RuntimeAdapter["request"],
  };
}

function radioIn(container: HTMLElement, power: string, choice: "ask" | "never") {
  return container.querySelector<HTMLButtonElement>(`[data-testid="member-power-${power}-${choice}"]`);
}

let hostA: HTMLDivElement;
let hostB: HTMLDivElement;
let rootA: Root;
let rootB: Root;
const openRuntimes: MockRuntime[] = [];

beforeEach(() => {
  setLang("en");
  shown.current = OWN_SHOP;
  shown.switching = null;
  shown.list = [
    { id: OWN_SHOP, name: "Studio", owner: "Fon", role: "owner" },
    { id: "shop-other", name: "Branch", owner: "Fon", role: "owner" },
  ];
  missionJobs.mockReset();
  missionJobs.mockResolvedValue({ jobs: [] });
  hostA = document.createElement("div");
  hostB = document.createElement("div");
  document.body.append(hostA, hostB);
  rootA = createRoot(hostA);
  rootB = createRoot(hostB);
});

afterEach(() => {
  act(() => {
    rootA.unmount();
    rootB.unmount();
  });
  hostA.remove();
  hostB.remove();
  for (const rt of openRuntimes.splice(0)) rt.close();
  vi.useRealTimers();
  setLang("en");
});

describe("two windows open at once around members and their powers", () => {
  it("synchronizes two MemberPage windows on the same member via shared storage without losing independent updates", async () => {
    const { store, items } = sharedWindowStore();
    const winA = await openMockWindow(store);
    const winB = await openMockWindow(store);
    openRuntimes.push(winA.rt, winB.rt);

    act(() => {
      rootA.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={winA.rt} />,
      );
      rootB.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={winB.rt} />,
      );
    });
    await flush();

    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");
    expect(radioIn(hostB, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");

    // Window A sets reply_customers to Never: Window B updates immediately via StorageEvent.
    act(() => radioIn(hostA, "reply_customers", "never")!.click());
    await flush();

    expect(items.has(PRACTICE_POWERS_KEY)).toBe(true);
    expect(radioIn(hostA, "reply_customers", "never")?.getAttribute("aria-checked")).toBe("true");
    expect(radioIn(hostB, "reply_customers", "never")?.getAttribute("aria-checked")).toBe("true");
    expect(hostB.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam never replies to customers.",
    );
    expect(hostB.querySelector('[data-testid="member-powers-loading"]')).toBeNull();

    // Window B sets a DIFFERENT power (place_orders) to Never: Window A converges to BOTH powers Never.
    act(() => radioIn(hostB, "place_orders", "never")!.click());
    await flush();

    for (const host of [hostA, hostB]) {
      expect(radioIn(host, "reply_customers", "never")?.getAttribute("aria-checked")).toBe("true");
      expect(radioIn(host, "place_orders", "never")?.getAttribute("aria-checked")).toBe("true");
      expect(radioIn(host, "change_orders", "ask")?.getAttribute("aria-checked")).toBe("true");
    }

    // Window B brings reply_customers back to Asks first: Window A reflects Asks first while keeping place_orders Never.
    act(() => radioIn(hostB, "reply_customers", "ask")!.click());
    await flush();

    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");
    expect(radioIn(hostA, "place_orders", "never")?.getAttribute("aria-checked")).toBe("true");
    expect(hostA.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam asks you first before replying to customers.",
    );
  });

  it("suppresses mid-flight storage/focus refreshes in Window A while its own write is pending and drops late stale refreshes", async () => {
    const waitingA: { op: string; ok: (v: unknown) => void; no: (e: unknown) => void }[] = [];
    const callsA: string[] = [];
    const clientA = asPowersClient(
      (op) =>
        new Promise((ok, no) => {
          callsA.push(op);
          waitingA.push({ op, ok, no });
        }),
    );
    const nextA = (op: string) => {
      const idx = waitingA.findIndex((w) => w.op === op);
      if (idx < 0) throw new Error(`missing ${op}`);
      return waitingA.splice(idx, 1)[0];
    };

    act(() => {
      rootA.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={clientA} />,
      );
    });
    nextA("team.powers").ok({ member: "nam", never: [] });
    await flush();

    // Start a slow background refresh from a storage event BEFORE Window A clicks Never.
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: PRACTICE_POWERS_KEY })));
    const staleRefresh = nextA("team.powers");

    // Window A clicks Never on reply_customers while that earlier refresh is still pending.
    act(() => radioIn(hostA, "reply_customers", "never")!.click());
    const writeA = nextA("team.setPower");
    expect(radioIn(hostA, "reply_customers", "never")?.getAttribute("aria-disabled")).toBe("true");

    // While Window A's write is still in flight, Window B fires storage + focus events: Window A MUST NOT issue a refresh.
    const readsBeforeEvents = callsA.filter((op) => op === "team.powers").length;
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: PRACTICE_POWERS_KEY }));
      window.dispatchEvent(new Event("focus"));
    });
    expect(callsA.filter((op) => op === "team.powers")).toHaveLength(readsBeforeEvents);

    // Window A's write lands with both Window A's and Window B's powers; then the earlier stale refresh resolves with empty never.
    writeA.ok({ member: "nam", never: ["reply_customers", "place_orders"] });
    await flush();
    staleRefresh.ok({ member: "nam", never: [] });
    await flush();

    // Stale refresh was dropped; Window A keeps the confirmed Never state for both powers.
    expect(radioIn(hostA, "reply_customers", "never")?.getAttribute("aria-checked")).toBe("true");
    expect(radioIn(hostA, "place_orders", "never")?.getAttribute("aria-checked")).toBe("true");
  });

  it("keeps MemberPage (Window A) and Settings MemberPowers (Window B) bidirectionally synchronized", async () => {
    const { store } = sharedWindowStore();
    const winA = await openMockWindow(store);
    const winB = await openMockWindow(store);
    openRuntimes.push(winA.rt, winB.rt);

    act(() => {
      rootA.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={winA.rt} />,
      );
      rootB.render(<MemberPowers member="nam" name="Nam" client={winB.rt} />);
    });
    await flush();

    const settingsSelect = () => hostB.querySelector<HTMLSelectElement>('[data-testid="power-reply_customers-answer"]')!;
    expect(settingsSelect().value).toBe("ask");
    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");

    // Window B (Settings) changes reply_customers to Never -> Window A (MemberPage) updates immediately.
    act(() => {
      settingsSelect().value = "never";
      settingsSelect().dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();

    expect(settingsSelect().value).toBe("never");
    expect(radioIn(hostA, "reply_customers", "never")?.getAttribute("aria-checked")).toBe("true");
    expect(hostA.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam never replies to customers.",
    );

    // Window A (MemberPage) switches back to Asks first -> Window B (Settings) reflects "ask".
    act(() => radioIn(hostA, "reply_customers", "ask")!.click());
    await flush();

    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");
    expect(settingsSelect().value).toBe("ask");
  });

  it("handles connected two-window shop switches (shop_moved) and mid-session owner->helper demotion (not_owner) through real teamPowerHandlers", async () => {
    // Shared simulated server state observed by Window A's real teamPowerHandlers.
    let viewed: { shop: string; role: ShopRole } = { shop: OWN_SHOP, role: "owner" };
    let serverOwner = true;
    const serverWrites: { shop: string | null; path: string; body: unknown }[] = [];

    const makeConnectedClient = () => {
      const link: OwnerLink = {
        live: vi.fn(),
        viewed: vi.fn(async () => viewed),
        roleAt: vi.fn(() => viewed.role),
        inShops: vi.fn(() => true),
        read: vi.fn(async (): Promise<ShopAnswer> => {
          if (!serverOwner) {
            return { kind: "refused", status: 403, code: "owner_only", json: { error: "owner_only" } };
          }
          return { kind: "ok", status: 200, json: { member: "nam", never: [] } };
        }),
        write: vi.fn(async (shop, path, body): Promise<ShopAnswer> => {
          serverWrites.push({ shop, path, body });
          if (!serverOwner) {
            return { kind: "refused", status: 403, code: "owner_only", json: { error: "owner_only" } };
          }
          return { kind: "ok", status: 200, json: { member: "nam", never: ["reply_customers"] } };
        }),
        put: vi.fn(),
        writeOnce: vi.fn(),
        writeVia: vi.fn(),
        departed: vi.fn(() => new OpError("left_shop", "Left")),
      };
      const handlers = teamPowerHandlers(link);
      return asPowersClient((op, params) => {
        if (op === "team.powers") return handlers["team.powers"](params as { member: string; shop?: string });
        if (op === "team.setPower") {
          return handlers["team.setPower"](params as { member: string; power: string; answer: "ask" | "never"; shop?: string });
        }
        throw new Error(`unexpected ${op}`);
      });
    };

    const clientA = makeConnectedClient();
    act(() => {
      rootA.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={clientA} />,
      );
    });
    await flush();
    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");

    // Window B switches the active viewed shop to "shop-other" before Window A clicks Never:
    // teamPowerHandlers refuses shop_moved with ZERO server writes and MemberPage re-reads fail-closed.
    viewed = { shop: "shop-other", role: "owner" };
    act(() => radioIn(hostA, "reply_customers", "never")!.click());
    await flush();
    expect(serverWrites).toHaveLength(0);
    expect(hostA.querySelector('[data-testid="member-powers-failed"]')).not.toBeNull();

    // Move back to OWN_SHOP and retry: powers recover cleanly without re-sending the refused change.
    viewed = { shop: OWN_SHOP, role: "owner" };
    act(() => hostA.querySelector<HTMLButtonElement>('[data-testid="member-powers-retry"]')!.click());
    await flush();
    expect(serverWrites).toHaveLength(0);
    expect(hostA.querySelector('[data-testid="member-powers"]')).not.toBeNull();

    // Server revokes owner privileges; Window A gets a focus refresh and fails closed immediately.
    serverOwner = false;
    act(() => void window.dispatchEvent(new Event("focus")));
    await flush();

    expect(hostA.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(hostA.querySelector('[data-testid="member-tab-powers"]')).toBeNull();
  });

  it("drops editable switches fail-closed in Window A when Window B deletes a custom working member", async () => {
    let customExists = true;
    const link: OwnerLink = {
      live: vi.fn(),
      viewed: vi.fn(async () => ({ shop: OWN_SHOP, role: "owner" as const })),
      roleAt: vi.fn(() => "owner" as const),
      inShops: vi.fn(() => true),
      read: vi.fn(async (): Promise<ShopAnswer> => {
        if (!customExists) {
          return { kind: "refused", status: 404, code: "not_found", json: { error: "not_found" } };
        }
        return { kind: "ok", status: 200, json: { member: customMali.id, never: [] } };
      }),
      write: vi.fn(async (): Promise<ShopAnswer> => {
        if (!customExists) {
          return { kind: "refused", status: 404, code: "unknown_member", json: { error: "unknown_member" } };
        }
        return { kind: "ok", status: 200, json: { member: customMali.id, never: ["reply_customers"] } };
      }),
      put: vi.fn(),
      writeOnce: vi.fn(),
      writeVia: vi.fn(),
      departed: vi.fn(() => new OpError("left_shop", "Left")),
    };
    const handlers = teamPowerHandlers(link);
    const clientA = asPowersClient((op, params) =>
      op === "team.powers"
        ? handlers["team.powers"](params as { member: string; shop?: string })
        : handlers["team.setPower"](params as { member: string; power: string; answer: "ask" | "never"; shop?: string }),
    );

    act(() => {
      rootA.render(
        <MemberPage
          shop={OWN_SHOP}
          switching={false}
          row={{ name: customMali.id, displayName: customMali.name, role: customMali.role, status: "idle" }}
          customMember={customMali}
          powersClient={clientA}
          onBack={() => {}}
          onMessage={() => {}}
        />,
      );
    });
    await flush();
    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");

    // Window B deletes ch-mali-two on the server before Window A clicks Never.
    customExists = false;
    act(() => radioIn(hostA, "reply_customers", "never")!.click());
    await flush();

    // Racing write is refused with an inline error and never flips to Never.
    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");
    expect(hostA.querySelector('[data-testid="member-power-reply_customers-error"]')?.textContent).toBeTruthy();

    // Window A refreshes on focus/storage: not_found drops all editable controls to read-only static sentences.
    act(() => void window.dispatchEvent(new Event("focus")));
    await flush();
    expect(hostA.querySelectorAll('[role="radiogroup"], [role="radio"]')).toHaveLength(0);
    expect(hostA.querySelector('[data-testid="member-power-reply_customers-sentence"]')).not.toBeNull();
  });

  it("blocks a new approval ask in Window B immediately after Window A switches the power to Never on MemberPage", async () => {
    vi.useFakeTimers();
    const { store } = sharedWindowStore();
    const winA = await openMockWindow(store);
    const winB = await openMockWindow(store);
    openRuntimes.push(winA.rt, winB.rt);

    act(() => {
      rootA.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={winA.rt} />,
      );
    });
    await flush();

    // Window A clicks Never for Nam's reply_customers through MemberPage UI.
    act(() => radioIn(hostA, "reply_customers", "never")!.click());
    await flush();
    expect(radioIn(hostA, "reply_customers", "never")?.getAttribute("aria-checked")).toBe("true");

    // Window B asks Nam for an approval immediately: reads Never directly from shared storage and opens ZERO asks.
    await winB.rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(winB.events.filter((ev) => ev.event === "approval.request")).toEqual([]);
    expect(winB.events.some((ev) => ev.event === "tool.start")).toBe(false);
    expect(winB.events.flatMap((ev) => (ev.event === "message" ? [ev.text] : []))).toEqual([
      expect.stringContaining('"Reply to customers" is set to Never for me'),
    ]);
    expect(winB.events.filter((ev) => ev.event === "turn.end")).toEqual([expect.objectContaining({ outcome: "done" })]);
  });

  it("keeps powers isolated when Window A views Nam and Window B changes Pim at the same time", async () => {
    const { store } = sharedWindowStore();
    const winA = await openMockWindow(store);
    const winB = await openMockWindow(store);
    openRuntimes.push(winA.rt, winB.rt);

    act(() => {
      rootA.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={winA.rt} />,
      );
      rootB.render(
        <MemberPage shop={OWN_SHOP} switching={false} row={pimRow} onBack={() => {}} onMessage={() => {}} powersClient={winB.rt} />,
      );
    });
    await flush();

    // Window B sets Pim's publish_posts to Never; Window A (Nam) refreshes via storage and stays Asks first.
    act(() => radioIn(hostB, "publish_posts", "never")!.click());
    await flush();

    expect(radioIn(hostB, "publish_posts", "never")?.getAttribute("aria-checked")).toBe("true");
    expect(radioIn(hostA, "reply_customers", "ask")?.getAttribute("aria-checked")).toBe("true");

    // Window A sets Nam's reply_customers to Never; Pim stays Never in Window B.
    act(() => radioIn(hostA, "reply_customers", "never")!.click());
    await flush();

    expect(radioIn(hostA, "reply_customers", "never")?.getAttribute("aria-checked")).toBe("true");
    expect(radioIn(hostB, "publish_posts", "never")?.getAttribute("aria-checked")).toBe("true");
  });
});
