import { RemovalIntent } from "../runtime/removalIntent";
// Customize: two tabs in the top bar, as the canvas has them: Memory and routines, and Connections (the shop's vault and
// outposts for its owner, ConnectionsPane.tsx, around this Mac as one of the shop's outposts, OutpostPane.tsx).
//
// Memory and routines, as the design canvas draws it (Brain.dc.html). On the left, what the team knows, each fact
// with where it came from and the owner's Correct and Forget, what waits for the owner's OK and is not used until they
// confirm it, and a box to tell Buddy something to remember. On the right, the team's routines, each as its timing and what it
// does, with a switch, and a short form for a new one. The Automations and Plugins pages stay its entries when the runtime
// offers them (`can("automations")`, `can("plugins")`), keeping the sidebar's old test ids.
//
// The page never decides what the team knows or which routines there are: the runtime does, by `@manut/shop-memory`'s and
// `@manut/routine-rules`' rules. The page shows its answers, asks it to act, and never shows a waiting fact as used or a
// forgotten fact's words again. Correct, Forget and Remove ask once more, in place, before anything is done. What the team knows
// and its routines are a shop's, and only its owner sees or changes them: each half is read for the shop the switcher shows, and
// again when it shows another, and every change names the shop its list was read for, so it never lands on another shop
// because the switcher moved meanwhile. A shop the person only helps at is refused in the runtime's own words, which each half
// shows in place of its list. The rules and words are memory.ts and routines.ts; this file draws them.
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { MenuIcon as EntryIcon } from "../ui/MenuIcon";
import "./customize.css";
import "./libraryU6.css";
import { t } from "../i18n";
import { can } from "../runtime";
import type { MemoryFact } from "../runtime/memory";
import { mergeRecentRuns, RECENT_RUNS_LIMIT, type RoutineRow } from "../runtime/routines";
import { MenuIcon, OnGlyph } from "../sidebar/menuIcons";
import { getStore, useStore } from "../state/store";
import { formKeys } from "./formKeys";
import { LOADING, load, saysWhy, type Load } from "./load";
import { Loading } from "./Loading";
import { Empty, LoadFailed, MenuPageFrame } from "./MenuPage";
import { ShopOutpostsPane, useConnections, VaultPane, type ConnectionsProps } from "./ConnectionsPane";
import { GooglePane, useGoogle, type GoogleProps } from "./GooglePane";
import { thisMacRecord } from "./connections";
import { OutpostPane, useOutpost, type OutpostPaneProps } from "./OutpostPane";
import { asksAgain, correctionReady, groupFacts, keptPrivateReason, MEMORY_START, memoryCallsFor, memoryDo, memoryReduce, notUsedText, rememberReady, sourceLine, withoutFact, type MemoryAction, type MemoryDo, type MemoryUi } from "./memory";
import { factNear, focusAfterForget, focusFact, focusInFact } from "./memoryFocus";
import {
  formProblem,
  nameLine,
  nightWindow,
  offReasonLine,
  whenLine,
  nextLine,
  routineMemberName,
  ROUTINES_START,
  routineCallsFor,
  routineDo,
  routinesReduce,
  refusalText,
  withRoutine,
  type RoutineDo,
  type RoutinesAction,
  type RoutinesUi,
} from "./routines";
import { checkOffer } from "./offers";
import { RoutineFormView } from "./RoutineFormView";
export { RoutineFormView };
import { lastRunLine, pressNeedsReread, ranNote, RunPresses, Turns, WORDS_START, WordsReads, answerOf, wordsProblem, wordsReduce, type WordsAction, type WordsUi } from "./routineWords";
import { Icon } from "../ui/icons";

/** A fact's words with each run of Thai set in its own language, as the canvas does for "ค่ะ", so it is drawn in a Thai face.
 *  The baht sign sits in the Thai block but belongs to the amount beside it, so it stays out. */
function Words({ text }: { text: string }) {
  const parts = text.split(/([ก-ฺเ-๛]+)/u);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} lang="th">
            {part}
          </span>
        ) : (
          part || null
        ),
      )}
    </>
  );
}

const Band = ({ left, right }: { left: string; right: string }) => (
  <div className="band">
    <span>{left}</span>
    <span>{right}</span>
  </div>
);

// ---- what the team knows ------------------------------------------------------------------------------------------------

/** A standing rule of the business read by every team member (U6 Rules): stored per workspace on this computer and
 *  never able to loosen any ask-first approval boundary. */
export interface BusinessRule {
  readonly id: string;
  readonly text: string;
}

export type BusinessRulesAsk =
  | { kind: "add"; draft: string }
  | { kind: "edit"; id: string; draft: string }
  | { kind: "remove"; id: string };

export interface BusinessRulesUi {
  readonly ask: BusinessRulesAsk | null;
  readonly error: string | null;
}

export type BusinessRulesAction =
  | { type: "openAdd" }
  | { type: "edit"; id: string; text: string }
  | { type: "removeAsk"; id: string }
  | { type: "draft"; text: string }
  | { type: "error"; message: string }
  | { type: "closeWithError"; message: string }
  | { type: "cancel" }
  | { type: "reset" };

export const BUSINESS_RULES_START: BusinessRulesUi = { ask: null, error: null };
export const MAX_RULE_LEN = 240;
const BUSINESS_RULES_KEY = "manut.businessRules.v1";

