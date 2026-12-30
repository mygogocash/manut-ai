// Change and Ask again on an approval card (item 237n; the canvas's StatesApproval, docs/design/redesign/flows/approvals.md,
// "Say yes, change it, or not now" step 4 and "When an ask ends without you" step 1).
//
// Change turns the card into an editor for the one thing that may change, the words the member would send, with Save and send and
// Cancel. Save and send goes through respond.ts's changeAndSettle: the runtime revises the ask by approval-core's own rule, and only
// then is it answered, so nothing is sent in the first words. The revision is the one the card showed when Change opened; if the ask
// moved on meanwhile the press is refused with a line saying so, and the words stay in the box. ⌘Enter saves, Esc cancels.
//
// Ask again sits on the quiet line of an ask that timed out, when its runtime can prepare it again. It never reopens the old ask:
// the member makes a new one, with a new id, and the line says "Asked again" only once that new card is in the chat.
import "./cards.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Spinner } from "@manut/ui-kit";
import { useNow } from "../../elsewhere/useNow";
import { t } from "../../i18n";
import { ASK_WORDS_MAX } from "../../lib/askWords";
import { composing } from "../../lib/ime";
import { focusIfLost } from "../../lib/focusLost";
import { maskSecrets, revealHidden } from "../../lib/secrets";
import { AccessChangedNotice } from "../../pages/AccessChangedNotice";
import {
  buildAccessSnapshot,
  cachedHelperPlace,
  canEditApproval,
  denialMessage,
  deriveStoreAccessSnapshot,
  shouldDismissReview,
  useCachedHelperPlace,
  type AccessTransition,
  type ActionDenialReason,
  type HelperAccessSnapshot,
} from "../../pages/helperAccess";
import { getStore, useStore, type ApprovalItem } from "../../state/store";
import { askAgainOutcome, changeAndSettle, type SettleOptions } from "./respond";
import { useStillSending } from "./stillSending";
import { goesOut } from "./teamAsk";
import "./cardsU4.css";

// Track asks whose inline ChangeEditor is currently mounted so newly arriving sibling replies never regroup and
// unmount an open editor while the person is typing a draft (item 383d).
const activeEdits = new Map<string, number>();
const editListeners = new Set<() => void>();
let editVersion = 0;
const editKey = (bot: string, id: string) => `${bot}\0${id}`;
const notifyEdit = () => {
  editVersion += 1;
  for (const fn of editListeners) fn();
};
const subscribeEdits = (fn: () => void) => {
  editListeners.add(fn);
  return () => {
    editListeners.delete(fn);
  };
};

/** Whether a ChangeEditor is currently mounted for `(bot, id)` in this window. */
export const isEditingAsk = (bot: string, id: string): boolean => (activeEdits.get(editKey(bot, id)) ?? 0) > 0;

/** Subscribes a view to inline ChangeEditor mount/unmount transitions so grouping updates immediately. */
export const useEditingAsksRev = (): number => useSyncExternalStore(subscribeEdits, () => editVersion, () => 0);

function revokedTransition(reason: ActionDenialReason, snapshot: HelperAccessSnapshot | null): AccessTransition {
  const shop = snapshot?.shop ?? "";
  const shopName = snapshot?.shopName ?? "";
  const owner = snapshot?.owner ?? "";
  if (reason === "removed") {
    return {
      key: `${shop}:removed:editor`,
      shop,
      shopName,
      owner,
      kind: "removed",
      lostSees: [],
      hours: null,
      left: snapshot?.left ?? null,
      mustDismissReview: true,
    };
  }
  if (reason === "outside_hours") {
    return {
      key: `${shop}:hours_outside:editor`,
      shop,
      shopName,
      owner,
      kind: "hours_outside",
      lostSees: [],
      hours: snapshot?.hours ?? null,
      left: null,
      mustDismissReview: true,
    };
  }
  return {
    key: `${shop}:role:editor`,
    shop,
    shopName,
    owner,
    kind: "role_reduced",
    lostSees: [],
    hours: null,
    left: null,
    mustDismissReview: true,
  };
}

