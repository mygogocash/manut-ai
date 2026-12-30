// An owner's preview in the Simple view (item 372; docs/design/redesign/flows/code.md, "Ready for you"): lets an owner
// start, try, reload, open in a browser, and stop the preview of the page Kit made beside the lane's chat, without
// exposing developer clutter (commands, file paths, branch names, secret variable names, exit codes, raw shell errors,
// or terminal logs). Reuses the exact preview store, folder read, `@manut/preview-command`, `@manut/dev-url`, keychain
// vault, and localhost-only sandboxed iframe rules (`previewStore.ts`, `previewFrame.ts`, `previewVault.ts`). Never
// auto-starts any script: `startPreview` runs only on an explicit button press.
//
// `OwnerPreviewPaneView` is pure and hook-free so unit tests can draw every state with `renderToStaticMarkup`.
// `OwnerPreviewPane` connects it to the live stores, cancels stale reads on unmount or lane switch, guards double-starts,
// and keeps keyboard focus inside the pane across state transitions that swap action buttons.
import { Button } from "@manut/ui-kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type Ref, type RefObject } from "react";
import { t, type Key } from "../i18n";
import { useLanePorts } from "../running/ports";
import { getStore, useStore } from "../state/store";
import { Icon } from "../ui/icons";
import { needsOfChat, usePreviewVersion } from "./preview";
import {
  captureAccessibleFormDrafts,
  inspectFrameCrash,
  restoreAccessibleFormDrafts,
  type PreviewCrashReason,
} from "./previewCrash";
import { FRAME_SANDBOX, frameHere, framePlan, type FrameHere, type NoFrame } from "./previewFrame";
import { isLive, previewSecrets, type PreviewPhase } from "./previewRun";
import { openPreview, previewDisplayRun, readPreview, startPreview, stopPreview, usePreviewRecord, type PreviewRecord } from "./previewStore";
import { usePreviewVault, vaultCheck } from "./previewVault";
import { useMovedVersion, withMoved } from "./secretMove";
import { isOwnerPreviewOpen, toggleOwnerPreview, useOwnerPreviewState } from "./ownerPreviewState";
import { OwnerPreview } from "./ownerLane";
import "./codeU8.css";
import type { NoneWhy } from "@manut/preview-command";

/** Maps a non-startable plan reason to plain owner words without naming package.json or scripts. */
export function ownerNoneKey(none: NoneWhy | "lane_scripts"): Key {
  if (none === "refused" || none === "lane_scripts") return "lane.owner.previewRefused";
  if (none === "unreadable") return "lane.owner.previewUnread";
  return "lane.owner.previewNone";
}

/** Maps a shell refusal code to plain owner words so raw shell errors and file paths never appear in the Simple view. */
export function ownerWhyKey(why: string | null): Key {
  if (!why) return "lane.owner.previewFail.other";
  if (why === "changed") return "lane.owner.previewFail.changed";
  if (why === "running") return "lane.owner.previewFail.running";
  if (why === "unconfirmed") return "lane.owner.previewFail.unconfirmed";
  if (why === "unsupported") return "lane.owner.previewFail.unsupported";
  if (why === "not_a_lane") return "lane.owner.previewOnlyLane";
  if (/^missing:(pnpm|yarn|bun|npm)$/.test(why)) return "lane.owner.previewFail.missing";
  return "lane.owner.previewFail.other";
}

/** Maps a non-frameable URL reason to plain owner words without technical jargon. */
export function ownerNoFrameKey(no: NoFrame): Key {
  return no === "windows" ? "lane.owner.previewNoFrameWindows" : "lane.owner.previewNoFrame";
}

