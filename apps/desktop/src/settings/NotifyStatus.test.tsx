// @vitest-environment jsdom
// Settings › General › Notifications pre-prompt and off-status lines, and Home's quiet pre-prompt (item 237v).
import { act } from "react";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import { resetNotifyPermissionForTest, type NotifyPermissionState } from "../lib/notifyPermission";
import { HomeNotifyPromptView, NotifyStatus, NotifyStatusView } from "./NotifyStatus";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/\s+/g, " ").trim();
const basePerm = (over: Partial<NotifyPermissionState> = {}): NotifyPermissionState => ({
  system: "prompt",
  asked: "none",
  wanted: false,
  requesting: false,
  checked: true,
  ...over,
});

afterEach(() => {
  setLang("en");
  document.body.innerHTML = "";
});

describe("NotifyStatusView", () => {
  it("shows a clear polite off line when Notify me is switched off in Manut AI", () => {
    const html = renderToString(<NotifyStatusView notifyOn={false} perm={basePerm({ system: "granted" })} mac onAllow={() => {}} onNotNow={() => {}} />);
    expect(html).toContain('data-testid="notify-status-off"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(words(html)).toContain("Notifications are off in Manut AI. Requests still wait in Needs you.");
    expect(html).not.toContain('data-testid="notify-preprompt"');
  });

  it("shows Manut AI's own pre-prompt before macOS asks, with Allow notifications and Not now", () => {
    const html = renderToString(<NotifyStatusView notifyOn perm={basePerm()} mac onAllow={() => {}} onNotNow={() => {}} />);
    expect(html).toContain('data-testid="notify-preprompt"');
    expect(words(html)).toContain("Allow notifications when your team needs you?");
    expect(words(html)).toContain("Manut AI will ask macOS next");
    expect(html).toContain('data-testid="notify-allow"');
    expect(html).toContain('data-testid="notify-not-now"');

    // Non-Mac wording names the system rather than macOS.
    const nonMac = renderToString(<NotifyStatusView notifyOn perm={basePerm()} mac={false} onAllow={() => {}} onNotNow={() => {}} />);
    expect(words(nonMac)).toContain("Manut AI will ask your system next");
    expect(words(nonMac)).not.toContain("macOS");
  });

  it("shows a clear line when notifications are turned off in macOS System Settings, with no fake Open button", () => {
    const html = renderToString(<NotifyStatusView notifyOn perm={basePerm({ system: "denied", asked: "asked" })} mac onAllow={() => {}} onNotNow={() => {}} />);
    expect(html).toContain('data-testid="notify-status-denied"');
    expect(words(html)).toContain("Notifications are off in macOS System Settings.");
    expect(html).not.toContain("<button");
  });

  it("shows a quiet off line with an Allow button after Not now, and moves focus safely when Not now is clicked", () => {
    const onAllow = vi.fn();
    const onNotNow = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(<NotifyStatusView notifyOn perm={basePerm()} mac onAllow={onAllow} onNotNow={onNotNow} />);
    });
    const notNow = host.querySelector<HTMLButtonElement>('[data-testid="notify-not-now"]')!;
    notNow.focus();
    act(() => {
      notNow.click();
    });
    expect(onNotNow).toHaveBeenCalledTimes(1);
    expect(onAllow).not.toHaveBeenCalled();
    // Focus moved onto the persistent status element before the button unmounts.
    expect(document.activeElement).toBe(host.querySelector('[data-testid="notify-status-live"]'));

    act(() => {
      root.render(<NotifyStatusView notifyOn perm={basePerm({ asked: "declined" })} mac onAllow={onAllow} onNotNow={onNotNow} />);
    });
    expect(host.querySelector('[data-testid="notify-status-declined"]')?.textContent).toContain("Notifications are off until you allow them.");
    const allow = host.querySelector<HTMLButtonElement>('[data-testid="notify-allow"]')!;
    act(() => {
      allow.click();
    });
    expect(onAllow).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it("stays quiet when notifications are on and already granted, while keeping its live region mounted", () => {
    const html = renderToString(<NotifyStatusView notifyOn perm={basePerm({ system: "granted" })} mac onAllow={() => {}} onNotNow={() => {}} />);
    expect(html).toContain('data-testid="notify-status-live"');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('data-testid="notify-preprompt"');
    expect(words(html)).toBe("");
  });

  it("speaks every language the app supports", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const off = words(renderToString(<NotifyStatusView notifyOn={false} perm={basePerm()} mac onAllow={() => {}} onNotNow={() => {}} />));
      expect(off, lang).toContain(DICT[lang]["out.statusOffApp"]);
      const ask = words(renderToString(<NotifyStatusView notifyOn perm={basePerm()} mac onAllow={() => {}} onNotNow={() => {}} />));
      expect(ask, lang).toContain(DICT[lang]["out.askTitle"]);
      expect(ask, lang).toContain(DICT[lang]["out.askAllow"]);
      const denied = words(renderToString(<NotifyStatusView notifyOn perm={basePerm({ system: "denied", asked: "asked" })} mac onAllow={() => {}} onNotNow={() => {}} />));
      expect(denied, lang).toContain(DICT[lang]["out.statusDeniedMac"]);
    }
  });
});

