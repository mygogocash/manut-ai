// @vitest-environment jsdom
// Focus recovery for AddFromChatBanner (item 327b): dismissing the banner or losing the connection while a button inside the banner
// holds focus moves keyboard focus to an enabled control outside the banner (or the main container) instead of dropping it to document.body.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { ChatItem } from "../state/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => {
  const st = {
    conn: "open" as "open" | "offline",
    shops: { current: "pilot:a" as string | null, switching: null as string | null, list: [{ id: "pilot:a", name: "Shop A", owner: "Fon", role: "owner" as const }] },
    bots: [{ name: "buddy", display_name: "Manut" }],
  };
  const listeners = new Set<() => void>();
  return {
    st,
    listeners,
    openAddMember: vi.fn(),
  };
});

vi.mock("../state/store", () => ({
  useStore: () => {
    const snap = useSyncExternalStore(
      (l) => (fixture.listeners.add(l), () => fixture.listeners.delete(l)),
      () => JSON.stringify(fixture.st),
    );
    return { ...JSON.parse(snap), openAddMember: fixture.openAddMember };
  },
}));
vi.mock("../runtime", async (original) => ({
  ...(await original<typeof import("../runtime")>()),
  runtimeKind: () => "http",
}));

const { AddFromChatBanner } = await import("./AddFromChatBanner");

const emit = () => {
  for (const l of fixture.listeners) l();
};

const ITEMS: ChatItem[] = [{ kind: "user", id: "u1", text: "Add a team member for LINE customer replies", ts: 1 }];

describe("AddFromChatBanner focus recovery (item 327b)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    fixture.st.conn = "open";
    fixture.openAddMember.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("moves focus to an enabled control outside the banner when a connection drop removes it while focused", async () => {
    const Shell = ({ composerDisabled }: { composerDisabled: boolean }) => (
      <main>
        <button type="button" data-testid="outside-btn">
          Outside
        </button>
        <AddFromChatBanner chatKey="buddy" items={ITEMS} />
        <textarea data-testid="composer" disabled={composerDisabled} />
      </main>
    );

    await act(async () => root.render(<Shell composerDisabled={false} />));
    const openBtn = host.querySelector<HTMLButtonElement>('[data-testid="chat-add-member-open"]');
    expect(openBtn).not.toBeNull();
    await act(async () => openBtn!.focus());
    expect(document.activeElement).toBe(openBtn);

    // Connection drops and disables the composer at the same time: banner unmounts and focus moves to an enabled button outside it.
    await act(async () => {
      fixture.st.conn = "offline";
      emit();
      root.render(<Shell composerDisabled={true} />);
    });
    expect(host.querySelector('[data-testid="chat-add-member-suggest"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="outside-btn"]'));
  });

  it("falls back to main when a connection drop removes the focused banner and no enabled control remains", async () => {
    const Shell = ({ composerDisabled }: { composerDisabled: boolean }) => (
      <main data-testid="chat-main">
        <AddFromChatBanner chatKey="buddy" items={ITEMS} />
        <textarea data-testid="composer" disabled={composerDisabled} />
      </main>
    );

    await act(async () => root.render(<Shell composerDisabled={false} />));
    const dismissBtn = host.querySelector<HTMLButtonElement>('[data-testid="chat-add-member-dismiss"]');
    expect(dismissBtn).not.toBeNull();
    await act(async () => dismissBtn!.focus());
    expect(document.activeElement).toBe(dismissBtn);

    await act(async () => {
      fixture.st.conn = "offline";
      emit();
      root.render(<Shell composerDisabled={true} />);
    });
    expect(document.activeElement).toBe(host.querySelector('[data-testid="chat-main"]'));
  });

  it("moves focus to the enabled composer on explicit dismiss and leaves outside focus untouched on connection drop", async () => {
    const Shell = () => (
      <main>
        <button type="button" data-testid="outside-btn">
          Outside
        </button>
        <AddFromChatBanner chatKey="buddy" items={ITEMS} />
        <textarea data-testid="composer" />
      </main>
    );

    await act(async () => root.render(<Shell />));
    const outsideBtn = host.querySelector<HTMLButtonElement>('[data-testid="outside-btn"]');
    await act(async () => outsideBtn!.focus());
    // Dropping connection while focus is outside the banner leaves focus on outsideBtn.
    await act(async () => {
      fixture.st.conn = "offline";
      emit();
    });
    expect(document.activeElement).toBe(outsideBtn);

    // Reopen and explicitly dismiss: focus moves to the enabled composer.
    await act(async () => {
      fixture.st.conn = "open";
      emit();
    });
    const dismissBtn = host.querySelector<HTMLButtonElement>('[data-testid="chat-add-member-dismiss"]');
    await act(async () => dismissBtn!.focus());
    await act(async () => dismissBtn!.click());
    expect(host.querySelector('[data-testid="chat-add-member-suggest"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));
  });
});
