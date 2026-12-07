// Manut's one-time in-chat follow-up for chip questions skipped during the first run (item 329b;
// docs/design/redesign/flows/account.md, "Partial: Skipped the questions: Manut asks them later, once, in chat").
// Appears under the first-run hello on Home and in Manut's main chat until answered or skipped. Answering persists
// to `manut.shop` and asks the active owned workspace to remember a confirmed fact via `memory.remember`.
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Spinner } from "@manut/ui-kit";
import "./firstRunAsk.css";
import { t } from "../i18n";
import { BUDDY } from "../lib/lead";
import { helpedShop } from "../lib/shops";
import { DOES_NAME, helloStarters, PLACE_NAME } from "../pages/firstHello";
import { getStore, useStore } from "../state/store";
import { Avatar } from "../ui";
import { CHANNELS, DOES, toggleIn, togglePlace, type Channel, type Does, type ShopProfile } from "./shop";

export interface FirstRunAskSettled {
  shop: ShopProfile;
  remembered: boolean;
}

export interface FirstRunAskCardViewProps {
  where: "home" | "chat";
  does: readonly Does[];
  places: readonly Channel[];
  busy?: boolean;
  error?: string | null;
  settled?: FirstRunAskSettled | null;
  /** Whether to show the lead prompt inside the card. Home hides it when `nc-hello-asks` already stands right above. */
  showLead?: boolean;
  onToggleDoes: (kind: Does) => void;
  onTogglePlace: (channel: Channel) => void;
  onSave: () => void;
  onSkip: () => void;
  onPickStarter?: (words: string) => void;
  cardRef?: RefObject<HTMLElement | null>;
  settledRef?: RefObject<HTMLParagraphElement | null>;
  saveRef?: RefObject<HTMLButtonElement | null>;
  skipRef?: RefObject<HTMLButtonElement | null>;
}

