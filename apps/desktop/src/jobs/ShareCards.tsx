// The share card (item 246, `shareChats.ts`): a coding chat's agent asks the owner to publish one file of its lane as a public link,
// shown under its answer. It shows exactly what a yes publishes, whole: the file's name, kind and size, and its text as the ask holds
// it, masked as the app shows any text (anything that looks like a key hidden, hidden characters shown). The file was refused before
// this card if the masker would have hidden anything in it, so what is shown is what is published. It is one ask, the Artifacts
// page's own (`askToShare`), settled once through approval-core: the no first, so the left-most answer is the safe one, then the yes.
// Once settled, taken back or out of time, it collapses to one line.
//
// `ShareCardView` draws from props alone, so a test renders each state; `ShareAskCard` is the timeline's, which presses through the
// sessions store.
import "./helpers.css";
import "./reach.css";
import "./share.css";
import { useEffect, useState } from "react";
import { t, type Key } from "../i18n";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { kindText, sizeText } from "../pages/artifacts";
import { ASK_WAITS_MS } from "../runtime/artifactAsks";
import { getSessions } from "../sessions/sessions";
import type { ShareAskItem } from "../state/types";
import type { ShareAsk, ShareGone } from "./shareBlocks";

/** The press refusals the card has words of its own for. */
const REFUSALS = ["already_decided", "expired", "withdrawn", "superseded", "not_found", "busy", "switched_off"] as const;

/** The words of a refused press, in the person's language. */
export function shareRefusedWords(code: string): string {
  return (REFUSALS as readonly string[]).includes(code) ? t(`ashare.refusal.${code}` as Key) : t("ashare.refusal.other", { code });
}

/** The line a settled card collapses to. */
function doneWords(ask: ShareAsk, done: NonNullable<ShareAskItem["done"]>, why: ShareGone | undefined, url: string | null | undefined, failed: string | undefined): string {
  const title = revealHidden(ask.plan.title);
  if (done === "yes") {
    if (failed) return t("ashare.failed", { error: failed });
    return url ? t("ashare.yesUrl", { title, url }) : t("ashare.yes", { title });
  }
  if (done === "unknown") return t("art.err.publishUnknown");
  if (done === "no") return t("ashare.no", { title });
  return t(`ashare.gone.${why ?? "closed"}` as Key);
}

export interface ShareCardViewProps {
  ask: ShareAsk;
  /** what became of it; none while it waits */
  done?: ShareAskItem["done"];
  /** why it was taken back, with `done` "gone" */
  why?: ShareGone;
  /** after a yes: the link's address (null while the API has none) */
  url?: string | null;
  /** after a yes: what went wrong publishing */
  failed?: string;
  /** its time is up and it was never answered: shown as closed, though nothing was pressed */
  expired?: boolean;
  /** a press is on its way */
  busy?: boolean;
  /** why the last press was not taken */
  error?: string | null;
  onYes?: () => void;
  onNo?: () => void;
}

/** The card from props alone: open with what would be published and its two buttons, or settled into one line. */
export function ShareCardView({ ask, done, why, url, failed, expired, busy, error, onYes, onNo }: ShareCardViewProps) {
  const title = t("ashare.ask", { title: revealHidden(ask.plan.title) });
  const settled = done ?? (expired ? "gone" : undefined);
  if (settled) {
    const ok = settled === "yes" && !failed;
    return (
      <div className={`line card-line${ok ? " ok" : ""}`} data-testid="share-line" data-done={settled}>
        <span className="line-ic">{ok ? "✓" : (settled === "yes" || settled === "unknown") ? "!" : "–"}</span>
        <span className={`line-t${url ? " sh-url" : ""}`}>{doneWords(ask, settled, done ? why : "expired", url, failed)}</span>
      </div>
    );
  }
  return (
    <div className="card hl-card rc-card sh-card" data-testid="share-card" role="group" aria-label={title}>
      <div className="card-title">{title}</div>
      <dl className="sh-facts">
        <dt>{t("ashare.file")}</dt>
        <dd data-testid="share-path">{revealHidden(ask.path)}</dd>
        <dt>{t("art.ask.kind")}</dt>
        <dd data-testid="share-kind">{kindText(ask.plan.kind)}</dd>
        <dt>{t("art.ask.size")}</dt>
        <dd data-testid="share-size">{sizeText(ask.plan.bytes)}</dd>
      </dl>
      {/* exactly what Publish sends: the ask's own text, whole, masked as the app shows text */}
      <div className="hl-brief rc-text sh-text" data-testid="share-text" tabIndex={-1} aria-label={t("ashare.textLabel")}>
        {revealHidden(maskSecrets(ask.plan.text))}
      </div>
      <p className="hl-lines">{t("ashare.exact", { path: revealHidden(ask.path) })}</p>
      <p className="hl-lines">{t("ashare.closes", { n: Math.round(ASK_WAITS_MS / 60_000) })}</p>
      <div className="card-acts">
        <button type="button" className="card-btn soft" disabled={busy} onClick={onNo} data-testid="share-no">
          {t("art.ask.no")}
        </button>
        <button type="button" className="card-btn primary" disabled={busy} onClick={onYes} data-testid="share-yes">
          {t("art.ask.yes")}
        </button>
        {error && (
          <span className="card-err" data-testid="share-error">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

/** The timeline's card: each press goes to the sessions store, which reads the switch again, settles the card's ask once and only
 *  after a yes asks the runtime to publish it. A press that is refused leaves the card as the store has it and says why under the
 *  buttons. Once the ask's time is up the card shows it closed; the store says so to the agent with its next message. */
export function ShareAskCard({ item }: { item: ShareAskItem }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(() => Date.now() >= item.ask.expiresAt);
  useEffect(() => {
    if (item.done || expired) return;
    // only what the card shows: approval-core refuses a press after this moment whatever the card says
    const timer = setTimeout(() => setExpired(true), Math.max(0, item.ask.expiresAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [item.done, item.ask.expiresAt, expired]);
  const press = async (yes: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await getSessions().answerShare(item.ask.asker, item.id, yes);
    setBusy(false);
    if (!r.ok) setError(shareRefusedWords(r.refused));
  };
  return (
    <ShareCardView
      ask={item.ask}
      done={item.done}
      why={item.why}
      url={item.url}
      failed={item.error}
      expired={!item.done && !busy && expired}
      busy={busy}
      error={error}
      onYes={() => void press(true)}
      onNo={() => void press(false)}
    />
  );
}
