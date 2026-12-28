// Settings › Updates (item 326, the flow's "Updates"): the app keeps itself current without interrupting work, and this page says how
// that is going, in the flow's words: a check being made, up to date, a version ready with Restart to update or Later, a download
// with its bar, a download that failed, no connection, and "You're on 1.8." for a day after an update. How it is going is
// sidebar/updateState.ts's, which the side menu's Update button reads too, so the two never disagree. Below it is the channel
// (Stable, or Alpha when this build holds the alpha key), which used to be a row of General › System.
//
// An update never restarts the app by itself: Restart to update asks first with the same confirm the button asks with, which names
// the sessions that are running and what becomes of them. The Mac App Store edition never updates itself (the store does), so
// its page says so and offers nothing else (docs/app-store.md).
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import { Spinner } from "../ui";
import { Modes } from "./window/controls";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { isAppStore } from "../appStore";
import { getSessions } from "../sessions/sessions";
import { sessionMode } from "../sessions/agents";
import { runningLine, UpdateConfirm } from "../sidebar/UpdateConfirm";
import { availableChannels, holdsAlphaKey, parseChannel, pickChannel, setUpdateChannel, showsBackNote, updateChannel, type UpdateChannel } from "../sidebar/updateChannel";
import { dismissFailedUpdate, installUpdate, UPDATED_FOR_MS, useUpdates, type UpdateView } from "../sidebar/updateState";
import type { PendingUpdate } from "../sidebar/updater";
import { Row } from "./DevRow";
import { SavedRow } from "./window/SavedRow";
import { kept } from "./window/kept";
import { NO_CHANGE } from "./window/save";
import { useRowSave } from "./window/rowSave";

const subscribeOnline = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};
/** Whether the computer says it has a connection. A browser that does not say is taken to have one. */
const useOnline = () => useSyncExternalStore(subscribeOnline, () => typeof navigator === "undefined" || navigator.onLine !== false, () => true);

