// @vitest-environment jsdom
// Security regression tests for DetailsPanel (elsewhere/Details.slot.tsx): runtime-supplied session URLs with dangerous
// schemes or embedded credentials must render as read-only rows without `<a href>`, allowed thread URLs stay clickable,
// and refreshing a focused session link to a disallowed URL recovers keyboard focus instead of dropping it to document.body.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Away, Bot } from "../lib/protocol";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ away: [] as Away[] }));

vi.mock("../state/store", () => ({
  useStore: () => ({
    ui: { panelTab: "details", panelMax: false },
    elsewhere: { nam: fixture.away },
    routines: { nam: [] },
    chats: {},
    setPanelTab: vi.fn(),
    loadElsewhere: vi.fn(),
    loadRoutines: vi.fn(),
    openSettings: vi.fn(),
    setReplyTo: vi.fn(),
  }),
  replyChipFor: () => null,
}));
vi.mock("../ui", () => ({
  Avatar: () => null,
  CloseIcon: () => null,
  IconButton: ({ children }: { children?: unknown }) => children,
  SourceIcon: () => null,
}));
vi.mock("../pages/RecentWork", () => ({ MemberWork: () => null }));
vi.mock("./PanelTabs", () => ({
  DiffTab: () => null,
  onPanelRowDoubleClick: () => undefined,
  onPanelRowPointerDown: () => undefined,
  PanelMaxButton: () => null,
  usePanelRowSweep: () => undefined,
  ScheduleTab: () => null,
  TAB_ICON: { details: null, terminal: null, schedule: null, worktrees: null, diff: null, runs: null },
  TABS: [{ id: "details", label: "Details" }],
  TerminalTab: () => null,
  WorktreesTab: () => null,
}));
vi.mock("../runs/RunsTab", () => ({ RunsTab: () => null }));
vi.mock("./useNow", () => ({ useNow: () => 1_700_000_000 }));

const { default: DetailsPanel } = await import("./Details.slot");

const BOT: Bot = {
  name: "nam",
  display_name: "Nam",
  is_default: false,
  description: "Replies",
  model: "claude-sonnet",
  provider: "anthropic",
  status: "online",
  running: false,
};

const awayRow = (id: string, source: string, title: string, url: string): Away => ({
  id,
  source,
  label: title,
  title,
  started_at: 1_700_000_000,
  last_active: 1_700_000_000,
  message_count: 1,
  running: false,
  url,
});

describe("DetailsPanel elsewhere URL boundary", () => {
  it("renders dangerous session URLs as inert read-only divs and keeps allowed thread URLs as noreferrer links", () => {
    fixture.away = [
      awayRow("bad-js", "slack", "Injected JS", "javascript:alert(1)"),
      awayRow("bad-data", "slack", "Injected Data", "data:text/html,<script>1</script>"),
      awayRow("bad-file", "discord", "Local File", "file:///etc/passwd"),
      awayRow("bad-cred", "telegram", "Cred Spoof", "https://t.me@evil.example/chat"),
      awayRow("good-slack", "slack", "Real Slack", "https://app.slack.com/client/T1/C1"),
    ];
    const html = renderToString(<DetailsPanel bot={BOT} open={true} onClose={() => undefined} />);
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
    expect(html).not.toContain("file:///etc/passwd");
    expect(html).not.toContain("t.me@evil.example");
    // Only the single valid Slack URL renders an anchor tag with rel="noreferrer".
    expect(html.match(/<a\s/g)).toHaveLength(1);
    expect(html).toContain('href="https://app.slack.com/client/T1/C1"');
    expect(html).toContain('rel="noreferrer"');
  });

  it("recovers keyboard focus to the next enabled session link when a focused row refreshes to a disallowed URL", async () => {
    fixture.away = [
      awayRow("s-first", "slack", "First", "https://app.slack.com/client/T1/C1"),
      awayRow("s-second", "slack", "Second", "https://app.slack.com/client/T1/C2"),
    ];
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<DetailsPanel bot={BOT} open={true} onClose={() => undefined} />));
      const firstAnchor = host.querySelector<HTMLAnchorElement>('[data-session="s-first"] a[href]');
      expect(firstAnchor).not.toBeNull();
      await act(async () => firstAnchor!.focus());
      expect(document.activeElement).toBe(firstAnchor);

      // Refresh first session's URL to a disallowed scheme: anchor swaps to <div> and focus moves to the next session link.
      fixture.away = [
        awayRow("s-first", "slack", "First", "javascript:alert(1)"),
        awayRow("s-second", "slack", "Second", "https://app.slack.com/client/T1/C2"),
      ];
      await act(async () => root.render(<DetailsPanel bot={BOT} open={true} onClose={() => undefined} />));
      expect(host.querySelector('[data-session="s-first"] a')).toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-session="s-second"] a[href]'));
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
