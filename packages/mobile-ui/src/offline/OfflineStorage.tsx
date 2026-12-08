// Settings › Storage (item 345, docs/decisions/345-offline-cache.md): where chats live, the switch for a sealed copy to read
// offline (off by default, Gate G5), the size it takes, Clear, and the copy itself, read-only. The frame draws it on More,
// beside the account card; a host with no store (`MobileHost.offline` null: the web at `/app/`, practice, a build with no
// plugin) draws nothing, and its chats live in memory only.
//
// The offline page has no way to act. It draws words: no option, no box to type in, no button but Close. An ask kept in
// the feed is shown with a line that it is answered online, and nothing read from the copy is ever handed to anything
// that sends (the only promise, packages/approval-core: an ask settles once, on a live connection, through its own path).
import { formatTime } from "@manut/format";
import { Banner, Button, Switch } from "@manut/ui-kit";
import { useEffect, useRef, useState } from "react";
import { useMobileHost } from "../host";
import { offlineEn, type OfflineWords } from "../strings/offline";
import { OFFLINE_MAX_BYTES, offlineErasing, offlineErasures, onOfflineErased, sizeText, viewOf, type OfflineRefusal, type OfflineStatus, type OfflineStore, type OfflineView } from "./model";

type Busy = null | "on" | "off" | "clear" | "read";

function refusalWords(w: OfflineWords, refusal: OfflineRefusal): string {
  if (refusal === "cancelled") return w.cancelled;
  if (refusal === "locked") return w.locked;
  return w.failed;
}

/** The card's state and what each press does, apart from the drawing. */
export function useOfflineStorage(store: OfflineStore, w: OfflineWords) {
  const [status, setStatus] = useState<OfflineStatus | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [view, setView] = useState<OfflineView | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);
  // The first press wins: state lands after a render, and this closes the gap for a second press in the same moment.
  const inFlight = useRef(false);

  // Counts each status read and each turn-on, turn-off or Clear; a status answer from before the latest of them is stale.
  const generation = useRef(0);

  useEffect(() => {
    live.current = true;
    const mine = ++generation.current;
    void store.status().then((result) => {
      if (!live.current || mine !== generation.current) return;
      // A store that refuses to say is not a store that is off: the copy may still be on, so the card says it cannot tell
      // and offers a retry and a turn-off, rather than the memory-only line that takes the turn-off away.
      if (result.ok) {
        setStatus(result.value);
        setUnknown(false);
      } else setUnknown(true);
    });
    return () => {
      live.current = false;
    };
  }, [store, attempt]);

  // The copy erased from outside this card (sign-out): what it shows is gone with it, and a read still on its way is dropped.
  useEffect(() => onOfflineErased(store, () => setView(null)), [store]);

  async function once(kind: Busy, work: () => Promise<void>): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    // A reading Retry started earlier no longer says what the store holds once this press changes it.
    if (kind !== "read") generation.current++;
    setBusy(kind);
    setNote(null);
    try {
      await work();
    } finally {
      inFlight.current = false;
      if (live.current) setBusy(null);
    }
  }

  function toggle(on: boolean): Promise<void> {
    return once(on ? "on" : "off", async () => {
      const result = on ? await store.turnOn(w.reason) : await store.turnOff();
      if (!live.current) return;
      if (!result.ok) {
        setNote({ text: refusalWords(w, result.refusal), error: true });
        return;
      }
      setStatus(result.value);
      setUnknown(false);
      // A copy turned off is gone, and so is any of it on the screen.
      if (!result.value.on) setView(null);
    });
  }

  function clear(): Promise<void> {
    return once("clear", async () => {
      // Said before the erase is asked of the store, as sign-out does: a read that began before Clear must not write its old
      // text back into the copy that was just sealed (CodeRabbit on #759).
      offlineErasing(store);
      const result = await store.clear();
      if (!live.current) return;
      if (!result.ok) {
        setNote({ text: refusalWords(w, result.refusal), error: true });
        return;
      }
      setStatus(result.value);
      setView(null);
      setNote({ text: w.cleared, error: false });
    });
  }

  // A status read started while a turn-on, turn-off or Clear is pending could see the store before that press lands and
  // then answer after it, putting the old state back; so Retry waits until nothing is pending.
  function retry(): void {
    if (inFlight.current) return;
    setAttempt((n) => n + 1);
  }

  function open(): Promise<void> {
    return once("read", async () => {
      const erased = offlineErasures(store);
      const result = await store.read(w.reason);
      if (!live.current || offlineErasures(store) !== erased) return;
      if (!result.ok) {
        setNote({ text: refusalWords(w, result.refusal), error: true });
        return;
      }
      if (!result.value) {
        setNote({ text: w.nothingKept, error: false });
        // The store may have deleted a copy nothing could open; the size says so.
        const fresh = await store.status();
        if (live.current && fresh.ok) setStatus(fresh.value);
        return;
      }
      setView(viewOf(result.value));
    });
  }

  return { status, unknown, busy, note, view, toggle, clear, open, close: () => setView(null), retry };
}

