// @vitest-environment jsdom
// Live AddMemberCard validation during uncertain retries (item 327b): when a background refresh removes the picked role from
// offer.roles after AddUnsure, the dialog still validates the typed name against every OTHER member on the team while allowing the
// member's own name, and Back from Connect returns to Name without dropping the retry's idempotency id.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { TeamState } from "../runtime/mission";
import { AddSuperseded, AddUnsure } from "../state/teamAdd";
import type { AddMemberOffer } from "./addMemberRules";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => {
  const st = {
    conn: "open" as "open" | "offline",
    shops: { current: "pilot:a" as string | null, switching: null as string | null },
    bots: [{ name: "buddy", display_name: "Manut" }],
  };
  const listeners = new Set<() => void>();
  return {
    st,
    listeners,
    teamAdd: vi.fn<(template: string, addId?: string) => Promise<TeamState>>(),
    teamRename: vi.fn<(template: string, name: string) => Promise<unknown>>(),
    openPage: vi.fn(),
  };
});

vi.mock("../state/store", () => ({
  useStore: () => {
    const snap = useSyncExternalStore(
      (l) => (fixture.listeners.add(l), () => fixture.listeners.delete(l)),
      () => JSON.stringify(fixture.st),
    );
    return { ...JSON.parse(snap), teamAdd: fixture.teamAdd, teamRename: fixture.teamRename, openPage: fixture.openPage };
  },
  getStore: () => ({ getState: () => fixture.st }),
}));
vi.mock("../ui", async (original) => ({ ...(await original<typeof import("../ui")>()), Avatar: () => null }));

const { AddMemberCard } = await import("./AddMember");

const emit = () => {
  for (const l of fixture.listeners) l();
};

const baseOffer = (over: Partial<AddMemberOffer> = {}): AddMemberOffer => ({
  roles: [
    { name: "nam", displayName: "Nam", role: "Drafts replies to customers" },
    { name: "pim", displayName: "Pim", role: "Drafts posts and captions" },
  ],
  why: null,
  failed: false,
  names: ["Manut"],
  renames: true,
  ...over,
});

describe("AddMemberCard uncertain retry name validation (item 327b)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    fixture.st.conn = "open";
    fixture.st.bots = [{ name: "buddy", display_name: "Manut" }];
    fixture.teamAdd.mockReset();
    fixture.teamRename.mockReset();
    fixture.openPage.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("blocks another member's name during a gone uncertain retry, allows fixing it on Name, and reuses the same addId", async () => {
    const addedTeam: TeamState = { paused: false, since: null, members: ["nam", "pim"], routines: 0, running: [], holds: "team", templates: [] };
    fixture.teamAdd.mockRejectedValueOnce(new AddUnsure({ message: "No reply from the API." })).mockResolvedValueOnce(addedTeam);
    fixture.teamRename.mockResolvedValue({});
    const onAdded = vi.fn();

    // Start on Nam's name step, type custom name "Mali", advance to Connect, and trigger AddUnsure.
    await act(async () => root.render(<AddMemberCard offer={baseOffer()} first="nam" onClose={() => undefined} onAdded={onAdded} />));
    const input = host.querySelector<HTMLInputElement>('[data-testid="addm-name"]');
    expect(input).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "Mali");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-add"]')!.click());
    expect(host.querySelector('[data-testid="addm-later"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-later"]')!.click());
    expect(fixture.teamAdd).toHaveBeenCalledTimes(1);
    const firstAddId = fixture.teamAdd.mock.calls[0]?.[1];
    expect(typeof firstAddId).toBe("string");

    // Background refresh: Nam is now on the team as "Nam" (gone from offer.roles) AND another member took "Mali".
    const refreshedOffer = baseOffer({ roles: [], names: ["Manut", "Nam", "Mali"] });
    await act(async () => {
      fixture.st.bots = [
        { name: "buddy", display_name: "Manut" },
        { name: "nam", display_name: "Nam" },
        { name: "pim", display_name: "Mali" },
      ];
      emit();
      root.render(<AddMemberCard offer={refreshedOffer} first="nam" onClose={() => undefined} onAdded={onAdded} />);
    });

    // Must block Connect/Later with addm-name-problem because "Mali" belongs to another member (Pim).
    expect(host.querySelector('[data-testid="addm-name-problem"]')?.textContent).toContain("You already have a Mali.");
    expect(host.querySelector('[data-testid="addm-later"]')?.getAttribute("aria-disabled")).toBe("true");

    // Stepping Back goes to Name (preserving unsureRole), letting the owner pick Nam's own name or a free custom name.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-back"]')!.click());
    const nameAgain = host.querySelector<HTMLInputElement>('[data-testid="addm-name"]');
    expect(nameAgain).not.toBeNull();
    // Changing to Nam's own name ("Nam") passes validation because only Nam's own entry is excluded.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(nameAgain, "Nok");
      nameAgain!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="addm-add"]')?.getAttribute("aria-disabled")).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-add"]')!.click());
    expect(host.querySelector('[data-testid="addm-later"]')?.getAttribute("aria-disabled")).toBeNull();

    // Confirming retries with the EXACT same addId and renames to the non-colliding name "Nok".
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-later"]')!.click());
    expect(fixture.teamAdd).toHaveBeenCalledTimes(2);
    expect(fixture.teamAdd.mock.calls[1]).toEqual(["nam", firstAddId]);
    expect(fixture.teamRename).toHaveBeenCalledWith("nam", "Nok");
    expect(onAdded).toHaveBeenCalledWith("nam", "Nok", true);
  });

  it("handles AddSuperseded as terminal for that addId and mints a fresh addId only after explicitly starting a new attempt", async () => {
    const addedTeam: TeamState = { paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "team", templates: ["pim"] };
    fixture.teamAdd.mockRejectedValueOnce(new AddSuperseded("Already decided")).mockResolvedValueOnce(addedTeam);
    fixture.teamRename.mockResolvedValue({});
    const onAdded = vi.fn();

    await act(async () => root.render(<AddMemberCard offer={baseOffer()} first="nam" onClose={() => undefined} onAdded={onAdded} />));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-add"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-later"]')!.click());

    expect(fixture.teamAdd).toHaveBeenCalledTimes(1);
    const rejectedAddId = fixture.teamAdd.mock.calls[0]?.[1];
    expect(typeof rejectedAddId).toBe("string");
    expect(host.querySelector('[data-testid="addm-error"]')?.textContent).toBe("Nam was added and then removed. Start again to add this member.");
    expect(host.querySelector('[data-testid="addm-later"]')?.getAttribute("aria-disabled")).toBe("true");
    expect(host.querySelector('[data-testid="addm-connect"]')?.getAttribute("aria-disabled")).toBe("true");
    expect(host.textContent).not.toContain("Try again");

    // Clicking disabled Later while superseded must not retry with the rejected addId.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-later"]')!.click());
    expect(fixture.teamAdd).toHaveBeenCalledTimes(1);

    // Explicitly stepping Back returns to Role, clears superseded state, and picking the role starts a fresh attempt with a new addId.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-back"]')!.click());
    expect(host.querySelector('[data-testid="addm-error"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-role-nam"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-add"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="addm-later"]')!.click());
    expect(fixture.teamAdd).toHaveBeenCalledTimes(2);
    const nextAddId = fixture.teamAdd.mock.calls[1]?.[1];
    expect(typeof nextAddId).toBe("string");
    expect(nextAddId).not.toBe(rejectedAddId);
    expect(onAdded).toHaveBeenCalledWith("nam", "Nam", true);
  });
});