/** The editor Change opens. `onClose` is called on Cancel, Esc and a refusal the person dismisses; the card gives focus back to its
 *  Change button. On a taken answer the card settles and this unmounts. When helper access changes while open (#1134), unauthorized
 *  pending edits are cancelled and blocked fail-closed; failed refreshes stay honest and disable Save until confirmed. */
export function ChangeEditor({
  bot,
  item,
  draft,
  setDraft,
  ended = false,
  access,
  onAccessRevoked,
  onRetryAccess,
  barredNow,
  answering,
  onClose,
}: {
  bot: string;
  item: ApprovalItem;
  draft: string;
  setDraft: (words: string) => void;
  ended?: boolean;
  /** Optional live helper access snapshot (#1134); when omitted, derived from the store's shops slice when `item.shop` is set. */
  access?: HelperAccessSnapshot | null;
  /** Optional callback when unauthorized access cancels and dismisses the open editor. */
  onAccessRevoked?: (reason: ActionDenialReason) => void;
  /** Optional retry callback when an access refresh failed while this editor is open. */
  onRetryAccess?: () => void;
  /** Read again between the new words and their answer: why the person may not answer at that moment (Needs you, item 380d). */
  barredNow?: SettleOptions["barred"];
  /** Told that the person's answer is on its way from here (Save and send), or (`false`) that it was not taken (Needs you, item 380d). */
  answering?: (on: boolean) => void;
  onClose: () => void;
}) {
  const storeShops = useStore().shops;
  const cachedPlace = useCachedHelperPlace(access === undefined ? (item.shop?.id ?? null) : null);
  const nowMs = useNow(access === undefined && cachedPlace?.hours != null, 5_000);
  const effectiveAccess =
    access !== undefined
      ? access
      : item.shop
        ? deriveStoreAccessSnapshot(storeShops, item.shop.id, {
            place: cachedPlace,
            nowMs,
            fallbackShop: { name: item.shop.name, owner: item.shop.owner, role: item.shop.role },
          })
        : null;
  const accessDecision = canEditApproval(effectiveAccess, item);
  const review = shouldDismissReview(effectiveAccess, item);
  const refreshFailed = !accessDecision.allowed && accessDecision.reason === "refresh_failed";

  // What the card showed when Change opened: the revision, recipient, amount, channel, kind and workspace
  // the edit is made from, checked again right before the revise.
  const [opened] = useState(() => ({
    revision: item.revision ?? 1,
    recipient: item.recipient,
    amountSatang: item.amountSatang,
    how: item.how,
    approvalKind: item.approvalKind,
    shopId: item.shop?.id,
  }));
  // The words live in the card, not here: when the ask ends the card swaps this editor into a different place in its tree, which
  // remounts it, and the person's edits must survive that (CodeRabbit on #846).
  const text = draft;
  const setText = setDraft;
  const [busy, setBusy] = useState(false);
  const stillSending = useStillSending(busy);
  const [err, setErr] = useState<string | null>(null);
  // A late answer changes nothing (CodeRabbit rule 1): a press made before this editor closed or unmounted is dropped on return.
  const gen = useRef(0);
  const clearedRef = useRef(false);
  const notifiedRevokedRef = useRef(false);
  const revokedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = editKey(bot, item.id);
    activeEdits.set(k, (activeEdits.get(k) ?? 0) + 1);
    notifyEdit();
    return () => {
      const n = (activeEdits.get(k) ?? 1) - 1;
      if (n <= 0) activeEdits.delete(k);
      else activeEdits.set(k, n);
      notifyEdit();
    };
  }, [bot, item.id]);
  useEffect(() => {
    const g = gen;
    return () => {
      g.current += 1;
    };
  }, []);
  const box = useRef<HTMLTextAreaElement>(null);
  // An editor that mounts because its ask ended is the replacement of one that was already open: it takes the focus only if the old one
  // held it and it was lost with it, so a person who moved on to the composer keeps typing there, not into an ask that is over (#915).
  useEffect(() => {
    if (ended) focusIfLost(box.current);
    // once, when this editor mounts
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Cancel unauthorized pending edits immediately when role, hours, or membership revokes edit permission (#1134).
  useEffect(() => {
    if (!review.dismiss) {
      clearedRef.current = false;
      notifiedRevokedRef.current = false;
      return;
    }
    if (busy) return;
    gen.current += 1;
    if (!clearedRef.current) {
      clearedRef.current = true;
      setText("");
    }
    if (onAccessRevoked && !notifiedRevokedRef.current) {
      notifiedRevokedRef.current = true;
      onAccessRevoked(review.reason!);
      onClose();
      return;
    }
    const target = revokedRef.current?.querySelector<HTMLElement>('[data-testid="access-changed-return"]') ?? revokedRef.current;
    focusIfLost(target);
  }, [review.dismiss, review.reason, busy, onAccessRevoked, onClose, setText]);

  const save = async () => {
    // An ask that has ended, or whose access is denied/unconfirmed, can never be answered.
    if (busy || ended) return;
    const latestAccess =
      access !== undefined
        ? access
        : item.shop
          ? deriveStoreAccessSnapshot(getStore().getState().shops, item.shop.id, {
              place: cachedHelperPlace(item.shop.id),
              nowMs: Date.now(),
              fallbackShop: { name: item.shop.name, owner: item.shop.owner, role: item.shop.role },
            })
          : null;
    const latestDecision = canEditApproval(latestAccess, item);
    if (!latestDecision.allowed) {
      setErr(denialMessage(latestDecision.reason, latestAccess));
      return;
    }
    const mine = ++gen.current;
    // The buttons are disabled while the save is on its way, so the focus moves to the box first, which stays read-only and keeps it:
    // after a refusal the person is back in their words with the reason beside them.
    box.current?.focus();
    answering?.(true);
    setBusy(true);
    setErr(null);
    try {
      const settled = await changeAndSettle(
        getStore(),
        bot,
        { id: item.id, request_id: item.request_id, ask_gen: item.ask_gen, revision: opened.revision },
        text,
        {
          from: "card",
          barred: barredNow,
          seen: (live) =>
            live.recipient !== opened.recipient ||
            live.amountSatang !== opened.amountSatang ||
            live.how !== opened.how ||
            live.approvalKind !== opened.approvalKind ||
            live.shop?.id !== opened.shopId
              ? "changed"
              : null,
        },
      );
      if (gen.current !== mine) return;
      // a taken answer settles the card, which then shows its line; anything else keeps the person's words in the box with why
      if (settled.kind !== "accepted") {
        answering?.(false);
        setErr(settled.words);
      }
    } finally {
      if (gen.current === mine) setBusy(false);
    }
  };
  // A save on its way cannot be called back, so Cancel waits for it: closing then would hide what became of it.
  const cancel = () => {
    if (busy) return;
    gen.current += 1;
    onClose();
  };
  if (review.dismiss && !busy) {
    return (
      <div className="card-pass card-change" data-testid="card-change-revoked">
        <AccessChangedNotice
          transition={revokedTransition(review.reason!, effectiveAccess)}
          returnLabel={t("card.change.cancel")}
          onReturn={cancel}
          focusRef={revokedRef}
        />
      </div>
    );
  }
  return (
    <form
      className="card-pass card-change"
      data-testid="card-change-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {refreshFailed && <AccessChangedNotice transition={null} refreshFailed onRetry={onRetryAccess} />}
      {item.recipient && (
        <div className="card-note" data-testid="card-change-recipient">
          {t("card.toRecipient", { recipient: revealHidden(maskSecrets(item.recipient)) })}
        </div>
      )}
      <textarea
        className="card-in card-pass-in"
        value={text}
        rows={3}
        maxLength={ASK_WORDS_MAX}
        ref={box}
        autoFocus={!ended && !refreshFailed}
        readOnly={busy || refreshFailed}
        aria-busy={busy}
        aria-label={t("card.change.label")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // the card's number keys are for its buttons, never for words being written
          e.stopPropagation();
          if (composing(e)) return;
          if (e.key === "Escape") {
            e.preventDefault();
            cancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void save();
          }
        }}
        data-testid="card-change-words"
      />
      <div className="card-acts">
        {/* it sends, so it has the colour the card's own act has, whose place it takes (item 380c) */}
        <button type="submit" className={`card-btn soft ${goesOut(item) ? "yes" : "once"}`} disabled={busy || ended || !accessDecision.allowed || !text.trim()} aria-busy={busy || undefined} data-testid="card-change-save">
          {busy ? (
            <>
              <Spinner size={12} tone="current" />
              <span>{t("card.sending")}</span>
            </>
          ) : (
            t("card.change.save")
          )}
        </button>
        <button type="button" className="card-btn soft" disabled={busy} onClick={cancel} data-testid="card-change-cancel">
          {t("card.change.cancel")}
        </button>
        {stillSending && (
          <span className="card-note" role="status" data-testid="card-still-sending">
            {t("card.stillSending")}
          </span>
        )}
        {err && (
          <span className="card-err" role="status" data-testid="card-change-err">
            {t("card.notSent", { error: err })}
          </span>
        )}
      </div>
    </form>
  );
}

/** Whether the card offers Change: an open ask whose runtime sent its words and revision, which offers a yes once,
 *  and which the person's current access snapshot (or cached helper hours) still permits editing (#1134). */
export const canChange = (item: ApprovalItem, access?: HelperAccessSnapshot | null): boolean => {
  if (item.revision === undefined || item.words === undefined || !item.choices.includes("once") || item.outdated || item.passOn) {
    return false;
  }
  if (access !== undefined) {
    return access === null || canEditApproval(access, item).allowed;
  }
  if (item.shop?.role === "helper") {
    const cached = cachedHelperPlace(item.shop.id);
    if (cached) {
      const snap = buildAccessSnapshot({
        shop: item.shop.id,
        row: { id: item.shop.id, name: item.shop.name, owner: item.shop.owner, role: item.shop.role },
        place: cached,
        nowMs: Date.now(),
      });
      return canEditApproval(snap, item).allowed;
    }
  }
  return true;
};

/** Ask again on the line of an ask that timed out, when its runtime can prepare it again (`askAgain`). */
export function AskAgain({ bot, item }: { bot: string; item: ApprovalItem }) {
  // the new ask's id once the runtime named it; "Asked again" is said only once its card is in this chat (CodeRabbit rule 7)
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const arrived = useStore().chats[bot]?.items.some((i) => i.kind === "approval" && asked !== null && i.request_id === asked) ?? false;
  const gen = useRef(0);
  useEffect(() => {
    const k = editKey(bot, item.id);
    activeEdits.set(k, (activeEdits.get(k) ?? 0) + 1);
    notifyEdit();
    return () => {
      const n = (activeEdits.get(k) ?? 1) - 1;
      if (n <= 0) activeEdits.delete(k);
      else activeEdits.set(k, n);
      notifyEdit();
    };
  }, [bot, item.id]);
  useEffect(() => {
    const g = gen;
    return () => {
      g.current += 1;
    };
  }, []);
  // The new card replaces this button with the "Asked again" line while the button may hold the focus: the line takes it, unless the
  // person has moved on (CodeRabbit on #846).
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (arrived) focusIfLost(note.current);
  }, [arrived]);
  const press = async () => {
    if (busy || asked) return;
    const mine = ++gen.current;
    setBusy(true);
    setErr(null);
    try {
      const out = await askAgainOutcome(getStore(), bot, item);
      if (gen.current !== mine) return;
      if (out.kind === "asked") setAsked(out.requestId);
      else setErr(out.words);
    } finally {
      if (gen.current === mine) setBusy(false);
    }
  };
  if (arrived) {
    return (
      <div ref={note} tabIndex={-1} className="card-note" role="status" data-testid="card-asked-again">
        {t("card.again.done")}
      </div>
    );
  }
  return (
    <div className="card-acts">
      {/* aria-disabled, not disabled, while it asks: a disabled button would drop the focus, and `press` ignores a press meanwhile */}
      <button type="button" className="card-btn soft" aria-disabled={busy || asked !== null} onClick={() => void press()} data-testid="card-ask-again">
        {busy || asked ? t("card.again.asking") : t("card.again")}
      </button>
      {err && (
        <span className="card-err" role="status" data-testid="card-ask-again-err">
          {err}
        </span>
      )}
    </div>
  );
}
