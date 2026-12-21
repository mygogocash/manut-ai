// Customize (item 344a): what Manut remembers. The owner can add a fact, say "It's true" to one Manut only guessed, correct one,
// and forget one. Forgetting is the three-step removal the API runs through approval-core (docs/pilot-api.md, "Forget approval"):
//
//   1. pressing Forget opens an ask that names the fact and its exact words, and shows those words with Forget and Keep;
//   2. only the Forget button sends `approve: true`; Keep sends `false`; closing the panel (Escape, or leaving the page) sends nothing,
//      and the ask runs out in the API by itself;
//   3. only after that yes was settled does the page call the host's `forget`, which consumes that one yes.
//
// The page never calls step 3 without step 2's answer, and never calls step 2 from anything but a button. One request runs at a
// time: every press checks a ref that is set before anything is sent, so two presses in one frame send one request, and while
// one is on its way every other row's buttons wait and Escape closes nothing. A yes that comes back after the ask was closed, or
// the page was left, never goes on to step 3. A fact found gone (`not_found`) takes its row away and the list is read again, so
// a fact the API no longer keeps is never left on screen. Closing the ask gives the focus back to the row's Forget, and a row
// that goes hands it to the row beside it, or to the Remember box when none is left.
//
// A fact Manut keeps but does not use (item 378: kept before memory refused words that look like a password or a PIN, a card number
// or a full ID number) is listed last, tagged Not used, with the reason under it and only Forget. It's true is not offered, since
// the API refuses it for such words, and Correct is not either: the reason says to forget the fact and tell Manut again without
// the private part, as the desktop does.
import { Button, Field } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { fill } from "../strings/frame";
import { useEscape } from "../useEscape";
import { orderedFacts, factTextOk, FACT_LIMIT, type CustomizeApi, type Done, type FactItem, type FactNotUsed, type ForgetAsk } from "./model";
import { useList } from "./ScheduledPage";
import type { ControlsWords } from "./words";
import "./controls.css";

/** What the API's refusal says to the owner. `kept`: the refusal is of a fact already kept (It's true), so one kept before item
 *  364 whose words look private is said in words that never say it is not kept, with how to remove it. */
function refusalWords(w: ControlsWords, code: string, kept = false): string {
  if (kept) {
    if (code === "looks_like_password") return w.looksLikePasswordKept;
    if (code === "looks_like_card_number") return w.looksLikeCardNumberKept;
    if (code === "looks_like_id_number") return w.looksLikeIdNumberKept;
  }
  switch (code) {
    case "already_known":
      return w.alreadyKnown;
    case "invalid_text":
      return w.invalidText;
    case "looks_like_password":
      return w.looksLikePassword;
    case "looks_like_card_number":
      return w.looksLikeCardNumber;
    case "looks_like_id_number":
      return w.looksLikeIdNumber;
    case "full":
      return fill(w.full, { max: 200 });
    case "not_found":
      return w.factGone;
    case "fact_changed":
      return w.factChanged;
    case "approval_expired":
    case "expired":
    case "approval_not_found":
    case "approval_required":
    case "approval_consumed":
    case "changed":
      return w.askEnded;
    case "owner_only":
      return w.ownerOnly;
    default:
      return w.changeFailed;
  }
}

/** Why Manut keeps a fact but does not use it (item 378), in the words a refused It's true says of the same fact, since they say
 *  the same: what its words look like they hold, that Manut keeps it but cannot use it, and how to remove it. A reason this build
 *  does not know says only that the fact is kept and not used. */
function notUsedWords(w: ControlsWords, reason: FactNotUsed): string {
  switch (reason) {
    case "looks_like_password":
      return w.looksLikePasswordKept;
    case "looks_like_card_number":
      return w.looksLikeCardNumberKept;
    case "looks_like_id_number":
      return w.looksLikeIdNumberKept;
    default:
      return w.notUsedOther;
  }
}

export interface CustomizePageProps {
  words: ControlsWords;
  api: CustomizeApi;
}