/** Status announcement for the pane's single polite live region, or empty when idle/reading. */
function statusText(phase: PreviewPhase, why: string | null, openFailed: boolean): { text: string; tone: "" | "ok" | "err" } {
  if (phase === "starting") return { text: t("lane.owner.previewStartingNote"), tone: "" };
  if (phase === "quiet") return { text: t("lane.owner.previewQuiet"), tone: "" };
  if (phase === "running") {
    return openFailed ? { text: t("lane.preview.openFailed"), tone: "err" } : { text: t("lane.owner.previewReady"), tone: "ok" };
  }
  if (phase === "stopping") return { text: t("lane.owner.previewStoppingNote"), tone: "" };
  if (phase === "stopped") return { text: t("lane.owner.previewStopped"), tone: "" };
  if (phase === "ended") return { text: t("lane.owner.previewEnded"), tone: "err" };
  if (phase === "failed") return { text: t(ownerWhyKey(why)), tone: "err" };
  return { text: "", tone: "" };
}

export interface OwnerPreviewPaneViewProps {
  /** The lane's title, used to give the preview frame an accessible title (never a URL or path). */
  title: string;
  /** The lane's own folder, or null when the session works in the user's own folder (no Start there). */
  dir: string | null;
  record: PreviewRecord;
  /** True while a Start click is awaiting the fresh read / launch before `record.run` flips to `starting`. */
  starting?: boolean;
  onStart: () => void;
  onStop: () => void;
  onOpen: () => void;
  here: FrameHere;
  reloads: number;
  onReload: () => void;
  onClose: () => void;
  paneRef?: Ref<HTMLElement>;
  onPaneFocus?: (e: FocusEvent<HTMLElement>) => void;
  onPaneBlur?: (e: FocusEvent<HTMLElement>) => void;
  onPaneKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  frameCrash?: PreviewCrashReason | null;
  onFrameCrash?: (reason: PreviewCrashReason | null) => void;
  frameRef?: RefObject<HTMLIFrameElement | null>;
  onFrameLoad?: (iframe: HTMLIFrameElement) => void;
  draftsPreserved?: boolean;
}

/** Presentational owner preview pane: one clean header, plain-word status in a single polite live region, Start/Reload/Open/Stop
 *  controls, and the sandboxed localhost iframe while running. Zero developer clutter: no commands, paths, branches, or logs. */
