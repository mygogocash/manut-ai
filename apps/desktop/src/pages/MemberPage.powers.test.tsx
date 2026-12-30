// @vitest-environment jsdom
// Interactive member-page powers (item 386a): plain sentences, write powers offering ONLY Asks first and Never,
// read powers with zero controls, keyboard radiogroup support + ARIA links, keyed synchronous render gating,
// same-tick double-submit locking, workspace/member race guards, refusal and lost-reply recovery, mid-session
// not_owner demotion, malformed payload rejection, focus/storage refresh, and fail-closed helper hiding.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_NEVER_POWERS } from "@manut/member-grants";
import { setLang } from "../i18n";
import type { MemberPowers as Powers } from "../runtime/mission";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const missionJobs = vi.fn();
const shown = {
  current: "shop-own" as string | null,
  switching: null as string | null,
  list: [
    { id: "shop-own", name: "Studio", owner: "Fon", role: "owner" as "owner" | "helper" },
    { id: "shop-help", name: "Branch", owner: "Fon", role: "helper" as "owner" | "helper" },
  ],
};

vi.mock("../state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/store")>()),
  getStore: () => ({
    actions: { missionJobs, openJob: vi.fn() },
    getState: () => ({ shops: shown }),
  }),
}));

vi.mock("../ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ui")>()),
  Avatar: () => null,
}));

const { MemberPage } = await import("./MemberPage");

const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

type Call = { op: string; params: Record<string, unknown> };
function fakeClient() {
  const calls: Call[] = [];
  const waiting: { op: string; params: Record<string, unknown>; ok: (v: unknown) => void; no: (e: unknown) => void }[] = [];
  const client = {
    request: (op: string, params: Record<string, unknown> = {}) =>
      new Promise((ok, no) => {
        calls.push({ op, params });
        waiting.push({ op, params, ok, no });
      }),
  };
  const next = (op: string) => {
    const i = waiting.findIndex((w) => w.op === op);
    if (i < 0) throw new Error(`nothing waits for ${op}`);
    return waiting.splice(i, 1)[0];
  };
  return { client: client as never, calls, next, waiting };
}

const powers = (member: string, never: string[] = []): Powers => ({ member, never });
const namRow = { name: "nam", displayName: "Nam", role: "Customer replies", status: "idle" as const };
const pimRow = { name: "pim", displayName: "Pim", role: "Social posts", status: "idle" as const };
const kitRow = { name: "kit", displayName: "Kit", role: "Code & commands", status: "idle" as const };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLang("en");
  shown.current = "shop-own";
  shown.switching = null;
  shown.list = [
    { id: "shop-own", name: "Studio", owner: "Fon", role: "owner" },
    { id: "shop-help", name: "Branch", owner: "Fon", role: "helper" },
  ];
  missionJobs.mockReset();
  missionJobs.mockResolvedValue({ jobs: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLang("en");
});

const radio = (power: string, choice: "ask" | "never") =>
  host.querySelector<HTMLButtonElement>(`[data-testid="member-power-${power}-${choice}"]`);