/** Pure view of the skipped-question card, rendered directly in SSR and unit tests. */
export function FirstRunAskCardView({
  where,
  does,
  places,
  busy = false,
  error = null,
  settled = null,
  showLead = true,
  onToggleDoes,
  onTogglePlace,
  onSave,
  onSkip,
  onPickStarter,
  cardRef,
  settledRef,
  saveRef,
  skipRef,
}: FirstRunAskCardViewProps) {
  const doesId = useId();
  const whereId = useId();
  const empty = does.length === 0 && places.length === 0;

  if (settled) {
    const starters = where === "chat" && onPickStarter ? helloStarters(settled.shop) : null;
    return (
      <section ref={cardRef} tabIndex={-1} className={`fra-card fra-${where}`} aria-label={t("onb.chatAsk.label")} data-testid="first-run-ask" data-where={where}>
        <p ref={settledRef} tabIndex={-1} role="status" className="fra-settled" data-testid="first-run-ask-settled">
          {t(settled.remembered ? "onb.chatAsk.saved" : "onb.chatAsk.savedLocal")}
        </p>
        {starters && (
          <div className="fra-starters" data-testid="first-run-ask-starters">
            <span className="fra-try">{t("onb.chatAsk.tryNext")}</span>
            <div className="fra-starter-list">
              {starters.map((words) => (
                <button key={words} type="button" className="fra-starter" onClick={() => onPickStarter?.(words)} data-testid="first-run-ask-starter">
                  {words}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section ref={cardRef} tabIndex={-1} className={`fra-card fra-${where}`} aria-label={t("onb.chatAsk.label")} data-testid="first-run-ask" data-where={where}>
      {showLead && (
        <p className="fra-lead" data-testid="first-run-ask-lead">
          {t("onb.chatAsk.lead")}
        </p>
      )}
      <div className="fra-field" role="group" aria-labelledby={doesId}>
        <span className="fra-lab" id={doesId}>
          {t("onb.about.does")}
        </span>
        <div className="fra-chips">
          {DOES.map((k) => (
            <button
              key={k}
              type="button"
              role="checkbox"
              className="fra-chip"
              aria-checked={does.includes(k)}
              disabled={busy}
              onClick={() => onToggleDoes(k)}
              data-testid={`fra-does-${k}`}
            >
              {t(DOES_NAME[k])}
            </button>
          ))}
        </div>
      </div>
      <div className="fra-field" role="group" aria-labelledby={whereId}>
        <span className="fra-lab" id={whereId}>
          {t("onb.about.where")}
        </span>
        <div className="fra-chips">
          {CHANNELS.map((c) => (
            <button
              key={c}
              type="button"
              role="checkbox"
              className="fra-chip"
              aria-checked={places.includes(c)}
              disabled={busy}
              onClick={() => onTogglePlace(c)}
              data-testid={`fra-place-${c}`}
            >
              {t(PLACE_NAME[c])}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <p className="fra-err" role="status" aria-live="polite" data-testid="first-run-ask-err">
          {error}
        </p>
      )}
      <div className="fra-foot">
        <button ref={skipRef} type="button" className="fra-skip" disabled={busy} onClick={onSkip} data-testid="first-run-ask-skip">
          {t("onb.skip")}
        </button>
        <button
          ref={saveRef}
          type="button"
          className="fra-save"
          disabled={empty}
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          onClick={() => {
            if (!busy && !empty) onSave();
          }}
          data-testid="first-run-ask-save"
        >
          {busy ? (
            <>
              <Spinner tone="current" /> {t("onb.chatAsk.saving")}
            </>
          ) : (
            t("onb.chatAsk.save")
          )}
        </button>
      </div>
    </section>
  );
}

/** Connected skipped-question follow-up for Home and Manut's main chat. Hidden in helped workspaces and once dismissed. */
export function FirstRunAskCard({
  where,
  showLead = true,
  onPickStarter,
}: {
  where: "home" | "chat";
  showLead?: boolean;
  onPickStarter?: (words: string) => void;
}) {
  const s = useStore();
  const helped = helpedShop(s.shops) !== null;
  const shopKey = s.shops.current;
  const [does, setDoes] = useState<Does[]>([]);
  const [places, setPlaces] = useState<Channel[]>([]);
  const [busyScope, setBusyScope] = useState<{ scope: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState<(FirstRunAskSettled & { scope: string | null }) | null>(null);
  const mountedRef = useRef(true);
  const genRef = useRef(0);
  const cardRef = useRef<HTMLElement | null>(null);
  const settledRef = useRef<HTMLParagraphElement | null>(null);
  const saveRef = useRef<HTMLButtonElement | null>(null);
  const skipRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
    };
  }, []);

  // Reset local state and drop any late in-flight save if the person switches workspaces.
  useEffect(() => {
    genRef.current += 1;
    setDoes([]);
    setPlaces([]);
    setBusyScope(null);
    setError(null);
    setSettled(null);
  }, [shopKey]);

  // Scope both in-flight saving and settled state to the workspace they started in so a shop switch never leaks a 1-frame view.
  const busy = busyScope !== null && busyScope.scope === shopKey;
  const shownSettled = settled && settled.scope === shopKey ? settled : null;

  // Move focus to the settled confirmation line so keyboard focus never drops to document.body when the form closes.
  useEffect(() => {
    if (shownSettled) settledRef.current?.focus();
  }, [shownSettled]);

  if (helped) return null;
  // Keep the card mounted while an in-flight save awaits `memory.remember` even after `ui.firstRunAsk` cleared synchronously.
  if (s.ui.firstRunAsk !== "pending" && !busy && !shownSettled) return null;

  const onToggleDoes = (kind: Does) => {
    setError(null);
    setDoes((cur) => toggleIn(DOES, cur, kind));
  };
  const onTogglePlace = (channel: Channel) => {
    setError(null);
    setPlaces((cur) => togglePlace(cur, channel));
  };

  const onSave = () => {
    if (busy || (does.length === 0 && places.length === 0)) return;
    const gen = ++genRef.current;
    const scope = shopKey;
    setBusyScope({ scope });
    setError(null);
    void getStore()
      .actions.answerFirstRunAsk({ does, places })
      .then((res) => {
        if (!mountedRef.current || genRef.current !== gen) return;
        setBusyScope(null);
        if (res.ok) {
          // Move focus onto the persistent card container before replacing the focused Save button with the settled view.
          if (typeof document !== "undefined" && cardRef.current?.contains(document.activeElement)) {
            cardRef.current.focus();
          }
          setSettled({ shop: res.shop, remembered: res.remembered, scope });
          return;
        }
        if (res.error === "storage") {
          setError(t("onb.chatAsk.saveErr"));
          if (typeof document !== "undefined" && document.activeElement === document.body) saveRef.current?.focus();
        }
      })
      .catch(() => {
        if (!mountedRef.current || genRef.current !== gen) return;
        setBusyScope(null);
        setError(t("onb.chatAsk.saveErr"));
        if (typeof document !== "undefined" && document.activeElement === document.body) saveRef.current?.focus();
      });
  };

  const moveFocusOutsideCard = () => {
    if (typeof document === "undefined") return;
    const outside = (el: HTMLElement | null): el is HTMLElement => !!el && !cardRef.current?.contains(el);
    // Prefer an enabled composer; when disconnected the composer is disabled and cannot take focus.
    const composer = document.querySelector<HTMLTextAreaElement>('[data-testid="composer"]:not(:disabled)');
    if (outside(composer)) {
      composer.focus();
      return;
    }
    const heading = document.getElementById("page-home-title") ?? document.querySelector<HTMLElement>('h1[tabindex="-1"]');
    if (outside(heading)) {
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      heading.focus();
      return;
    }
    const fallback = [
      ...document.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ].find((el) => outside(el));
    fallback?.focus();
  };

  const onSkip = () => {
    if (busy) return;
    genRef.current += 1;
    // Move focus to an enabled target outside the card before dismissing so the focused Skip button is never removed first.
    moveFocusOutsideCard();
    if (!getStore().actions.dismissFirstRunAsk()) {
      setError(t("onb.chatAsk.saveErr"));
      skipRef.current?.focus();
    }
  };

  const card = (
    <FirstRunAskCardView
      where={where}
      does={does}
      places={places}
      busy={busy}
      error={error}
      settled={shownSettled}
      showLead={showLead}
      onToggleDoes={onToggleDoes}
      onTogglePlace={onTogglePlace}
      onSave={onSave}
      onSkip={onSkip}
      onPickStarter={onPickStarter}
      cardRef={cardRef}
      settledRef={settledRef}
      saveRef={saveRef}
      skipRef={skipRef}
    />
  );

  if (where === "chat") {
    return (
      <div className="row row-first-run-ask" data-testid="first-run-ask-row">
        <Avatar bot={BUDDY} size={28} />
        {card}
      </div>
    );
  }
  return card;
}
