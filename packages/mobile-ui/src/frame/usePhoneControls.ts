// Live More and Settings cloud controls state for the phone frame (item 344d): workspace selection persisted through
// `MobilePrefsStore` (iOS `manut-prefs`, never WebView `localStorage`), Budget read on Settings open in whole satang,
// owner-only scoping for Scheduled, Customize, Sites and Data controls, and sign-out / account-deletion cleanup.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CloudSessionValue } from "../cloud/CloudAccount";
import type { CloudWorkspace } from "../cloud/client";
import { workspaceOf } from "../cloud/useWorkspaceReads";
import {
  forgetHeldCloudDeletion,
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
  readonly onChatRemoved?: (chatId: string) => void;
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

export function usePhoneControls(input: UsePhoneControlsInput): PhoneControlsState {
  const {
    factory,
    session,
    knownWorkspaces,
    workspace,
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

  const signedIn = session !== null && knownWorkspaces !== null;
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
  const hadSession = useRef(signedIn);
  const explicitSignOut = useRef(false);
  const signOutBusy = session?.account.busy === "signOut";
  useEffect(() => {
    if (hadSession.current && !signedIn) {
      if (activePrefRef.current !== null) updatePrefsRef.current({ activeWorkspace: null });
      if (explicitSignOut.current) {
        explicitSignOut.current = false;
        forgetHeldCloudDeletion();
      }
    } else if (signOutBusy) {
      explicitSignOut.current = true;
    } else if (signedIn && explicitSignOut.current) {
      // Explicit sign-out finished without ending the session (e.g. offline), so keep prior held deletion state intact.
      explicitSignOut.current = false;
    }
    hadSession.current = signedIn;
  }, [signedIn, signOutBusy]);

  const chooseWorkspace = useCallback((id: string) => {
    updatePrefsRef.current({ activeWorkspace: id });
  }, []);

  // Stable wrappers keep `bundle` (and its held approval-core maps) from rebuilding when `CloudSessionProvider` re-renders.
  const handleEnded = useCallback(() => {
    endedRef.current();
  }, []);
  const handleChatRemoved = useCallback((chatId: string) => {
    chatRemovedRef.current?.(chatId);
  }, []);
  const stableNow = useCallback(() => clockRef.current(), []);

  const handleDeleted = useCallback((detail?: { readonly jarCleanupFailed?: boolean }) => {
    updatePrefsRef.current({ activeWorkspace: null });
    deletedRef.current();
    void accountRef.current?.accountDeleted(detail);
  }, []);

  const client = session?.client ?? null;
  const sourceOwner = controlsWords?.sourceOwner ?? "You told Manut";
  const sourceLearned = controlsWords?.sourceLearned ?? "Learned by Manut";
  // Subscribe to held account deletion changes so `hasPendingDeletion` and account-only recovery update reactively.
  const pendingDeletion = useSyncExternalStore(
    subscribeHeldCloudDeletion,
    () => (signedIn ? hasHeldCloudDeletion(workspaces) : false),
    () => false,
  );
  const needsAccountOnly = !(workspace !== null && workspace.role === "owner") && pendingDeletion;

  const bundle = useMemo<CloudControlsBundle | null>(() => {
    if (!factory || !client || !signedIn) return null;
    const forWorkspaceId = workspace?.id ?? null;
    return factory({
      client,
      workspace,
      workspaces,
      words: { sourceOwner, sourceLearned },
      now: stableNow,
      onEnded: handleEnded,
      onDeleted: handleDeleted,
      onChatRemoved: handleChatRemoved,
      isStillActive: () => activeSessionRef.current.signedIn && activeSessionRef.current.workspaceId === forWorkspaceId,
    });
    // `needsAccountOnly` rebuilds the bundle when a stopped deletion enters or leaves account-only recovery.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [factory, client, signedIn, workspace, workspaces, sourceOwner, sourceLearned, stableNow, handleEnded, handleDeleted, handleChatRemoved, needsAccountOnly]);

  // Read budget when Settings opens or the active workspace changes while open; tag each read with its workspace id so a
  // workspace switch never flashes the previous workspace's spend for even one render frame.
  const [budget, setBudget] = useState<{ workspaceId: string; spentSatang: number; capSatang: number } | null>(null);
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
    budget !== null && activeWorkspaceId !== null && budget.workspaceId === activeWorkspaceId
      ? { spentSatang: budget.spentSatang, capSatang: budget.capSatang }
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
