// Live More and Settings cloud controls state for the phone frame (item 344d): workspace selection persisted through
// `MobilePrefsStore` (iOS `manut-prefs`, never WebView `localStorage`), Budget read on Settings open in whole satang,
// owner-only scoping for Scheduled, Customize, Sites and Data controls, and sign-out / account-deletion cleanup.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CloudSessionValue } from "../cloud/CloudAccount";
import type { CloudWorkspace } from "../cloud/client";
import { workspaceOf } from "../cloud/useWorkspaceReads";
import {
  forgetHeldCloudDeletion,
  forgetPreparedExport,
  hasHeldCloudDeletion,
  subscribeHeldCloudDeletion,
  type CloudControlsBundle,
  type CloudControlsFactory,
} from "../controls/cloudControls";
import type { ControlsWords } from "../controls/words";
import type { MobilePrefs, MobilePrefsPatch } from "../prefsSchema";
import type { HostSettings, SettingsPrefs } from "../settings/model";

/** Resolves the active workspace from the saved opaque id, falling back to `workspaceOf` (first owned ready, else first
 *  ready) without erasing an unknown or not-yet-loaded saved id. */
export function pickActiveWorkspace(
  workspaces: readonly CloudWorkspace[],
  chosenId: string | null,
): CloudWorkspace | null {
  if (chosenId !== null) {
    const chosen = workspaces.find((one) => one.id === chosenId && one.ready);
    if (chosen) return chosen;
  }
  return workspaceOf(workspaces);
}

/** Tracks the last workspace that was active through a signed-out gap (`active` null), and says whether the workspace that is
 *  active now is a different one from it. An open thread belongs to the workspace that opened it, so signing out and then
 *  into another account must leave it rather than mount its ID under the new workspace (CodeRabbit on #766). */
export function rememberWorkspace(last: string | null, active: string | null): { last: string | null; changed: boolean } {
  if (active === null) return { last, changed: false };
  return { last: active, changed: last !== null && last !== active };
}

export interface UsePhoneControlsInput {
  readonly factory: CloudControlsFactory | null | undefined;
  readonly session: CloudSessionValue | null;
  readonly knownWorkspaces: readonly CloudWorkspace[] | null;
  readonly workspace: CloudWorkspace | null;
  readonly prefs: MobilePrefs;
  readonly updatePrefs: (patch: MobilePrefsPatch) => void;
  readonly baseSettings: HostSettings | undefined;
  readonly lookPrefs: SettingsPrefs;
  readonly settingsOpen: boolean;
  readonly controlsWords: ControlsWords | undefined;
  readonly dataLabel: string | undefined;
  readonly openData: () => void;
  readonly onEnded: () => void;
  readonly onAccountDeleted: () => void;
  readonly onChatRemoved?: (chatId: string, workspace: string, person: string | null) => void;
  readonly clock: () => number;
}

export interface PhoneControlsState {
  /** True when live controls are active and the active workspace is owned by this person. */
  readonly owns: boolean;
  /** True when a stopped account deletion is pending and must stay reachable even with zero workspaces owned. */
  readonly hasPendingDeletion: boolean;
  /** The live control adapters for the active workspace, or null when signed out / practice / unconfigured. */
  readonly bundle: CloudControlsBundle | null;
  /** Complete `HostSettings` ready to hand to `SettingsSheet`. */
  readonly settingsHost: HostSettings;
}

const NO_WORKSPACES: readonly CloudWorkspace[] = [];

/** Keeps the previous value while a new one is equal by content, so a revalidation that returns the same workspaces does not
 *  rebuild what is keyed on them (and with it the held approvals of the Scheduled and Customize adapters). */
function useStableByContent<T>(value: T): T {
  const kept = useRef(value);
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value;
  return kept.current;
}

