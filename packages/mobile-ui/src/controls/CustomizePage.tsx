// Customize (item 344a): what Manut remembers. The owner can add a fact, say "It's true" to one Manut only guessed, correct one,
// and forget one. Forgetting is the three-step removal the API runs through approval-core (docs/pilot-api.md, "Forget approval"):
//
//   1. pressing Forget opens an ask that names the fact and its exact words, and shows those words with Forget and Keep;
//   2. only the Forget button sends `approve: true`; Keep sends `false`; closing the panel (Escape, or leaving the page) sends nothing,
//      and the ask runs out in the API by itself;
//   3. only after that yes was settled does the page call the host's `forget`, which consumes that one yes.
//
// The page never calls step 3 without step 2's answer, and never calls step 2 from anything but a button.
//
// A fact Manut keeps but does not use (item 378: kept before memory refused words that look like a password or a PIN, a card number
// or a full ID number) is listed last, tagged Not used, with the reason under it and only Forget. It's true is not offered, since
// the API refuses it for such words, and Correct is not either: the reason says to forget the fact and tell Manut again without
// the private part, as the desktop does.
import { Button, Field } from "@manut/ui-kit";
import { useCallback, useState } from "react";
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

  // Escape closes the forget panel without answering it: nothing is sent.
  useEscape(forgetting !== null, () => setForgetting(null));

  async function run<T>(id: string, work: () => Promise<Done<T>>, kept = false): Promise<Done<T>> {
    setBusy(id);
    setNote(null);
    setSaid(null);
    let got: Done<T>;
    try {
      got = await work();
    } catch {
      got = { ok: false, code: "network" };
    }
    setBusy(null);
    if (!got.ok) setNote({ id, text: refusalWords(w, got.code, kept) });
    return got;
  }

  const put = (fact: FactItem) => setItems((now) => (now ?? []).map((f) => (f.id === fact.id ? fact : f)));

  async function remember() {
    if (busy || !factTextOk(draft)) return;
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
    if (busy) return;
    const got = await run(fact.id, () => api.confirm(fact.id), true);
    if (got.ok) put(got.value);
  }

  async function save(fact: FactItem, text: string) {
    if (busy || !factTextOk(text)) return;
    const got = await run(fact.id, () => api.correct(fact.id, text.trim()));
    if (got.ok) {
      put(got.value);
      setEditing(null);
    }
  }

  /** Step 1: open the ask. The panel shows once the API has named this fact in it. */
  async function openForget(fact: FactItem) {
    if (busy) return;
    setEditing(null);
    const got = await run(fact.id, () => api.openForget(fact));
    if (got.ok) setForgetting({ fact, ask: got.value });
  }

  /** Step 2, then step 3, only from the Forget button. */
  async function forget() {
    if (!forgetting || busy) return;
    const { fact, ask } = forgetting;
    const yes = await run(fact.id, () => api.decideForget(ask, true));
    if (!yes.ok) {
      setForgetting(null);
      return;
    }
    const gone = await run(fact.id, () => api.forget(fact, ask));
    setForgetting(null);
    if (gone.ok) {
      setItems((now) => (now ?? []).filter((f) => f.id !== fact.id));
      setNote(null);
      setSaid(w.forgotten);
    }
  }

  /** Keep answers the ask no, once; the fact stays. If that answer does not get through, the ask simply runs out. */
  async function keep() {
    if (!forgetting || busy) return;
    const { fact, ask } = forgetting;
    setForgetting(null);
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
    <div className="pc-page" data-testid="customize">
      <p className="pc-lead">{w.customizeHint}</p>
      <div className="pc-form">
        <Field label={w.rememberLabel} value={draft} onChange={setDraft} limit={FACT_LIMIT} multiline rows={2} testId="remember-field" />
        <Button kind="primary" busy={busy === "new"} busyLabel="…" disabled={!factTextOk(draft)} onClick={() => void remember()} testId="remember">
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
            <li key={f.id} className="pc-card" data-testid="fact" data-fact={f.id} data-status={f.status} data-not-used={f.notUsed ?? undefined} aria-busy={mine || undefined}>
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
                    <Button kind="primary" busy={mine} busyLabel="…" disabled={!factTextOk(edit.text)} onClick={() => void save(f, edit.text)} testId="correct-save">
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
                    <Button kind="primary" busy={mine} busyLabel="…" aria-label={fill(w.itsTrueNamed, { text: f.text })} onClick={() => void confirm(f)} testId="fact-confirm">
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
                  <p>{fill(asked.fact.notUsed === null ? w.forgetAsk : w.forgetAskNotUsed, { text: asked.fact.text })}</p>
                  <div className="pc-actions">
                    <Button kind="danger" busy={mine} busyLabel="…" onClick={() => void forget()} testId="forget-yes">
                      {w.forgetYes}
                    </Button>
                    <Button kind="quiet" disabled={mine} onClick={() => void keep()} testId="forget-keep">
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
