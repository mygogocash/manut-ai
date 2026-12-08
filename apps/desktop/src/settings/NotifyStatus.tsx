// Manut AI's own pre-prompt before macOS asks for notifications, and clear status lines when notifications are off
// (item 237v, 237d-canvas-rest.md rows 93 and 95).
//
// `NotifyStatus` sits directly under "Notify me" in Settings › General › Notifications:
// - App toggle off: one calm status line saying notifications are off and requests still wait in Needs you.
// - System permission unasked: Manut AI explains what will happen next and asks first; only "Allow notifications" invokes
//   macOS's or the browser's permission sheet.
// - Dismissed ("Not now"): quiet status line with an "Allow notifications" button so the person can turn them on anytime.
// - Turned off in macOS System Settings / browser: quiet status line pointing there (re-checked automatically on window focus).
//
// `HomeNotifyPrompt` shows the same pre-prompt quietly on Home only after a background notification actually tried to ring
// while permission was still unasked.
import { useRef, useSyncExternalStore } from "react";
import { t } from "../i18n";
import { isMacPlatform } from "../lib/platform";
import { inTauri } from "../lib/tauri";
import {
  declineNotifyPrompt,
  notifySettingsMode,
  onNotifyEnabledChange,
  requestNotifyPermission,
  showHomeNotifyPrompt,
  useNotifyPermission,
  type NotifyPermissionState,
} from "../lib/notifyPermission";
import { notifyEnabled } from "../state/store";

/**
 * The macOS wording ("macOS System Settings", "macOS will ask") is true only in the native app. A Mac person in a browser
 * answers a browser site-permission sheet and must change the site's permission, so the runtime counts as well as the platform.
 */
function nativeMac(): boolean {
  return inTauri() && isMacPlatform();
}

function useNotifyEnabled(): boolean {
  return useSyncExternalStore(onNotifyEnabledChange, notifyEnabled, notifyEnabled);
}

