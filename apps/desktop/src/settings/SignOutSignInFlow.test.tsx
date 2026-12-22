// @vitest-environment jsdom
// Item 370 (flows/account.md): Sign out asks "Sign out, or Stay" with focus starting on Stay and adds "Kit's builds on
// this Mac will pause." when Run as a machine is on; EmailSignIn focuses the Email field on load, validates on blur,
// and announces "Signed in" in a pre-mounted polite live region once sign-in lands.
import { act, createElement as h, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { MachineSnapshot, MachineStatus } from "../remote/machine";
import type { SignInState } from "../runtime/http/session";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SIGNED_IN: SignInState = { kind: "signed_in", tenant: "email:3f2a91", signedInAt: 0 };
const SIGNED_OUT: SignInState = { kind: "signed_out" };

const env = vi.hoisted(() => {
  const defaultOrigin = "https://api.example.com";
  const defaultSignedIn: SignInState = { kind: "signed_in", tenant: "email:3f2a91", signedInAt: 0 };
  const defaultSignedOut: SignInState = { kind: "signed_out" };
  const signInListeners = new Set<() => void>();
  const machineListeners = new Set<() => void>();
  let session: SignInState | null = null;
  let origin: string | null = defaultOrigin;
  let machineStatus: MachineStatus | null = null;
  let machineSnap: MachineSnapshot = { status: null, consenting: false, busy: false, failed: false };
  let signOutDeferred: { resolve: (v: { revoked: boolean }) => void } | null = null;
  let signOutCalls = 0;
  let loadCalls = 0;
  let autoResolveSignOut: { revoked: boolean } | null = null;
  let loadNextStatus: MachineStatus | null = null;

  const setMachine = (status: MachineStatus | null) => {
    machineStatus = status;
    machineSnap = { status, consenting: false, busy: false, failed: false };
    for (const fn of [...machineListeners]) fn();
  };

  const setSession = (next: SignInState | null) => {
    session = next;
    for (const fn of [...signInListeners]) fn();
  };

  return {
    get origin() {
      return origin;
    },
    setOrigin(next: string | null) {
      origin = next;
    },
    get session() {
      return session;
    },
    setSession,
    signInListeners,
    setMachine,
    get machineSnap() {
      return machineSnap;
    },
    machineListeners,
    setLoadNextStatus(next: MachineStatus | null) {
      loadNextStatus = next;
    },
    get loadCalls() {
      return loadCalls;
    },
    get signOutCalls() {
      return signOutCalls;
    },
    get signOutDeferred() {
      return signOutDeferred;
    },
    setAutoResolveSignOut(v: { revoked: boolean } | null) {
      autoResolveSignOut = v;
    },
    loadMachine() {
      loadCalls += 1;
      if (loadNextStatus) {
        const next = loadNextStatus;
        loadNextStatus = null;
        setMachine(next);
      }
      return Promise.resolve();
    },
    signOut() {
      signOutCalls += 1;
      if (autoResolveSignOut) {
        const out = autoResolveSignOut;
        setSession(defaultSignedOut);
        return Promise.resolve(out);
      }
      return new Promise<{ revoked: boolean }>((resolve) => {
        signOutDeferred = { resolve };
      });
    },
    reset() {
      signInListeners.clear();
      machineListeners.clear();
      session = defaultSignedIn;
      origin = defaultOrigin;
      machineStatus = {
        on: false,
        loginItem: "notRegistered",
        keepAwake: { enabled: false, held: false },
        hidden: false,
      };
      machineSnap = { status: machineStatus, consenting: false, busy: false, failed: false };
      signOutDeferred = null;
      signOutCalls = 0;
      loadCalls = 0;
      autoResolveSignOut = null;
      loadNextStatus = null;
    },
  };
});

vi.mock("../runtime/link", async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await importOriginal<typeof import("../runtime/link")>()),
    startedOrigin: () => env.origin,
    signInOrigin: () => env.origin,
    pendingRestart: () => false,
    useSignIn: (origin: string | null) =>
      useSyncExternalStore(
        (fn) => {
          env.signInListeners.add(fn);
          return () => env.signInListeners.delete(fn);
        },
        () => (origin ? env.session : null),
        () => (origin ? env.session : null),
      ),
  };
});

