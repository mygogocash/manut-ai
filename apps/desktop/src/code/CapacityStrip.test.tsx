// Component tests for CapacityStrip (UX X05, #1129).
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { CapacityStrip } from "./CapacityStrip";
import { buildCapacityComparison } from "./capacitySignals";

const NOW_MS = Date.UTC(2026, 11, 23, 4, 0, 0);

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactElement): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(node);
  });
  return host;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLang("en");
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
});

describe("CapacityStrip (#1129)", () => {
  it("expands on toggle, displays distinct states and sources, and links to existing Settings controls without side effects", () => {
    const report = buildCapacityComparison({
      agents: [
        { id: "claude", label: "Claude Code", path: "/usr/local/bin/claude" },
        { id: "codex", label: "Codex", path: "/usr/local/bin/codex" },
      ],
      sessions: [{ id: "s1", agent: "claude", status: "running" }],
      groups: [
        {
          cli: "claude",
          installed: true,
          active: "work",
          accounts: [{ id: "work", label: "work@example.com", email: "work@example.com", state: "active" }],
        },
        {
          cli: "codex",
          installed: true,
          active: "default",
          accounts: [{ id: "default", label: "dev@example.com", email: "dev@example.com", state: "active" }],
        },
      ],
      accountStatus: { "codex:default": { logged_in: false, email: null, plan: null, method: null } },
      nowMs: NOW_MS,
    });

    const onOpenSettings = vi.fn();
    const el = mount(<CapacityStrip report={report} onOpenSettings={onOpenSettings} />);

    // Collapsed by default with live counts summary.
    expect(el.querySelector('[data-testid="capacity-strip"]')).toBeNull();
    expect(el.querySelector('[data-testid="capacity-summary"]')?.textContent).toContain("Active 1");

    // Expand via toggle button.
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="cap-toggle"]')?.click();
    });
    expect(el.querySelector('[data-testid="capacity-strip"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="cap-boundary"]')?.textContent).toContain("never starts runs");

    const rows = [...el.querySelectorAll<HTMLLIElement>('[data-testid="cap-row"]')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute("data-state")).toBe("unknown");
    expect(rows[0]?.getAttribute("data-limit-known")).toBe("0");
    expect(rows[1]?.getAttribute("data-state")).toBe("signed_out");

    // Clicking settings link routes directly to existing controls ("accounts" for signed-out codex).
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="cap-settings-codex"]')?.click();
    });
    expect(onOpenSettings).toHaveBeenCalledWith("accounts");
  });
});
