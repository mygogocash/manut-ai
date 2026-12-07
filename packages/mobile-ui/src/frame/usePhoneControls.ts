// Live More and Settings cloud controls state for the phone frame (item 344d): workspace selection persisted through
// `MobilePrefsStore` (iOS `manut-prefs`, never WebView `localStorage`), Budget read on Settings open in whole satang,
// owner-only scoping for Scheduled, Customize, Sites and Data controls, and sign-out / account-deletion cleanup.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CloudSessionValue } from "../cloud/CloudAccount";
import type { CloudWorkspace } from "../cloud/client";
import { workspaceOf } from "../cloud/useWorkspaceReads";
import type { CloudControlsBundle, CloudControlsFactory } from "../controls/cloudControls";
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

  // Clear persisted activeWorkspace strictly when a signed-in session ends (not on initial signed-out launch or offline checks).
  const hadSession = useRef(signedIn);
  useEffect(() => {
    if (hadSession.current && !signedIn && activePrefRef.current !== null) {
      updatePrefsRef.current({ activeWorkspace: null });
    }
    hadSession.current = signedIn;
  }, [signedIn]);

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

  const handleDeleted = useCallback(() => {
    updatePrefsRef.current({ activeWorkspace: null });
    deletedRef.current();
    void accountRef.current?.accountDeleted();
  }, []);

  const client = session?.client ?? null;
  const sourceOwner = controlsWords?.sourceOwner ?? "You told Manut";
  const sourceLearned = controlsWords?.sourceLearned ?? "Learned by Manut";

  const bundle = useMemo<CloudControlsBundle | null>(() => {
    if (!factory || !client || !signedIn) return null;
    return factory({
      client,
      workspace,
      workspaces,
      words: { sourceOwner, sourceLearned },
      now: stableNow,
      onEnded: handleEnded,
      onDeleted: handleDeleted,
      onChatRemoved: handleChatRemoved,
    });
  }, [factory, client, signedIn, workspace, workspaces, sourceOwner, sourceLearned, stableNow, handleEnded, handleDeleted, handleChatRemoved]);

  // Read budget when Settings opens or the active workspace changes while open; stale reads from earlier workspaces are dropped.
  const [budget, setBudget] = useState<{ spentSatang: number; capSatang: number } | null>(null);
  const budgetSeq = useRef(0);
  const readBudget = bundle?.readBudget ?? null;
  useEffect(() => {
    const mine = ++budgetSeq.current;
    setBudget(null);
    if (settingsOpen && readBudget) {
      void readBudget().then((got) => {
        if (mine === budgetSeq.current) setBudget(got);
      });
    }
    return () => {
      budgetSeq.current += 1;
    };
  }, [settingsOpen, readBudget]);

  const owns = bundle !== null && workspace !== null && workspace.role === "owner";
  const hasPendingDeletion = bundle?.hasPendingDeletion === true;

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
    ...(budget ? { budget } : {}),
    ...(bundle?.data && dataLabel ? { data: { label: dataLabel, open: openData } } : {}),
    ...(factory && signedIn && session
      ? {
          signOut: {
            run: () => void session.account.signOut(),
            busy: session.account.busy === "signOut",
            error: session.account.signOutError,
          },
        }
      : {}),
  };

  return { owns, hasPendingDeletion, bundle, settingsHost };
}