export function OwnerPreviewPaneView({
  title,
  dir,
  record,
  starting = false,
  onStart,
  onStop,
  onOpen,
  here,
  reloads,
  onReload,
  onClose,
  paneRef,
  onPaneFocus,
  onPaneBlur,
  onPaneKeyDown,
  frameCrash,
  onFrameCrash,
  frameRef,
  onFrameLoad,
  draftsPreserved = false,
}: OwnerPreviewPaneViewProps) {
  const { plan, readWhy } = record;
  const run = previewDisplayRun(record);
  const ready = plan && !("none" in plan) ? plan : null;
  const phase = dir ? run.phase : "only";
  const frame = dir && run.phase === "running" && run.url ? framePlan(run.url, here) : null;
  const status = dir ? statusText(run.phase, run.why, record.openFailed) : { text: "", tone: "" as const };
  const canStart = Boolean(dir && ready);

  const startArea = (again: boolean) =>
    canStart ? (
      <div className="lp-acts">
        <Button kind="primary" busy={starting} busyLabel={t("lane.owner.previewStarting")} onClick={onStart} testId="owner-preview-start">
          {again ? t("lane.owner.previewTryAgain") : t("lane.owner.previewStart")}
        </Button>
      </div>
    ) : plan && "none" in plan ? (
      <p className="mut" data-testid="owner-preview-none">
        {t(ownerNoneKey(plan.none))}
      </p>
    ) : readWhy ? (
      <p className="mut" data-testid="owner-preview-unread">
        {t("lane.owner.previewUnread")}
      </p>
    ) : (
      <p className="mut" data-testid="owner-preview-reading">
        {t("lane.owner.previewReading")}
      </p>
    );

  return (
    <aside
      id="owner-preview-pane"
      ref={paneRef}
      className="lpane lp-owner-pane"
      aria-label={t("lane.owner.preview")}
      data-testid="owner-preview-pane"
      data-phase={phase}
      onFocus={onPaneFocus}
      onBlur={onPaneBlur}
      onKeyDown={onPaneKeyDown}
    >
      <div className="lp-term-head">
        <span className="lp-term-title">{t("lane.owner.preview")}</span>
        <button
          type="button"
          className="ss-toggle lp-term-close"
          aria-label={t("lane.owner.previewHide")}
          title={t("lane.owner.previewHide")}
          onClick={onClose}
          data-testid="owner-preview-close"
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="lp-view" data-testid="owner-preview-body">
        <div className="box lp-box" data-testid="owner-preview-box" data-phase={phase}>
          {/* One persistent polite live region so screen readers announce each status or error change once. */}
          <div
            className={status.text ? `lp-state${status.tone ? ` lp-result ${status.tone}` : ""}` : "vh"}
            role="status"
            aria-live="polite"
            data-testid="owner-preview-state"
            data-open-failed={record.openFailed ? "true" : undefined}
          >
            {status.text}
          </div>
          {!dir && (
            <p className="mut" data-testid="owner-preview-only">
              {t("lane.owner.previewOnlyLane")}
            </p>
          )}
          {dir && run.phase === "idle" && (
            <>
              {ready && (
                <p className="mut" data-testid="owner-preview-intro">
                  {t("lane.owner.previewIntro")}
                </p>
              )}
              {startArea(false)}
            </>
          )}
          {dir && (run.phase === "starting" || run.phase === "quiet") && (
            <div className="lp-acts">
              <Button onClick={onStop} testId="owner-preview-stop">
                {t("lane.owner.previewStop")}
              </Button>
            </div>
          )}
          {dir && run.phase === "running" && run.url && (
            <>
              <div className="lp-acts">
                {frame && "src" in frame && (
                  <Button onClick={onReload} testId="owner-preview-reload">
                    {t("lane.preview.reload")}
                  </Button>
                )}
                <Button kind={frame && "no" in frame ? "primary" : "secondary"} onClick={onOpen} testId="owner-preview-open">
                  {t("lane.preview.open")}
                </Button>
                <Button onClick={onStop} testId="owner-preview-stop">
                  {t("lane.owner.previewStop")}
                </Button>
              </div>
              {frame && "no" in frame && (
                <p className="mut" data-testid="owner-preview-noframe" data-why={frame.no}>
                  {t(ownerNoFrameKey(frame.no))}
                </p>
              )}
            </>
          )}
          {dir && run.phase === "stopping" && (
            <div className="lp-acts">
              <Button busy busyLabel={t("lane.preview.stopping")} onClick={onStop} testId="owner-preview-stop">
                {t("lane.owner.previewStop")}
              </Button>
            </div>
          )}
          {dir && run.phase === "stopped" && startArea(false)}
          {dir && run.phase === "ended" && (
            <>
              <div className="lp-crash-inline" role="alert" data-testid="owner-preview-crash-banner" data-crash="exited">
                <p className="lp-crash-title">{t("lane.owner.previewCrashTitle")}</p>
                <p className="mut">{t("lane.owner.previewCrashExited")}</p>
                {canStart && (
                  <div className="lp-acts">
                    <Button kind="primary" busy={starting} busyLabel={t("lane.owner.previewStarting")} onClick={onStart} testId="owner-preview-crash-reload">
                      {t("lane.preview.reload")}
                    </Button>
                  </div>
                )}
              </div>
              {startArea(true)}
            </>
          )}
          {dir && run.phase === "failed" && startArea(true)}
        </div>
        {frame && "src" in frame && (
          <>
            <div className="box lp-page" data-testid="owner-preview-page">
              <iframe
                key={`${frame.src}#${reloads}`}
                className="lp-frame"
                src={frame.src}
                ref={
                  frameRef || onFrameCrash
                    ? (el) => {
                        if (frameRef) (frameRef as { current: HTMLIFrameElement | null }).current = el;
                        if (!el || !onFrameCrash) return;
                        const onErr = () => onFrameCrash("load_error");
                        el.addEventListener("error", onErr);
                        return () => {
                          el.removeEventListener("error", onErr);
                          if (frameRef && frameRef.current === el) {
                            (frameRef as { current: HTMLIFrameElement | null }).current = null;
                          }
                        };
                      }
                    : undefined
                }
                onLoad={(e) => {
                  const reason = inspectFrameCrash(e.currentTarget, frame.src);
                  onFrameCrash?.(reason);
                  if (!reason) onFrameLoad?.(e.currentTarget);
                }}
                sandbox={FRAME_SANDBOX}
                referrerPolicy="no-referrer"
                title={t("lane.owner.previewFrame", { title })}
                data-testid="owner-preview-frame"
              />
              {frameCrash && (
                <div className="lp-crash-banner" role="alert" data-testid="owner-preview-crash-banner" data-crash={frameCrash}>
                  <p className="lp-crash-title">{t("lane.owner.previewCrashTitle")}</p>
                  <p className="mut">{t("lane.owner.previewCrashBody")}</p>
                  {draftsPreserved && (
                    <p className="mut" data-testid="owner-preview-drafts-saved">
                      {t("lane.preview.crashDraftsSaved")}
                    </p>
                  )}
                  <div className="lp-acts">
                    <Button kind="primary" onClick={onReload} testId="owner-preview-crash-reload">
                      {t("lane.preview.reload")}
                    </Button>
                  </div>
                </div>
              )}
            </div>
            <p className="mut lp-frame-note" data-testid="owner-preview-frame-note">
              {t("lane.preview.frameNote")}
            </p>
          </>
        )}
      </div>
    </aside>
  );
}