vi.mock("../runtime/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/http")>()),
  sessionFor: () => ({
    signOut: () => env.signOut(),
    requestCode: async () => ({ kind: "sent" as const, expiresIn: 600, resendIn: 60 }),
    signInWithCode: async () => ({ kind: "signed_in" as const, tenant: "email:3f2a91", signedInAt: 1 }),
  }),
}));

vi.mock("../remote/machine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../remote/machine")>()),
  machineSetting: () => ({
    subscribe: (fn: () => void) => {
      env.machineListeners.add(fn);
      return () => env.machineListeners.delete(fn);
    },
    snapshot: () => env.machineSnap,
    load: () => env.loadMachine(),
  }),
}));

vi.mock("../runtime/setting", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/setting")>()),
  readRuntimeSetting: () => (env.origin ? { mode: "connected" as const, origin: env.origin } : { mode: "practice" as const }),
}));

vi.mock("../state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/store")>()),
  useStore: () => ({ shops: { list: [], current: null } }),
}));

vi.mock("../sessions/host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../sessions/host")>()),
  getHost: () => ({}),
}));

vi.mock("./EditorSetting", () => ({ EditorSetting: () => null }));
vi.mock("./MakeShop", () => ({ MakeShop: () => null, makeShopOffer: () => null }));

import { DeveloperPage } from "./DeveloperPage";
import { EmailSignIn } from "./EmailSignIn";
import { SignInPanel, useSignOutAsk } from "./SignInPanel";

let root: Root;
let host: HTMLDivElement;

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function key(k: string, opts: { shiftKey?: boolean } = {}) {
  const ev = new KeyboardEvent("keydown", { key: k, shiftKey: opts.shiftKey ?? false, bubbles: true, cancelable: true });
  act(() => {
    document.dispatchEvent(ev);
  });
  return ev;
}

/** Simulates keyboard Enter on the currently focused button, as a browser does: fires keydown("Enter") on the focused
 *  button and activates click() only if the dialog did not cancel the keydown event. */
function pressEnterOnFocused() {
  const active = document.activeElement as HTMLElement | null;
  expect(active?.tagName).toBe("BUTTON");
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  act(() => {
    active!.dispatchEvent(ev);
    if (!ev.defaultPrevented) active!.click();
  });
}

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  setLang("en");
  env.reset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLang("en");
});

