// Scheduled (item 344a): what the team does on its own, with pause and resume, the owner's night reply allowance and Remove.
// Every change is a press of a button the person made, sent through the host's `ScheduledApi` (the web's `/v1/web/routines/*`
// routes, which run approval-core's allowance rules and the owner-only check in the API). Turning the allowance on first shows the
// exact sentence the owner agrees to, as the desktop does; Remove asks once first, as the desktop does. Leaving the page, or a
// swipe, sends nothing.
import { Button, Switch } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { fill } from "../strings/frame";
import type { Done, RoutineAsk, RoutineItem, ScheduledApi } from "./model";
import type { ControlsWords } from "./words";
import "./controls.css";

/** The words for a refusal code the API sends, or the general one. */
export function refusalWords(w: ControlsWords, code: string): string {
  switch (code) {
    case "not_a_reply_routine":
      return w.nightNotReply;
    case "not_a_night_window":
      return w.nightNotNight;
    case "not_found":
      return w.notFound;
    case "owner_only":
      return w.ownerOnly;
    default:
      return w.changeFailed;
  }
}

/** A run's time in the shop's own day (Bangkok), short, so the line reads the same on any phone. */
export function whenOf(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
}

/** One read of a list, with its loading and failed states, and a way to read again or to put a changed row in. */
export function useList<T extends { id: string }>(read: () => Promise<Done<readonly T[]>>) {
  const [items, setItems] = useState<readonly T[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const alive = useRef(true);
  const load = useCallback(async () => {
    setFailed(null);
    let got: Done<readonly T[]>;
    try {
      got = await read();
    } catch {
      got = { ok: false, code: "network" };
    }
    if (!alive.current) return;
    if (got.ok) setItems(got.value);
    else setFailed(got.code);
  }, [read]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);
  return { items, setItems, failed, load };
}

export interface ScheduledPageProps {
  words: ControlsWords;
  api: ScheduledApi;
}

export function ScheduledPage({ words: w, api }: ScheduledPageProps) {
  const read = useCallback(() => api.list(), [api]);
  const { items, setItems, failed, load } = useList<RoutineItem>(read);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  // At most one routine has a question open (turning on night replies, or Remove): asked once, answered by its own buttons.
  const [asking, setAsking] = useState<{ id: string; what: "night" | "remove"; ask?: RoutineAsk } | null>(null);

  // One polite status line outside the list, for an outcome whose row is gone and so cannot carry a note.
  const [status, setStatus] = useState("");
  const pageRef = useRef<HTMLDivElement>(null);

  /** Takes a row off the list. A row that holds focus hands it to the next row's Pause button (or the previous one's), or to
   *  the page when no routine is left, before the row unmounts, so focus never falls to the document body. */
  function dropRow(id: string) {
    const rowEl = pageRef.current?.querySelector<HTMLElement>(`[data-routine="${CSS.escape(id)}"]`);
    if (rowEl?.contains(document.activeElement)) {
      const near = (rowEl.nextElementSibling ?? rowEl.previousElementSibling) as HTMLElement | null;
      const target = near?.querySelector<HTMLElement>('[data-testid="routine-pause"]') ?? pageRef.current;
      target?.focus();
    }
    setItems((now) => (now ?? []).filter((x) => x.id !== id));
  }

  /** One change: the row it answers with replaces the old one, a refusal is said in words under the row, nothing else moves. */
  async function change(id: string, run: () => Promise<Done<RoutineItem>>) {
    if (busy) return;
    setBusy(id);
    setNote(null);
    setStatus("");
    let got: Done<RoutineItem>;
    try {
      got = await run();
    } catch {
      got = { ok: false, code: "network" };
    }
    setBusy(null);
    if (got.ok) {
      setAsking(null);
      setItems((now) => (now ?? []).map((r) => (r.id === id ? got.value : r)));
    } else {
      // The night window changed since the owner confirmed it: the old confirmation is closed and the list is read again,
      // so turning it on needs a fresh yes for the window now in force, never the same stale one pressed twice.
      if (got.code === "window_changed") {
        setAsking(null);
        void load();
      }
      setNote({ id, text: refusalWords(w, got.code) });
    }
  }

  /** Step 1 of Remove, from the Remove button: opens the ask naming this routine. Nothing is removed by opening it. */
  async function openRemoval(r: RoutineItem) {
    if (busy) return;
    setBusy(r.id);
    setNote(null);
    setStatus("");
    let got: Done<RoutineAsk>;
    try {
      got = await api.openRemoval(r);
    } catch {
      got = { ok: false, code: "network" };
    }
    setBusy(null);
    if (got.ok) setAsking({ id: r.id, what: "remove", ask: got.value });
    else if (got.code === "not_found") {
      // Already gone (another client, or a removal whose answer was lost): the row goes as it does after a Remove that finds
      // nothing, so the person is not left pressing a button that can only fail again.
      setStatus(refusalWords(w, "not_found"));
      dropRow(r.id);
    } else setNote({ id: r.id, text: refusalWords(w, got.code) });
  }

  /** Step 2, then step 3, only from the Remove it button: the yes is settled first, and the removal uses exactly that yes. */
  async function remove(id: string, ask: RoutineAsk) {
    if (busy) return;
    setBusy(id);
    setNote(null);
    setStatus("");
    let got: Done<unknown>;
    try {
      const yes = await api.decideRemoval(ask, true);
      got = yes.ok ? await api.remove(id, ask) : yes;
    } catch {
      got = { ok: false, code: "network" };
    }
    setBusy(null);
    if (got.ok || got.code === "not_found") {
      setAsking(null);
      if (!got.ok) setStatus(refusalWords(w, "not_found"));
      dropRow(id);
    } else {
      setAsking(null);
      setNote({ id, text: refusalWords(w, got.code) });
    }
  }

  /** Keep sends the owner's no so the ask settles at once and cannot be used later. If that fails the ask runs out by itself. */
  async function keep(ask: RoutineAsk) {
    if (busy) return;
    setAsking(null);
    try {
      await api.decideRemoval(ask, false);
    } catch {
      // Ten minutes, and the ask is over: nothing else to do.
    }
  }

  if (failed !== null) {
    return (
      <div className="pc-page" data-testid="scheduled">
        <p className="pc-say" role="alert">
          {w.loadFailed}
        </p>
        <Button kind="secondary" onClick={() => void load()} testId="scheduled-retry">
          {w.retry}
        </Button>
      </div>
    );
  }
  if (items === null) {
    return (
      <div className="pc-page" data-testid="scheduled">
        <p className="pc-say" role="status">
          {w.loading}
        </p>
      </div>
    );
  }

  return (
    <div className="pc-page" data-testid="scheduled" ref={pageRef} tabIndex={-1}>
      <p className="pc-say" role="status" data-testid="scheduled-status">
        {status}
      </p>
      <p className="pc-lead">{w.scheduledHint}</p>
      {items.length === 0 && (
        <p className="pc-say" data-testid="scheduled-empty">
          {w.scheduledEmpty}
        </p>
      )}
      <ul className="pc-list">
        {items.map((r) => {
          const mine = busy === r.id;
          const night = r.night ?? null;
          return (
            <li key={r.id} className="pc-card" data-testid="routine" data-routine={r.id} aria-busy={mine || undefined}>
              <h3 className="pc-name">{r.name}</h3>
              <p className="pc-meta">
                {r.when}
                {" · "}
                <span data-testid="routine-state">{r.paused ? w.paused : r.next ? fill(w.nextRun, { when: whenOf(r.next) }) : ""}</span>
              </p>
              <div className="pc-actions">
                <Button
                  kind="secondary"
                  busy={mine}
                  busyLabel="…"
                  aria-label={fill(r.paused ? w.resumeNamed : w.pauseNamed, { name: r.name })}
                  onClick={() => void change(r.id, () => (r.paused ? api.resume(r.id) : api.pause(r.id)))}
                  testId="routine-pause"
                >
                  {r.paused ? w.resume : w.pause}
                </Button>
                <Button
                  kind="quiet"
                  // The pressed row's own button stays focusable while its request runs (busy, a press does nothing), because
                  // a browser drops focus off a button that becomes disabled and dropRow could then not hand focus on.
                  busy={mine}
                  busyLabel="…"
                  disabled={busy !== null && !mine}
                  aria-label={fill(w.removeNamed, { name: r.name })}
                  onClick={() => void openRemoval(r)}
                  testId="routine-remove"
                >
                  {w.remove}
                </Button>
              </div>

              {/* The night allowance: a switch only where approval-core could grant it, or where one already holds. */}
              {(r.window !== null || night !== null) && (
                <div className="pc-night">
                  <div className="pc-switch">
                    <span className="pc-label" id={`night-${r.id}`}>
                      {w.nightLabel}
                    </span>
                    <Switch
                      on={night !== null}
                      busy={mine && asking?.id !== r.id}
                      label={w.nightLabel}
                      hideLabel
                      onChange={(on) => {
                        if (on) setAsking({ id: r.id, what: "night" });
                        else void change(r.id, () => api.stop(r.id));
                      }}
                      testId="routine-night"
                    />
                  </div>
                  {night !== null && <p className="pc-hint">{fill(w.nightIsOn, night)}</p>}
                </div>
              )}

              {asking?.id === r.id && asking.what === "night" && r.window !== null && (
                <div className="pc-ask" role="group" aria-label={w.nightLabel} data-testid="night-ask">
                  <p>{fill(w.nightSays, r.window)}</p>
                  <div className="pc-actions">
                    <Button kind="primary" busy={mine} busyLabel="…" onClick={() => void change(r.id, () => api.allow(r.id))} testId="night-yes">
                      {w.nightTurnOn}
                    </Button>
                    <Button kind="quiet" disabled={mine} onClick={() => setAsking(null)} testId="night-cancel">
                      {w.nightCancel}
                    </Button>
                  </div>
                </div>
              )}
              {asking?.id === r.id && asking.what === "remove" && asking.ask && (
                <div className="pc-ask" role="group" aria-label={fill(w.removeNamed, { name: r.name })} data-testid="remove-ask">
                  <p>{fill(w.removeAsk, { name: r.name })}</p>
                  <div className="pc-actions">
                    <Button kind="danger" busy={mine} busyLabel="…" onClick={() => void remove(r.id, asking.ask!)} testId="remove-yes">
                      {w.removeYes}
                    </Button>
                    <Button kind="quiet" disabled={mine} onClick={() => void keep(asking.ask!)} testId="remove-keep">
                      {w.keepRoutine}
                    </Button>
                  </div>
                </div>
              )}
              {note?.id === r.id && (
                <p className="pc-error" role="alert" data-testid="routine-error">
                  {note.text}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