export function usePhoneControls(input: UsePhoneControlsInput): PhoneControlsState {
  const {
    factory,
    session,
    knownWorkspaces: knownIn,
    workspace: workspaceIn,
    prefs,
    updatePrefs,
    baseSettings,
    lookPrefs,
    settingsOpen,
    controlsWords,
    dataLabel,
    openData,
    onEnded,
    onAccountDeleted,
    onChatRemoved,
    clock,
  } = input;

  const knownWorkspaces = useStableByContent(knownIn);
  const workspace = useStableByContent(workspaceIn);
  // The cached list outlives the session for one render after a sign-out, so a phase that says the session ended is not signed in.
  const ended = session !== null && ["out", "off", "email", "code"].includes(session.account.phase.name);
  const signedIn = session !== null && knownWorkspaces !== null && !ended;
  const workspaces = knownWorkspaces ?? NO_WORKSPACES;
  const readyWorkspaces = useMemo(() => workspaces.filter((one) => one.ready), [workspaces]);

  const accountRef = useRef(session?.account ?? null);
  accountRef.current = session?.account ?? null;
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const deletedRef = useRef(onAccountDeleted);
  deletedRef.current = onAccountDeleted;
  const chatRemovedRef = useRef(onChatRemoved);
  chatRemovedRef.current = onChatRemoved;
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const updatePrefsRef = useRef(updatePrefs);
  updatePrefsRef.current = updatePrefs;
  const activePrefRef = useRef(prefs.activeWorkspace);
  activePrefRef.current = prefs.activeWorkspace;
  const activeSessionRef = useRef<{ signedIn: boolean; workspaceId: string | null }>({
    signedIn,
    workspaceId: workspace?.id ?? null,
  });
  activeSessionRef.current = { signedIn, workspaceId: workspace?.id ?? null };

  // Clear persisted activeWorkspace strictly when a signed-in session ends (not on initial signed-out launch or offline checks),
  // and clear held account deletion state when an explicit Sign out ends the session so another account cannot inherit it.
  // Counts the signed-in sessions this frame has seen: a completion that began in an earlier one must not act on the
  // account that is signed in now (an account deletion's answer can arrive after a sign-out and another sign-in).
  const sessionEpoch = useRef(0);
  const lastSignedIn = useRef(signedIn);
  if (lastSignedIn.current !== signedIn) {
    lastSignedIn.current = signedIn;
    sessionEpoch.current += 1;
  }
  // False once the frame has gone (a locked or cancelled vault read replaces it): its export has nowhere to be handed over.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const hadSession = useRef(signedIn);
  const explicitSignOut = useRef(false);
  const signOutBusy = session?.account.busy === "signOut";
  const signOutError = session?.account.signOutError ?? null;
  useEffect(() => {
    if (hadSession.current && !signedIn) {
      // A prepared export is the person's private file, and no other session may hand it over.
      forgetPreparedExport();
      if (activePrefRef.current !== null) updatePrefsRef.current({ activeWorkspace: null });
      if (explicitSignOut.current) {
        explicitSignOut.current = false;
        forgetHeldCloudDeletion();
      }
    } else if (signOutBusy) {
      explicitSignOut.current = true;
    } else if (signedIn && explicitSignOut.current && signOutError !== null) {
      // Explicit sign-out refused without ending the session (e.g. offline), so keep prior held deletion state intact.
      // Only a said failure resets it: the busy flag can drop a render before the signed-out phase lands, and resetting
      // then left a held deletion for the next account to inherit.
      explicitSignOut.current = false;
    }
    hadSession.current = signedIn;
  }, [signedIn, signOutBusy, signOutError]);

  const chooseWorkspace = useCallback((id: string) => {
    updatePrefsRef.current({ activeWorkspace: id });
  }, []);

  // Stable wrappers keep `bundle` (and its held approval-core maps) from rebuilding when `CloudSessionProvider` re-renders.
  const handleEnded = useCallback(() => {
    endedRef.current();
  }, []);
  const handleChatRemoved = useCallback((chatId: string, forWorkspace: string, person: string | null) => {
    chatRemovedRef.current?.(chatId, forWorkspace, person);
  }, []);
  const stableNow = useCallback(() => clockRef.current(), []);

  // The epoch of the session an account deletion ended, so its own jar failure (which lands after the sign-out it caused)
  // is still told, while a later sign-in's is not.
  const deletedEpoch = useRef<number | null>(null);
  const handleDeleted = useCallback(() => {
    deletedEpoch.current = sessionEpoch.current;
    updatePrefsRef.current({ activeWorkspace: null });
    deletedRef.current();
    void accountRef.current?.accountDeleted();
  }, []);
  // A check after a lost deletion answer found the session over: the signed-out screen and the wipe of what the session
  // read happen now, once, for the session that asked. The deletion itself stays unconfirmed and is held to be finished.
  const handleSessionOver = useCallback(() => {
    updatePrefsRef.current({ activeWorkspace: null });
    deletedRef.current();
    void accountRef.current?.accountDeleted();
  }, []);
  const handleJarCleanupFailed = useCallback(() => {
    accountRef.current?.deletionCleanupFailed();
  }, []);

  const client = session?.client ?? null;
  const sourceOwner = controlsWords?.sourceOwner ?? "You told Manut";
  const sourceLearned = controlsWords?.sourceLearned ?? "Learned by Manut";
  // Subscribe to held account deletion changes so `hasPendingDeletion` and account-only recovery update reactively.
  const pendingDeletion = useSyncExternalStore(
    subscribeHeldCloudDeletion,
    () => (signedIn ? hasHeldCloudDeletion(workspaces, sessionEpoch.current) : false),
    () => false,
  );
  const needsAccountOnly = !(workspace !== null && workspace.role === "owner") && pendingDeletion;

  const bundle = useMemo<CloudControlsBundle | null>(() => {
    if (!factory || !client || !signedIn) return null;
    const forWorkspaceId = workspace?.id ?? null;
    const forEpoch = sessionEpoch.current;
    const sameSession = () => sessionEpoch.current === forEpoch;
    return factory({
      client,
      workspace,
      workspaces,
      epoch: forEpoch,
      words: { sourceOwner, sourceLearned },
      now: stableNow,
      onEnded: handleEnded,
      // A deletion that began under an earlier session ends nothing of the account signed in now.
      // Each of these three reaches the account hook and the offline store, so none runs once the frame has unmounted:
      // the epoch stops changing then, and a replacement frame on the same store would lose its own offline copy.
      onDeleted: () => {
        if (mounted.current && sameSession()) handleDeleted();
      },
      onSessionOver: () => {
        if (mounted.current && sameSession()) handleSessionOver();
      },
      onJarCleanupFailed: () => {
        if (!mounted.current) return;
        // The deletion signs the account out first, which advances the epoch once; only a newer sign-in replaces the session.
        const endedByDeletion =
          deletedEpoch.current === forEpoch && sessionEpoch.current === forEpoch + 1 && !activeSessionRef.current.signedIn;
        if (sameSession() || endedByDeletion) handleJarCleanupFailed();
      },
      onChatRemoved: handleChatRemoved,
      // The same session, not only a signed-in one: another person's sign-in to the same workspace is not this export's.
      isStillActive: () => mounted.current && sameSession() && activeSessionRef.current.signedIn && activeSessionRef.current.workspaceId === forWorkspaceId,
    });
    // `needsAccountOnly` rebuilds the bundle when a stopped deletion enters or leaves account-only recovery.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [factory, client, signedIn, workspace, workspaces, sourceOwner, sourceLearned, stableNow, handleEnded, handleDeleted, handleSessionOver, handleJarCleanupFailed, handleChatRemoved, needsAccountOnly]);

  // Read budget when Settings opens or the active workspace changes while open; tag each read with its workspace id so a
  // workspace switch never flashes the previous workspace's spend for even one render frame.
  const [budget, setBudget] = useState<{ workspaceId: string; spentSatang: number; capSatang: number; freeCap?: true } | null>(null);
  const budgetSeq = useRef(0);
  const readBudget = bundle?.readBudget ?? null;
  const activeWorkspaceId = workspace?.id ?? null;
  useEffect(() => {
    const mine = ++budgetSeq.current;
    setBudget(null);
    if (settingsOpen && readBudget && activeWorkspaceId !== null) {
      const forWorkspace = activeWorkspaceId;
      void readBudget().then((got) => {
        if (mine === budgetSeq.current) setBudget(got ? { workspaceId: forWorkspace, ...got } : null);
      });
    }
    return () => {
      budgetSeq.current += 1;
    };
  }, [settingsOpen, readBudget, activeWorkspaceId]);

  const owns = bundle !== null && workspace !== null && workspace.role === "owner";
  const hasPendingDeletion = bundle !== null && (pendingDeletion || bundle.hasPendingDeletion === true);
  const scopedBudget =
    // A cached budget is private: it is shown only while signed in, so the first `out` render after a sign-out or a
    // deletion cannot hand the previous workspace's figures to Settings before the effect clears them.
    signedIn && budget !== null && activeWorkspaceId !== null && budget.workspaceId === activeWorkspaceId
      ? { spentSatang: budget.spentSatang, capSatang: budget.capSatang, ...(budget.freeCap === true ? { freeCap: true as const } : {}) }
      : null;

  const settingsHost: HostSettings = {
    ...(baseSettings ?? { version: "" }),
    prefs: lookPrefs,
    ...(factory && signedIn && workspace
      ? {
          person: {
            // Only an owned workspace's `ownerName` is the signed-in person's own name; never label a helper as the owner.
            ...(workspace.role === "owner" && workspace.ownerName ? { name: workspace.ownerName } : {}),
            workspace: workspace.name,
          },
        }
      : {}),
    ...(factory && signedIn && workspace && readyWorkspaces.length > 1
      ? {
          workspaces: {
            current: workspace.id,
            options: readyWorkspaces.map((one) => ({ id: one.id, name: one.name })),
            choose: chooseWorkspace,
          },
        }
      : {}),
    ...(scopedBudget ? { budget: scopedBudget } : {}),
    ...(bundle?.data && dataLabel ? { data: { label: dataLabel, open: openData } } : {}),
    ...(factory && signedIn && session
      ? {
          signOut: {
            run: () => {
              if (session.account.busy === null) explicitSignOut.current = true;
              void session.account.signOut();
            },
            busy: session.account.busy === "signOut",
            error: session.account.signOutError,
          },
        }
      : {}),
  };

  return { owns, hasPendingDeletion, bundle, settingsHost };
}