describe("MemberPage powers (item 386a)", () => {
  it("renders plain sentences, zero controls on reads, and strictly [Asks first, Never] radiogroups with aria-describedby on writes", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    expect(f.calls).toEqual([{ op: "team.powers", params: { member: "nam", shop: "shop-own" } }]);
    f.next("team.powers").ok(powers("nam"));
    await flush();

    // Read powers have plain sentences and NO interactive controls anywhere inside the row.
    for (const id of ["read_orders", "order_status"]) {
      const row = host.querySelector(`[data-testid="member-power-${id}"]`)!;
      expect(row.getAttribute("data-access")).toBe("read");
      expect(row.querySelectorAll("button, select, input, [role=radio], [role=radiogroup], [role=switch]")).toHaveLength(0);
    }
    expect(host.querySelector('[data-testid="member-power-read_orders-sentence"]')?.textContent).toBe("Nam can read orders.");
    expect(host.querySelector('[data-testid="member-power-order_status-sentence"]')?.textContent).toBe("Nam can check order status.");

    // Write powers have plain sentences and EXACTLY two radio choices: Asks first and Never (never Allowed/Auto).
    for (const id of ["reply_customers", "place_orders", "change_orders"]) {
      const group = host.querySelector(`[data-testid="member-power-${id}-control"]`)!;
      const sentence = host.querySelector(`[data-testid="member-power-${id}-sentence"]`)!;
      expect(group.getAttribute("role")).toBe("radiogroup");
      expect(sentence.id).toBeTruthy();
      expect(group.getAttribute("aria-describedby")).toBe(sentence.id);
      expect(group.getAttribute("aria-invalid")).toBeNull();
      const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
      expect(radios.map((r) => [r.dataset.choice, r.textContent?.trim()])).toEqual([
        ["ask", "Asks first"],
        ["never", "Never"],
      ]);
      expect(group.textContent).not.toContain("Allowed");
      expect(group.textContent).not.toContain("Can do directly");
      expect(group.textContent).not.toContain("Auto");
    }
    expect(host.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam asks you first before replying to customers.",
    );
    expect(host.querySelectorAll("select, input[type=checkbox], [role=switch]")).toHaveLength(0);
  });

  it("blocks same-tick double-submit and switches a write power to Never and back via click and keyboard", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("nam"));
    await flush();

    // Clicking the already-checked option sends nothing.
    act(() => radio("reply_customers", "ask")!.click());
    expect(f.calls.filter((c) => c.op === "team.setPower")).toHaveLength(0);

    // Two clicks in the same tick before React commits state send only ONE team.setPower request.
    act(() => {
      radio("reply_customers", "never")!.click();
      radio("place_orders", "never")!.click();
    });
    expect(f.calls.filter((c) => c.op === "team.setPower")).toEqual([
      { op: "team.setPower", params: { member: "nam", power: "reply_customers", answer: "never", shop: "shop-own" } },
    ]);
    expect(radio("reply_customers", "never")!.getAttribute("aria-disabled")).toBe("true");

    f.next("team.setPower").ok(powers("nam", ["reply_customers"]));
    await flush();

    expect(radio("reply_customers", "never")!.getAttribute("aria-checked")).toBe("true");
    expect(radio("reply_customers", "ask")!.getAttribute("aria-checked")).toBe("false");
    expect(host.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam never replies to customers.",
    );
    expect(host.querySelector('[data-testid="member-powers-status"]')?.textContent).toBe(
      "Nam will never do Reply to customers.",
    );

    // ArrowLeft requests Asks first without prematurely moving focus before confirmation; focus moves once confirmed.
    const group = host.querySelector<HTMLElement>('[data-testid="member-power-reply_customers-control"]')!;
    radio("reply_customers", "never")!.focus();
    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(document.activeElement).toBe(radio("reply_customers", "never"));
    f.next("team.setPower").ok(powers("nam", []));
    await flush();

    expect(document.activeElement).toBe(radio("reply_customers", "ask"));
    expect(radio("reply_customers", "ask")!.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam asks you first before replying to customers.",
    );
  });

  it("keeps focus on the checked radio and sets aria-invalid + aria-describedby on a refused keyboard change", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("nam"));
    await flush();

    const group = host.querySelector<HTMLElement>('[data-testid="member-power-reply_customers-control"]')!;
    const askBtn = radio("reply_customers", "ask")!;
    askBtn.focus();
    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    f.next("team.setPower").no({ code: "not_offered", message: "That answer can't be chosen for this." });
    await flush();

    // Focus stays cleanly on the checked radio (tabIndex=0), never stranded on unchecked tabIndex=-1.
    expect(askBtn.getAttribute("aria-checked")).toBe("true");
    expect(askBtn.tabIndex).toBe(0);
    expect(document.activeElement).toBe(askBtn);

    const sentence = host.querySelector('[data-testid="member-power-reply_customers-sentence"]')!;
    const errEl = host.querySelector('[data-testid="member-power-reply_customers-error"]')!;
    expect(errEl.textContent).toBe("That answer can't be chosen for this.");
    expect(group.getAttribute("aria-invalid")).toBe("true");
    expect(group.getAttribute("aria-describedby")).toBe(`${sentence.id} ${errEl.id}`);
    expect(host.querySelector('[data-testid="member-powers-status"]')?.textContent).toBe("That answer can't be chosen for this.");
  });

  it("fails closed immediately on mid-session not_owner refusal and on not_owner focus/storage refresh", async () => {
    // 1) not_owner during team.setPower immediately hides powers controls
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("nam"));
    await flush();
    act(() => radio("reply_customers", "never")!.click());
    f.next("team.setPower").no({ code: "not_owner", message: "Only the owner chooses what a member may do." });
    await flush();
    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-tab-powers"]')).toBeNull();

    // 2) not_owner during window focus refresh immediately hides powers controls
    const g = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={pimRow} onBack={() => {}} onMessage={() => {}} powersClient={g.client} />,
      ),
    );
    g.next("team.powers").ok(powers("pim"));
    await flush();
    expect(host.querySelector('[data-testid="member-powers"]')).not.toBeNull();
    act(() => void window.dispatchEvent(new Event("focus")));
    g.next("team.powers").no({ code: "not_owner", message: "Only the owner chooses what a member may do." });
    await flush();
    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-tab-powers"]')).toBeNull();
  });

  it("keeps loading state during switching=true instead of flashing Asks first for Never powers", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("nam", ["reply_customers"]));
    await flush();
    expect(host.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam never replies to customers.",
    );

    // Unresolved workspace switch must show loading, NEVER static Asks first sentences.
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={true} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    expect(host.querySelector('[data-testid="member-powers-loading"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(host.textContent).not.toContain("asks you first");
  });

  it("never flashes stale controls on member switch or in-place owner -> helper transition, and scopes in-flight change lock per member", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("nam", ["reply_customers"]));
    await flush();

    // Start a write on Nam, then immediately switch to Pim before Nam's write settles.
    act(() => radio("place_orders", "never")!.click());
    const namWrite = f.next("team.setPower");

    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={pimRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    // Before Pim's read resolves, Pim must show loading (no stale controls from Nam).
    expect(host.querySelector('[data-testid="member-powers-loading"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();

    f.next("team.powers").ok(powers("pim"));
    await flush();

    // Start a write on Pim, then settle Nam's stale write first: Pim's lock must stay held until Pim's own write settles.
    act(() => radio("publish_posts", "never")!.click());
    const pimWrite = f.next("team.setPower");
    namWrite.ok(powers("nam", ["reply_customers", "place_orders"]));
    await flush();
    expect(radio("publish_posts", "never")!.getAttribute("aria-disabled")).toBe("true");
    // Focus refresh must be skipped while Pim's own write is still in flight.
    const countBeforeFocus = f.calls.filter((c) => c.op === "team.powers").length;
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(f.calls.filter((c) => c.op === "team.powers")).toHaveLength(countBeforeFocus);

    pimWrite.ok(powers("pim", ["publish_posts"]));
    await flush();
    expect(radio("publish_posts", "never")!.getAttribute("aria-checked")).toBe("true");

    // Switching from Pim to Kit never shows interactive controls on Kit.
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={kitRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    expect(host.querySelectorAll('[role="radiogroup"], [role="radio"]')).toHaveLength(0);
    expect(host.querySelector('[data-testid="member-power-run_command-sentence"]')?.textContent).toBe(
      "Kit asks you first before running commands on your computer.",
    );

    // In-place owner -> helper role transition hides powers immediately on render.
    shown.list = [
      { id: "shop-own", name: "Studio", owner: "Fon", role: "helper" },
      { id: "shop-help", name: "Branch", owner: "Fon", role: "helper" },
    ];
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-tab-powers"]')).toBeNull();
  });

  it("fails closed on malformed, oversized, or wrong-member team.powers replies", async () => {
    for (const badReply of [
      { member: "pim", never: [] },
      { member: "nam", never: "reply_customers" },
      { member: "nam", never: Array.from({ length: MAX_NEVER_POWERS + 1 }, () => "reply_customers") },
    ]) {
      const f = fakeClient();
      act(() =>
        root.render(
          <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
        ),
      );
      f.next("team.powers").ok(badReply);
      await flush();
      expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
      expect(host.querySelector('[data-testid="member-powers-failed"]')).not.toBeNull();
      act(() => root.unmount());
      root = createRoot(host);
    }
  });

  it("never presents a failed read as nothing set to Never, and retries without resending a lost change", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("nam"));
    await flush();

    radio("reply_customers", "never")!.focus();
    act(() => radio("reply_customers", "never")!.click());
    f.next("team.setPower").no({ code: "disconnected", message: "gone" });
    await flush();
    f.next("team.powers").no({ code: "disconnected", message: "gone" });
    await flush();

    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-powers-failed"]')?.textContent).toContain("Couldn't confirm whether that changed.");
    expect(document.activeElement).toBe(host.querySelector('[data-testid="member-powers-retry"]'));

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-powers-retry"]')!.click());
    f.next("team.powers").ok(powers("nam", ["reply_customers"]));
    await flush();

    expect(f.calls.filter((c) => c.op === "team.setPower")).toHaveLength(1);
    expect(radio("reply_customers", "never")!.getAttribute("aria-checked")).toBe("true");
  });

  it("falls back to static plain sentences with zero controls on unknown_op or non-template members like Kit", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={pimRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").no({ code: "unknown_op", message: "no such op" });
    await flush();

    expect(host.querySelector('[data-testid="member-power-draft_posts-sentence"]')?.textContent).toBe("Pim can draft posts.");
    expect(host.querySelector('[data-testid="member-power-publish_posts-sentence"]')?.textContent).toBe(
      "Pim asks you first before publishing posts.",
    );
    expect(host.querySelectorAll('[role="radiogroup"], [role="radio"], select, input[type=checkbox]')).toHaveLength(0);

    // Kit does not query team.powers and shows plain read-only sentence.
    const g = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={kitRow} onBack={() => {}} onMessage={() => {}} powersClient={g.client} />,
      ),
    );
    await flush();
    expect(g.calls).toEqual([]);
    expect(host.querySelector('[data-testid="member-power-run_command-sentence"]')?.textContent).toBe(
      "Kit asks you first before running commands on your computer.",
    );
    expect(host.querySelectorAll('[role="radiogroup"], [role="radio"]')).toHaveLength(0);
  });

  it("drops late answers from a previous member or previous workspace and hides powers for helpers", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    const namRead = f.next("team.powers");
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={pimRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("pim"));
    await flush();
    namRead.no({ code: "unavailable", message: "down" });
    await flush();
    expect(host.querySelector('[data-testid="member-powers-failed"]')).toBeNull();
    expect(radio("publish_posts", "ask")!.getAttribute("aria-checked")).toBe("true");

    // Switching to a helper shop hides powers completely and sends no team.powers request.
    shown.current = "shop-help";
    const g = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-help" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={g.client} />,
      ),
    );
    await flush();
    expect(g.calls).toEqual([]);
    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-tab-powers"]')).toBeNull();
  });

  it("refreshes quietly on window focus to reflect choices changed elsewhere", async () => {
    const f = fakeClient();
    act(() =>
      root.render(
        <MemberPage shop="shop-own" switching={false} row={namRow} onBack={() => {}} onMessage={() => {}} powersClient={f.client} />,
      ),
    );
    f.next("team.powers").ok(powers("nam"));
    await flush();
    expect(radio("reply_customers", "ask")!.getAttribute("aria-checked")).toBe("true");

    act(() => void window.dispatchEvent(new Event("focus")));
    f.next("team.powers").ok(powers("nam", ["reply_customers"]));
    await flush();
    expect(radio("reply_customers", "never")!.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Nam never replies to customers.",
    );
  });
});