/** Pure view of the Settings notification status and pre-prompt, so unit tests can inspect every state without hooks. */
export function NotifyStatusView({
  notifyOn,
  perm,
  mac,
  onAllow,
  onNotNow,
}: {
  notifyOn: boolean;
  perm: NotifyPermissionState;
  mac: boolean;
  onAllow: () => void;
  onNotNow: () => void;
}) {
  const mode = notifySettingsMode(notifyOn, perm);
  const statusRef = useRef<HTMLDivElement>(null);

  const handleNotNow = () => {
    // Move focus to the persistent status container before removing the "Not now" button so keyboard focus never drops to body.
    statusRef.current?.focus();
    onNotNow();
  };

  const handleAllow = () => {
    // Keep focus inside the Settings notifications group if granting permission unmounts this block.
    onAllow();
  };

  const statusText =
    mode === "app_off"
      ? t("out.statusOffApp")
      : mode === "declined"
        ? t("out.statusDeclined")
        : mode === "denied"
          ? t(mac ? "out.statusDeniedMac" : "out.statusDenied")
          : mode === "unsupported"
            ? t("out.statusUnsupported")
            : "";

  const statusTestId =
    mode === "app_off"
      ? "notify-status-off"
      : mode === "declined"
        ? "notify-status-declined"
        : mode === "denied"
          ? "notify-status-denied"
          : mode === "unsupported"
            ? "notify-status-unsupported"
            : "notify-status-live";

  return (
    <div className={mode === "hidden" ? "st-notify-wrap empty" : "st-notify-wrap"} data-testid="notify-status">
      {/* Keep a persistent polite live region mounted so screen readers hear transitions into off/denied/declined states. */}
      <div
        ref={statusRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className={statusText ? "st-note st-notify-line" : "vh"}
        data-testid={statusTestId}
      >
        {statusText}
        {mode === "declined" && (
          <span className="st-notify-inline-act">
            <button
              type="button"
              className="st-btn"
              disabled={perm.requesting}
              aria-busy={perm.requesting || undefined}
              onClick={handleAllow}
              data-testid="notify-allow"
            >
              {t("out.askAllow")}
            </button>
          </span>
        )}
      </div>

      {mode === "preprompt" && (
        <div className="st-notify-ask" role="region" aria-labelledby="st-notify-ask-title" data-testid="notify-preprompt">
          <div className="st-notify-copy">
            <b id="st-notify-ask-title">{t("out.askTitle")}</b>
            <span>{t(mac ? "out.askNextMac" : "out.askNext")}</span>
          </div>
          <div className="st-notify-acts">
            <button
              type="button"
              className="st-btn dark"
              disabled={perm.requesting}
              aria-busy={perm.requesting || undefined}
              onClick={handleAllow}
              data-testid="notify-allow"
            >
              {t("out.askAllow")}
            </button>
            <button type="button" className="st-btn" disabled={perm.requesting} onClick={handleNotNow} data-testid="notify-not-now">
              {t("out.askNotNow")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Live Settings › General › Notifications pre-prompt and off-status block. */
export function NotifyStatus() {
  const notifyOn = useNotifyEnabled();
  const perm = useNotifyPermission();
  const mac = nativeMac();

  const onAllow = () => {
    if (typeof document !== "undefined") {
      // Move focus to the persistent status element before requesting disables the focused Allow button.
      const wrap = document.querySelector<HTMLElement>('[data-testid="notify-status"]');
      if (wrap?.contains(document.activeElement)) {
        wrap.querySelector<HTMLElement>('[role="status"]')?.focus();
      }
    }
    void requestNotifyPermission().then((result) => {
      if (typeof document === "undefined") return;
      // Only move focus if it stayed inside this prompt or dropped to document.body while the sheet was open.
      const wrap = document.querySelector<HTMLElement>('[data-testid="notify-status"]');
      const active = document.activeElement;
      if (active && active !== document.body && !wrap?.contains(active)) return;
      if (result === "prompt") {
        // The sheet was dismissed without an answer, so Allow is enabled again and focus returns to it rather than staying on the empty status line.
        wrap?.querySelector<HTMLElement>('[data-testid="notify-allow"]')?.focus();
        return;
      }
      if (result === "granted") {
        document.querySelector<HTMLElement>('[data-testid="notify-seg"]')?.focus();
      } else {
        wrap?.querySelector<HTMLElement>('[role="status"]')?.focus();
      }
    });
  };

  return <NotifyStatusView notifyOn={notifyOn} perm={perm} mac={mac} onAllow={onAllow} onNotNow={() => void declineNotifyPrompt()} />;
}

/** Pure Home pre-prompt banner rendered only after a background notification tried to fire while permission was unasked. */
export function HomeNotifyPromptView({
  show,
  mac,
  requesting,
  onAllow,
  onNotNow,
}: {
  show: boolean;
  mac: boolean;
  requesting: boolean;
  onAllow: () => void;
  onNotNow: () => void;
}) {
  if (!show) return null;
  return (
    <div className="nc-banner">
      <div className="nc-notify-ask" role="region" aria-labelledby="home-notify-ask-title" data-testid="home-notify-prompt">
        <div className="nc-notify-copy">
          <b id="home-notify-ask-title">{t("out.askTitle")}</b>
          <span>{t(mac ? "out.askNextMac" : "out.askNext")}</span>
        </div>
        <div className="nc-notify-acts">
          <button
            type="button"
            className="btn dark"
            disabled={requesting}
            aria-busy={requesting || undefined}
            onClick={onAllow}
            data-testid="home-notify-allow"
          >
            {t("out.askAllow")}
          </button>
          <button type="button" className="btn" disabled={requesting} onClick={onNotNow} data-testid="home-notify-not-now">
            {t("out.askNotNow")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Live Home pre-prompt banner: stays absent until a real background notification wanted to ring without OS permission. */
export function HomeNotifyPrompt() {
  const notifyOn = useNotifyEnabled();
  const perm = useNotifyPermission();
  const mac = nativeMac();

  const moveFocusToHome = (onlyIfLost = false) => {
    if (typeof document === "undefined") return;
    if (onlyIfLost) {
      const prompt = document.querySelector<HTMLElement>('[data-testid="home-notify-prompt"]');
      const active = document.activeElement;
      if (active && active !== document.body && !prompt?.contains(active)) return;
    }
    // Focus Home's box or heading before the dismissed/granted banner unmounts so focus never lands on document.body.
    const box = document.querySelector<HTMLElement>('[data-testid="home-box"] textarea');
    if (box) {
      box.focus();
      return;
    }
    const heading = document.querySelector<HTMLElement>('[data-testid="nc-greeting"]');
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus();
    }
  };

  return (
    <HomeNotifyPromptView
      show={showHomeNotifyPrompt(notifyOn, perm)}
      mac={mac}
      requesting={perm.requesting}
      onAllow={() => {
        // Move focus before requesting synchronously disables the Allow button inside the Home prompt.
        moveFocusToHome(false);
        void requestNotifyPermission().then(() => moveFocusToHome(true));
      }}
      onNotNow={() => {
        moveFocusToHome(false);
        declineNotifyPrompt();
      }}
    />
  );
}
