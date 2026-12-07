// System notification permission state (item 237v, 237d-canvas-rest.md rows 93 and 95).
//
// Background notifications never trigger macOS's or the browser's permission sheet directly. Instead, `notify.ts` checks
// whether permission is already granted (`hasGrantedPermission`); when it is not yet granted, `noteNotifyWanted` marks
// that a notification tried to ring so Manut AI can ask the person first in its own words. Only an explicit click on
// Manut AI's own prompt calls `requestNotifyPermission`, which then opens macOS's or the browser's sheet.
//
// In Tauri, `isPermissionGranted()` returns only a boolean and cannot tell "not asked yet" apart from "turned off in
// macOS System Settings", so `manut.notify.asked` records once Manut AI has forwarded a yes to the OS ("asked") or when
// the person dismissed Manut AI's own prompt ("declined"). Checking again on window focus picks up changes made in
// System Settings without restarting the app.
import { useEffect, useSyncExternalStore } from "react";

export type SystemPermission = "granted" | "denied" | "prompt" | "unsupported";
export type AskedState = "none" | "asked" | "declined";

export interface NotifyPermissionState {
  /** System permission as last checked without invoking any OS prompt. */
  system: SystemPermission;
  /** Whether the person already answered Manut AI's own pre-prompt on this computer. */
  asked: AskedState;
  /** True once a background notification tried to show while permission was still ungranted. */
  wanted: boolean;
  /** True while the OS permission sheet is awaiting an answer. */
  requesting: boolean;
  /** False until the first check completes, so Settings never flashes a pre-prompt when already granted. */
  checked: boolean;
}

const ASKED_KEY = "manut.notify.asked";

type Plugin = typeof import("@tauri-apps/plugin-notification");

let pluginPromise: Promise<Plugin> | null = null;
const loadPlugin = (): Promise<Plugin> => (pluginPromise ??= import("@tauri-apps/plugin-notification"));

const isTauri = (): boolean => typeof window !== "undefined" && !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

function readAsked(): AskedState {
  try {
    if (typeof localStorage === "undefined") return "none";
    const v = localStorage.getItem(ASKED_KEY);
    return v === "asked" || v === "declined" ? v : "none";
  } catch {
    return "none";
  }
}

/** Saves the person's answer to Manut AI's pre-prompt and verifies storage kept it before reporting success. */
function writeAsked(value: "asked" | "declined"): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(ASKED_KEY, value);
    return localStorage.getItem(ASKED_KEY) === value;
  } catch {
    return false;
  }
}

function readBrowserPermissionSync(): SystemPermission | null {
  if (isTauri()) return null;
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return "prompt";
}

function initialState(): NotifyPermissionState {
  const sync = readBrowserPermissionSync();
  return {
    system: sync ?? "prompt",
    asked: readAsked(),
    wanted: false,
    requesting: false,
    checked: sync !== null,
  };
}

let state: NotifyPermissionState = initialState();
const listeners = new Set<() => void>();
const enabledListeners = new Set<() => void>();
let checkGen = 0;
let inFlightCheck: Promise<SystemPermission> | null = null;
let inFlightRequest: Promise<SystemPermission> | null = null;

/** Subscribes to changes of the app's "Notify me" toggle without adding a new export to `state/store.ts`. */
export function onNotifyEnabledChange(fn: () => void): () => void {
  enabledListeners.add(fn);
  return () => enabledListeners.delete(fn);
}

/** Called by `setNotifyEnabled` in `state/store.ts` so Settings and Home update their notification status live. */
export function notifyEnabledChanged(): void {
  for (const fn of [...enabledListeners]) fn();
}

function emit(next: NotifyPermissionState): void {
  if (
    next.system === state.system &&
    next.asked === state.asked &&
    next.wanted === state.wanted &&
    next.requesting === state.requesting &&
    next.checked === state.checked
  ) {
    return;
  }
  state = next;
  for (const fn of [...listeners]) fn();
}

