// The phone's controls hook (src/frame/usePhoneControls.ts, item 344d), on what CodeRabbit found on #766: a revalidation
// that returns the same workspaces keeps the adapters (and the approvals they hold), and a deletion's completion that began
// under an earlier signed-in session does nothing to the account signed in now.
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CloudSessionValue } from "../src/cloud/CloudAccount";
import type { CloudWorkspace } from "../src/cloud/client";
import type { CloudControlsBundle, CloudControlsInput } from "../src/controls/cloudControls";
import { rememberWorkspace, usePhoneControls, type UsePhoneControlsInput } from "../src/frame/usePhoneControls";
import { DEFAULT_MOBILE_PREFS } from "../src/prefsSchema";

const OWNER: CloudWorkspace = { id: "t_a", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const BUNDLE: CloudControlsBundle = { scheduled: null, customize: null, sites: null, data: null, readBudget: null, hasPendingDeletion: false };

function setup() {
  const inputs: CloudControlsInput[] = [];
  const account = { phase: { name: "in" }, busy: null, signOutError: null, accountDeleted: vi.fn(async () => {}), deletionCleanupFailed: vi.fn() };
  const session = { client: {}, account } as unknown as CloudSessionValue;
  const updatePrefs = vi.fn();
  const onAccountDeleted = vi.fn();
  const base = {
    factory: (input: CloudControlsInput) => (inputs.push(input), BUNDLE),
    prefs: DEFAULT_MOBILE_PREFS,
    updatePrefs,
    baseSettings: undefined,
    lookPrefs: {} as UsePhoneControlsInput["lookPrefs"],
    settingsOpen: false,
    controlsWords: undefined,
    dataLabel: undefined,
    openData: () => {},
    onEnded: () => {},
    onAccountDeleted,
    clock: () => 0,
  } satisfies Partial<UsePhoneControlsInput>;
  const props = (over: { session: CloudSessionValue | null; known: readonly CloudWorkspace[] | null }): UsePhoneControlsInput => ({
    ...base,
    session: over.session,
    knownWorkspaces: over.known,
    workspace: over.known?.[0] ?? null,
  });
  return { inputs, account, session, updatePrefs, onAccountDeleted, props };
}

describe("usePhoneControls", () => {
  it("keeps the adapters when a revalidation returns the same workspaces, and rebuilds them when a role changes", () => {
    const t = setup();
    const hook = renderHook((p: UsePhoneControlsInput) => usePhoneControls(p), { initialProps: t.props({ session: t.session, known: [OWNER] }) });
    expect(t.inputs).toHaveLength(1);
    // A fresh list with the same content, as an account check gives: new identities, nothing changed.
    hook.rerender(t.props({ session: t.session, known: [{ ...OWNER }] }));
    expect(t.inputs).toHaveLength(1);
    hook.rerender(t.props({ session: t.session, known: [{ ...OWNER, role: "helper" }] }));
    expect(t.inputs).toHaveLength(2);
  });

  it("drops a deletion's completion that began under an earlier session, and acts on the current one", () => {
    const t = setup();
    const hook = renderHook((p: UsePhoneControlsInput) => usePhoneControls(p), { initialProps: t.props({ session: t.session, known: [OWNER] }) });
    const first = t.inputs[0]!;
    // Signed out, then another account signed in, before the first deletion's answer arrived.
    hook.rerender(t.props({ session: null, known: null }));
    hook.rerender(t.props({ session: t.session, known: [{ ...OWNER, id: "t_b", name: "Noi Studio" }] }));
    const second = t.inputs[t.inputs.length - 1]!;
    expect(second).not.toBe(first);
    t.updatePrefs.mockClear();
    first.onDeleted();
    first.onJarCleanupFailed?.();
    // The old callback must not clear the saved workspace of the account signed in now.
    expect(t.updatePrefs).not.toHaveBeenCalled();
    expect(t.account.accountDeleted).not.toHaveBeenCalled();
    expect(t.account.deletionCleanupFailed).not.toHaveBeenCalled();
    expect(t.onAccountDeleted).not.toHaveBeenCalled();
    second.onDeleted();
    second.onJarCleanupFailed?.();
    expect(t.updatePrefs).toHaveBeenCalledWith({ activeWorkspace: null });
    expect(t.account.accountDeleted).toHaveBeenCalledTimes(1);
    expect(t.account.deletionCleanupFailed).toHaveBeenCalledTimes(1);
    expect(t.onAccountDeleted).toHaveBeenCalledTimes(1);
  });
});

describe("the first signed-out render (CodeRabbit on #766)", () => {
  it("builds no controls while the phase says the session ended, though the old list is still known", () => {
    const t = setup();
    const out = { ...t.session, account: { ...t.account, phase: { name: "out" } } } as unknown as CloudSessionValue;
    const hook = renderHook((p: UsePhoneControlsInput) => usePhoneControls(p), { initialProps: t.props({ session: t.session, known: [OWNER] }) });
    expect(hook.result.current.bundle).not.toBeNull();
    hook.rerender(t.props({ session: out, known: [OWNER] }));
    expect(hook.result.current.bundle).toBeNull();
    expect(hook.result.current.owns).toBe(false);
  });
});

describe("a deletion's own jar failure (CodeRabbit on #766)", () => {
  it("is still told after the deletion's sign-out advanced the epoch, but not after a later sign-in replaced the session", () => {
    const t = setup();
    const hook = renderHook((p: UsePhoneControlsInput) => usePhoneControls(p), { initialProps: t.props({ session: t.session, known: [OWNER] }) });
    const first = t.inputs[0]!;
    first.onDeleted();
    // The deletion signs the account out before the slow clear fails (the card stays mounted, with no workspaces known).
    hook.rerender(t.props({ session: t.session, known: null }));
    first.onJarCleanupFailed?.();
    expect(t.account.deletionCleanupFailed).toHaveBeenCalledTimes(1);
    // Signed in again: the failure of the old clear is not the new session's to show.
    hook.rerender(t.props({ session: t.session, known: [{ ...OWNER, id: "t_b" }] }));
    first.onJarCleanupFailed?.();
    expect(t.account.deletionCleanupFailed).toHaveBeenCalledTimes(1);
  });
});

describe("rememberWorkspace", () => {
  it("says a thread must go when another workspace follows a signed-out gap, and not when the same one returns", () => {
    expect(rememberWorkspace(null, "a")).toEqual({ last: "a", changed: false });
    expect(rememberWorkspace("a", "a")).toEqual({ last: "a", changed: false });
    expect(rememberWorkspace("a", "b")).toEqual({ last: "b", changed: true });
    // Signed out: nothing changes yet, and the last workspace is kept for the next sign-in to compare with.
    const gap = rememberWorkspace("a", null);
    expect(gap).toEqual({ last: "a", changed: false });
    expect(rememberWorkspace(gap.last, "b")).toEqual({ last: "b", changed: true });
    expect(rememberWorkspace(gap.last, "a")).toEqual({ last: "a", changed: false });
  });
});

describe("the budget Settings shows (CodeRabbit on #766)", () => {
  it("keeps the free allowance flag, and hides the cached budget on the first signed-out render", async () => {
    const t = setup();
    const bundle: CloudControlsBundle = { ...BUNDLE, readBudget: async () => ({ spentSatang: 5, capSatang: 100, freeCap: true }) };
    const props = (session: CloudSessionValue | null): UsePhoneControlsInput => ({ ...t.props({ session, known: [OWNER] }), settingsOpen: true, factory: () => bundle });
    const out = { ...t.session, account: { ...t.account, phase: { name: "out" } } } as unknown as CloudSessionValue;
    // Every render is recorded, since the effect that clears a stale budget runs only after the first signed-out one.
    const seen: unknown[] = [];
    const hook = renderHook((p: UsePhoneControlsInput) => {
      const got = usePhoneControls(p);
      seen.push(got.settingsHost.budget);
      return got;
    }, { initialProps: props(t.session) });
    await waitFor(() => expect(hook.result.current.settingsHost.budget).toEqual({ spentSatang: 5, capSatang: 100, freeCap: true }));
    seen.length = 0;
    hook.rerender(props(out));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((budget) => budget === undefined)).toBe(true);
  });
});