/** The card, from the host's store, or nothing when the host has none. */
export function OfflineStorage({ words = offlineEn, clock = Date.now }: { words?: OfflineWords; clock?: () => number }) {
  const { offline } = useMobileHost();
  if (!offline) return null;
  return <StorageCard store={offline} w={words} clock={clock} />;
}

function StorageCard({ store, w, clock }: { store: OfflineStore; w: OfflineWords; clock: () => number }) {
  const s = useOfflineStorage(store, w);
  const { status, busy } = s;
  const on = status?.on ?? false;
  return (
    <section className="pf-card-box pf-offline" aria-labelledby="pf-offline-title" data-testid="offline-storage">
      <h2 id="pf-offline-title">{w.title}</h2>
      {on || s.unknown ? null : <p className="hint" data-testid="offline-memory-only">{w.memoryOnly}</p>}
      {s.unknown ? (
        <div data-testid="offline-unknown">
          <p role="alert">{w.statusUnknown}</p>
          <div className="pf-offline-actions">
            <Button kind="secondary" testId="offline-retry" disabled={busy !== null} onClick={s.retry}>
              {w.retry}
            </Button>
            <Button kind="quiet" testId="offline-turn-off" busy={busy === "off"} busyLabel={w.turningOff} disabled={busy !== null && busy !== "off"}
              onClick={() => void s.toggle(false)}>
              {w.turnOff}
            </Button>
          </div>
        </div>
      ) : null}
      <Switch
        on={on}
        label={w.switchLabel}
        busy={busy === "on" || busy === "off"}
        disabled={status === null || (busy !== null && busy !== "on" && busy !== "off")}
        onChange={(next) => void s.toggle(next)}
        testId="offline-switch"
      />
      <p className="hint">{w.switchHelp}</p>
      {on && status ? (
        <>
          <p data-testid="offline-used">{w.used(sizeText(status.bytes), sizeText(OFFLINE_MAX_BYTES))}</p>
          <div className="pf-offline-actions">
            <Button kind="secondary" testId="offline-read" busy={busy === "read"} busyLabel={w.opening} disabled={busy !== null && busy !== "read"}
              onClick={() => void s.open()}>
              {w.read}
            </Button>
            <Button kind="quiet" testId="offline-clear" busy={busy === "clear"} busyLabel={w.clearing}
              disabled={busy !== null && busy !== "clear"} onClick={() => void s.clear()}>
              {w.clear}
            </Button>
          </div>
        </>
      ) : null}
      {s.note ? (
        s.note.error ? (
          <p role="alert">{s.note.text}</p>
        ) : (
          <p role="status">{s.note.text}</p>
        )
      ) : null}
      {s.view ? <OfflineCopyView view={s.view} w={w} now={clock()} close={s.close} /> : null}
    </section>
  );
}

/** The copy, read-only: an "Offline, as of" line, the feed and the chats. The only control is Close. */
export function OfflineCopyView({ view, w, now, close }: { view: OfflineView; w: OfflineWords; now: number; close: () => void }) {
  const when = (at: number) => formatTime(new Date(at), new Date(now));
  return (
    <div className="pf-offline-copy" data-testid="offline-copy" aria-readonly="true">
      <Banner tone="info" say={w.offlineAsOf(when(view.savedAt))} testId="offline-as-of">
        {w.offlineAsOf(when(view.savedAt))}
      </Banner>
      <p className="hint">{w.readOnly}</p>
      {view.feed.length > 0 ? (
        <>
          <h3 className="pf-cloud-sub">{w.feed}</h3>
          <ul className="pf-offline-list" data-testid="offline-feed">
            {view.feed.map((item) => (
              <li key={item.id} data-ask={item.ask ? "" : undefined}>
                <span>{item.text}</span>
                <span className="hint">
                  {when(item.at)}
                  {item.ask ? ` · ${w.askOffline}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {view.threads.length > 0 ? (
        <>
          <h3 className="pf-cloud-sub">{w.threads}</h3>
          <ul className="pf-offline-list" data-testid="offline-threads">
            {view.threads.map((thread) => (
              <li key={thread.id}>
                <span className="pf-cloud-name">{thread.title}</span>
                {thread.messages.length === 0 ? (
                  <span className="hint">{w.noMessages}</span>
                ) : (
                  <ol className="pf-offline-messages">
                    {thread.messages.map((m) => (
                      <li key={m.id}>
                        <span className="hint">
                          {m.from} · {when(m.at)}
                        </span>
                        <span>{m.text}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Button kind="quiet" testId="offline-close" onClick={close}>
        {w.close}
      </Button>
    </div>
  );
}