export function subscribeNotifyPermission(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getNotifyPermissionState(): NotifyPermissionState {
  return state;
}

/** Checks the current OS or browser notification permission without ever invoking `requestPermission()`. */
export async function checkSystemPermission(): Promise<SystemPermission> {
  try {
    if (isTauri()) {
      const n = await loadPlugin();
      if (await n.isPermissionGranted()) return "granted";
      // Retain an in-memory refusal within this session even when storage rejected writing manut.notify.asked.
      return readAsked() === "asked" || state.asked === "asked" ? "denied" : "prompt";
    }
    return readBrowserPermissionSync() ?? "unsupported";
  } catch {
    return "unsupported";
  }
}

/** Re-reads system permission silently and updates subscribers; concurrent callers share one check so simultaneous
 *  notifications never cancel each other, and a check that settles after a newer `requestNotifyPermission()` cannot
 *  overwrite the newer answer. */
export function refreshNotifyPermission(): Promise<SystemPermission> {
  if (inFlightRequest) return inFlightRequest;
  if (inFlightCheck) return inFlightCheck;
  const gen = ++checkGen;
  const run = (async (): Promise<SystemPermission> => {
    const system = await checkSystemPermission();
    if (gen === checkGen) {
      const asked = readAsked();
      emit({
        ...state,
        system,
        asked: system === "granted" ? asked : asked === "none" ? state.asked : asked,
        wanted: system === "prompt" ? state.wanted : false,
        checked: true,
      });
      return system;
    }
    return state.system;
  })().finally(() => {
    if (inFlightCheck === run) inFlightCheck = null;
  });
  inFlightCheck = run;
  return run;
}

/** Used by `notify.ts` before showing a background notification: checks permission without ever prompting the OS. */
export async function hasGrantedPermission(): Promise<boolean> {
  const system = await refreshNotifyPermission();
  return system === "granted";
}

/** Records that a background notification wanted to ring while permission was still ungranted, so Manut AI can show
 *  its own quiet pre-prompt instead of popping macOS's permission sheet unannounced. */
export function noteNotifyWanted(): void {
  if (state.system !== "prompt" || state.asked !== "none" || state.wanted) return;
  emit({ ...state, wanted: true });
}

/** Invokes macOS's or the browser's permission sheet after the person explicitly agreed in Manut AI's own pre-prompt.
 *  Re-entrant calls share the one in-flight request so double clicks never stack system sheets. */
export function requestNotifyPermission(): Promise<SystemPermission> {
  if (inFlightRequest) return inFlightRequest;
  inFlightCheck = null;
  const gen = ++checkGen;
  emit({ ...state, requesting: true });
  const run = (async (): Promise<SystemPermission> => {
    try {
      let next: SystemPermission;
      if (isTauri()) {
        const n = await loadPlugin();
        if (await n.isPermissionGranted()) {
          next = "granted";
        } else {
          const answer = await n.requestPermission();
          next = answer === "granted" ? "granted" : answer === "denied" ? "denied" : "prompt";
        }
      } else if (typeof Notification !== "undefined") {
        if (Notification.permission === "granted") {
          next = "granted";
        } else {
          const answer = await Notification.requestPermission();
          next = answer === "granted" ? "granted" : answer === "denied" ? "denied" : "prompt";
        }
      } else {
        next = "unsupported";
      }
      const decided = next === "granted" || next === "denied";
      if (decided) writeAsked("asked");
      if (gen === checkGen) {
        emit({
          system: next,
          asked: decided ? "asked" : state.asked,
          wanted: false,
          requesting: false,
          checked: true,
        });
      }
      return next;
    } catch {
      if (gen === checkGen) {
        emit({ ...state, requesting: false, checked: true });
      }
      return state.system;
    }
  })().finally(() => {
    // Clear in a microtask after assignment so an already-granted sync path never leaves inFlightRequest latched.
    if (inFlightRequest === run) inFlightRequest = null;
  });
  inFlightRequest = run;
  return run;
}

/** Records that the person picked "Not now" on Manut AI's own pre-prompt without ever calling OS `requestPermission()`.
 *  Returns whether storage confirmed the dismissal. */
export function declineNotifyPrompt(): boolean {
  const kept = writeAsked("declined");
  emit({ ...state, asked: "declined", wanted: false, checked: true });
  return kept;
}

/** Which status or pre-prompt block Settings › General › Notifications should render. Pure. */
export type NotifySettingsMode = "hidden" | "app_off" | "preprompt" | "declined" | "denied" | "unsupported";

export function notifySettingsMode(notifyOn: boolean, perm: NotifyPermissionState): NotifySettingsMode {
  if (!notifyOn) return "app_off";
  if (!perm.checked) return "hidden";
  if (perm.system === "granted") return "hidden";
  if (perm.system === "denied") return "denied";
  if (perm.system === "unsupported") return "unsupported";
  if (perm.asked === "declined") return "declined";
  return "preprompt";
}

/** Whether Home should offer Manut AI's quiet pre-prompt banner: only when a background notification actually tried to
 *  fire while notifications were turned on and the person has neither granted nor declined yet. Pure. */
export function showHomeNotifyPrompt(notifyOn: boolean, perm: NotifyPermissionState): boolean {
  return notifyOn && perm.checked && perm.system === "prompt" && perm.asked === "none" && perm.wanted;
}

/** Follows notification permission and refreshes it whenever the window regains focus (e.g. returning from macOS System Settings). */
export function useNotifyPermission(): NotifyPermissionState {
  const snap = useSyncExternalStore(subscribeNotifyPermission, getNotifyPermissionState, getNotifyPermissionState);
  useEffect(() => {
    void refreshNotifyPermission();
    if (typeof window === "undefined") return;
    const onFocus = () => void refreshNotifyPermission();
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") void refreshNotifyPermission();
    };
    window.addEventListener("focus", onFocus);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return snap;
}

/** Resets cached module state between unit tests. */
export function resetNotifyPermissionForTest(): void {
  pluginPromise = null;
  inFlightCheck = null;
  inFlightRequest = null;
  checkGen += 1;
  state = initialState();
  for (const fn of [...listeners]) fn();
}
