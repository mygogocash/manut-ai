// @vitest-environment jsdom
// Custom member pages (item 386b): working custom members show their declared job and owner-editable [Asks first, Never]
// write powers (and hide them fail-closed for helpers), while talk-only legacy characters honestly state they can talk
// in chat but cannot run jobs yet and render zero fake power switches.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CharacterProfile } from "@manut/character-agents";
import { setLang } from "../i18n";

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

const { MemberPage } = await import("./MemberPage");

const flush = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });

const workingCustom: CharacterProfile = {
  id: "ch-mali",
  name: "Mali",
  role: "Draft customer replies",
  look: { colour: "peach", accessory: "headset", head: "mali" },
  soul: {
    persona: "Warm, concise customer helper.",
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

const talkOnlyCustom: CharacterProfile = {
  ...workingCustom,
  id: "ch-chat",
  name: "Bua",
  role: "Chat persona",
  powers: { externalWrites: "never", shellCommands: "never", spendMoney: "never" },
  jobKind: undefined,
  neverPowers: undefined,
  sentence: undefined,
};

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

describe("MemberPage custom members (item 386b)", () => {
  it("shows declared job and editable [Asks first, Never] write powers for a working custom member owned by the caller", async () => {
    const onUpdateCustomPower = vi.fn(async (power: string, answer: "ask" | "never") => ({
      ok: true,
      never: answer === "never" ? [power] : [],
    }));

    act(() =>
      root.render(
        <MemberPage
          shop="shop-own"
          switching={false}
          row={{ name: workingCustom.id, displayName: workingCustom.name, role: workingCustom.role, status: "idle" }}
          customMember={workingCustom}
          onUpdateCustomPower={onUpdateCustomPower}
          onBack={() => {}}
          onMessage={() => {}}
        />,
      ),
    );
    await flush();

    expect(host.querySelector('[data-testid="member-custom-job"]')?.textContent).toContain("Draft replies to customers");
    expect(host.querySelector('[data-testid="member-talk-only-tag"]')).toBeNull();

    // Read powers have 0 controls; write power has strictly Asks first and Never.
    for (const readId of ["read_orders", "order_status"]) {
      const row = host.querySelector(`[data-testid="member-power-${readId}"]`)!;
      expect(row.getAttribute("data-access")).toBe("read");
      expect(row.querySelectorAll('button, [role="radio"], [role="radiogroup"]')).toHaveLength(0);
    }

    const group = host.querySelector('[data-testid="member-power-reply_customers-control"]')!;
    const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios.map((r) => [r.dataset.choice, r.textContent?.trim()])).toEqual([
      ["ask", "Asks first"],
      ["never", "Never"],
    ]);

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-power-reply_customers-never"]')!.click());
    await flush();

    expect(onUpdateCustomPower).toHaveBeenCalledWith("reply_customers", "never");
    expect(
      host.querySelector('[data-testid="member-power-reply_customers-never"]')?.getAttribute("aria-checked"),
    ).toBe("true");
    expect(host.querySelector('[data-testid="member-power-reply_customers-sentence"]')?.textContent).toBe(
      "Mali never replies to customers.",
    );

    // Style tab displays the original sentence that created the member.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-tab-style"]')!.click());
    expect(host.querySelector('[data-testid="member-custom-sentence"]')?.textContent).toContain(
      "Draft warm customer replies on LINE.",
    );
  });

  it("hides custom member powers completely fail-closed in a helper workspace", async () => {
    shown.current = "shop-help";
    const onUpdateCustomPower = vi.fn();
    act(() =>
      root.render(
        <MemberPage
          shop="shop-help"
          switching={false}
          row={{ name: workingCustom.id, displayName: workingCustom.name, role: workingCustom.role, status: "idle" }}
          customMember={workingCustom}
          onUpdateCustomPower={onUpdateCustomPower}
          onBack={() => {}}
          onMessage={() => {}}
        />,
      ),
    );
    await flush();

    expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();
    expect(host.querySelector('[data-testid="member-tab-powers"]')).toBeNull();
    expect(host.querySelectorAll('[role="radiogroup"], [role="radio"]')).toHaveLength(0);
    expect(onUpdateCustomPower).not.toHaveBeenCalled();
  });

  it("honestly states talk-only legacy characters can talk in chat but cannot run jobs yet", async () => {
    act(() =>
      root.render(
        <MemberPage
          shop="shop-own"
          switching={false}
          row={{ name: talkOnlyCustom.id, displayName: talkOnlyCustom.name, role: talkOnlyCustom.role, status: "idle" }}
          customMember={talkOnlyCustom}
          onBack={() => {}}
          onMessage={() => {}}
        />,
      ),
    );
    await flush();

    expect(host.querySelector('[data-testid="member-talk-only-tag"]')?.textContent).toBe("Talk only");
    expect(host.querySelector('[data-testid="member-talk-only-notice"]')?.textContent).toContain(
      "Bua can talk with you in chat, not run jobs yet.",
    );
    expect(host.querySelector('[data-testid="member-talk-only-jobs"]')?.textContent).toContain(
      "does not run team jobs yet",
    );
    expect(host.querySelectorAll('[role="radiogroup"], [role="radio"]')).toHaveLength(0);
  });

  it("syncs custom working member powers via team.powers / team.setPower when a runtime client is connected and mirrors locally", async () => {
    const calls: { op: string; params: Record<string, unknown> }[] = [];
    const client = {
      request: vi.fn(async (op: string, params: Record<string, unknown>) => {
        calls.push({ op, params });
        if (op === "team.powers") return { member: workingCustom.id, never: [] };
        if (op === "team.setPower") return { member: workingCustom.id, never: ["reply_customers"] };
        throw new Error(`unexpected ${op}`);
      }),
    };
    const onUpdateCustomPower = vi.fn(async () => ({ ok: true, never: ["reply_customers"] }));

    act(() =>
      root.render(
        <MemberPage
          shop="shop-own"
          switching={false}
          row={{ name: workingCustom.id, displayName: workingCustom.name, role: workingCustom.role, status: "idle" }}
          customMember={workingCustom}
          powersClient={client as never}
          onUpdateCustomPower={onUpdateCustomPower}
          onBack={() => {}}
          onMessage={() => {}}
        />,
      ),
    );
    await flush();

    expect(calls).toEqual([{ op: "team.powers", params: { member: workingCustom.id, shop: "shop-own" } }]);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-power-reply_customers-never"]')!.click());
    await flush();

    expect(calls).toContainEqual({
      op: "team.setPower",
      params: { member: workingCustom.id, power: "reply_customers", answer: "never", shop: "shop-own" },
    });
    expect(onUpdateCustomPower).toHaveBeenCalledWith("reply_customers", "never");
    expect(
      host.querySelector('[data-testid="member-power-reply_customers-never"]')?.getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("fails closed to read-only static when connected team.powers returns not_found instead of falling back to fake local toggles", async () => {
    const client = {
      request: vi.fn(async (op: string) => {
        if (op === "team.powers") {
          throw Object.assign(new Error("unknown_member"), { code: "not_found" });
        }
        throw new Error(`unexpected ${op}`);
      }),
    };
    const onUpdateCustomPower = vi.fn(async () => ({ ok: true, never: ["reply_customers"] }));

    act(() =>
      root.render(
        <MemberPage
          shop="shop-own"
          switching={false}
          row={{ name: workingCustom.id, displayName: workingCustom.name, role: workingCustom.role, status: "idle" }}
          customMember={workingCustom}
          powersClient={client as never}
          onUpdateCustomPower={onUpdateCustomPower}
          onBack={() => {}}
          onMessage={() => {}}
        />,
      ),
    );
    await flush();

    expect(client.request).toHaveBeenCalledWith("team.powers", { member: workingCustom.id, shop: "shop-own" });
    expect(host.querySelectorAll('[role="radiogroup"], [role="radio"]')).toHaveLength(0);
    expect(host.querySelector('[data-testid="member-power-reply_customers"]')).not.toBeNull();
    expect(onUpdateCustomPower).not.toHaveBeenCalled();
  });

  it("preserves live announcements, inline errors, and in-flight lock across parent re-renders with new closures and catches rejections", async () => {
    let resolveSave!: (v: { ok: boolean; never?: readonly string[]; error?: string }) => void;
    const firstUpdater = vi.fn(
      () => new Promise<{ ok: boolean; never?: readonly string[]; error?: string }>((r) => { resolveSave = r; }),
    );
    act(() =>
      root.render(
        <MemberPage
          shop="shop-own"
          switching={false}
          row={{ name: workingCustom.id, displayName: workingCustom.name, role: workingCustom.role, status: "idle" }}
          customMember={workingCustom}
          onUpdateCustomPower={firstUpdater}
          onBack={() => {}}
          onMessage={() => {}}
          nowMs={1000}
        />,
      ),
    );
    await flush();

    // Click Never (in-flight), then simulate a 5s TeamPage tick recreating onUpdateCustomPower & customMember references.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-power-reply_customers-never"]')!.click());
    const secondUpdater = vi.fn(async () => ({ ok: true, never: [] }));
    act(() =>
      root.render(
        <MemberPage
          shop="shop-own"
          switching={false}
          row={{ name: workingCustom.id, displayName: workingCustom.name, role: workingCustom.role, status: "idle" }}
          customMember={{ ...workingCustom }}
          onUpdateCustomPower={secondUpdater}
          onBack={() => {}}
          onMessage={() => {}}
          nowMs={6000}
        />,
      ),
    );
    // Double-submit lock is STILL active across the parent re-render.
    expect(
      host.querySelector('[data-testid="member-power-reply_customers-never"]')?.getAttribute("aria-disabled"),
    ).toBe("true");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-power-reply_customers-never"]')!.click());
    expect(firstUpdater).toHaveBeenCalledTimes(1);
    expect(secondUpdater).toHaveBeenCalledTimes(0);

    resolveSave({ ok: true, never: ["reply_customers"] });
    await flush();

    // Live-region announcement survives another parent re-render with fresh props.
    act(() =>
      root.render(
        <MemberPage
          shop="shop-own"
          switching={false}
          row={{ name: workingCustom.id, displayName: workingCustom.name, role: workingCustom.role, status: "idle" }}
          customMember={{ ...workingCustom, neverPowers: ["reply_customers"] }}
          onUpdateCustomPower={vi.fn(async () => { throw new Error("ipc failed"); })}
          onBack={() => {}}
          onMessage={() => {}}
          nowMs={11000}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="member-powers-status"]')?.textContent).toContain("never");

    // Rejected promise from onUpdateCustomPower surfaces an inline error without unhandled rejection.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-power-reply_customers-ask"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="member-power-reply_customers-error"]')?.textContent).toBeTruthy();
  });

  it("preserves jobKind, sentence, neverPowers, and look.head when editing a custom working member in CharacterStudio", async () => {
    const { CharacterStudioCard } = await import("./CharacterStudio");
    const saved: CharacterProfile[] = [];
    act(() =>
      root.render(
        <CharacterStudioCard
          shopId="shop-own"
          initial={{ ...workingCustom, neverPowers: ["reply_customers"], powers: { externalWrites: "never", shellCommands: "never", spendMoney: "never" } }}
          editable={true}
          onClose={() => {}}
          onSaved={(c) => saved.push(c)}
        />,
      ),
    );
    await flush();

    const saveBtn = host.querySelector<HTMLButtonElement>('[data-testid="char-save"]')!;
    act(() => saveBtn.click());
    await flush();

    expect(saved).toHaveLength(1);
    expect(saved[0].jobKind).toBe("reply");
    expect(saved[0].sentence).toBe("Draft warm customer replies on LINE.");
    expect(saved[0].neverPowers).toEqual(["reply_customers"]);
    expect(saved[0].look.head).toBe("mali");
  });
});