/** A download's bar: a track and the accent over it as wide as the part that has come. The accent is for work in progress. */
function Bar({ pct, label }: { pct: number; label: string }) {
  return (
    <span className="upd-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} data-testid="update-bar">
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}

/** What the page says of the update, by how it is going: one row, which a screen reader hears when it changes (a download's
 *  percentage is a bar, not a sentence to read out at every step). */
function Status({ v, online }: { v: UpdateView; online: boolean }) {
  const { state } = v;
  const version = v.version;
  /** The release a question to restart could be about: the one that is ready, or the one a try failed on. Null while there is none. */
  const offered = state.kind === "ready" || state.kind === "failed" ? state.update.version : null;
  /** The release the question was opened for. The question is about that offer and no other (CodeRabbit on #478), so it is open only
   *  while that release is still the one on offer, and the effect below clears it when it is not. */
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const asking = askedFor !== null && askedFor === offered;
  const [later, setLater] = useState(false);
  /** The button that asked (Restart to update, or Retry): the keyboard goes back to it when the question is cancelled. */
  const asker = useRef<HTMLButtonElement>(null);
  /** The status row container, used to keep keyboard focus inside the Settings dialog if dismissing leaves no button behind. */
  const statusBox = useRef<HTMLDivElement>(null);
  /** Cancel and Esc give the keyboard back to the button once the confirm and its focus trap are gone. */
  const refocus = useRef(false);
  /** Dismissing a failed update unmounts the Dismiss button and needs to hand focus to Restart or the Settings dialog. */
  const dismissed = useRef(false);
  useEffect(() => {
    if (asking || !refocus.current) return;
    refocus.current = false;
    asker.current?.focus();
  }, [asking]);
  // A question does not outlive its offer. When a check withdraws the release, or finds another one, the question closes with it, and a
  // later offer waits for its own press of Restart or Retry, where it used to open the dialog by itself. The keyboard went with the dialog,
  // so it goes back to the button when there is one drawn for the release now on offer.
  useEffect(() => {
    if (askedFor === null || askedFor === offered) return;
    setAskedFor(null);
    if (offered !== null) asker.current?.focus();
  }, [askedFor, offered]);
  // Dismissing a failed state unmounts the Dismiss button: move focus to Restart when the release is still on offer,
  // or back to the Settings dialog when nothing is offered, so the keyboard does not land on document.body outside the trap.
  useEffect(() => {
    if (!dismissed.current || state.kind === "failed") return;
    dismissed.current = false;
    if (asker.current) {
      asker.current.focus();
      return;
    }
    statusBox.current?.closest<HTMLElement>('[role="dialog"]')?.focus();
  }, [state.kind]);

  /** The confirm that stands before an install, for a ready version and for a failed try alike (the side menu's button asks both ways, so
   *  Retry is no way round it: CodeRabbit on #478). It names the sessions that are running and what becomes of them, and installs only on
   *  its "Update and restart". Cancel and Esc give the keyboard back to the button that asked. */
  const confirm = (update: PendingUpdate) => {
    const ss = getSessions().getState();
    return (
      <UpdateConfirm
        version={update.version}
        running={runningLine(ss.list, (r) => sessionMode(ss.agents, r))}
        onCancel={() => {
          refocus.current = true;
          setAskedFor(null);
        }}
        onConfirm={() => {
          setAskedFor(null);
          void installUpdate(update);
        }}
      />
    );
  };
  /** The one row, named by `kind` for the browser specs; a polite live region unless it is an alert, or a download (null). */
  const row = (kind: string, children: ReactNode, live: "status" | "alert" | null = "status") => (
    <div ref={statusBox} role={live ?? undefined} data-testid="update-status" data-state={kind}>
      {children}
    </div>
  );

  if (state.kind === "installing") {
    const named = state.update.version;
    const label = state.pct === null ? t("upd.downloading", { version: named }) : t("upd.downloadingPct", { version: named, n: state.pct });
    return row(
      "installing",
      <Row title={label}>{state.pct === null ? <Spinner size={14} label={label} /> : <Bar pct={state.pct} label={t("upd.downloading", { version: named })} />}</Row>,
      null,
    );
  }
  if (state.kind === "restarting") {
    return row(
      "restarting",
      <Row title={t("upd.restarting")}>
        <Spinner size={14} label={t("upd.restarting")} />
      </Row>,
    );
  }
  if (state.kind === "failed") {
    const update = state.update;
    // Retry asks first, as the side menu's button does: a try that failed is still a restart of the app, and the person has not said yes to
    // this one. The keyboard goes back to Retry when the question is cancelled.
    return row(
      "failed",
      <>
        <Row title={t("upd.downloadFailed")} hint={state.error}>
          <span className="st-pair">
            <button ref={asker} type="button" className="st-btn" onClick={() => setAskedFor(update.version)} aria-haspopup="dialog" aria-expanded={asking} data-testid="update-retry">
              {t("upd.retry")}
            </button>
            <button
              type="button"
              className="st-btn"
              onClick={() => {
                dismissed.current = true;
                setAskedFor(null);
                dismissFailedUpdate();
              }}
              data-testid="update-dismiss"
            >
              {t("upd.dismiss")}
            </button>
          </span>
        </Row>
        {asking && confirm(update)}
      </>,
      "alert",
    );
  }
  if (state.kind === "ready") {
    const update = state.update;
    return row(
      "ready",
      <>
        <Row title={t("upd.ready", { version: update.version })} hint={t(later ? "upd.laterHint" : "upd.readyHint")}>
          <span className="st-pair">
            <button ref={asker} type="button" className="st-btn dark" onClick={() => setAskedFor(update.version)} aria-haspopup="dialog" aria-expanded={asking} data-testid="update-restart">
              {t("upd.restartNow")}
            </button>
            {!later && (
              <button type="button" className="st-btn" onClick={() => setLater(true)} data-testid="update-later">
                {t("upd.later")}
              </button>
            )}
          </span>
        </Row>
        {asking && confirm(update)}
      </>,
    );
  }
  // nothing to install: say what is known, the offline words before a failed check's before a check still on its way
  if (!online) return row("offline", <Row title={version ? t("upd.offline", { version }) : t("upd.offlineBare")} />);
  if (v.checkFailed) return row("check-failed", <Row title={t("upd.checkFailed")} />);
  if (!v.checked)
    return row(
      "checking",
      <Row title={t("upd.checking")}>
        <Spinner size={14} label={t("upd.checking")} />
      </Row>,
    );
  // "You're on 1.8." for a day after an update, then one line
  const fresh = version !== null && v.updatedAt !== null && Date.now() - v.updatedAt < UPDATED_FOR_MS;
  return row(
    "current",
    <Row title={fresh ? t("upd.on", { version }) : t("upd.upToDate")}>{version && <span className="st-val mono">{version}</span>}</Row>,
  );
}

/** The channel (item 111f): Stable, or Alpha when this build holds the alpha key. Alpha is the person's own opt-in: choosing it asks
 *  once with the shared confirm card, and nothing else turns it on. Going back to Stable is one click and says what happens on an
 *  Alpha build: the updater never installs an older version, so the next Stable release newer than this build is the one that comes
 *  (docs/decisions/111f-alpha-channel.md). Kept on this Mac and read at every check (sidebar/updateChannel.ts). */
function ChannelRow() {
  const [channel, setChannel] = useState<UpdateChannel>(updateChannel());
  const alpha = holdsAlphaKey();
  return (
    <SavedRow
      title={t("set.updatesChannel")}
      hint={t(alpha ? "set.updatesAlphaNote" : "set.updatesStableNote")}
      hints={[showsBackNote(channel) ? t("set.updatesBackNote") : null]}
    >
      <ChannelControl channel={channel} onChannel={setChannel} />
    </SavedRow>
  );
}

/** The channel's switch and its confirm, inside its row so a change says "Saved" there. Choosing Alpha only asks (nothing changes until
 *  the person says yes), so that choice is `NO_CHANGE` to the row, and the yes is the change. */
function ChannelControl({ channel, onChannel }: { channel: UpdateChannel; onChannel: (channel: UpdateChannel) => void }) {
  const run = useRowSave();
  const [asking, setAsking] = useState(false);
  const answered = useRef(false);
  // `setUpdateChannel` drops a choice that the storage will not take, and the channel is read back from the storage, so a dropped choice
  // reads back as the old channel: the row says "Couldn't save" and the control stays on what is kept, where it said "Saved" for a
  // channel that did not change (CodeRabbit on #478). The control follows what is kept in either case.
  const choose = (next: UpdateChannel) => kept(() => setUpdateChannel(next), updateChannel, next, onChannel);
  const openAsk = () => {
    answered.current = false;
    setAsking(true);
  };
  const cancelAsk = () => {
    if (answered.current) return;
    answered.current = true;
    setAsking(false);
  };
  const confirmAsk = () => {
    if (answered.current) return;
    answered.current = true;
    setAsking(false);
    run(() => choose("nightly"));
  };
  return (
    <>
      <Modes
        label={t("set.updatesChannel")}
        value={channel}
        options={availableChannels().map((value) => ({ value, label: t(value === "stable" ? "set.channelStable" : "set.channelAlpha") }))}
        onChange={(v) => {
          const next = parseChannel(v);
          const what = pickChannel(channel, next);
          if (what === "set") return choose(next);
          if (what === "ask") openAsk();
          return NO_CHANGE;
        }}
        testId="update-channel-seg"
      />
      <ConfirmDialog
        open={asking}
        title={t("set.alphaAskTitle")}
        testId="alpha-ask"
        onCancel={cancelAsk}
        buttons={(primary) => (
          <>
            <button ref={primary} type="button" className="upd-dlg-btn primary" onClick={cancelAsk} data-testid="alpha-ask-no">
              {t("set.alphaAskNo")}
            </button>
            <button type="button" className="upd-dlg-btn" onClick={confirmAsk} data-testid="alpha-ask-yes">
              {t("set.alphaAskYes")}
            </button>
          </>
        )}
      >
        {t("set.alphaAskBody")}
      </ConfirmDialog>
    </>
  );
}

export function UpdatesPage() {
  const v = useUpdates();
  const online = useOnline();
  // the store's own page: the App Store edition has no updater, so the page says who updates it and nothing else
  if (isAppStore())
    return (
      <div className="st-page" data-testid="updates-page">
        <div className="st-grp">
          <Row title={t("set.updates")} hint={t("set.updatesHint")}>
            <span className="st-val">{t("set.updatesValue")}</span>
          </Row>
        </div>
      </div>
    );
  return (
    <div className="st-page" data-testid="updates-page">
      {/* a build with no updater (a browser) has no update to speak of: only the channel is left */}
      <div className="st-grp">
        {v.watching && <Status v={v} online={online} />}
        <ChannelRow />
      </div>
    </div>
  );
}