describe("an export's frame and a signed-out answer (CodeRabbit on #766)", () => {
  it("stops handing an export over once the frame has unmounted", () => {
    const t = setup();
    const hook = renderHook((p: UsePhoneControlsInput) => usePhoneControls(p), { initialProps: t.props({ session: t.session, known: [OWNER] }) });
    const input = t.inputs[0]!;
    expect(input.isStillActive?.()).toBe(true);
    hook.unmount();
    expect(input.isStillActive?.()).toBe(false);
  });

  it("drops a late deletion, signed-out or jar-failure callback after the frame unmounted", () => {
    const t = setup();
    const hook = renderHook((p: UsePhoneControlsInput) => usePhoneControls(p), { initialProps: t.props({ session: t.session, known: [OWNER] }) });
    const input = t.inputs[0]!;
    t.updatePrefs.mockClear();
    hook.unmount();
    input.onSessionOver?.();
    input.onDeleted();
    input.onJarCleanupFailed?.();
    expect(t.updatePrefs).not.toHaveBeenCalled();
    expect(t.account.accountDeleted).not.toHaveBeenCalled();
    expect(t.account.deletionCleanupFailed).not.toHaveBeenCalled();
    expect(t.onAccountDeleted).not.toHaveBeenCalled();
  });

  it("applies a confirmed signed-out answer once, to the session that asked, and not to a later one", () => {
    const t = setup();
    const hook = renderHook((p: UsePhoneControlsInput) => usePhoneControls(p), { initialProps: t.props({ session: t.session, known: [OWNER] }) });
    const first = t.inputs[0]!;
    first.onSessionOver?.();
    expect(t.account.accountDeleted).toHaveBeenCalledTimes(1);
    expect(t.onAccountDeleted).toHaveBeenCalledTimes(1);
    hook.rerender(t.props({ session: null, known: null }));
    hook.rerender(t.props({ session: t.session, known: [{ ...OWNER, id: "t_b" }] }));
    first.onSessionOver?.();
    expect(t.account.accountDeleted).toHaveBeenCalledTimes(1);
  });
});
