// OwnerShell unsupported-route UI and web needs freshness recheck tests (UX X03, #1127).
// Verifies deferred deep links (#1006, #1007, #1012) show an explicit calm notice without activating unbuilt links,
// strip URL query secrets, support keyboard recovery to Home / Needs you, and recheck freshness before web approval.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appEn as s, practiceBackend } from "@manut/mobile-ui";
import type { WebAnswer } from "../src/api";
import { decodeApprovals } from "../src/app/asks";
import { decideAskWithRecheck, recheckAskBeforeAnswer, type Ask } from "../src/app/needs";
import { OwnerShell } from "../src/app/OwnerShell";
import { approvalJson, listing, OWNED, T0 } from "./appKit";
import { stubApi } from "./helpers";

afterEach(() => {
  window.history.replaceState(null, "", "/app/");
});

describe("OwnerShell explicit unsupported-route UI (#1127)", () => {
  it("shows an explicit notice for deferred deep-link hashes without leaking secrets or activating unbuilt links", () => {
    window.history.replaceState(null, "", "/app/#approval/req-77?token=secret-abc");
    const pretend = practiceBackend();
    render(
      <OwnerShell
        s={s}
        view="today"
        signedIn
        waiting={2}
        practice={null}
        body={<p data-testid="view-body">home body</p>}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );

    const notice = screen.getByTestId("shell-unsupported-route");
    expect(notice.textContent).toMatch(/isn't supported here yet|not supported/i);
    // Secret query parameter must never appear on screen.
    expect(notice.textContent).not.toContain("secret-abc");
    // Safe navigation buttons return to existing Home or Needs you without activating a deep link.
    const needsBtn = within(notice).getByRole("button", { name: s.tabs.needs });
    fireEvent.click(needsBtn);
    expect(window.location.hash).toBe("#needs");
    expect(screen.queryByTestId("shell-unsupported-route")).toBeNull();
  });

  it("shows an explicit notice for unknown routes when signed out and offers only Home recovery", () => {
    window.history.replaceState(null, "", "/app/#task/t-99");
    const pretend = practiceBackend();
    render(
      <OwnerShell
        s={s}
        view="today"
        signedIn={false}
        waiting={0}
        practice={null}
        body={<p data-testid="view-body">sign in</p>}
        mac={{ backend: pretend, practice: pretend }}
      />,
    );

    const notice = screen.getByTestId("shell-unsupported-route");
    expect(within(notice).queryByRole("button", { name: s.tabs.needs })).toBeNull();
    const homeBtn = within(notice).getByRole("button", { name: s.shell.home });
    fireEvent.click(homeBtn);
    expect(window.location.hash).toBe("#today");
    expect(screen.queryByTestId("shell-unsupported-route")).toBeNull();
  });

  it("keeps supported shell hashes (#today, #home, #needs, #more, #pair=...) completely free of unsupported-route notices", () => {
    for (const hash of ["", "#today", "#home", "#needs", "#more", "#pair=AQID"]) {
      window.history.replaceState(null, "", `/app/${hash}`);
      const pretend = practiceBackend();
      const view = render(
        <OwnerShell
          s={s}
          view="today"
          signedIn
          waiting={0}
          practice={null}
          body={<p>ok</p>}
          mac={{ backend: pretend, practice: pretend }}
        />,
      );
      expect(screen.queryByTestId("shell-unsupported-route"), hash).toBeNull();
      view.unmount();
    }
  });
});

describe("web needs pre-answer freshness recheck (#1127)", () => {
  const ask = (over: Parameters<typeof approvalJson>[0] = {}): Ask => ({
    shop: OWNED,
    approval: decodeApprovals({ approvals: [approvalJson(over)] }, [])[0]!,
  });

  it("blocks stale revision answers before calling webDecide", async () => {
    const webDecide = vi.fn(async (): Promise<WebAnswer> => ({ status: 200, body: { result: { ok: true }, action: "confirmed" } }));
    const api = stubApi({
      webApprovals: async (_shop, state): Promise<WebAnswer> =>
        state === "open" ? listing("open", approvalJson({ id: "req-1", revision: 2, createdAt: T0 })) : listing("recent"),
      webDecide,
    });
    const stale = ask({ id: "req-1", revision: 1, createdAt: T0 });
    const checked = await recheckAskBeforeAnswer(api, stale, { online: true, workspaces: [OWNED] });
    expect(checked).toMatchObject({ ok: false, reason: "changed", outcome: { kind: "changed" } });
    expect(await decideAskWithRecheck(api, stale, "approve", { online: true, workspaces: [OWNED] })).toEqual({ kind: "changed" });
    expect(webDecide).not.toHaveBeenCalled();
  });
});