/** Normalizes rule text so duplicate checks match regardless of extra spaces or letter case. */
export function normalizeRuleText(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function businessRulesReduce(state: BusinessRulesUi, action: BusinessRulesAction): BusinessRulesUi {
  switch (action.type) {
    case "openAdd":
      return { ask: { kind: "add", draft: "" }, error: null };
    case "edit":
      return { ask: { kind: "edit", id: action.id, draft: action.text }, error: null };
    case "removeAsk":
      return { ask: { kind: "remove", id: action.id }, error: null };
    case "draft":
      if (!state.ask || (state.ask.kind !== "add" && state.ask.kind !== "edit")) return state;
      return { ...state, ask: { ...state.ask, draft: action.text }, error: null };
    case "error":
      return { ...state, error: action.message };
    case "closeWithError":
      return { ask: null, error: action.message };
    case "cancel":
    case "reset":
      return BUSINESS_RULES_START;
  }
}

/** Restores keyboard focus cleanly inside the Business rules section once an Add, Edit, or Remove form closes. */
export function focusRuleAfterClose(ask: BusinessRulesAsk | null, outcome: "cancel" | "saved" | "removed"): void {
  if (!ask || typeof document === "undefined") return;
  const move = () => {
    const scope = document.querySelector<HTMLElement>('[data-testid="business-rules"]');
    if (!scope) return;
    const addOpen = () => scope.querySelector<HTMLElement>('[data-testid="rule-add-open"]');
    if (ask.kind === "add" || outcome === "removed") {
      addOpen()?.focus();
      return;
    }
    const esc = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(ask.id) : ask.id.replace(/["\\]/g, "\\$&");
    const row = scope.querySelector<HTMLElement>(`[data-rule="${esc}"]`);
    const targetTestId = ask.kind === "remove" ? "rule-remove" : "rule-edit";
    (row?.querySelector<HTMLElement>(`[data-testid="${targetTestId}"]`) ?? addOpen())?.focus();
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(move);
  else move();
}

/** Reads workspace-scoped business rules from local storage; returns an empty list on missing, prototype, or malformed data. */
export function readBusinessRules(shop: string | null, storage?: Pick<Storage, "getItem"> | null): BusinessRule[] {
  const store = storage === undefined ? (typeof localStorage === "undefined" ? null : localStorage) : storage;
  if (!store) return [];
  const key = shop ?? "local";
  try {
    const raw = store.getItem(BUSINESS_RULES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    if (!Object.hasOwn(parsed, key)) return [];
    const list = (parsed as Record<string, unknown>)[key];
    if (!Array.isArray(list)) return [];
    const out: BusinessRule[] = [];
    for (const item of list) {
      if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string" && typeof (item as { text?: unknown }).text === "string") {
        const text = (item as { text: string }).text.trim();
        if (text && [...text].length <= MAX_RULE_LEN) out.push({ id: (item as { id: string }).id, text });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Saves workspace-scoped business rules without disturbing other workspaces' saved lists. Returns false when storage
 *  is unavailable or refuses the write so the caller can alert the owner honestly. */
export function saveBusinessRules(shop: string | null, rules: readonly BusinessRule[], storage?: Pick<Storage, "getItem" | "setItem"> | null): boolean {
  const store = storage === undefined ? (typeof localStorage === "undefined" ? null : localStorage) : storage;
  if (!store) return false;
  const key = shop ?? "local";
  try {
    const raw = store.getItem(BUSINESS_RULES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    const all = Object.create(null) as Record<string, BusinessRule[]>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (Array.isArray(v)) all[k] = v as BusinessRule[];
      }
    }
    all[key] = [...rules];
    store.setItem(BUSINESS_RULES_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export interface BusinessRulesPaneProps {
  readonly items: readonly BusinessRule[];
  readonly ui: BusinessRulesUi;
  readonly dispatch: (a: BusinessRulesAction) => void;
  readonly onSaveAdd: () => void;
  readonly onSaveEdit: (id: string) => void;
  readonly onConfirmRemove: (id: string) => void;
}

/** Pure, hook-free Business rules section: numbered standing rules with Add, Edit, Remove confirmation and the
 *  ask-first guardrail banner stating rules never loosen approvals. */
export function BusinessRulesSection({ r }: { r: BusinessRulesPaneProps }) {
  const { items, ui, dispatch } = r;
  const cancel = () => {
    const closing = ui.ask;
    dispatch({ type: "cancel" });
    focusRuleAfterClose(closing, "cancel");
  };
  const keys = formKeys(cancel);
  const addDraft = ui.ask?.kind === "add" ? ui.ask.draft : "";
  const addReady = addDraft.trim().length > 0;
  return (
    <section className="u6-rules" aria-labelledby="business-rules-title" data-testid="business-rules">
      <div className="u6-rules-head">
        <div>
          <h2 className="u6-rules-title" id="business-rules-title">
            {t("customize.rules.title")}
          </h2>
          <p className="u6-rules-hint">{t("customize.rules.hint")}</p>
        </div>
        {ui.ask?.kind !== "add" && (
          <button type="button" className="btn dark" onClick={() => dispatch({ type: "openAdd" })} data-testid="rule-add-open">
            <Icon name="plus" />
            {t("customize.rules.add")}
          </button>
        )}
      </div>
      {ui.error && (
        <p className="msg err" role="alert" data-testid="rule-error">
          {ui.error}
        </p>
      )}
      {ui.ask?.kind === "add" && (
        <form
          className="u6-rule-form"
          data-testid="rule-add-form"
          onKeyDown={keys}
          onSubmit={(e) => {
            e.preventDefault();
            if (addReady) r.onSaveAdd();
          }}
        >
          <div className="grow">
            <label className="vh" htmlFor="rule-add-input">
              {t("customize.rules.label")}
            </label>
            <input
              id="rule-add-input"
              className="input"
              type="text"
              value={addDraft}
              maxLength={MAX_RULE_LEN}
              autoFocus
              placeholder={t("customize.rules.placeholder")}
              onChange={(e) => dispatch({ type: "draft", text: e.target.value })}
              data-testid="rule-add-input"
            />
          </div>
          <button type="submit" className="btn dark" disabled={!addReady} data-testid="rule-add-save">
            {t("memory.save")}
          </button>
          <button type="button" className="btn" onClick={cancel} data-testid="rule-add-cancel">
            {t("memory.cancel")}
          </button>
        </form>
      )}
      {items.length === 0 ? (
        <p className="u6-rule-empty" data-testid="business-rules-empty">
          {t("customize.rules.empty")}
        </p>
      ) : (
        <ol className="u6-rules-list" data-testid="business-rules-list">
          {items.map((rule, index) => {
            const editing = ui.ask?.kind === "edit" && ui.ask.id === rule.id ? ui.ask : null;
            const removing = ui.ask?.kind === "remove" && ui.ask.id === rule.id;
            if (editing) {
              const saveReady = editing.draft.trim().length > 0 && editing.draft.trim() !== rule.text.trim();
              return (
                <li key={rule.id} className="u6-rule-row" data-testid="business-rule" data-rule={rule.id}>
                  <span className="u6-rule-num">{index + 1}</span>
                  <form
                    className="grow u6-rule-acts"
                    data-testid="rule-edit-form"
                    onKeyDown={keys}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (saveReady) r.onSaveEdit(rule.id);
                    }}
                  >
                    <label className="vh" htmlFor={`rule-edit-${rule.id}`}>
                      {t("customize.rules.label")}
                    </label>
                    <input
                      id={`rule-edit-${rule.id}`}
                      className="input grow"
                      type="text"
                      value={editing.draft}
                      maxLength={MAX_RULE_LEN}
                      autoFocus
                      onChange={(e) => dispatch({ type: "draft", text: e.target.value })}
                      data-testid="rule-edit-input"
                    />
                    <button type="submit" className="btn dark" disabled={!saveReady} data-testid="rule-edit-save">
                      {t("memory.save")}
                    </button>
                    <button type="button" className="btn" onClick={cancel} data-testid="rule-edit-cancel">
                      {t("memory.cancel")}
                    </button>
                  </form>
                </li>
              );
            }
            if (removing) {
              return (
                <li key={`${rule.id}-ask`} className="u6-rule-row" data-testid="business-rule" data-rule={rule.id} onKeyDown={keys}>
                  <span className="u6-rule-num">{index + 1}</span>
                  <div className="grow">
                    <div className="strong">
                      <Words text={rule.text} />
                    </div>
                    <p className="mut small" data-testid="rule-remove-question">
                      {t("customize.rules.removeAsk")}
                    </p>
                  </div>
                  <div className="u6-rule-acts">
                    <button type="button" className="btn danger solid" onClick={() => r.onConfirmRemove(rule.id)} data-testid="rule-remove-yes">
                      {t("customize.rules.removeYes")}
                    </button>
                    <button type="button" className="btn" autoFocus onClick={cancel} data-testid="rule-remove-keep">
                      {t("memory.keep")}
                    </button>
                  </div>
                </li>
              );
            }
            return (
              <li key={rule.id} className="u6-rule-row" data-testid="business-rule" data-rule={rule.id}>
                <span className="u6-rule-num">{index + 1}</span>
                <div className="grow strong">
                  <Words text={rule.text} />
                </div>
                <div className="u6-rule-acts">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => dispatch({ type: "edit", id: rule.id, text: rule.text })}
                    aria-label={`${t("customize.rules.edit")}: ${rule.text}`}
                    data-testid="rule-edit"
                  >
                    {t("customize.rules.edit")}
                  </button>
                  <button
                    type="button"
                    className="lk"
                    onClick={() => dispatch({ type: "removeAsk", id: rule.id })}
                    aria-label={`${t("customize.rules.remove")}: ${rule.text}`}
                    data-testid="rule-remove"
                  >
                    {t("customize.rules.remove")}
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <div className="u6-ban info" role="note" data-testid="business-rules-guard">
        <Icon name="shield-check" />
        <span className="u6-ban-w">{t("customize.rules.guard")}</span>
      </div>
    </section>
  );
}

/** What the memory half needs of the page that draws it: the runtime's word on the facts, what the page itself holds (the open
 *  question, the Remember box, a request on its way), and what each button does. */
export interface MemoryPaneProps {
  state: Load<MemoryFact[]>;
  ui: MemoryUi;
  nowMs: number;
  dispatch: (a: MemoryAction) => void;
  onRemember: () => void;
  onConfirm: (id: string) => void;
  /** "This one", on one side of two facts that disagree */
  onPick: (id: string) => void;
  /** Save, in the open editor of this fact */
  onCorrect: (id: string) => void;
  /** Forget it, in the open question of this fact */
  onForget: (id: string) => void;
  /** Try again, after a read that failed in a way the app did not word for people */
  onRetry?: () => void;
  /** Workspace business rules drawn below memory for the owner (U6 Rules); absent draws no rules section */
  rules?: BusinessRulesPaneProps;
}

/** Which list a row is in, which says what it offers (groupFacts in memory.ts): the team's facts (Correct, Forget), what waits
 *  (It's true, Forget), one side of a disagreement (This one, or Forget on a side whose words look private), a fact to check
 *  (Still true, Correct, Forget), the side the owner did not pick (Forget), and a fact the team keeps but does not use for its
 *  words (item 378: the reason, and Forget). */
type RowKind = "known" | "waiting" | "pair" | "check" | "overruled" | "notUsed";

const ROW_TEST_ID: Record<RowKind, string> = {
  known: "fact", waiting: "fact-waiting", pair: "fact-disputed", check: "fact-check", overruled: "fact-overruled", notUsed: "fact-not-used",
};

function FactRow({ fact, p, kind }: { fact: MemoryFact; p: MemoryPaneProps; kind: RowKind }) {
  const { ui, dispatch } = p;
  const ask = ui.ask && ui.ask.fact === fact.id ? ui.ask : null;
  const waiting = kind !== "known";
  const row = ROW_TEST_ID[kind];
  const cls = waiting ? "rowl fact waits" : "rowl fact";
  const cancel = () => dispatch({ type: "cancel" });
  // Escape closes the question; an Enter or Escape that only finishes or cancels a composition does nothing (formKeys.ts).
  const keys = formKeys(cancel);
  // Why the team does not use the fact (item 378): the API's word, and on a side of a disagreement this build's reading of its
  // words besides, since a pick of words that look private is refused whatever the API said. Such a side is then drawn as one
  // the API names, in every part of its row: the reason, Forget naming it, and Forget's question.
  const effectiveNotUsed = fact.notUsed ?? (kind === "pair" ? keptPrivateReason(fact.text) : null);

  // Correct: the fact's own words in a field, in its row. Nothing changes until Save.
  if (ask?.kind === "correct") {
    const ready = correctionReady(ask.draft, fact.text);
    return (
      <form
        className={cls}
        data-testid={row}
        data-fact={fact.id}
        onKeyDown={keys}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !ui.busy) p.onCorrect(fact.id);
        }}
      >
        <div className="grow">
          <label className="vh" htmlFor={`fix-${fact.id}`}>
            {t("memory.correctLabel")}
          </label>
          <input id={`fix-${fact.id}`} className="input" type="text" value={ask.draft} autoFocus onChange={(e) => dispatch({ type: "draft", text: e.target.value })} data-testid="correct-input" />
        </div>
        <button type="submit" className="btn dark" disabled={ui.busy || !ready} data-testid="correct-save">
          {t("memory.save")}
        </button>
        <button type="button" className="btn" disabled={ui.busy} onClick={cancel} data-testid="correct-cancel">
          {t("memory.cancel")}
        </button>
      </form>
    );
  }

  // Forget: a question in its row, with the fact still shown and the safe answer holding the focus. Nothing is forgotten
  // until the owner says so.
  if (ask?.kind === "forget")
    return (
      <div className={cls} data-testid={row} data-fact={fact.id} onKeyDown={keys}>
        <div className="grow">
          <div className="strong">
            <Words text={fact.text} />
          </div>
          {/* A fact the team does not use (item 378) is not one it stops using, so its question says what Forget changes for it,
              and says to leave the password or number out only when the reason is one this build knows. */}
          <p className="mut small" data-testid="forget-question">
            {t(effectiveNotUsed === null ? "memory.forgetAsk" : effectiveNotUsed === "other" ? "memory.notUsed.forgetAskOther" : "memory.notUsed.forgetAsk")}
          </p>
        </div>
        <button type="button" className="btn danger solid" disabled={ui.busy} onClick={() => p.onForget(fact.id)} data-testid="forget-yes">
          {t("memory.forgetYes")}
        </button>
        <button type="button" className="btn" autoFocus disabled={ui.busy} onClick={cancel} data-testid="forget-keep">
          {t("memory.keep")}
        </button>
      </div>
    );

  // Why the team does not use the fact (item 378), said beside it in its own row, so the reason and Forget stand together, and
  // Forget names the reason to a screen reader too.
  const whyNotUsed = effectiveNotUsed === null ? undefined : `not-used-${fact.id}`;
  const forgetButton = (
    <button type="button" className={kind === "check" ? "lk" : "btn"} disabled={ui.busy} onClick={() => dispatch({ type: "forget", fact: fact.id })} aria-label={`${t("memory.forget")}: ${fact.text}`} aria-describedby={whyNotUsed} data-testid="fact-forget">
      {t("memory.forget")}
    </button>
  );
  // The row takes the focus (never by Tab) when the owner's answer moves the fact to another list, so focus is not lost with
  // the button that was pressed (focusFact).
  return (
    <div className={cls} data-testid={row} data-fact={fact.id} tabIndex={-1}>
      <div className="grow">
        <div className="strong">
          <Words text={fact.text} />
        </div>
        <div className={waiting ? "small" : "mut small"}>{sourceLine(fact, p.nowMs)}</div>
        {effectiveNotUsed !== null && (
          <p className="small" id={whyNotUsed} data-testid="fact-not-used-why">
            {notUsedText(effectiveNotUsed)}
          </p>
        )}
      </div>
      {kind === "pair" ? (
        // Words kept before item 364 that look private are never picked (the package refuses the pick), and one side of a
        // disagreement cannot be corrected, so such a side offers Forget in place of This one, here, where both sides may look
        // private. `effectiveNotUsed` holds the API's word and this build's reading alike, so a newer reading than this build's still
        // offers Forget and no pick that would be refused.
        effectiveNotUsed === null ? (
          <button type="button" className="btn dark" disabled={ui.busy} onClick={() => p.onPick(fact.id)} aria-label={t("memory.doubt.pickLabel", { text: fact.text })} data-testid="fact-pick">
            {t("memory.doubt.pick")}
          </button>
        ) : (
          forgetButton
        )
      ) : kind === "notUsed" ? (
        <>
          <span className="tag">{t("memory.notUsed.tag")}</span>
          {forgetButton}
        </>
      ) : kind === "check" ? (
        <>
          <span className="tag">{t("memory.check.tag")}</span>
          <button type="button" className="btn dark" disabled={ui.busy} onClick={() => p.onConfirm(fact.id)} aria-label={t("memory.stillTrueLabel", { text: fact.text })} data-testid="fact-still-true">
            {t("memory.stillTrue")}
          </button>
          <button type="button" className="lk" disabled={ui.busy} onClick={() => dispatch({ type: "correct", fact: fact.id, text: fact.text })} aria-label={`${t("memory.correct")}: ${fact.text}`} data-testid="fact-correct">
            {t("memory.correct")}
          </button>
          {forgetButton}
        </>
      ) : kind === "overruled" ? (
        forgetButton
      ) : waiting ? (
        <>
          <span className="tag">{t("memory.notConfirmed")}</span>
          <button type="button" className="btn dark" disabled={ui.busy} onClick={() => p.onConfirm(fact.id)} data-testid="fact-confirm">
            {t("memory.itsTrue")}
          </button>
          <button type="button" className="btn" disabled={ui.busy} onClick={() => dispatch({ type: "forget", fact: fact.id })} data-testid="fact-forget">
            {t("memory.forget")}
          </button>
        </>
      ) : (
        <>
          <button type="button" className="lk" disabled={ui.busy} onClick={() => dispatch({ type: "correct", fact: fact.id, text: fact.text })} aria-label={`${t("memory.correct")}: ${fact.text}`} data-testid="fact-correct">
            {t("memory.correct")}
          </button>
          <button type="button" className="lk" disabled={ui.busy} onClick={() => dispatch({ type: "forget", fact: fact.id })} aria-label={`${t("memory.forget")}: ${fact.text}`} data-testid="fact-forget">
            {t("memory.forget")}
          </button>
        </>
      )}
    </div>
  );
}

function MemoryPane(p: MemoryPaneProps) {
  const { state, ui } = p;
  const loading = state.kind === "loading";
  const { known, pairs, check, waiting, overruled, notUsed } = groupFacts(state.kind === "ready" ? state.value : []);
  return (
    <div className="pane" data-arrive="memory" data-arrive-rows=".rowl.fact" data-testid="memory-pane" aria-busy={loading || undefined}>
      {ui.error && (
        <p className="msg err" role="alert" data-testid="memory-error">
          {ui.error}
        </p>
      )}
      <div className="part" data-testid="memory-known">
        <Band left={t("memory.known")} right={t("memory.from")} />
        {loading && (
          <Loading label={t("memory.loading")} testId="memory-loading" strip={false} />
        )}
        {state.kind === "unavailable" &&
          (saysWhy(state) ? (
            <p className="none" role="status" data-testid="memory-unavailable">
              {state.message}
            </p>
          ) : (
            <LoadFailed details={state.message} onRetry={p.onRetry ?? (() => {})} testId="memory-failed" />
          ))}
        {state.kind === "ready" && state.value.length === 0 && <Empty icon={<MenuIcon row="customize" />} title={t("customize.emptyTitle")} text={t("customize.emptyText")} testId="customize-empty" />}
        {known.length > 0 && (
          <div className="u6-fact-list">
            {known.map((f) => (
              <FactRow key={f.id} fact={f} p={p} kind="known" />
            ))}
          </div>
        )}
      </div>
      {/* Two facts that disagree, each pair shown together and neither used until the owner picks (item 237w). */}
      {pairs.length > 0 && (
        <div className="part" data-testid="memory-doubts">
          <Band left={t("memory.doubt.title")} right={t("memory.doubt.note")} />
          {pairs.map(([a, b]) => (
            <div key={`${a.id}:${b.id}`} className="pair" role="group" aria-label={t("memory.doubt.title")} data-testid="memory-pair">
              <FactRow fact={a} p={p} kind="pair" />
              <FactRow fact={b} p={p} kind="pair" />
            </div>
          ))}
        </div>
      )}
      {check.length > 0 && (
        <div className="part" data-testid="memory-check">
          <Band left={t("memory.check.title")} right={t("memory.check.note")} />
          <div className="u6-fact-list">
            {check.map((f) => (
              <FactRow key={f.id} fact={f} p={p} kind="check" />
            ))}
          </div>
        </div>
      )}
      {waiting.length > 0 && (
        <div className="part" data-testid="memory-waiting">
          <Band left={t("memory.waiting")} right={t("memory.waitingNote")} />
          <div className="u6-fact-list">
            {waiting.map((f) => (
              <FactRow key={f.id} fact={f} p={p} kind="waiting" />
            ))}
          </div>
        </div>
      )}
      {overruled.length > 0 && (
        <div className="part" data-testid="memory-overruled">
          <Band left={t("memory.overruled.title")} right={t("memory.overruled.note")} />
          <div className="u6-fact-list">
            {overruled.map((f) => (
              <FactRow key={f.id} fact={f} p={p} kind="overruled" />
            ))}
          </div>
        </div>
      )}
      {/* Facts the team keeps and does not use for their words (item 378), each with the reason and Forget. Nothing here is
          removed until the owner forgets it. */}
      {notUsed.length > 0 && (
        <div className="part" data-testid="memory-not-used">
          <Band left={t("memory.notUsed.title")} right={t("memory.notUsed.note")} />
          <div className="u6-fact-list">
            {notUsed.map((f) => (
              <FactRow key={f.id} fact={f} p={p} kind="notUsed" />
            ))}
          </div>
        </div>
      )}
      {state.kind === "ready" && (
        <form
          className="box remember"
          data-testid="remember-form"
          onKeyDown={formKeys()}
          onSubmit={(e) => {
            e.preventDefault();
            if (rememberReady(ui.add) && !ui.busy) p.onRemember();
          }}
        >
          <label className="vh" htmlFor="remember">
            {t("memory.rememberLabel")}
          </label>
          <input id="remember" className="askin" type="text" placeholder={t("memory.rememberLabel")} value={ui.add} onChange={(e) => p.dispatch({ type: "add", text: e.target.value })} data-testid="remember-input" />
          <button type="submit" className="btn dark" disabled={ui.busy || !rememberReady(ui.add)} data-testid="remember-submit">
            {t("memory.remember")}
          </button>
        </form>
      )}
      {state.kind === "ready" && p.rules && <BusinessRulesSection r={p.rules} />}
    </div>
  );
}

// ---- the team's routines ------------------------------------------------------------------------------------------------

/** What the routines half needs of the page that draws it, as the memory half's. */
export interface RoutinesPaneProps {
  state: Load<RoutineRow[]>;
  ui: RoutinesUi;
  nowMs: number;
  dispatch: (a: RoutinesAction) => void;
  /** the form's Add routine */
  onAdd: () => void;
  /** a routine's switch: pauses it when it is on and resumes it when it is off */
  onSwitch: (row: RoutineRow) => void;
  /** Remove it, in the open question of this routine */
  onRemove: (row: RoutineRow) => void;
  /** turn the routine's night replies on (only from the open confirm) or off (at once) */
  onNight: (row: RoutineRow, on: boolean) => void;
  /** Try again, after a read that failed in a way the app did not word for people */
  onRetry?: () => void;
  /** the words box and its card (item 237t); left out, the page draws neither */
  words?: WordsPaneProps;
  /** Run it again on a row (item 237t): the ids whose press is on its way, the press, and the last word about one */
  run?: {
    running: readonly string[];
    onRun: (row: RoutineRow) => void;
    /** See the run: opens the run's job */
    onSee: (job: string) => void;
    note: { routine: string; text: string; bad: boolean } | null;
  };
  /** the zone the last runs are said in; left out, this computer's own (tests pin one) */
  viewerZone?: string;
  /** custom display names of the team's members (from the store's bots), so off-reasons name them as the owner named them */
  memberNames?: Readonly<Record<string, string>>;
}

/** The words box and the card Manut answers with (item 237t). */
export interface WordsPaneProps {
  ui: WordsUi;
  dispatch: (a: WordsAction) => void;
  /** Enter, or Read it */
  onRead: () => void;
  /** the card's Add this routine */
  onAdd: () => void;
  /** the words box, so focus can come back to it when the card closes */
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

/** The words box: the owner says a routine in a sentence, and Manut answers with the routine as a card to confirm. The card is
 *  only a proposal: Add this routine keeps it, and Cancel or Escape closes it with the list exactly as it was. A routine whose work
 *  replies, sends, pays or deletes says it asks each time it runs, since confirming it saves the routine and never a yes for its
 *  sends. */
function WordsBox({ w, nowMs }: { w: WordsPaneProps; nowMs: number }) {
  const { ui } = w;
  const busy = ui.reading || ui.adding;
  const card = ui.proposal;
  const cancel = () => w.dispatch({ type: "cancel" });
  return (
    <div data-testid="routines-words">
      <p className="hint">{t("routines.words")}</p>
      <form
        className="box remember"
        onSubmit={(e) => {
          e.preventDefault();
          w.onRead();
        }}
        onKeyDown={formKeys()}
        data-testid="routine-words-form"
      >
        <label className="vh" htmlFor="routine-words">
          {t("routines.words.label")}
        </label>
        <input
          id="routine-words"
          ref={w.inputRef}
          className="askin"
          type="text"
          value={ui.text}
          disabled={busy}
          placeholder={t("routines.words.label")}
          onChange={(e) => w.dispatch({ type: "type", text: e.target.value })}
          data-testid="routine-words-input"
        />
        <button type="submit" className="btn dark" disabled={busy || !ui.text.trim()} data-testid="routine-words-read">
          {ui.reading ? t("routines.words.reading") : t("routines.words.read")}
        </button>
      </form>
      {ui.problem && (
        <p className="msg err" role="alert" data-testid="routine-words-problem">
          {ui.problem}
        </p>
      )}
      <p className="vh" role="status" data-testid="routine-words-status">
        {ui.added ? t("routines.card.added", { name: ui.added }) : ""}
      </p>
      {card && (
        <div className="box" role="group" aria-label={t("routines.card.title")} data-testid="routine-card" onKeyDown={formKeys(cancel)}>
          <p className="strong">{t("routines.card.title")}</p>
          <dl className="small">
            <dt>{t("routines.card.when")}</dt>
            <dd data-testid="routine-card-when">{whenLine(card, nowMs)}</dd>
            <dt>{t("routines.card.what")}</dt>
            <dd data-testid="routine-card-what">{card.name}</dd>
          </dl>
          <p className="small" data-testid="routine-card-asks">
            {card.asksFirst ? t("routines.card.asks") : t("routines.card.drafts")}
          </p>
          <div className="chips">
            <button type="button" className="btn dark" disabled={ui.adding} onClick={w.onAdd} data-testid="routine-card-add">
              {t("routines.card.add")}
            </button>
            <button type="button" className="btn" autoFocus disabled={ui.adding} onClick={cancel} data-testid="routine-card-cancel">
              {t("routines.card.cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A routine's last run and its Run it again (item 237t): Ran, Failed or Skipped with why, Missed, Running, Not run yet, or that it
 *  could not be read; See the run when the run started a job; and Run it again (Run now before any run) on a team routine that is
 *  on. */
function LastRun({ row, p, busy }: { row: RoutineRow; p: RoutinesPaneProps; busy: boolean }) {
  const line = lastRunLine(row.lastRun, p.viewerZone);
  const run = p.run;
  const note = run?.note?.routine === row.id ? run.note : null;
  const pressing = !!run?.running.includes(row.id);
  if (!line && !run) return null;
  return (
    <>
      {line && (
        <div className={line.bad ? "small last bad" : "mut small last"} data-testid="routine-last">
          {line.text}
          {line.job && run && (
            <>
              {" "}
              <button type="button" className="lk" onClick={() => run.onSee(line.job!)} data-testid="routine-see-run">
                {t("routines.last.see")}
              </button>
            </>
          )}
        </div>
      )}
      {run && row.removable && row.enabled && !row.pausedWithEveryone && (
        <div className="chips">
          <button type="button" className="lk" disabled={busy || pressing} onClick={() => run.onRun(row)} aria-label={`${row.lastRun && typeof row.lastRun === "object" ? t("routines.run.again") : t("routines.run.now")}: ${row.name}`} data-testid="routine-run">
            {row.lastRun && typeof row.lastRun === "object" ? t("routines.run.again") : t("routines.run.now")}
          </button>
        </div>
      )}
      {note && (
        <p className={note.bad ? "msg err" : "mut small"} role={note.bad ? "alert" : "status"} data-testid="routine-run-note">
          {note.text}
        </p>
      )}
    </>
  );
}

/** The owner's "night replies" switch on a reply routine that runs across midnight: while it is off the card only says it asks first;
 *  turning it on opens a confirm that says exactly what goes without asking and when (never one press, since a reply then reaches a
 *  customer unseen); while it is on, the card says so with a Turn off that acts at once, because that only narrows what goes out. */
function NightReplies({ row, p, busy }: { row: RoutineRow; p: RoutinesPaneProps; busy: boolean }) {
  const night = nightWindow(row);
  if (!night) return null;
  const words = { from: night.from, to: night.to };
  if (row.nightReplies)
    return (
      <div className="chips" data-testid="routine-night-on">
        <span className="small">{t("routines.night.isOn", words)}</span>
        <button type="button" className="lk" disabled={busy} onClick={() => p.onNight(row, false)} data-testid="routine-night-off">
          {t("routines.night.turnOff")}
        </button>
      </div>
    );
  if (p.ui.night === row.id)
    return (
      <div className="box" role="group" aria-label={t("routines.night.label")} data-testid="routine-night-confirm" onKeyDown={formKeys(() => p.dispatch({ type: "nightKeep" }))}>
        <p className="small" data-testid="routine-night-says">
          {t("routines.night.says", words)}
        </p>
        <div className="chips">
          <button type="button" className="btn dark" disabled={busy} onClick={() => p.onNight(row, true)} data-testid="routine-night-yes">
            {t("routines.night.turnOn")}
          </button>
          <button type="button" className="btn" autoFocus disabled={busy} onClick={() => p.dispatch({ type: "nightKeep" })} data-testid="routine-night-cancel">
            {t("routines.night.cancel")}
          </button>
        </div>
      </div>
    );
  return (
    <div className="chips">
      <button type="button" className="lk" role="switch" aria-checked={false} disabled={busy} onClick={() => p.dispatch({ type: "nightAsk", routine: row.id })} data-testid="routine-night">
        {t("routines.night.label")}
      </button>
    </div>
  );
}

/** An opened routine's details and up to its last 10 runs (item 365; API keeps 30 in storage). */
function RoutineDetails({ row, p }: { row: RoutineRow; p: RoutinesPaneProps }) {
  const who = routineMemberName(row.member, p.memberNames);
  const runs = row.recentRuns ? row.recentRuns.slice(0, RECENT_RUNS_LIMIT) : undefined;
  return (
    <div id={`routine-runs-${row.id}`} className="routine-history" data-testid="routine-runs">
      {who && (
        <div className="mut small" data-testid="routine-member">
          {t("routines.detail.who", { who })}
        </div>
      )}
      {runs === undefined ? (
        row.lastRun === "unknown" ? (
          <p className="small last bad" data-testid="routine-runs-unknown">
            {t("routines.runs.unknown")}
          </p>
        ) : null
      ) : runs.length === 0 ? (
        <p className="mut small" data-testid="routine-runs-empty">
          {t("routines.runs.empty")}
        </p>
      ) : (
        <>
          <div className="small strong" data-testid="routine-runs-heading">
            {runs.length === 1 ? t("routines.runs.one") : t("routines.runs.title", { count: runs.length })}
          </div>
          <ol className="runs-list" data-testid="routine-runs-list">
            {runs.map((item, index) => {
              const line = lastRunLine(item, p.viewerZone);
              if (!line) return null;
              return (
                <li key={`${item.at}:${item.job ?? index}`} className={line.bad ? "small last bad" : "mut small last"} data-testid="routine-run-item">
                  <span>{line.text}</span>
                  {line.job && p.run && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="lk"
                        aria-label={`${t("routines.last.see")}: ${line.text}`}
                        onClick={() => p.run!.onSee(line.job!)}
                        data-testid="routine-run-see"
                      >
                        {t("routines.last.see")}
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

function RoutineLine({ row, p }: { row: RoutineRow; p: RoutinesPaneProps }) {
  const next = nextLine(row, p.nowMs);
  const offReason = offReasonLine(row, p.memberNames);
  const busy = p.ui.saving || p.ui.switching !== null || p.ui.removing !== null;
  const switching = p.ui.switching === row.id;
  const canOpen = row.lastRun !== undefined || row.recentRuns !== undefined || routineMemberName(row.member, p.memberNames) !== null;
  const open = canOpen && p.ui.open === row.id;
  const keep = () => p.dispatch({ type: "keep" });
  // Remove: a question in its row, with the routine still shown and the safe answer holding the focus. Nothing is removed until
  // the owner says so. The two rows are keyed apart, so the question is a new row: React would otherwise reuse the row's buttons for
  // its answers, and the safe answer's autoFocus, which only acts when it is mounted, would never move the focus there.
  if (p.ui.ask === row.id)
    return (
      <div key="ask" className="tr" data-testid="routine" data-routine={row.id} onKeyDown={formKeys(keep)}>
        <div className="grow">
          <div className="strong">{nameLine(row)}</div>
          <p className="mut small" data-testid="routine-remove-question">
            {t("routines.removeAsk")}
          </p>
        </div>
        <button type="button" className="btn danger solid" disabled={busy} onClick={() => p.onRemove(row)} data-testid="routine-remove-yes">
          {t("routines.removeYes")}
        </button>
        <button type="button" className="btn" autoFocus disabled={busy} onClick={keep} data-testid="routine-remove-keep">
          {t("routines.keep")}
        </button>
      </div>
    );
  const rowCls = !row.enabled || row.pausedWithEveryone ? "tr off" : "tr";
  return (
    <div key="row" className={rowCls} data-testid="routine" data-routine={row.id}>
      <div className="grow">
        {canOpen ? (
          <button
            type="button"
            className="routine-open"
            aria-expanded={open}
            aria-controls={open ? `routine-runs-${row.id}` : undefined}
            title={open ? t("routines.runs.hide") : t("routines.runs.show")}
            onClick={() => p.dispatch({ type: "toggleOpen", routine: row.id })}
            data-testid="routine-open"
          >
            <span className="mut small">{whenLine(row, p.nowMs)}</span>
            <span className="strong">{nameLine(row)}</span>
          </button>
        ) : (
          <>
            <div className="mut small">{whenLine(row, p.nowMs)}</div>
            <div className="strong">{nameLine(row)}</div>
          </>
        )}
        {row.waitingForYou && (
          <div className="chips">
            <span className="tag wait" data-testid="routine-waiting">
              {t("routines.waitingForYou")}
            </span>
          </div>
        )}
        {!row.enabled && row.pausedReason === "draft" && (
          <div className="chips">
            <span className="tag" data-testid="routine-draft-tag">
              {t("routines.draft.tag")}
            </span>
          </div>
        )}
        {offReason ? (
          <div className="mut small" data-testid="routine-off-reason">
            {offReason}
          </div>
        ) : !row.enabled && row.pausedReason === "draft" ? (
          <div className="mut small" data-testid="routine-draft-note">
            {t("routines.draft.nothingRuns")}
          </div>
        ) : !row.enabled ? (
          <div className="mut small">{t("routines.paused")}</div>
        ) : row.pausedWithEveryone ? (
          <div className="mut small" data-testid="routine-paused-everyone">
            {t("routines.pausedWithEveryone")}
          </div>
        ) : (
          next && <div className="mut small">{next}</div>
        )}
        <LastRun row={row} p={p} busy={busy} />
        {row.nightRepliesAllowable && <NightReplies row={row} p={p} busy={busy} />}
        {open && <RoutineDetails row={row} p={p} />}
      </div>
      {row.removable && (
        <button type="button" className="lk" disabled={busy} onClick={() => p.dispatch({ type: "remove", routine: row.id })} aria-label={`${t("routines.remove")}: ${row.name}`} data-testid="routine-remove">
          {t("routines.remove")}
        </button>
      )}
      <button
        type="button"
        className={switching ? "sw busy" : "sw"}
        role="switch"
        aria-checked={row.enabled}
        aria-busy={switching || undefined}
        aria-label={row.name}
        disabled={busy}
        onClick={() => p.onSwitch(row)}
        data-testid="routine-switch"
      />
    </div>
  );
}

/** The Automations and Plugins pages, offered only when the runtime has them. */
export interface CustomizeEntries {
  /** how many scheduled jobs there are, and the page's opener */
  automations?: { count: number; open: () => void };
  plugins?: { open: () => void };
}

function RoutinesPane({ p, automations, plugins }: { p: RoutinesPaneProps } & CustomizeEntries) {
  const { state, ui } = p;
  const loading = state.kind === "loading";
  const rows = state.kind === "ready" ? state.value : [];
  return (
    <aside className="side2" data-arrive="routines" data-arrive-rows='[data-testid="routine"]' data-testid="routines" aria-busy={loading || undefined}>
      <div className="rhead">
        <h2 className="h2">{t("routines.title")}</h2>
        {state.kind === "ready" && (
          <button type="button" className="btn" disabled={ui.saving} onClick={() => p.dispatch({ type: "open" })} data-testid="routine-new">
            <Icon name="plus" />
            {t("routines.new")}
          </button>
        )}
      </div>
      <p className="hint">{t("routines.hint")}</p>
      {ui.error && (
        <p className="msg err" role="alert" data-testid="routines-error">
          {ui.error}
        </p>
      )}
      {state.kind === "ready" && ui.form && <RoutineFormView p={p} f={ui.form} />}
      {loading && (
        <Loading label={t("routines.loading")} testId="routines-loading" strip={false} rows={2} />
      )}
      {state.kind === "unavailable" &&
        (saysWhy(state) ? (
          <p className="none" role="status" data-testid="routines-unavailable">
            {state.message}
          </p>
        ) : (
          <LoadFailed details={state.message} onRetry={p.onRetry ?? (() => {})} testId="routines-failed" />
        ))}
      {state.kind === "ready" && rows.length === 0 && (
        <p className="none" data-testid="routines-empty">
          {t("routines.empty")}
        </p>
      )}
      {rows.map((r) => (
        <RoutineLine key={r.id} row={r} p={p} />
      ))}
      {state.kind === "ready" && p.words && <WordsBox w={p.words} nowMs={p.nowMs} />}
      {(automations || plugins) && (
        <ul className="rows entries">
          {automations && (
            <li>
              <button type="button" className="rowl" onClick={automations.open} data-testid="nav-automations">
                <EntryIcon name="circle-arrows" />
                <span className="grow">
                  <span className="l1">{t("customize.allRoutines")}</span>
                  <span className="l2">{t("customize.automations")}</span>
                </span>
                {automations.count > 0 && <span className="when">{automations.count}</span>}
                <OnGlyph />
              </button>
            </li>
          )}
          {plugins && (
            <li>
              <button type="button" className="rowl" onClick={plugins.open} data-testid="nav-plugins">
                <EntryIcon name="plug" />
                <span className="grow">
                  <span className="l1">{t("nav.plugins")}</span>
                  <span className="l2">{t("customize.plugins")}</span>
                </span>
                <OnGlyph />
              </button>
            </li>
          )}
        </ul>
      )}
    </aside>
  );
}

/** The page's two tabs, as the canvas draws them in the top bar (Brain.dc.html, Connections.dc.html). The canvas's third,
 *  Budget and plan, waits for the owner's billing page. */
export type CustomizeTab = "memory" | "connections";

const TABS: readonly CustomizeTab[] = ["memory", "connections"];

export function CustomizeView({
  memory,
  routines,
  automations,
  plugins,
  tab = "memory",
  onTab,
  connections,
  vault,
  google,
}: {
  memory: MemoryPaneProps;
  routines: RoutinesPaneProps;
  /** the tab shown; Memory and routines unless told */
  tab?: CustomizeTab;
  /** with it, the tabs are drawn and switch the page */
  onTab?: (tab: CustomizeTab) => void;
  /** the Connections tab's Outposts box for this Mac */
  connections?: OutpostPaneProps;
  /** the Connections tab's vault and the shop's outposts, on a runtime that answers them */
  vault?: ConnectionsProps | null;
  /** the Connections tab's Google Sheets row for the shop's owner, on a runtime that answers it */
  google?: GoogleProps | null;
} & CustomizeEntries): ReactNode {
  const tabs = onTab && (
    <div className="tabs" role="tablist" aria-label={t("menu.customize")}>
      {TABS.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          className={tab === id ? "tab on" : "tab"}
          aria-selected={tab === id}
          onClick={() => onTab(id)}
          data-testid={`customize-tab-${id}`}
        >
          {id === "memory" ? t("customize.tab.memory") : t("customize.tab.connections")}
        </button>
      ))}
    </div>
  );
  const showConnections = tab === "connections" && connections !== undefined;
  // This Mac's own record on the shop's list, which its row takes in once the shell says which outpost it is (the list then
  // leaves it out), so the owner never sees this Mac twice.
  const fold = vault ? { p: vault, record: thisMacRecord(vault.state, connections?.thisMac ?? null) } : undefined;
  return (
    <MenuPageFrame
      page="customize"
      title={t("menu.customize")}
      hideTitle={!!tabs}
      middle={tabs || undefined}
      acts={showConnections ? undefined : <span className="mut small">{t("memory.lead")}</span>}
    >
      {showConnections ? (
        <div className="brain conn" data-testid="connections">
          <div className="conncol">
            {google && <GooglePane p={google} />}
            {vault && <VaultPane p={vault} />}
            <OutpostPane {...connections} fold={fold} />
            {vault && <ShopOutpostsPane p={vault} thisMac={fold?.record?.id ?? null} />}
          </div>
        </div>
      ) : (
        <div className="brain">
          <MemoryPane {...memory} />
          <RoutinesPane p={routines} automations={automations} plugins={plugins} />
        </div>
      )}
    </MenuPageFrame>
  );
}

/** A list the runtime read, and the shop it read it for: every change names that shop (`memory.*` and `routine.*` in
 *  src/runtime/). */
interface Listed<T> {
  shop: string | null;
  items: T[];
}

/** The list as a half of the page draws it. */
const itemsOf = <T,>(l: Load<Listed<T>>): Load<T[]> => (l.kind === "ready" ? { kind: "ready", value: l.value.items } : l);

export function CustomizePage() {
  const s = useStore();
  const [tab, setTab] = useState<CustomizeTab>(() => (s.ui.customizeTab === "connections" ? "connections" : "memory"));
  useEffect(() => {
    if (s.ui.customizeTab !== "connections") return;
    setTab("connections");
    s.clearCustomizeTab();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.ui.customizeTab]);
  const outpost = useOutpost(s.shops.current, s.shops.list);
  const vault = useConnections(tab === "connections", s.shops.current);
  const google = useGoogle(tab === "connections", s.shops.current, () => s.openPage("needs"));
  const viewing = s.shops.current;
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  /** Counts the changes made, so a list read again after one that was not answered is not put over what a later change left. */
  const changes = useRef(0);
  const [facts, setFacts] = useState<Load<Listed<MemoryFact>>>(LOADING);
  const [rows, setRows] = useState<Load<Listed<RoutineRow>>>(LOADING);
  const [memoryUi, memoryDispatch] = useReducer(memoryReduce, MEMORY_START);
  const [routinesUi, routinesDispatch] = useReducer(routinesReduce, ROUTINES_START);
  // Workspace-scoped standing business rules (U6 Rules): reset cleanly whenever the active workspace changes.
  const [businessRules, setBusinessRules] = useState<BusinessRule[]>(() => readBusinessRules(viewing));
  const [businessRulesUi, businessRulesDispatch] = useReducer(businessRulesReduce, BUSINESS_RULES_START);
  // Item 237t: the words box and its card, and Run it again. Each request takes a turn, and a workspace switch drops every turn on
  // its way, so an answer for the last workspace never lands on this one (rules 1 and 5).
  const [wordsUi, wordsDispatch] = useReducer(wordsReduce, WORDS_START);
  const wordsTurns = useRef(new Turns());
  const wordsInput = useRef<HTMLInputElement | null>(null);
  const presses = useRef(new RunPresses(() => crypto.randomUUID()));
  const wordsReads = useRef(new WordsReads(() => crypto.randomUUID()));
  const [running, setRunning] = useState<readonly string[]>([]);
  const [runNote, setRunNote] = useState<{ routine: string; text: string; bad: boolean } | null>(null);
  /** The runtime's word on what the team knows, and on its routines, as the page keeps them: the list with the shop it was read for. */
  const readFacts = () =>
    load(async () => {
      const r = await getStore().actions.memoryList();
      return { shop: r.shop, items: r.facts };
    });
  const readRows = () =>
    load(async () => {
      const r = await getStore().actions.routineList();
      return { shop: r.shop, items: r.routines };
    });

  // Each half is read when the page opens, and again when the switcher shows another shop, and on its own: one can be refused
  // while the other shows (the connected runtime has no memory to show a person who is in no shop, but lists their schedules).
  useEffect(() => {
    let live = true;
    // The two guards are made once and never replaced, so the cleanup acts on the same ones the reads below were started under.
    const turns = wordsTurns.current;
    const runs = presses.current;
    const reads = wordsReads.current;
    setFacts(LOADING);
    setRows(LOADING);
    memoryDispatch({ type: "reset" });
    routinesDispatch({ type: "reset" });
    setBusinessRules(readBusinessRules(viewing));
    businessRulesDispatch({ type: "reset" });
    wordsDispatch({ type: "reset" });
    wordsTurns.current.drop();
    wordsReads.current.reset();
    presses.current.reset();
    setRunning([]);
    setRunNote(null);
    void readFacts().then((r) => live && setFacts(r));
    void readRows().then((r) => live && setRows(r));
    return () => {
      live = false;
      // Unmounting, or the switcher moving on, drops every words read, add and Run it again still on its way (rule 1).
      turns.drop();
      reads.reset();
      runs.reset();
    };
    // `readFacts` and `readRows` only ask the store, which is the same whenever they are called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewing]);

  /** Reads a list again without blanking it, so the owner sees how things stand after a change the page could not tell the end of.
   *  A read that did not work leaves what is shown, and the change's words stay. Not after the owner switched shops, and not if
   *  a change began meanwhile: its answer is newer. */
  const rereadFacts = async (at: string | null) => {
    const made = changes.current;
    const again = await readFacts();
    if (again.kind === "ready" && viewingRef.current === at && changes.current === made) setFacts(again);
  };
  const rereadRows = async (at: string | null) => {
    const made = changes.current;
    const again = await readRows();
    if (again.kind === "ready" && viewingRef.current === at && changes.current === made) setRows(again);
  };

  const forgetIntent = useRef<RemovalIntent | null>(null);
  /** The question whose Forget is on its way, held in a ref as well as in `busy`: two presses in one frame both read `busy` from
   *  before either, so the second would ask the intent again while the first holds it, and that refusal would clear `busy` while
   *  the first is still on its way. A press on a newer question (another shop's) is not held up by an older one. */
  const forgetting = useRef<RemovalIntent | null>(null);
  useEffect(() => () => {
    void forgetIntent.current?.cancel().catch(() => undefined);
    forgetIntent.current = null;
  }, [viewing]);
  /** Opens the exact request a Forget question asks about: the fact's words as shown, for the shop its list was read for. */
  const openForget = (shop: string | null, fact: MemoryFact) => new RemovalIntent({
    open: () => s.memoryRemoval(shop, fact.id, fact.text),
    decide: (approval, approve) => s.memoryRemovalDecision(shop, approval, approve).then(() => undefined),
  });

  const memoryQuestion = (action: MemoryAction) => {
    if (memoryUi.busy) return;
    if (action.type === "forget" && facts.kind === "ready") {
      const { shop, items } = facts.value;
      const fact = items.find(one => one.id === action.fact);
      if (!fact) return;
      void forgetIntent.current?.cancel().catch(() => undefined);
      forgetIntent.current = openForget(shop, fact);
    } else if (action.type === "cancel" && forgetIntent.current) {
      const intent = forgetIntent.current;
      // Keep and Escape give the focus back to the Forget that opened the question, and a refused no to the question's Keep,
      // since the button pressed is held while the no is on its way and goes with the question.
      const asked = memoryUi.ask?.kind === "forget" ? memoryUi.ask.fact : null;
      memoryDispatch({ type: "begin" });
      void intent.cancel().then(() => {
        if (forgetIntent.current !== intent) return;
        forgetIntent.current = null;
        memoryDispatch({ type: "done", what: "forget" });
        if (asked) focusInFact(asked, "fact-forget");
      }, e => {
        if (forgetIntent.current !== intent) return;
        memoryDispatch({ type: "failed", message: e?.message || t("rt.change.refused") });
        if (asked) focusInFact(asked, "forget-keep");
      });
      return;
    } else if (action.type === "correct" && forgetIntent.current) {
      void forgetIntent.current.cancel().catch(() => undefined);
      forgetIntent.current = null;
    }
    memoryDispatch(action);
  };

  const forget = async (fact: string) => {
    if (memoryUi.ask?.kind !== "forget" || memoryUi.ask.fact !== fact || !forgetIntent.current || memoryUi.busy || forgetting.current === forgetIntent.current) return;
    forgetting.current = forgetIntent.current;
    const intent = forgetIntent.current;
    // The shop whose list the question was asked on, and the one shown: a fact found gone is taken off that list only.
    const listed = facts.kind === "ready" ? facts.value.shop : undefined;
    const at = viewingRef.current;
    memoryDispatch({ type: "begin" });
    try {
      const approval = await intent.approve();
      if (forgetIntent.current !== intent) return;
      await remember({ what: "forget", fact, approval: approval.id });
    } catch (e) {
      if (forgetIntent.current !== intent) return;
      const code = (e as { code?: string })?.code;
      const message = (e as Error)?.message || t("rt.change.refused");
      // The question's own request was refused as gone: the fact went before the owner answered (forgotten in another window or
      // on another device), and the intent keeps that refusal, so another press would only repeat it. The row goes with its
      // question, as when the forget itself finds the fact gone, in the same words, the focus goes beside it, and the list is
      // read again (item 364b).
      if (intent.failedToOpen && code === "not_found") {
        // Beside the row, read while it is still drawn.
        const near = factNear(fact);
        forgetIntent.current = null;
        // A read begun before the fact went could bring it back, so this counts as a change.
        changes.current += 1;
        setFacts((now) => (now.kind === "ready" && now.value.shop === listed
          ? { kind: "ready", value: { ...now.value, items: withoutFact(now.value.items, fact) } }
          : now));
        memoryDispatch({ type: "closed", message: t("memory.refuse.not_found") });
        focusAfterForget(near);
        void rereadFacts(at);
        return;
      }
      // Any other refusal of the question's own request is kept by its intent too, and a new request for the same words would be
      // refused again (they changed since they were shown, or the shop is no longer the owner's). The question closes with the
      // refusal's words, the focus goes back to the row's Forget, and the list is read again, so a new question asks about the
      // fact as it is now (item 364b's review).
      if (intent.failedToOpen && !asksAgain(code)) {
        forgetIntent.current = null;
        memoryDispatch({ type: "closed", message });
        focusInFact(fact, "fact-forget");
        void rereadFacts(at);
        return;
      }
      // An opening that got no answer the page could read (no connection, none in time) may go through on another try: the
      // question stays open on a new request and the next press asks again, as Remove on a routine does. A failure after the yes
      // was sent keeps its intent, so that press consumes the same approval.
      if (intent.failedToOpen && facts.kind === "ready") {
        const shown = facts.value.items.find((one) => one.id === fact);
        if (shown) forgetIntent.current = openForget(facts.value.shop, shown);
      }
      memoryDispatch({ type: "failed", message });
      focusInFact(fact, "forget-keep");
    } finally {
      if (forgetting.current === intent) forgetting.current = null;
    }
  };

  const remember = async (todo: MemoryDo) => {
    if (facts.kind !== "ready") return;
    const { shop, items } = facts.value;
    const at = viewingRef.current;
    // Where the focus goes if this forgets the fact: beside its row, read while the row is drawn.
    const near = todo.what === "forget" ? factNear(todo.fact) : null;
    changes.current += 1;
    memoryDispatch({ type: "begin" });
    const step = await memoryDo(memoryCallsFor(s, shop), items, todo);
    // The owner switched shops while the change was on its way: it went to the shop its list was read for, so what it did is not
    // put on the page that shows another one.
    if (viewingRef.current !== at) return;
    setFacts({ kind: "ready", value: { shop, items: step.facts } });
    memoryDispatch(step.action);
    // A forget that went has used its question's ask, and one that found the fact gone closed its question (`closed`), so
    // nothing is left for the ask to answer either.
    if (todo.what === "forget" && (step.action.type === "done" || step.action.type === "closed")) forgetIntent.current = null;
    // Forget it holds its button while it is on its way: once the row is gone the focus goes beside it, and while its question
    // stays (a refusal), to the question's Keep.
    if (todo.what === "forget") {
      if (step.facts.some((f) => f.id === todo.fact)) focusInFact(todo.fact, "forget-keep");
      else focusAfterForget(near);
    }
    // "It's true", Still true and a pick move the fact to the team's list, and the button pressed goes with its old row: the focus
    // follows the fact to its new row rather than falling to the page.
    if ((todo.what === "pick" || todo.what === "confirm") && step.action.type === "done") focusFact(todo.fact);
    if (step.reread) void rereadFacts(at);
  };
  const routine = async (todo: RoutineDo) => {
    if (rows.kind !== "ready") return;
    const { shop, items } = rows.value;
    const at = viewingRef.current;
    // The question held when this started: if the owner has moved on to another by the time it answers, the answer is not
    // for the newer one.
    const intentAt = removeIntent.current;
    changes.current += 1;
    routinesDispatch(todo.what === "save" ? { type: "begin", what: "save" } : { type: "begin", what: todo.what, routine: todo.row.id });
    const step = await routineDo(routineCallsFor(s, shop), items, todo);
    if (viewingRef.current !== at) return;
    setRows({ kind: "ready", value: { shop, items: step.rows } });
    // The rows above apply either way, since that removal really happened on the shop; only the question belongs to whoever holds it.
    const replaced = todo.what === "remove" && removeIntent.current !== intentAt;
    if (!replaced) routinesDispatch(step.action);
    // A removal that went, or found the routine already gone, has used its question's ask. Any other refusal keeps it, so the
    // owner's next press consumes the same approval rather than opening a new one.
    if (!replaced && todo.what === "remove" && (step.action.type === "done" || !step.rows.some((r) => r.id === todo.row.id))) removeIntent.current = null;
    if (step.reread) void rereadRows(at);
  };

  // Remove a routine (item 238b): opening the question opens its exact ask, the destructive press settles yes and then consumes
  // it, and Keep, Escape, another question or another shop settle no, as Forget does above.
  const removeIntent = useRef<{ routine: string; intent: RemovalIntent } | null>(null);
  useEffect(() => () => {
    void removeIntent.current?.intent.cancel().catch(() => undefined);
    removeIntent.current = null;
  }, [viewing]);
  const routinesBusy = routinesUi.saving || routinesUi.switching !== null || routinesUi.removing !== null;

  const openRemoval = (shop: string | null, row: RoutineRow) => ({ routine: row.id, intent: new RemovalIntent({
    open: () => s.routineRemoval(shop, row.id, row.name),
    decide: (approval, approve) => s.routineRemovalDecision(shop, approval, approve).then(() => undefined),
  }) });

  const routineQuestion = (action: RoutinesAction) => {
    if (action.type === "remove") {
      if (routinesBusy || rows.kind !== "ready") return;
      const { shop, items } = rows.value;
      const row = items.find((one) => one.id === action.routine);
      if (!row) return;
      void removeIntent.current?.intent.cancel().catch(() => undefined);
      removeIntent.current = openRemoval(shop, row);
    } else if (action.type === "keep" && removeIntent.current) {
      if (routinesBusy) return;
      const held = removeIntent.current;
      routinesDispatch({ type: "begin", what: "remove", routine: held.routine });
      void held.intent.cancel().then(() => {
        if (removeIntent.current !== held) return;
        removeIntent.current = null;
        routinesDispatch({ type: "done", what: "remove" });
      }, (e) => {
        if (removeIntent.current !== held) return;
        routinesDispatch({ type: "failed", message: (e as Error)?.message || t("rt.change.refused") });
      });
      return;
    } else if ((action.type === "open" || action.type === "reset" || action.type === "nightAsk") && removeIntent.current && !routinesBusy) {
      // Opening the night-replies confirm closes the Remove question (routinesReduce), so it settles the ask no as another
      // question does.
      void removeIntent.current.intent.cancel().catch(() => undefined);
      removeIntent.current = null;
    }
    routinesDispatch(action);
  };

  const removeRoutine = async (row: RoutineRow) => {
    const held = removeIntent.current;
    if (routinesUi.ask !== row.id || held?.routine !== row.id || routinesBusy) return;
    routinesDispatch({ type: "begin", what: "remove", routine: row.id });
    try {
      const approval = await held.intent.approve();
      if (removeIntent.current !== held) return;
      await routine({ what: "remove", row, approval: approval.id });
    } catch (e) {
      if (removeIntent.current !== held) return;
      // An opening that failed is cached by its intent, so the next Remove would only repeat it: the question stays open on a
      // new intent. A failure after the yes was sent keeps its intent, so that press consumes the same approval.
      // A routine that is gone (another window removed it before the question opened) is not asked about again: its row goes, as
      // `routineDo` takes a row away on `not_found`, its question closes, and the list is read again (CodeRabbit, 6 Dec 2026).
      if (held.intent.failedToOpen && (e as { code?: string })?.code === "not_found") {
        removeIntent.current = null;
        if (rows.kind === "ready") setRows({ kind: "ready", value: { shop: rows.value.shop, items: rows.value.items.filter((r) => r.id !== row.id) } });
        routinesDispatch({ type: "done", what: "remove" });
        void rereadRows(viewingRef.current);
        return;
      }
      if (held.intent.failedToOpen && rows.kind === "ready") removeIntent.current = openRemoval(rows.value.shop, row);
      routinesDispatch({ type: "failed", message: (e as Error)?.message || t("rt.change.refused") });
    }
  };

  /** Reads the owner's words as a routine (item 237t): a card to confirm, or why not in the runtime's words (on Connected, read through
   *  the workspace's allowance, item 237t2). Nothing is kept. Each Enter is one request with its own id (`WordsReads`). */
  const readWords = async () => {
    if (rows.kind !== "ready" || wordsUi.reading || wordsUi.adding) return;
    const problem = wordsProblem(wordsUi.text);
    if (problem) return wordsDispatch({ type: "refused", message: problem });
    const { shop } = rows.value;
    const text = wordsUi.text;
    // The turn is taken only once the read is sure to go: an Enter while one is on its way takes none, so it never drops the
    // answer of the read it waits for.
    let latest: () => boolean = () => false;
    const answer = await wordsReads.current.read(shop, (request) => {
      wordsDispatch({ type: "read" });
      latest = wordsTurns.current.take();
      return s.routinePropose(shop, text, request);
    });
    // A read already on its way for this workspace answers for this Enter too; a dropped one was for a page that is gone.
    if (answer === "busy" || answer === "dropped" || !latest()) return;
    wordsDispatch(answer.ok ? { type: "proposed", proposal: answer.value.proposal } : { type: "refused", message: refusalText(answer.code, answer.message) || t("rt.change.refused") });
  };

  /** The card's Add this routine: the same `routine.create` the form sends, with no `asksFirst`, so the package decides that a routine
   *  that replies, sends, pays or deletes asks first. Only now is anything kept. */
  const addProposal = async () => {
    const proposal = wordsUi.proposal;
    if (rows.kind !== "ready" || !proposal || wordsUi.adding || wordsUi.reading) return;
    const { shop } = rows.value;
    const at = viewingRef.current;
    changes.current += 1;
    wordsDispatch({ type: "add" });
    const latest = wordsTurns.current.take();
    const answer = await answerOf(() => s.routineCreate(shop, { name: proposal.name, action: proposal.action, trigger: proposal.trigger }));
    if (!latest() || viewingRef.current !== at) return;
    if (answer.ok) {
      const made = answer.value.routine;
      setRows((now) => (now.kind === "ready" && now.value.shop === shop ? { kind: "ready", value: { shop, items: withRoutine(now.value.items, made) } } : now));
      // The words box is disabled while `adding`, and the browser ignores focus on a disabled control: the enabling update is
      // committed first, so the focus lands. Safe here: this runs in an async continuation, not during a render.
      flushSync(() => wordsDispatch({ type: "added", name: made.name }));
      wordsInput.current?.focus();
      return;
    }
    wordsDispatch({ type: "addFailed", message: refusalText(answer.code, answer.message) || t("rt.change.refused") });
    // An answer that was lost may have added it: the list is read again to see, and nothing is said to be added.
    if (answer.code === "unavailable") void rereadRows(at);
  };

  const wordsAct = (a: WordsAction) => {
    wordsDispatch(a);
    // The card closes on Cancel or Escape, and the focus goes back to the words it came from.
    if (a.type === "cancel" && !wordsUi.adding) wordsInput.current?.focus();
  };

  /** Run it again (item 237t): one run per press, and one press on its way per routine. Its run's sends ask the owner as any run's
   *  do. A lost answer keeps its press, so pressing again is the same run, and the list is read again to see. */
  const runRoutine = async (row: RoutineRow) => {
    if (rows.kind !== "ready") return;
    const { shop } = rows.value;
    const at = viewingRef.current;
    if (presses.current.running(shop, row.id)) return;
    setRunning((now) => [...now, row.id]);
    setRunNote(null);
    const outcome = await presses.current.press(shop, row.id, (press, pressedAt) => s.routineRun(shop, row.id, press, pressedAt));
    if (outcome === "busy" || outcome === "dropped" || viewingRef.current !== at) return;
    setRunning((now) => now.filter((id) => id !== row.id));
    if (outcome.kind === "ran") {
      changes.current += 1;
      setRows((now) => (now.kind === "ready" && now.value.shop === shop
        ? {
            kind: "ready",
            value: {
              shop,
              items: now.value.items.map((r) => {
                if (r.id !== row.id) return r;
                const keepLast = r.lastRun && r.lastRun !== "unknown" && r.lastRun.at > outcome.run.at;
                return {
                  ...r,
                  ...(keepLast ? {} : { lastRun: outcome.run }),
                  recentRuns: mergeRecentRuns(r.recentRuns, outcome.run),
                };
              }),
            },
          }
        : now));
      setRunNote({ routine: row.id, ...ranNote(outcome.run, row.name) });
      // Refresh the list after a run so live states like "Waiting for you" (for an asks-first run) appear immediately.
      void rereadRows(at);
      return;
    }
    setRunNote({ routine: row.id, text: outcome.message, bad: true });
    if (pressNeedsReread(outcome)) void rereadRows(at);
    if (outcome.kind === "refused" && outcome.code === "not_found") {
      setRows((now) => (now.kind === "ready" && now.value.shop === shop ? { kind: "ready", value: { shop, items: now.value.items.filter((r) => r.id !== row.id) } } : now));
    }
  };

  // The Manut page's allowance offer (item 237p) opened this page for one routine's night replies: once the routines are read, the
  // night-replies confirm opens for that routine, as the owner's own press on its switch would open it, and only if the list is the
  // same workspace's and the routine can still take it. The hint is used once. Nothing is granted here: the confirm's Turn on does.
  const night = s.ui.customizeNight;
  const nightTurn = useRef(0);
  useEffect(() => () => { nightTurn.current += 1; }, []);
  useEffect(() => {
    if (!night) return;
    if (tab !== "memory") setTab("memory");
    if (rows.kind === "loading") return;
    s.clearCustomizeNight();
    if (rows.kind !== "ready" || rows.value.shop !== night.shop) return;
    // Still offered, not only still grantable: another owner's Not now between the Updates check and this page leaves the routine
    // grantable with no offer, and the documented handoff opens only while the routine is offered (docs/decisions/237p-allowance-offer.md,
    // CodeRabbit on #860). The list this page holds may be the snapshot read before that Not now, so the offer is read again, fresh,
    // as Allow's own check does (`checkOffer`, CodeRabbit on #915). The answer is dropped if the page closed or another hint came while
    // it was on its way. The owner's own switch on the routine's card is unchanged.
    const turn = (nightTurn.current += 1);
    void checkOffer(getStore().actions, night.shop, night.routine).then((found) => {
      if (nightTurn.current === turn && found.kind === "open") routineQuestion({ type: "nightOffer", routine: found.row.id });
    }, () => undefined);
    // `routineQuestion` and `s` are the page's own and the store's; the hint and the list are what this waits on.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [night, rows]);

  const saveNewRule = () => {
    if (businessRulesUi.ask?.kind !== "add") return;
    const closing = businessRulesUi.ask;
    const text = closing.draft.trim();
    if (!text) return;
    if ([...text].length > MAX_RULE_LEN) {
      businessRulesDispatch({ type: "error", message: t("customize.rules.tooLong", { max: MAX_RULE_LEN }) });
      return;
    }
    const norm = normalizeRuleText(text);
    if (businessRules.some((r) => normalizeRuleText(r.text) === norm)) {
      businessRulesDispatch({ type: "error", message: t("customize.rules.duplicate") });
      return;
    }
    const next: BusinessRule[] = [...businessRules, { id: crypto.randomUUID(), text }];
    setBusinessRules(next);
    const saved = saveBusinessRules(viewingRef.current, next);
    businessRulesDispatch(saved ? { type: "cancel" } : { type: "closeWithError", message: t("customize.rules.saveFailed") });
    focusRuleAfterClose(closing, "saved");
  };
  const saveEditedRule = (id: string) => {
    if (businessRulesUi.ask?.kind !== "edit" || businessRulesUi.ask.id !== id) return;
    const closing = businessRulesUi.ask;
    const text = closing.draft.trim();
    if (!text) return;
    if ([...text].length > MAX_RULE_LEN) {
      businessRulesDispatch({ type: "error", message: t("customize.rules.tooLong", { max: MAX_RULE_LEN }) });
      return;
    }
    const norm = normalizeRuleText(text);
    if (businessRules.some((r) => r.id !== id && normalizeRuleText(r.text) === norm)) {
      businessRulesDispatch({ type: "error", message: t("customize.rules.duplicate") });
      return;
    }
    const next = businessRules.map((r) => (r.id === id ? { ...r, text } : r));
    setBusinessRules(next);
    const saved = saveBusinessRules(viewingRef.current, next);
    businessRulesDispatch(saved ? { type: "cancel" } : { type: "closeWithError", message: t("customize.rules.saveFailed") });
    focusRuleAfterClose(closing, "saved");
  };
  const confirmRemoveRule = (id: string) => {
    const closing = businessRulesUi.ask;
    const next = businessRules.filter((r) => r.id !== id);
    setBusinessRules(next);
    const saved = saveBusinessRules(viewingRef.current, next);
    businessRulesDispatch(saved ? { type: "cancel" } : { type: "closeWithError", message: t("customize.rules.saveFailed") });
    focusRuleAfterClose(closing, "removed");
  };

  const memory: MemoryPaneProps = {
    state: itemsOf(facts),
    ui: memoryUi,
    nowMs: Date.now(),
    dispatch: memoryQuestion,
    onRemember: () => void remember({ what: "remember", text: memoryUi.add }),
    onConfirm: (fact) => void remember({ what: "confirm", fact }),
    onPick: (fact) => void remember({ what: "pick", fact }),
    onCorrect: (fact) => {
      const ask = memoryUi.ask;
      if (ask?.kind === "correct" && ask.fact === fact) void remember({ what: "correct", fact, text: ask.draft });
    },
    onForget: (fact) => void forget(fact),
    onRetry: () => {
      const at = viewingRef.current;
      setFacts(LOADING);
      void readFacts().then((r) => viewingRef.current === at && setFacts(r));
    },
    rules: {
      items: businessRules,
      ui: businessRulesUi,
      dispatch: businessRulesDispatch,
      onSaveAdd: saveNewRule,
      onSaveEdit: saveEditedRule,
      onConfirmRemove: confirmRemoveRule,
    },
  };
  const memberNames = Object.fromEntries(s.bots.map((b) => [b.name, b.display_name]));
  const routines: RoutinesPaneProps = {
    state: itemsOf(rows),
    ui: routinesUi,
    nowMs: Date.now(),
    dispatch: routineQuestion,
    memberNames,
    onAdd: () => {
      const form = routinesUi.form;
      if (!form) return;
      // The package says whether this is a routine, before anything is sent; the runtime says it again.
      const problem = formProblem(form);
      if (problem) routinesDispatch({ type: "problem", reason: problem });
      else void routine({ what: "save", form });
    },
    onSwitch: (row) => void routine({ what: "switch", row }),
    onRemove: (row) => void removeRoutine(row),
    // Turning it on needs the confirm to be open for this routine, so one press on the switch never sends anything; turning it off only narrows.
    onNight: (row, on) => {
      if (on && routinesUi.night !== row.id) return;
      void routine({ what: "night", row, on });
    },
    words: { ui: wordsUi, dispatch: wordsAct, onRead: () => void readWords(), onAdd: () => void addProposal(), inputRef: wordsInput },
    run: { running, onRun: (row) => void runRoutine(row), onSee: (job) => s.openJob(job), note: runNote },
    onRetry: () => {
      const at = viewingRef.current;
      setRows(LOADING);
      void readRows().then((r) => viewingRef.current === at && setRows(r));
    },
  };
  return (
    <CustomizeView
      memory={memory}
      routines={routines}
      automations={can("automations") ? { count: s.automations?.length ?? 0, open: () => s.openAutomations() } : undefined}
      plugins={can("plugins") ? { open: () => s.openPlugins() } : undefined}
      tab={tab}
      onTab={setTab}
      connections={outpost}
      vault={vault}
      google={google}
    />
  );
}
