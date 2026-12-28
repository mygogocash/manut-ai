// @vitest-environment jsdom
// Live ShopTeam connections.list refresh behavior (item 327b): when a reconnect refresh fails, stale sign-in coverage is cleared
// back to unknown (null) instead of keeping an outdated "Needs LINE" prompt on the tile. And the time beside what a member is doing, which
// moves on by itself (item 382c).
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { TeamState } from "../runtime/mission";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => {
  const st = {
    conn: "open" as "open" | "offline",
    hello: { capabilities: ["rename"] },
    shops: { current: "pilot:a" as string | null, switching: null as string | null, list: [{ id: "pilot:a", name: "Shop A", owner: "Fon", role: "owner" as const }] },
    bots: [
      { name: "buddy", display_name: "Manut", description: "Lead", status: "idle", running: false, paused: false, busy: false, jobs: 0, skills: [] },
      { name: "nam", display_name: "Nam", description: "Replies", status: "idle", running: false, paused: false, busy: false, jobs: 0, skills: [] },
    ],
    chats: {} as Record<string, unknown>,
    ui: { addMemberDraft: null, pauseAsk: null, memberOpen: null, pinned: [] as string[], roster: ["buddy", "nam"] as string[] },
  };
  const listeners = new Set<() => void>();
  const team: TeamState = { paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "team", templates: ["pim", "ton"] };
  return {
    st,
    listeners,
    team,
    connHandler: vi.fn<() => Promise<{ shop: string | null; signIns: { members: string[]; state: "working" | "broken" }[] }>>(),
  };
});

vi.mock("../state/store", async (original) => {
  const actual = await original<typeof import("../state/store")>();
  return {
    ...actual,
    useStore: () => {
      const snap = useSyncExternalStore(
        (l) => (fixture.listeners.add(l), () => fixture.listeners.delete(l)),
        () => JSON.stringify(fixture.st),
      );
      return {
        ...JSON.parse(snap),
        openPage: vi.fn(),
        reloadBots: vi.fn(async () => undefined),
        clearAddMemberDraft: vi.fn(),
        clearPauseAsk: vi.fn(),
        clearMemberOpen: vi.fn(),
        openBot: vi.fn(),
        teamPause: vi.fn(async () => fixture.team),
        teamResume: vi.fn(async () => fixture.team),
        teamPauseMember: vi.fn(async () => fixture.team),
        teamResumeMember: vi.fn(async () => fixture.team),
        teamAdd: vi.fn(async () => fixture.team),
        teamRename: vi.fn(async () => ({})),
        teamRemoval: vi.fn(),
        teamRemovalDecision: vi.fn(),
        teamRemove: vi.fn(async () => fixture.team),
      };
    },
    getStore: () => ({
      getState: () => fixture.st,
      actions: {
        teamState: vi.fn(async () => fixture.team),
        teamAdd: vi.fn(async () => fixture.team),
        clearPauseAsk: vi.fn(),
        clearMemberOpen: vi.fn(),
        onBridgeEvent: vi.fn(() => () => undefined),
      },
    }),
    can: () => true,
  };
});
vi.mock("../runtime", async (original) => ({
  ...(await original<typeof import("../runtime")>()),
  runtimeKind: () => "http",
  createRuntime: () => ({
    status: "open",
    connect: async () => undefined,
    close: () => undefined,
    onAny: () => () => undefined,
    request: (op: string) => {
      if (op === "connections.list") return fixture.connHandler();
      return Promise.resolve({});
    },
  }),
}));
vi.mock("../ui", async (original) => ({ ...(await original<typeof import("../ui")>()), Avatar: () => null }));
vi.mock("./TeamPeople", () => ({ TeamPeople: () => null }));
vi.mock("./jobList", async (original) => ({ ...(await original<typeof import("./jobList")>()), useJobList: () => ({ jobs: [], older: undefined, read: "ready", reload: () => undefined }), useJobs: () => [] }));
vi.mock("../palette/places", async (original) => ({ ...(await original<typeof import("../palette/places")>()), usePlace: () => undefined }));

const { TeamPage } = await import("./TeamPage");
const { clearToasts, toastNotes } = await import("../ui/toasts");

const emit = () => {
  for (const l of fixture.listeners) l();
};

describe("TeamPage connections.list refresh failure (item 327b)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    fixture.st.conn = "open";
    fixture.connHandler.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("clears stale Needs a sign-in coverage back to unknown when a reconnect refresh fails", async () => {
    fixture.connHandler
      .mockResolvedValueOnce({ shop: "pilot:a", signIns: [] })
      .mockRejectedValueOnce(new Error("unavailable"));

    await act(async () => root.render(<TeamPage />));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="team-needs-signin-nam"]')).not.toBeNull());
    expect(host.querySelector('[data-testid="team-needs-signin-nam"]')?.textContent).toContain("Needs a sign-in");

    // Drop offline and reconnect: the refresh fails, so stale signIns is cleared to null and Needs a sign-in disappears.
    await act(async () => {
      fixture.st.conn = "offline";
      emit();
    });
    await act(async () => {
      fixture.st.conn = "open";
      emit();
    });
    await vi.waitFor(() => expect(fixture.connHandler).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="team-needs-signin-nam"]')).toBeNull());
  });

  it("moves the time on for a member who works in a chat of their own, with nothing else at work (item 382c)", async () => {
    fixture.connHandler.mockResolvedValue({ shop: "pilot:a", signIns: [] });
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      const turn = { status: "Reading the brief", startedAt: Date.now() - 38_000 };
      fixture.st.chats = { "fold:nam:t1": { items: [], messages: [], turn } };
      await act(async () => root.render(<TeamPage />));
      expect(host.textContent).toContain("Reading the brief");
      expect(host.textContent).toContain("38s");
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(host.textContent).toContain("48s");
    } finally {
      fixture.st.chats = {};
      vi.useRealTimers();
    }
  });

  it("says why Add was refused in the polite region when a draft arrives at the member limit (CodeRabbit on #915)", async () => {
    clearToasts();
    fixture.team.memberLimit = 1;
    fixture.connHandler.mockResolvedValue({ shop: "pilot:a", signIns: [] });
    fixture.st.ui.addMemberDraft = { shop: "pilot:a", template: "pim" } as never;
    try {
      await act(async () => root.render(<TeamPage />));
      await vi.waitFor(() => expect(toastNotes().length).toBeGreaterThan(0));
      expect(toastNotes()).toHaveLength(1);
      expect(toastNotes()[0].text).toMatch(/member|limit|plan/i);
    } finally {
      fixture.st.ui.addMemberDraft = null;
      delete fixture.team.memberLimit;
      clearToasts();
    }
  });
});