export function CustomizePage({ words: w, api }: CustomizePageProps) {
  const read = useCallback(() => api.list(), [api]);
  const { items, setItems, failed, load } = useList<FactItem>(read);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  // The forget in progress: the fact, and the ask step 1 opened for it, once it has.
  const [forgetting, setForgetting] = useState<{ fact: FactItem; ask: ForgetAsk } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // The request on its way, held in a ref as well as in `busy`: two presses in one frame both read `busy` from before either, so
  // each press checks this instead, and the second is turned away before anything is sent.
  const pressing = useRef(false);
  // Counts the asks opened and closed, and whether the page is still drawn: a yes that comes back after its ask was closed or the
  // page was left is not carried on to step 3.
  const askTurn = useRef(0);
  const alive = useRef(true);
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** The button `testId` in the row of fact `id`, or the row itself when `testId` is null. */
  const inRow = (id: string, testId: string | null): HTMLElement | null => {
    const row = pageRef.current?.querySelector<HTMLElement>(`[data-fact="${CSS.escape(id)}"]`) ?? null;
    return testId === null ? row : (row?.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? null);
  };

  /** Closes the ask without answering it, giving the focus back to the row's Forget first, since the ask's buttons go with it. */
  function closeAsk(id: string) {
    inRow(id, "fact-forget")?.focus();
    askTurn.current += 1;
    setForgetting(null);
  }

  /** Takes a row off the list. A row that holds the focus hands it to the row after it (or the one before), or to the Remember
   *  box when no row is left, before the row unmounts, so the focus never falls to the page. */
  function dropRow(id: string) {
    const row = inRow(id, null);
    if (row?.contains(document.activeElement)) {
      const near = (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null;
      (near ?? pageRef.current?.querySelector<HTMLElement>('[data-testid="remember-field"]'))?.focus();
    }
    setItems((now) => (now ?? []).filter((f) => f.id !== id));
  }

  /** A fact the API says is gone, on opening its ask or on forgetting it: its row goes with its note, the page says why where a
   *  row that is gone cannot, and the list is read again to show how things stand. */
  function gone(id: string) {
    askTurn.current += 1;
    setForgetting(null);
    dropRow(id);
    setNote(null);
    setSaid(w.factGone);
    void load();
  }

  // Escape closes the forget panel without answering it: nothing is sent. Not while a request is on its way, whose answer the
  // panel waits to show.
  useEscape(forgetting !== null && busy === null, () => {
    if (forgetting && !pressing.current) closeAsk(forgetting.fact.id);
  });

  async function run<T>(id: string, work: () => Promise<Done<T>>, kept = false): Promise<Done<T>> {
    pressing.current = true;
    setBusy(id);
    setNote(null);
    setSaid(null);
    let got: Done<T>;
    try {
      got = await work();
    } catch {
      got = { ok: false, code: "network" };
    } finally {
      pressing.current = false;
    }
    setBusy(null);
    if (!got.ok) setNote({ id, text: refusalWords(w, got.code, kept) });
    return got;
  }

  const put = (fact: FactItem) => setItems((now) => (now ?? []).map((f) => (f.id === fact.id ? fact : f)));

  async function remember() {
    if (pressing.current || !factTextOk(draft)) return;
    const got = await run("new", () => api.remember(draft.trim()));
    if (got.ok) {
      // Remembering words that wait for the owner's OK confirms that fact (shop-memory's rule), so the id may already be listed:
      // it is updated in place, never shown twice.
      setItems((now) => {
        const have = now ?? [];
        return have.some((f) => f.id === got.value.id) ? have.map((f) => (f.id === got.value.id ? got.value : f)) : [...have, got.value];
      });
      setDraft("");
    }
  }

  async function confirm(fact: FactItem) {
    if (pressing.current) return;
    const got = await run(fact.id, () => api.confirm(fact.id), true);
    if (got.ok) put(got.value);
  }

  async function save(fact: FactItem, text: string) {
    if (pressing.current || !factTextOk(text)) return;
    const got = await run(fact.id, () => api.correct(fact.id, text.trim()));
    if (got.ok) {
      put(got.value);
      setEditing(null);
    }
  }

  /** Step 1: open the ask. The panel shows once the API has named this fact in it. */
  async function openForget(fact: FactItem) {
    if (pressing.current) return;
    setEditing(null);
    const got = await run(fact.id, () => api.openForget(fact));
    if (!alive.current) return;
    if (got.ok) setForgetting({ fact, ask: got.value });
    else if (got.code === "not_found") gone(fact.id);
  }

  /** Step 2, then step 3, only from the Forget button, and step 3 only while the ask that yes answered is still the open one. */
  async function forget() {
    if (!forgetting || pressing.current) return;
    const { fact, ask } = forgetting;
    const turn = askTurn.current;
    const yes = await run(fact.id, () => api.decideForget(ask, true));
    if (!alive.current || askTurn.current !== turn) return;
    // A refusal closes the ask with its words under the row, and the focus goes back to the row's Forget to ask again.
    if (!yes.ok) {
      if (yes.code === "not_found") gone(fact.id);
      else closeAsk(fact.id);
      return;
    }
    const done = await run(fact.id, () => api.forget(fact, ask));
    if (!alive.current || askTurn.current !== turn) return;
    if (done.ok) {
      askTurn.current += 1;
      setForgetting(null);
      dropRow(fact.id);
      setNote(null);
      setSaid(w.forgotten);
    } else if (done.code === "not_found") gone(fact.id);
    else closeAsk(fact.id);
  }

  /** Keep answers the ask no, once; the fact stays. If that answer does not get through, the ask simply runs out. */
  async function keep() {
    if (!forgetting || pressing.current) return;
    const { fact, ask } = forgetting;
    closeAsk(fact.id);
    await run(fact.id, () => api.decideForget(ask, false));
    setNote(null);
  }

  if (failed !== null) {
    return (
      <div className="pc-page" data-testid="customize">
        <p className="pc-say" role="alert">
          {w.loadFailed}
        </p>
        <Button kind="secondary" onClick={() => void load()} testId="customize-retry">
          {w.retry}
        </Button>
      </div>
    );
  }
  if (items === null) {
    return (
      <div className="pc-page" data-testid="customize">
        <p className="pc-say" role="status">
          {w.loading}
        </p>
      </div>
    );
  }
  const facts = orderedFacts(items);
  // The note is about facts that wait for the owner's OK, and a fact Manut does not use for its words waits for nothing.
  const waiting = facts.some((f) => f.status === "waiting" && f.notUsed === null);

  return (
    <div className="pc-page" data-testid="customize" ref={pageRef}>
      <p className="pc-lead">{w.customizeHint}</p>
      <div className="pc-form">
        <Field label={w.rememberLabel} value={draft} onChange={setDraft} limit={FACT_LIMIT} multiline rows={2} testId="remember-field" />
        <Button kind="primary" busy={busy === "new"} busyLabel="…" disabled={!factTextOk(draft) || (busy !== null && busy !== "new")} onClick={() => void remember()} testId="remember">
          {w.remember}
        </Button>
        {note?.id === "new" && (
          <p className="pc-error" role="alert" data-testid="remember-error">
            {note.text}
          </p>
        )}
      </div>
      {said && (
        <p className="pc-say" role="status" data-testid="customize-said">
          {said}
        </p>
      )}
      {facts.length === 0 && (
        <p className="pc-say" data-testid="customize-empty">
          {w.customizeEmpty}
        </p>
      )}
      {waiting && <p className="pc-hint">{w.waitingNote}</p>}
      <ul className="pc-list">
        {facts.map((f) => {
          const mine = busy === f.id;
          const asked = forgetting?.fact.id === f.id ? forgetting : null;
          const edit = editing?.id === f.id ? editing : null;
          // Why Manut does not use the fact, said under it, and named by its Forget to a screen reader too.
          const why = f.notUsed === null ? undefined : `not-used-${f.id}`;
          return (
            // A row takes the focus (never by Tab) when the row beside it goes, so the focus is not lost with that row.
            <li key={f.id} className="pc-card" data-testid="fact" data-fact={f.id} data-status={f.status} data-not-used={f.notUsed ?? undefined} aria-busy={mine || undefined} tabIndex={-1}>
              <p className="pc-text">{f.text}</p>
              <p className="pc-meta">
                {f.notUsed !== null ? `${w.notUsed} · ` : f.status === "waiting" ? `${w.waiting} · ` : ""}
                {f.source}
                {f.corrected ? ` · ${w.corrected}` : ""}
              </p>
              {f.notUsed !== null && (
                <p className="pc-hint" id={why} data-testid="fact-not-used-why">
                  {notUsedWords(w, f.notUsed)}
                </p>
              )}
              {edit ? (
                <div className="pc-form">
                  <Field label={w.correctLabel} value={edit.text} onChange={(text) => setEditing({ id: f.id, text })} limit={FACT_LIMIT} multiline rows={2} testId="correct-field" />
                  <div className="pc-actions">
                    <Button kind="primary" busy={mine} busyLabel="…" disabled={!factTextOk(edit.text) || (busy !== null && !mine)} onClick={() => void save(f, edit.text)} testId="correct-save">
                      {w.save}
                    </Button>
                    <Button kind="quiet" disabled={mine} onClick={() => setEditing(null)} testId="correct-cancel">
                      {w.cancel}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="pc-actions">
                  {f.status === "waiting" && f.notUsed === null && (
                    <Button kind="primary" busy={mine} busyLabel="…" disabled={busy !== null && !mine} aria-label={fill(w.itsTrueNamed, { text: f.text })} onClick={() => void confirm(f)} testId="fact-confirm">
                      {w.itsTrue}
                    </Button>
                  )}
                  {f.notUsed === null && (
                    <Button kind="secondary" disabled={busy !== null} aria-label={fill(w.correctNamed, { text: f.text })} onClick={() => setEditing({ id: f.id, text: f.text })} testId="fact-correct">
                      {w.correct}
                    </Button>
                  )}
                  <Button kind="quiet" busy={mine && !asked} busyLabel="…" disabled={busy !== null && !mine} aria-label={fill(w.forgetNamed, { text: f.text })} aria-describedby={why} onClick={() => void openForget(f)} testId="fact-forget">
                    {w.forget}
                  </Button>
                </div>
              )}
              {asked && (
                <div className="pc-ask" role="group" aria-label={w.forget} data-testid="forget-ask">
                  {/* A reason this build cannot show names no password or number (say only what is known). */}
                  <p>{fill(asked.fact.notUsed === null ? w.forgetAsk : asked.fact.notUsed === "other" ? w.forgetAskNotUsedOther : w.forgetAskNotUsed, { text: asked.fact.text })}</p>
                  <div className="pc-actions">
                    <Button kind="danger" busy={mine} busyLabel="…" disabled={busy !== null && !mine} onClick={() => void forget()} testId="forget-yes">
                      {w.forgetYes}
                    </Button>
                    <Button kind="quiet" disabled={busy !== null} onClick={() => void keep()} testId="forget-keep">
                      {w.keep}
                    </Button>
                  </div>
                </div>
              )}
              {note?.id === f.id && (
                <p className="pc-error" role="alert" data-testid="fact-error">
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