describe("Sign out ask (item 370, flows/account.md)", () => {
  it("asks Sign out or Stay instead of signing out at one press, focuses Stay, traps Tab/Shift+Tab, and returns focus on Escape and Stay", () => {
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    const trigger = q("dev-sign-out") as HTMLButtonElement;
    act(() => trigger.focus());
    act(() => trigger.click());

    // Pressing Sign out opens the ask and does not sign out yet.
    expect(env.signOutCalls).toBe(0);
    const dlg = q("signout-ask");
    expect(dlg).not.toBeNull();
    expect(dlg?.getAttribute("role")).toBe("alertdialog");
    expect(dlg?.getAttribute("aria-modal")).toBe("true");
    expect(q("signout-body")?.textContent).toBe("Your team keeps working. Only this computer is signed out.");
    expect(q("signout-builds")).toBeNull();

    // Focus starts on Stay.
    const stay = q("signout-stay") as HTMLButtonElement;
    const confirm = q("signout-confirm") as HTMLButtonElement;
    expect(stay.textContent).toBe("Stay");
    expect(confirm.textContent).toBe("Sign out");
    expect(document.activeElement).toBe(stay);

    // Tab/Shift+Tab trap at both boundaries of the dialog (jsdom leaves inner Tab to the browser).
    expect(key("Tab").defaultPrevented).toBe(false);
    const shiftWrap = key("Tab", { shiftKey: true });
    expect(shiftWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(confirm);
    const forwardWrap = key("Tab");
    expect(forwardWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(stay);

    // Escape closes without signing out and returns focus to the Sign out trigger.
    key("Escape");
    expect(q("signout-ask")).toBeNull();
    expect(env.signOutCalls).toBe(0);
    expect(document.activeElement).toBe(trigger);

    // Reopen with focus left on body (as on macOS WebKit mouse clicks): Stay still returns focus to the trigger.
    act(() => trigger.blur());
    expect(document.activeElement).toBe(document.body);
    act(() => trigger.click());
    expect(document.activeElement).toBe(q("signout-stay"));
    act(() => q("signout-stay")!.click());
    expect(q("signout-ask")).toBeNull();
    expect(env.signOutCalls).toBe(0);
    expect(document.activeElement).toBe(trigger);

    // Clicking the backdrop veil prevents default browser focus clear, stays signed in, and returns focus.
    act(() => trigger.click());
    const veilDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    act(() => {
      q("signout-ask-veil")!.dispatchEvent(veilDown);
    });
    expect(veilDown.defaultPrevented).toBe(true);
    expect(q("signout-ask")).toBeNull();
    expect(env.signOutCalls).toBe(0);
    expect(document.activeElement).toBe(trigger);

    // Keyboard-only Enter on Stay (focused by default) closes without signing out and returns focus to trigger.
    act(() => trigger.click());
    expect(document.activeElement).toBe(q("signout-stay"));
    pressEnterOnFocused();
    expect(q("signout-ask")).toBeNull();
    expect(env.signOutCalls).toBe(0);
    expect(document.activeElement).toBe(trigger);
  });

  it("supports keyboard-only Shift+Tab and Enter on Sign out to confirm sign-out once", async () => {
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    const trigger = q("dev-sign-out") as HTMLButtonElement;
    act(() => trigger.focus());
    act(() => trigger.click());
    expect(document.activeElement).toBe(q("signout-stay"));

    key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(q("signout-confirm"));
    pressEnterOnFocused();
    expect(env.signOutCalls).toBe(1);
    expect(document.activeElement).toBe(q("signout-confirm"));

    await act(async () => {
      env.setSession(SIGNED_OUT);
      env.signOutDeferred!.resolve({ revoked: true });
    });
    expect(q("signout-ask")).toBeNull();
    expect(document.activeElement).toBe(q("dev-email-address"));
  });

  it("says Kit's builds on this Mac will pause when Run as a machine is on, including when loaded on open", () => {
    env.setMachine({ on: true, loginItem: "enabled", keepAwake: { enabled: true, held: false }, hidden: false });
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    act(() => q("dev-sign-out")!.click());
    expect(q("signout-builds")?.textContent).toBe("Kit's builds on this Mac will pause.");

    // Also when the status was not loaded yet and resolves to on as the dialog opens.
    act(() => q("signout-stay")!.click());
    act(() => env.setMachine(null));
    env.setLoadNextStatus({ on: true, loginItem: "enabled", keepAwake: { enabled: true, held: false }, hidden: false });
    act(() => q("dev-sign-out")!.click());
    expect(env.loadCalls).toBeGreaterThan(0);
    expect(q("signout-builds")?.textContent).toBe("Kit's builds on this Mac will pause.");
  });

  it("signs out once on confirm, ignores duplicate clicks in one tick and Escape/veil while busy without dropping focus, and focuses Email after signing out", async () => {
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    act(() => q("dev-sign-out")!.click());
    const confirm = q("signout-confirm") as HTMLButtonElement;
    act(() => confirm.focus());
    // Two clicks in a single act() before React re-renders exercise the synchronous busyRef guard.
    act(() => {
      confirm.click();
      confirm.click();
    });

    expect(env.signOutCalls).toBe(1);
    expect(confirm.textContent).toBe("Signing out…");
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    expect(confirm.getAttribute("aria-busy")).toBe("true");
    // Focus stays on the button rather than dropping to document.body while signing out.
    expect(document.activeElement).toBe(confirm);

    // Another click, Stay click, backdrop mousedown, and Escape do nothing while in flight, and backdrop mousedown is prevented.
    act(() => confirm.click());
    act(() => q("signout-stay")!.click());
    const busyVeilDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    act(() => {
      q("signout-ask-veil")!.dispatchEvent(busyVeilDown);
    });
    expect(busyVeilDown.defaultPrevented).toBe(true);
    key("Escape");
    expect(env.signOutCalls).toBe(1);
    expect(q("signout-ask")).not.toBeNull();
    expect(document.activeElement).toBe(confirm);

    // Once sign-out finishes (API not reached), the signed-out notice shows and Email is focused after the mount microtask.
    await act(async () => {
      env.setSession(SIGNED_OUT);
      env.signOutDeferred!.resolve({ revoked: false });
    });
    expect(q("signout-ask")).toBeNull();
    expect(host.textContent).toContain("Signed out on this computer.");
    expect(document.activeElement).toBe(q("dev-email-address"));
  });

  it("closes the ask automatically if the session ends externally, and does not call onRevoked after unmount", async () => {
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    act(() => q("dev-sign-out")!.click());
    expect(q("signout-ask")).not.toBeNull();

    act(() => env.setSession({ kind: "signed_out", ended: "expired" }));
    expect(q("signout-ask")).toBeNull();
    expect(env.signOutCalls).toBe(0);

    // Probe useSignOutAsk directly with a spy onRevoked: unmounting while signOut() is pending must drop the late answer.
    const onRevoked = vi.fn();
    let probe: ReturnType<typeof useSignOutAsk> | null = null;
    function Probe() {
      probe = useSignOutAsk("https://api.example.com", true, onRevoked);
      return null;
    }
    act(() => root.render(h(Probe)));
    act(() => probe!.ask());
    act(() => probe!.confirm());
    const pending = env.signOutDeferred!;
    act(() => root.unmount());
    await act(async () => pending.resolve({ revoked: false }));
    expect(onRevoked).not.toHaveBeenCalled();
    root = createRoot(host);
  });

  it("asks Sign out or Stay in Settings › Developer as well, with Kit's builds warning when Run as a machine is on", async () => {
    env.setMachine({ on: true, loginItem: "enabled", keepAwake: { enabled: true, held: false }, hidden: false });
    env.setAutoResolveSignOut({ revoked: true });
    act(() => root.render(h(DeveloperPage)));

    act(() => q("dev-sign-out")!.click());
    expect(env.signOutCalls).toBe(0);
    expect(q("signout-ask")).not.toBeNull();
    expect(q("signout-builds")?.textContent).toBe("Kit's builds on this Mac will pause.");
    expect(document.activeElement).toBe(q("signout-stay"));

    await act(async () => q("signout-confirm")!.click());
    expect(env.signOutCalls).toBe(1);
    expect(q("signout-ask")).toBeNull();
  });

  it("drops a late sign-out answer if the origin changes while sign-out is in flight", async () => {
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    act(() => q("dev-sign-out")!.click());
    act(() => q("signout-confirm")!.click());
    const pending = env.signOutDeferred!;

    // Switch to another API origin before the first origin's signOut() settles.
    env.setOrigin("https://other.example.com");
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    expect(q("signout-ask")).toBeNull();

    // The late { revoked: false } answer from the old origin must not write notTold on the new origin.
    await act(async () => {
      env.setSession(SIGNED_OUT);
      pending.resolve({ revoked: false });
    });
    expect(host.textContent).not.toContain("Signed out on this computer.");
  });
});

describe("EmailSignIn focus on load, blur validation, and polite Signed in announcement (item 370)", () => {
  it("focuses the Email field on load when nothing else holds focus, leaves focus on an already-focused tab, and lets a parent SettingsWindow claim tab focus first", async () => {
    await act(async () => {
      root.render(h(EmailSignIn, { origin: null, held: false }));
    });
    expect(document.activeElement).toBe(q("dev-email-address"));

    // Unmount, place focus on an external Settings tab, and mount again: do not steal focus.
    act(() => root.unmount());
    const tab = document.createElement("button");
    tab.setAttribute("role", "tab");
    document.body.appendChild(tab);
    try {
      tab.focus();
      expect(document.activeElement).toBe(tab);
      root = createRoot(host);
      await act(async () => {
        root.render(h(EmailSignIn, { origin: null, held: false }));
      });
      expect(document.activeElement).toBe(tab);
    } finally {
      tab.remove();
    }

    // Mount under a parent that mirrors SettingsWindow's effect: focuses its selected tab when nothing inside holds focus.
    // Because child effects run before parent effects, EmailSignIn defers its mount focus by a microtask so the tab wins.
    act(() => root.unmount());
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(document.activeElement).toBe(document.body);
    function SettingsWindowParent() {
      const box = useRef<HTMLDivElement>(null);
      useEffect(() => {
        const own = box.current;
        if (own && !own.contains(document.activeElement)) own.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
      }, []);
      return h(
        "div",
        { ref: box },
        h("button", { type: "button", role: "tab", "aria-selected": "true", "data-testid": "parent-tab" }, "General"),
        h(EmailSignIn, { origin: null, held: false }),
      );
    }
    root = createRoot(host);
    await act(async () => {
      root.render(h(SettingsWindowParent));
    });
    expect(document.activeElement).toBe(q("parent-tab"));
  });

  it("validates a non-empty bad email on blur, stays quiet on empty blur or valid email, and clears on edit", async () => {
    await act(async () => {
      root.render(h(EmailSignIn, { origin: null, held: false }));
    });
    const input = q("dev-email-address") as HTMLInputElement;
    expect(document.activeElement).toBe(input);

    // Blurring an empty box does not raise an error.
    act(() => input.blur());
    expect(q("dev-email-notice")).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBeNull();

    // Typing an invalid email and blurring shows the error in role="alert" linked by aria-describedby.
    act(() => {
      input.focus();
      setInputValue(input, "not-an-email");
    });
    expect(q("dev-email-notice")).toBeNull();
    act(() => input.blur());
    const err = q("dev-email-notice");
    expect(err?.textContent).toBe("Type your email address, like name@example.com.");
    expect(err?.getAttribute("role")).toBe("alert");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("dev-email-note");

    // Editing clears the error; blurring a valid email stays quiet.
    act(() => setInputValue(input, "fon@example.com"));
    expect(q("dev-email-notice")).toBeNull();
    act(() => input.blur());
    expect(q("dev-email-notice")).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it("announces Signed in inside a pre-mounted polite live region when Connected sign-in lands, stays quiet on existing sessions, and announces again after sign-out", () => {
    // Existing session read from keychain (loading -> signed_in): stays quiet.
    env.setSession({ kind: "loading" });
    act(() => root.render(h(SignInPanel, { noApi: "signin.noApi" })));
    act(() => env.setSession(SIGNED_IN));
    expect(q("signin-live")?.textContent).toBe("");

    // Sign out, then sign in: the live region exists and is empty while waiting, then updates in place.
    act(() => env.setSession(SIGNED_OUT));
    const live = q("signin-live");
    expect(live).not.toBeNull();
    expect(live?.getAttribute("role")).toBe("status");
    expect(live?.getAttribute("aria-live")).toBe("polite");
    expect(live?.getAttribute("aria-atomic")).toBe("true");
    expect(live?.textContent).toBe("");

    act(() => env.setSession({ kind: "signing_in" }));
    expect(q("signin-live")).toBe(live);
    expect(live?.textContent).toBe("");

    act(() => env.setSession(SIGNED_IN));
    expect(q("signin-live")).toBe(live);
    expect(live?.textContent).toBe("Signed in");

    // Signing out clears the region so a second sign-in announces again.
    act(() => env.setSession(SIGNED_OUT));
    expect(q("signin-live")).toBe(live);
    expect(live?.textContent).toBe("");
    act(() => env.setSession({ kind: "signing_in" }));
    act(() => env.setSession(SIGNED_IN));
    expect(live?.textContent).toBe("Signed in");
  });

  it("announces Signed in in Practice mode inside a pre-mounted polite live region and clears it on Practice sign-out", async () => {
    act(() => root.render(h(EmailSignIn, { origin: null, held: false })));
    const live = q("signin-live");
    expect(live).not.toBeNull();
    expect(live?.getAttribute("role")).toBe("status");
    expect(live?.getAttribute("aria-live")).toBe("polite");
    expect(live?.textContent).toBe("");

    const email = q("dev-email-address") as HTMLInputElement;
    act(() => setInputValue(email, "fon@example.com"));
    await act(async () => q("dev-email-send")!.click());
    expect(q("signin-live")).toBe(live);
    expect(live?.textContent).toBe("");

    const code = q("dev-email-code") as HTMLInputElement;
    act(() => setInputValue(code, "123456"));
    await act(async () => q("dev-email-sign-in")!.click());
    expect(q("signin-live")).toBe(live);
    expect(live?.textContent).toBe("Signed in");

    act(() => q("dev-email-out")!.click());
    expect(q("signin-live")).toBe(live);
    expect(live?.textContent).toBe("");
  });
});
