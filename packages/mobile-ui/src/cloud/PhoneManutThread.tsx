// The phone's Manut tab wired to the shared `ManutThread` through the phone's cloud client (item 342c): lifelong thread
// segments and scrollback, text attachments, verified Seen receipts, honest send receipts, inline Cloud approvals through
// `useCloudNeeds`, helper pass-on, daily summaries, and sealed offline copy updates guarded against sign-out races.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepRead, offlineErasures, type OfflineStore } from "../offline/model";
import { en as appEn, type AppStrings } from "../strings/app";
import type { FrameWords, MobileStrings } from "../strings/frame";
import type { Call } from "../voiceui/useCall";
import type { Brief } from "./brief";
import type { CloudClient, CloudWorkspace } from "./client";
import type { CompanionMessage } from "./companion";
import { companionShopOf, ManutThread, manutThreadApi, type SessionEndWhy } from "./ManutThread";
import type { CloudNeedsState } from "./useCloudNeeds";
import { offlineReadOf, type KeepWords } from "./useWorkspaceReads";

/** Builds the full `AppStrings` table `ManutThread` and `AskCard` read, preserving the host's own Mac and date strings
 *  (and any custom `AppStrings` table the phone app passed) while using the phone frame's Manut and daily-summary labels. */
export function appStringsFrom(s: MobileStrings, f: FrameWords): AppStrings {
  const base: AppStrings = "companion" in s ? (s as AppStrings) : { ...appEn, ...s };
  return {
    ...base,
    shell: {
      ...base.shell,
      manut: f["phone.manut"],
      briefMark: f["phone.briefMark"],
    },
  };
}

export interface PhoneManutThreadProps {
  s: AppStrings;
  client: CloudClient;
  workspaces: readonly CloudWorkspace[];
  needsState: CloudNeedsState;
  /** True only while the device is online and the approvals read did not fail offline. */
  live: boolean;
  /** False while another phone tab is shown so the thread stays mounted without losing in-flight sends or scrollback. */
  visible: boolean;
  now: number;
  briefs: readonly Brief[];
  offline: OfflineStore | null | undefined;
  /** The active workspace whose sealed offline copy this phone keeps; companion writes for any other workspace are skipped. */
  offlineWorkspaceId?: string | null;
  keepWords: KeepWords;
  reason: string;
  ended: (why?: SessionEndWhy) => void | Promise<boolean>;
  clock?: () => number;
  call?: Call;
  onCanSend?: (shop: string, can: boolean | null) => void;
  /** Active character ID to attach to companion messages, or null for default Manut. */
  characterId?: string | null;
}

export function PhoneManutThread({
  s,
  client,
  workspaces,
  needsState,
  live,
  visible,
  now,
  briefs,
  offline,
  offlineWorkspaceId,
  keepWords,
  reason,
  ended,
  clock = Date.now,
  call,
  onCanSend,
  characterId = null,
}: PhoneManutThreadProps) {
  const api = useMemo(() => manutThreadApi(client), [client]);
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const offlineWorkspaceIdRef = useRef(offlineWorkspaceId);
  offlineWorkspaceIdRef.current = offlineWorkspaceId;
  const keepWordsRef = useRef(keepWords);
  keepWordsRef.current = keepWords;
  const clockRef = useRef(clock);
  clockRef.current = clock;

  const beforeRead = useCallback(() => (offline ? offlineErasures(offline) : 0), [offline]);

  const onMessages = useCallback(
    (shop: string, messages: readonly CompanionMessage[], since?: number, stillWanted?: () => boolean) => {
      if (offlineWorkspaceIdRef.current !== undefined && shop !== offlineWorkspaceIdRef.current) return;
      const ws = workspacesRef.current.find((one) => one.id === shop);
      const scope = ws?.you ? { person: ws.you, workspace: ws.id } : null;
      // Recheck right before committing in case the person switched active workspaces while status/queue awaited.
      const keepSameScope = () =>
        (stillWanted ? stillWanted() : true) &&
        (offlineWorkspaceIdRef.current === undefined || offlineWorkspaceIdRef.current === shop);
      void keepRead(offline, scope, offlineReadOf(keepWordsRef.current, { companion: messages }), clockRef.current(), reason, since, keepSameScope).catch(() => false);
    },
    [offline, reason],
  );

  const companionId = useMemo(() => companionShopOf(workspaces)?.id ?? null, [workspaces]);
  const unkeptCompanion = useRef<string | null>(null);
  const [refreshSeq, setRefreshSeq] = useState(0);
  useEffect(() => {
    if (!offline || companionId === null || offlineWorkspaceId === undefined) return;
    if (offlineWorkspaceId !== companionId) {
      unkeptCompanion.current = companionId;
      return;
    }
    if (unkeptCompanion.current === companionId && live) {
      unkeptCompanion.current = null;
      setRefreshSeq((n) => n + 1);
    }
  }, [companionId, offlineWorkspaceId, live, offline]);

  return (
    <ManutThread
      s={s}
      api={api}
      shops={workspaces}
      needs={needsState.needs}
      answered={needsState.answered}
      busy={needsState.busy}
      live={live}
      onAnswer={(ask, effect) => void needsState.answer(ask, effect)}
      onPassedOn={() => void needsState.retry()}
      visible={visible}
      now={now}
      briefs={briefs}
      {...(call ? { call } : {})}
      {...(onCanSend ? { onCanSend } : {})}
      beforeRead={beforeRead}
      onMessages={onMessages}
      onSessionEnded={ended}
      onRetryNeeds={() => void needsState.retry()}
      holdUnclear
      refreshTrigger={refreshSeq}
      characterId={characterId}
    />
  );
}