/** Header button toggling the owner's preview pane in the Simple view, showing a live dot while a preview runs. */
export function OwnerPreviewToggle({
  chatKey,
  away = false,
  buttonRef,
}: {
  chatKey: string;
  away?: boolean;
  buttonRef?: (el: HTMLButtonElement | null) => void;
}) {
  useOwnerPreviewState();
  const record = usePreviewRecord(chatKey);
  const display = previewDisplayRun(record);
  const live = isLive(display);
  const hasRun = display.phase !== "idle";
  const open = !away && isOwnerPreviewOpen(chatKey, hasRun);
  const tip = t(open ? "lane.owner.previewHide" : "lane.owner.previewShow");
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`k-btn ss-owner-preview-toggle${open ? " on" : ""}`}
      title={tip}
      aria-expanded={open}
      aria-controls={open ? "owner-preview-pane" : undefined}
      disabled={away}
      onClick={() => {
        if (!away) toggleOwnerPreview(chatKey, hasRun);
      }}
      data-testid="owner-preview-toggle"
      data-live={live ? "true" : undefined}
    >
      <Icon name="eye" />
      <span>{t("lane.owner.preview")}</span>
      {live && !open && <span className="lp-term-dot" aria-hidden="true" data-testid="owner-preview-live" />}
    </button>
  );
}

/** Header status line for a live preview in the Simple view when the owner preview pane is hidden or unavailable,
 *  so nothing ever runs unseen without a Stop button. `onStopFocus` moves focus to a surviving header control before
 *  Stop flips the phase to `stopping` and unmounts itself. */
export function OwnerHeaderPreview({
  chatKey,
  dir,
  away,
  onStopFocus,
}: {
  chatKey: string;
  dir: string | null;
  away: boolean;
  onStopFocus?: () => void;
}) {
  useOwnerPreviewState();
  const record = usePreviewRecord(chatKey);
  const display = previewDisplayRun(record);
  const open = !!dir && !away && isOwnerPreviewOpen(chatKey, display.phase !== "idle");
  if (open) return null;
  return <OwnerPreview chatKey={chatKey} onStopFocus={onStopFocus} />;
}