describe("HomeNotifyPromptView", () => {
  it("renders nothing until show is true, and offers Allow notifications and Not now when shown", () => {
    expect(renderToString(<HomeNotifyPromptView show={false} mac requesting={false} onAllow={() => {}} onNotNow={() => {}} />)).toBe("");
    const html = renderToString(<HomeNotifyPromptView show mac requesting={false} onAllow={() => {}} onNotNow={() => {}} />);
    expect(html).toContain('data-testid="home-notify-prompt"');
    expect(html).toContain('data-testid="home-notify-allow"');
    expect(html).toContain('data-testid="home-notify-not-now"');
    expect(words(html)).toContain("Allow notifications when your team needs you?");
  });
});

describe("NotifyStatus live focus recovery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetNotifyPermissionForTest();
  });

  it("moves focus off the disabled Allow button while pending, then lands on status when denied or notify-seg when granted", async () => {
    let settle!: (v: "granted" | "denied") => void;
    const FakeNotification = {
      permission: "default" as "default" | "granted" | "denied",
      requestPermission: () =>
        new Promise<"granted" | "denied">((resolve) => {
          settle = (v) => {
            FakeNotification.permission = v;
            resolve(v);
          };
        }),
    };
    vi.stubGlobal("Notification", FakeNotification);
    localStorage.clear();
    resetNotifyPermissionForTest();

    const host = document.createElement("div");
    document.body.appendChild(host);
    const seg = document.createElement("button");
    seg.dataset.testid = "notify-seg";
    host.appendChild(seg);
    const mount = document.createElement("div");
    host.appendChild(mount);
    const root = createRoot(mount);

    await act(async () => {
      root.render(<NotifyStatus />);
    });
    const allowDenied = mount.querySelector<HTMLButtonElement>('[data-testid="notify-allow"]')!;
    allowDenied.focus();
    act(() => {
      allowDenied.click();
    });
    // While the OS sheet is pending, Allow is disabled and focus has already moved to the persistent status element.
    expect(allowDenied.disabled).toBe(true);
    expect(document.activeElement).toBe(mount.querySelector('[role="status"]'));
    expect(document.activeElement).not.toBe(document.body);

    await act(async () => {
      settle("denied");
    });
    expect(document.activeElement).toBe(mount.querySelector('[data-testid="notify-status-denied"]'));

    // Reset to prompt and verify granting keeps focus off body while pending and lands on notify-seg once granted.
    FakeNotification.permission = "default";
    localStorage.clear();
    await act(async () => {
      resetNotifyPermissionForTest();
    });
    const allowGrant = mount.querySelector<HTMLButtonElement>('[data-testid="notify-allow"]')!;
    allowGrant.focus();
    act(() => {
      allowGrant.click();
    });
    expect(allowGrant.disabled).toBe(true);
    expect(document.activeElement).toBe(mount.querySelector('[role="status"]'));
    await act(async () => {
      settle("granted");
    });
    expect(document.activeElement).toBe(seg);

    act(() => root.unmount());
  });

  it("never gives macOS System Settings wording to a Mac person in a browser", async () => {
    vi.stubGlobal("Notification", { permission: "denied", requestPermission: async () => "denied" });
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    localStorage.clear();
    const render = async () => {
      resetNotifyPermissionForTest();
      const mount = document.createElement("div");
      document.body.appendChild(mount);
      const root = createRoot(mount);
      await act(async () => {
        root.render(<NotifyStatus />);
      });
      const text = mount.querySelector('[data-testid="notify-status-denied"]')?.textContent ?? "";
      act(() => root.unmount());
      mount.remove();
      return text;
    };
    // A Mac browser: the browser's own site permission is what to change.
    expect(await render()).toContain(DICT.en["out.statusDenied"]);
    // The native Mac wording is asserted through the view's `mac` prop above: inside the shell the permission comes from
    // the native plugin, which this browser-only test does not stand in for.
  });

  it("returns focus to Allow when the permission sheet is dismissed without an answer", async () => {
    let settle!: (v: "default") => void;
    const FakeNotification = {
      permission: "default" as const,
      requestPermission: () =>
        new Promise<"default">((resolve) => {
          settle = resolve;
        }),
    };
    vi.stubGlobal("Notification", FakeNotification);
    localStorage.clear();
    resetNotifyPermissionForTest();

    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    await act(async () => {
      root.render(<NotifyStatus />);
    });
    const allow = mount.querySelector<HTMLButtonElement>('[data-testid="notify-allow"]')!;
    allow.focus();
    act(() => {
      allow.click();
    });
    expect(document.activeElement).toBe(mount.querySelector('[role="status"]'));
    await act(async () => {
      settle("default");
    });
    const allowAgain = mount.querySelector<HTMLButtonElement>('[data-testid="notify-allow"]')!;
    expect(allowAgain.disabled).toBe(false);
    expect(document.activeElement).toBe(allowAgain);

    act(() => root.unmount());
    mount.remove();
  });
});