/** Live owner preview pane wired to `previewStore`, `previewVault`, and `useLanePorts`. */
export function OwnerPreviewPane({
  chatKey,
  laneDir,
  title,
  onClose,
}: {
  chatKey: string;
  laneDir: string | null;
  title: string;
  onClose: () => void;
}) {
  usePreviewVersion();
  useLanePorts(true);
  const workspace = useStore().shops.current ?? "";
  const [reloads, setReloads] = useState(0);
  const [frameCrash, setFrameCrash] = useState<PreviewCrashReason | null>(null);
  const [draftsPreserved, setDraftsPreserved] = useState(false);
  const savedDraftsRef = useRef<Record<string, string> | null>(null);
  const frameElRef = useRef<HTMLIFrameElement | null>(null);
  const paneRef = useRef<HTMLElement | null>(null);
  const focusInPaneRef = useRef(false);
  const here = useMemo(() => frameHere(), []);
  const record = usePreviewRecord(chatKey);
  const display = previewDisplayRun(record);
  const live = isLive(record.run);
  const starting = Boolean(record.starting);
  const hasPlan = Boolean(record.plan && !("none" in record.plan));

  useEffect(() => {
    setFrameCrash(null);
    setDraftsPreserved(false);
    savedDraftsRef.current = null;
  }, [chatKey, record.run.since]);
  useEffect(() => {
    if (display.phase !== "running") setFrameCrash(null);
  }, [display.phase]);

  // Read the lane's folder when the pane mounts or becomes idle so Start is only offered when a safe preview command exists.
  // Aborted on close, lane switch, or workspace switch so a stale read cannot overwrite a newer state. Never starts any script.
  useEffect(() => {
    if (!laneDir || live) return;
    const control = new AbortController();
    void readPreview(chatKey, laneDir, control.signal);
    return () => control.abort();
  }, [laneDir, chatKey, live, workspace]);

  // When a phase transition removes the button that held keyboard focus (e.g. Start -> Stop or Stopping -> Start),
  // move focus to the next primary action in the pane so focus never drops to document.body.
  useLayoutEffect(() => {
    const el = paneRef.current;
    if (!focusInPaneRef.current || !el) return;
    const active = document.activeElement;
    if (active && active !== document.body && el.contains(active)) return;
    const next =
      el.querySelector<HTMLElement>('[data-testid="owner-preview-stop"]:not(:disabled)') ??
      el.querySelector<HTMLElement>('[data-testid="owner-preview-start"]:not(:disabled)') ??
      el.querySelector<HTMLElement>('[data-testid="owner-preview-open"]:not(:disabled)') ??
      el.querySelector<HTMLElement>('[data-testid="owner-preview-close"]:not(:disabled)');
    next?.focus();
  }, [display.phase, hasPlan]);

  useMovedVersion();
  const chatNeeds = laneDir ? withMoved(laneDir, needsOfChat(chatKey)) : needsOfChat(chatKey);
  const secretNames = previewSecrets(chatNeeds, record.project?.envExample ?? null).map(([name]) => name);
  const vault = usePreviewVault(laneDir, secretNames);

  const handleStart = () => {
    if (!laneDir || record.starting || isLive(record.run)) return;
    setFrameCrash(null);
    const startWorkspace = workspace;
    void startPreview(
      chatKey,
      laneDir,
      chatNeeds,
      vaultCheck(vault),
      () => (getStore().getState().shops.current ?? "") === startWorkspace,
    );
  };

  return (
    <OwnerPreviewPaneView
      title={title}
      dir={laneDir}
      record={record}
      starting={starting}
      onStart={handleStart}
      onStop={() => void stopPreview(chatKey)}
      onOpen={() => void openPreview(chatKey)}
      here={here}
      reloads={reloads}
      onReload={() => {
        const drafts = captureAccessibleFormDrafts(frameElRef.current);
        if (drafts) {
          savedDraftsRef.current = drafts;
          setDraftsPreserved(true);
        }
        setFrameCrash(null);
        setReloads((n) => n + 1);
      }}
      onClose={onClose}
      paneRef={paneRef}
      frameCrash={frameCrash}
      onFrameCrash={setFrameCrash}
      frameRef={frameElRef}
      onFrameLoad={(iframe) => {
        if (savedDraftsRef.current) {
          restoreAccessibleFormDrafts(iframe, savedDraftsRef.current);
          savedDraftsRef.current = null;
          setDraftsPreserved(false);
        }
      }}
      draftsPreserved={draftsPreserved}
      onPaneFocus={() => {
        focusInPaneRef.current = true;
      }}
      onPaneBlur={(e) => {
        if (e.relatedTarget instanceof Node && !paneRef.current?.contains(e.relatedTarget)) {
          focusInPaneRef.current = false;
        }
      }}
      onPaneKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          onClose();
        }
      }}
    />
  );
}
