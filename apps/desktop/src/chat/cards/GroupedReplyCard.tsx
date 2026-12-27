// One approval card for up to three replies prepared together by one member for different customers (item 383d;
// docs/design/team-first/README.md "383d", docs/design/redesign/flows/approvals.md).
//
// Every reply remains its own approval-core record underneath and settles individually through `settleApprovalOutcome`.
// No batch endpoint exists and no second way round approval-core is added. While any open reply is clipped at six lines
// the primary button stays black ("Read it all"), expands every clipped reply in place, and holds Send for OPENED_HOLD_MS
// so nobody sends unread words. A reply that expired or changed after the card appeared is never sent with the others:
// the card reports each customer's exact outcome ("2 of 3 sent") and shows any still-open revised reply separately below.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Menu, type MenuItem } from "@manut/ui-kit";
import { dayTime } from "../../app/time";
import { t } from "../../i18n";
import { focusIfLost, focusLost } from "../../lib/focusLost";
import { maskCommand, maskSecrets, revealHidden } from "../../lib/secrets";
import { useShowingCache } from "../../runtime/link";
import { accessFor, barredWords } from "../../pages/helperAccess";
import { askOpen, getStore, shopName, useStore, type ApprovalItem } from "../../state/store";
import { Avatar, DrawnFace } from "../../ui";
import { memberLook } from "../../ui/face";
import { Icon } from "../../ui/icons";
import { useLanded } from "../parts/arrival";
import { COPIED_MS } from "../parts/Copy";
import { useAskDisplay } from "../../windows/useAskDisplay";
import { AskAgain, canChange, ChangeEditor } from "./AskChange";
import { clearAskNote } from "./askNote";
import Cards, {
  clipMiddle,
  CommandNotes,
  enabledComposer,
  focusLeft,
  focusNextOnPage,
  markFocusHandled,
  nextWaitingCard,
  OnItsWay,
  OpenChat,
  settledText,
  shownMeta,
  useHeadIds,
  type AskPlace,
} from "./Cards.slot";
import { MessageBox, useWholeMessage } from "./MessageBox";
import { plainAsk } from "./plain";
import { getOperationRecord, subscribeOperationLedger } from "./reconcileOp";
import { customerKey, MAX_REPLY_GROUP } from "./replyGroup";
import { ALLOW_LABEL, checkApprovalStatus, expiredLabel, settleApprovalOutcome } from "./respond";
import { canOpenReviewDialog, ReviewDialog } from "./ReviewDialog";
import { useStillSending } from "./stillSending";
import { messageOf, shownMessage } from "./teamAsk";

type RowOutcome =
  | { readonly kind: "sent"; readonly at?: number }
  | { readonly kind: "declined" }
  | { readonly kind: "expired"; readonly why?: string }
  | { readonly kind: "changed" }
  | { readonly kind: "elsewhere"; readonly why: string }
  | { readonly kind: "send_failed"; readonly reason: string }
  | { readonly kind: "unknown"; readonly words: string }
  | { readonly kind: "refused"; readonly words: string };

interface SummaryRow {
  readonly id: string;
  readonly requestId: string;
  readonly recipient: string;
  readonly outcome: RowOutcome;
}

interface BatchSummary {
  readonly choice: "once" | "deny";
  readonly rows: readonly SummaryRow[];
}

interface SeenStamp {
  readonly revision: number;
  readonly words: string;
  readonly recipient: string;
  readonly command: string;
  readonly shopId: string | null;
}

const stampOf = (item: ApprovalItem): SeenStamp => ({
  revision: item.revision ?? 1,
  words: messageOf(item) ?? "",
  recipient: item.recipient ?? "",
  command: item.command,
  shopId: item.shop?.id ?? null,
});

const stampChanged = (seen: SeenStamp, live: ApprovalItem): boolean =>
  live.approvalKind !== "reply" ||
  (live.revision ?? 1) !== seen.revision ||
  (messageOf(live) ?? "") !== seen.words ||
  (live.recipient ?? "") !== seen.recipient ||
  live.command !== seen.command ||
  (live.shop?.id ?? null) !== seen.shopId;

function CopyRowButton({ item }: { item: ApprovalItem }) {
  const [copyState, setCopyState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gen = useRef(0);
  useEffect(() => {
    const g = gen;
    return () => {
      g.current += 1;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  const rawUnsent = item.words ?? item.copyText;
  const unsentText = rawUnsent !== undefined ? maskSecrets(rawUnsent) : item.command ? maskCommand(item.command) : "";
  if (!unsentText) return null;
  const label = copyState === "done" ? t("copy.done") : copyState === "failed" ? t("copy.failed") : t("card.copyText");
  const show = (next: "done" | "failed", mine: number) => {
    if (gen.current !== mine) return;
    setCopyState(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (gen.current === mine) setCopyState("idle");
    }, COPIED_MS);
  };
  const copy = () => {
    const mine = ++gen.current;
    const wrote = navigator.clipboard?.writeText(unsentText);
    if (wrote === undefined) return show("failed", mine);
    void wrote.then(
      () => show("done", mine),
      () => show("failed", mine),
    );
  };
  return (
    <button type="button" className="card-btn soft" data-testid="card-copy-text" onClick={copy}>
      {label}
    </button>
  );
}

function CheckRowButton({ bot, item }: { bot: string; item: ApprovalItem }) {
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const gen = useRef(0);
  useEffect(() => {
    const g = gen;
    return () => {
      g.current += 1;
    };
  }, []);
  const check = async () => {
    if (checking) return;
    const mine = gen.current;
    setChecking(true);
    try {
      const res = await checkApprovalStatus(getStore(), bot, item);
      if (gen.current === mine) setNote(res.text);
    } finally {
      if (gen.current === mine) setChecking(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className="card-btn soft"
        disabled={checking}
        aria-busy={checking || undefined}
        onClick={() => void check()}
        data-testid="card-check-status"
      >
        {checking ? t("card.checkingStatus") : t("card.checkStatus")}
      </button>
      {note && (
        <span className="card-note" role="status" data-testid="card-op-ref">
          {note}
        </span>
      )}
    </>
  );
}

function outcomeText(outcome: RowOutcome): { icon: string; text: string; tone: "ok" | "err" | "muted" } {
  switch (outcome.kind) {
    case "sent": {
      const when = typeof outcome.at === "number" && Number.isFinite(outcome.at) && outcome.at > 0 ? dayTime(outcome.at) : "";
      return { icon: "✓", text: when ? `${t("card.sent")} · ${when}` : t("card.sent"), tone: "ok" };
    }
    case "declined":
      return { icon: "✕", text: t(ALLOW_LABEL.deny), tone: "muted" };
    case "expired":
      return { icon: "–", text: outcome.why || t("card.batch.skippedExpired"), tone: "muted" };
    case "changed":
      return { icon: "–", text: t("card.batch.skippedChanged"), tone: "muted" };
    case "elsewhere":
      return { icon: "–", text: t("card.batch.skippedElsewhere", { why: outcome.why }), tone: "muted" };
    case "send_failed":
      return { icon: "✕", text: shownMeta(outcome.reason), tone: "err" };
    case "unknown":
      return { icon: "–", text: outcome.words, tone: "muted" };
    case "refused":
      return { icon: "✕", text: outcome.words, tone: "err" };
  }
}

function closedOutcomeFor(bot: string, item: ApprovalItem, settledHere: boolean): RowOutcome {
  if (item.resolved) {
    if (item.sendFailed) return { kind: "send_failed", reason: item.sendFailed };
    if (item.delivery === "unknown") return { kind: "unknown", words: t("card.sendUnknown") };
    if (item.resolved === "deny") {
      if (!settledHere && (item.decidedVia === "phone" || item.decidedVia === "link" || item.decidedBy)) {
        return { kind: "elsewhere", why: settledText(bot, item) };
      }
      return { kind: "declined" };
    }
    if (!settledHere && (item.decidedVia === "phone" || item.decidedVia === "link" || item.decidedBy)) {
      return { kind: "elsewhere", why: settledText(bot, item) };
    }
    return { kind: "sent", at: item.resolvedAt };
  }
  if (item.expired === "timeout") return { kind: "expired" };
  if (item.expired === "resolved") return { kind: "elsewhere", why: expiredLabel(item) };
  return { kind: "expired", why: item.expired ? expiredLabel(item) : t("card.batch.skippedExpired") };
}

function groupFace(state: ReturnType<typeof useStore>, bot: string, first: ApprovalItem, place?: AskPlace) {
  if (place) return place.face;
  const memberId = first.memberId || (bot.startsWith("fold:") ? bot.split(":")[1] ?? "buddy" : bot);
  if (first.shop && first.shop.id !== state.shops.current) {
    return <DrawnFace look={memberLook(memberId)} state="ask" size={44} />;
  }
  return <Avatar bot={memberId} size={44} live />;
}

export function GroupedReplyCard({
  bot,
  items,
  place,
}: {
  bot: string;
  items: readonly ApprovalItem[];
  place?: AskPlace;
}) {
  const capped = useMemo(() => items.slice(0, MAX_REPLY_GROUP), [items]);
  const state = useStore();
  const rawChatItems = state.chats[bot]?.items;
  const chatItems = useMemo(() => rawChatItems ?? [], [rawChatItems]);
  const ids = useHeadIds();
  const onPage = place !== undefined;
  const barred = place?.barred;
  const kept = useShowingCache();
  const elsewhere = useAskDisplay(bot) === "elsewhere" || barred !== undefined;

  const lastBarred = useRef(barred);
  useLayoutEffect(() => {
    lastBarred.current = barred;
  }, [barred]);
  const barredNow = onPage
    ? (live: ApprovalItem) => lastBarred.current ?? barredWords(accessFor(getStore().getState().shops, live, Date.now()), live)
    : undefined;

  const [busy, setBusy] = useState<"once" | "deny" | null>(null);
  const stillSending = useStillSending(busy !== null);
  const [err, setErr] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const reviewOpener = useRef<HTMLElement | null>(null);
  const [batchSummary, setBatchSummary] = useState<BatchSummary | null>(null);
  const [liveMsg, setLiveMsg] = useState("");
  const pickGen = useRef(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  const inCardRef = useRef(false);
  const answeredHereRef = useRef(false);

  // Remember the initial version of each reply when it entered this grouped card so an external revision is never
  // silently approved under "Send both" / "Send 3 replies".
  const seenMapRef = useRef<Map<string, SeenStamp>>(new Map());
  const changedExternalRef = useRef<Set<string>>(new Set());
  const shownFollowupRef = useRef<Set<string>>(new Set());
  const editedHereRef = useRef<Set<string>>(new Set());

  for (const it of capped) {
    const existing = seenMapRef.current.get(it.id);
    if (!existing) {
      seenMapRef.current.set(it.id, stampOf(it));
    } else if (!it.resolved && !it.expired && stampChanged(existing, it)) {
      if (editingId === it.id || reviewingId === it.id) {
        seenMapRef.current.set(it.id, stampOf(it));
      } else {
        changedExternalRef.current.add(it.id);
        if (askOpen(chatItems, it)) shownFollowupRef.current.add(it.id);
      }
    }
  }

  useEffect(() => {
    setErr(null);
  }, [barred]);

  useEffect(() => {
    const g = pickGen;
    return () => {
      g.current += 1;
    };
  }, []);

  // Reconcile operation ledger subscriptions for up to 3 items (unconditional hooks).
  const ledgerKey = useSyncExternalStore(
    subscribeOperationLedger,
    () =>
      capped
        .map((it) => getOperationRecord(bot, it.request_id, it.shop?.id)?.stage ?? "")
        .join("|"),
    () => "",
  );
  const uncertainIds = new Set(
    capped
      .filter((it, idx) => !it.resolved && ledgerKey.split("|")[idx] === "unknown")
      .map((it) => it.id),
  );

  // Classify each item in this grouped card.
  const openItems = useMemo(
    () => capped.filter((it) => !it.resolved && !it.expired && !changedExternalRef.current.has(it.id) && askOpen(chatItems, it)),
    [capped, chatItems],
  );
  const openSet = useMemo(() => new Set(openItems.map((it) => it.id)), [openItems]);
  const editingStillOpen = editingId !== null && openSet.has(editingId);

  // Clear inline editor if its item settled or closed.
  useEffect(() => {
    if (editingId !== null && !editingStillOpen) {
      setEditingId(null);
    }
  }, [editingId, editingStillOpen]);

  // Fixed 3-slot useWholeMessage calls (React Rules of Hooks) so every open reply is independently measured for 6-line clipping.
  const canCut = !elsewhere && !batchSummary;
  const shown0 = capped[0] && openSet.has(capped[0].id) ? shownMessage(messageOf(capped[0]) ?? "") : null;
  const shown1 = capped[1] && openSet.has(capped[1].id) ? shownMessage(messageOf(capped[1]) ?? "") : null;
  const shown2 = capped[2] && openSet.has(capped[2].id) ? shownMessage(messageOf(capped[2]) ?? "") : null;
  const whole0 = useWholeMessage(shown0 ? shown0.text : null, canCut && shown0 !== null && capped[0].choices.includes("once"));
  const whole1 = useWholeMessage(shown1 ? shown1.text : null, canCut && shown1 !== null && capped[1].choices.includes("once"));
  const whole2 = useWholeMessage(shown2 ? shown2.text : null, canCut && shown2 !== null && capped[2].choices.includes("once"));
  const wholes = [whole0, whole1, whole2] as const;
  const shownMsgs = [shown0, shown1, shown2] as const;

  const anyHidden = capped.some((it, idx) => openSet.has(it.id) && wholes[idx].hidden);
  const anyJustOpened = capped.some((it, idx) => openSet.has(it.id) && wholes[idx].justOpened);
  const anyHiddenNow = () => capped.some((it, idx) => openSet.has(it.id) && wholes[idx].hiddenNow());

  const first = capped[0];
  const isOpenCard = batchSummary === null && (openItems.length > 0 || busy !== null);
  const wasOpenRef = useRef(isOpenCard);
  const landed = useLanded(!isOpenCard && batchSummary !== null);

  // Focus the grouped card when Needs you strip or ⌘J jumps to any open reply inside it.
  const focusReq = state.ui.focusAsk;
  useEffect(() => {
    if (!isOpenCard || onPage || !focusReq || focusReq.bot !== bot) return;
    if (!openItems.some((it) => it.id === focusReq.id)) return;
    const el = cardRef.current;
    if (!el || !markFocusHandled(focusReq.seq)) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  }, [focusReq, bot, isOpenCard, onPage, openItems]);

  // Focus handoff when the grouped card transitions from open to settled summary.
  useLayoutEffect(() => {
    const justClosed = wasOpenRef.current && !isOpenCard;
    wasOpenRef.current = isOpenCard;
    if (!justClosed) return;
    const own = answeredHereRef.current;
    const hadFocus = inCardRef.current || own;
    inCardRef.current = false;
    answeredHereRef.current = false;
    if (reviewingId || !hadFocus || !focusLost()) return;

    const hasActionableFollowup =
      capped.some((it) => changedExternalRef.current.has(it.id) && !it.resolved && !it.expired && askOpen(chatItems, it)) ||
      (batchSummary?.rows.some((r) => r.outcome.kind === "send_failed" || r.outcome.kind === "unknown") ?? false);
    if (hasActionableFollowup) {
      focusIfLost(summaryRef.current);
      return;
    }
    if (onPage) {
      focusNextOnPage(summaryRef.current, own);
      return;
    }
    const anchor = summaryRef.current ?? liveRef.current;
    const nextCard = nextWaitingCard(anchor);
    if (nextCard) {
      focusIfLost(nextCard);
      return;
    }
    const composer = enabledComposer(anchor);
    if (composer) {
      focusIfLost(composer);
      return;
    }
    focusIfLost(summaryRef.current);
  }, [isOpenCard, batchSummary, capped, chatItems, onPage, reviewingId]);

  if (!first) return null;

  const isLine = (openItems.length ? openItems : capped).every(
    (it) => (it.how ?? it.command).includes("LINE"),
  );
  const sendLabel =
    openItems.length >= 3
      ? t("card.batch.sendMany", { n: openItems.length })
      : openItems.length === 2
        ? t("card.batch.sendBoth")
        : t("card.sendIt");
  const title =
    openItems.length >= 2
      ? t(isLine ? "card.batch.titleLine" : "card.batch.title", { n: openItems.length })
      : openItems.length === 1
        ? revealHidden(plainAsk(openItems[0]).title) || t("card.approvalNeeded")
        : t(isLine ? "card.batch.titleLine" : "card.batch.title", { n: capped.length });

  const shop = first.shop ? shopName(state, first.shop) : "";
  const safeMember = first.member ? shownMeta(first.member) : "";
  const subtitle = place ? place.line : [safeMember ? t("card.fromMember", { member: safeMember }) : "", shop].filter(Boolean).join(" · ");

  // Standalone cards for any reply that changed externally (once the store holds the updated words) so the person can review its new words
  // and see its settled line after deciding it.
  const revisedFollowups = capped.filter((it) => shownFollowupRef.current.has(it.id));

  const settleBatch = async (choice: "once" | "deny") => {
    if (busy || elsewhere || editingId !== null) return;
    if (choice === "once") {
      if (anyHiddenNow()) {
        for (let i = 0; i < capped.length; i += 1) {
          if (openSet.has(capped[i].id) && wholes[i].hiddenNow()) wholes[i].open();
        }
        setLiveMsg(t("card.readDone", { act: sendLabel }));
        return;
      }
      if (anyJustOpened) return;
    }
    if (kept || openItems.length === 0) return;

    // Defense in depth: verify every open reply in this batch is still a reply for a distinct customer before sending.
    const seenCustomers = new Set<string>();
    for (const it of openItems) {
      const cKey = customerKey(it.recipient ?? "");
      if (it.approvalKind !== "reply" || !cKey || seenCustomers.has(cKey)) {
        setErr(t("card.notTaken"));
        return;
      }
      seenCustomers.add(cKey);
    }

    const expectedShop = getStore().getState().shops?.current;
    const snapshots = capped.map((it) => ({
      item: it,
      stamp: seenMapRef.current.get(it.id) ?? stampOf(it),
      wasOpen: openSet.has(it.id),
      wasChangedExternal: changedExternalRef.current.has(it.id),
    }));

    const mine = ++pickGen.current;
    answeredHereRef.current = true;
    setBusy(choice);
    setErr(null);

    const rows: SummaryRow[] = [];

    try {
      for (const snap of snapshots) {
        const safeRecipient = shownMeta(snap.item.recipient ?? "");
        if (snap.wasChangedExternal) {
          rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "changed" } });
          continue;
        }
        if (!snap.wasOpen) {
          rows.push({
            id: snap.item.id,
            requestId: snap.item.request_id,
            recipient: safeRecipient,
            outcome: closedOutcomeFor(bot, snap.item, editedHereRef.current.has(snap.item.id)),
          });
          continue;
        }

        clearAskNote(snap.item.request_id);
        const settled = await settleApprovalOutcome(getStore(), bot, snap.item, choice, undefined, {
          from: "card",
          shop: expectedShop,
          barred: barredNow,
          seen: (live) => (stampChanged(snap.stamp, live) ? "changed" : null),
        });
        if (pickGen.current !== mine) return;

        const live = getStore().getState().chats[bot]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === snap.item.id);
        if (settled.kind === "accepted") {
          if (choice === "deny") {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "declined" } });
          } else if (live?.sendFailed) {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "send_failed", reason: live.sendFailed } });
          } else if (live?.delivery === "unknown") {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "unknown", words: t("card.sendUnknown") } });
          } else {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "sent", at: live?.resolvedAt } });
          }
        } else if (settled.kind === "elsewhere") {
          if (settled.code === "changed" || (live && !live.resolved && !live.expired && stampChanged(snap.stamp, live))) {
            changedExternalRef.current.add(snap.item.id);
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "changed" } });
          } else if (settled.how === "decided") {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "elsewhere", why: settled.words } });
          } else if (live?.expired === "timeout" || settled.code === "expired") {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "expired" } });
          } else {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "expired", why: settled.words } });
          }
        } else if (settled.kind === "refused") {
          if (settled.why === "stale_view") {
            changedExternalRef.current.add(snap.item.id);
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "changed" } });
          } else {
            rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "refused", words: settled.words } });
          }
        } else {
          rows.push({ id: snap.item.id, requestId: snap.item.request_id, recipient: safeRecipient, outcome: { kind: "unknown", words: settled.words } });
        }
      }

      if (pickGen.current !== mine) return;
      const summary: BatchSummary = { choice, rows };
      setBatchSummary(summary);
      const sentCount = rows.filter((r) => r.outcome.kind === "sent").length;
      const headline =
        choice === "deny" && sentCount === 0
          ? t("card.batch.noneDeclined")
          : sentCount === rows.length
            ? t("card.batch.allSent", { n: rows.length })
            : t("card.batch.sentOf", { sent: sentCount, total: rows.length });
      setLiveMsg(headline);
    } finally {
      if (pickGen.current === mine) setBusy(null);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('[role="menu"]')) {
      if (e.key === "Home" || e.key === "End" || ((e.metaKey || e.ctrlKey) && (e.key === "ArrowUp" || e.key === "ArrowDown"))) e.stopPropagation();
      return;
    }
    if (elsewhere || editingId !== null || reviewingId !== null || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key !== "1" && e.key !== "2") return;
    e.preventDefault();
    if (e.repeat) return;
    void settleBatch(e.key === "2" ? "once" : "deny");
  };

  const reviewItem = reviewingId ? capped.find((it) => it.id === reviewingId) ?? null : null;
  const reviewDialog = reviewItem ? (
    <ReviewDialog
      bot={bot}
      item={reviewItem}
      access={place?.access}
      barredNow={barredNow}
      returnFocusTo={reviewOpener.current}
      onClose={() => {
        setReviewingId(null);
        if (!reviewOpener.current?.isConnected) {
          (summaryRef.current ?? cardRef.current)?.focus();
        }
      }}
    />
  ) : null;

  const liveRegion = (
    <span ref={liveRef} className="card-vh" role="status" aria-live="polite" aria-atomic="true" data-testid="card-live">
      {liveMsg}
    </span>
  );

  // Settled or externally-ended summary view.
  if (!isOpenCard) {
    const summaryRows: readonly SummaryRow[] =
      batchSummary?.rows ??
      capped.map((it) => ({
        id: it.id,
        requestId: it.request_id,
        recipient: shownMeta(it.recipient ?? ""),
        outcome: changedExternalRef.current.has(it.id)
          ? { kind: "changed" }
          : closedOutcomeFor(bot, it, editedHereRef.current.has(it.id)),
      }));
    const sentCount = summaryRows.filter((r) => r.outcome.kind === "sent").length;
    const allDeclined = summaryRows.every((r) => r.outcome.kind === "declined");
    const headline =
      (batchSummary?.choice === "deny" && sentCount === 0) || allDeclined
        ? t("card.batch.noneDeclined")
        : sentCount === summaryRows.length
          ? t("card.batch.allSent", { n: summaryRows.length })
          : t("card.batch.sentOf", { sent: sentCount, total: summaryRows.length });

    return (
      <>
        <div
          ref={summaryRef}
          tabIndex={-1}
          className={`card team card-batch-summary${landed ? " landed" : ""}`}
          data-testid="card-batch-summary"
          role="group"
          aria-label={headline}
        >
          <div className="card-title">{headline}</div>
          <ul className="card-batch-summary-rows">
            {summaryRows.map((row) => {
              const live = capped.find((it) => it.id === row.id);
              const out = outcomeText(row.outcome);
              return (
                <li key={row.id} className={`card-batch-summary-row ${out.tone}`} data-testid="card-batch-summary-row">
                  <span className="card-batch-ic" aria-hidden="true">
                    {out.icon}
                  </span>
                  <span className="card-batch-summary-who" title={row.recipient}>
                    {clipMiddle(row.recipient)}
                  </span>
                  <span className="card-batch-status">{out.text}</span>
                  {row.outcome.kind === "send_failed" && live && <CopyRowButton item={live} />}
                  {row.outcome.kind === "unknown" && live && <CheckRowButton bot={bot} item={live} />}
                  {row.outcome.kind === "expired" && live?.expired === "timeout" && live.askAgain && !elsewhere && (
                    <AskAgain bot={bot} item={live} />
                  )}
                </li>
              );
            })}
          </ul>
          {place && (
            <div className="card-acts">
              <OpenChat place={place} askId={ids.ask} />
            </div>
          )}
        </div>
        {revisedFollowups.map((it) => (
          <div key={`revised-${it.id}`} className="card-batch-followup" data-testid="card-batch-revised-followup">
            <Cards bot={bot} item={it} place={place} />
          </div>
        ))}
        {reviewDialog}
        {liveRegion}
      </>
    );
  }

  const allUncertain = openItems.length > 0 && openItems.every((it) => uncertainIds.has(it.id));
  const sendingNo = busy === "deny";
  const sendingYes = busy === "once";
  const held = kept ? t("rt.connectToAnswer") : allUncertain ? t("card.stage.unconfirmed") : undefined;
  const more: MenuItem[] = [];
  if (!elsewhere) {
    for (const it of openItems) {
      if (!canOpenReviewDialog(it)) continue;
      const who = clipMiddle(shownMeta(it.recipient ?? ""), 24);
      more.push({
        label: who ? `${t("card.review")} · ${who}` : t("card.review"),
        testId: "card-review",
        disabled: !!busy || editingId !== null,
        why: held,
        onSelect: () => {
          reviewOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setReviewingId(it.id);
        },
      });
    }
  }

  return (
    <>
      <div
        ref={cardRef}
        tabIndex={-1}
        className="card team card-batch"
        data-testid="card-grouped-reply"
        data-need-stop={onPage ? "" : undefined}
        role="group"
        aria-label={title}
        aria-describedby={subtitle ? ids.since : undefined}
        aria-keyshortcuts={kept || elsewhere ? undefined : "1 2"}
        onKeyDown={onKey}
        onFocus={() => {
          inCardRef.current = true;
        }}
        onBlur={(e) => {
          if (focusLeft(e, onPage)) inCardRef.current = false;
        }}
      >
        <div className="card-head">
          {groupFace(state, bot, first, place)}
          <div className="card-head-words">
            <div className="card-title" id={ids.ask}>
              {title}
            </div>
            {subtitle && (
              <div className="card-since" id={ids.since} data-testid="card-since">
                {subtitle}
              </div>
            )}
          </div>
        </div>

        <div className="card-batch-list">
          {capped.map((it, idx) => {
            const safeRecipient = shownMeta(it.recipient ?? "");
            const isOpen = openSet.has(it.id);
            const isChanged = changedExternalRef.current.has(it.id);
            const isEditing = editingId === it.id;
            const msg = shownMsgs[idx];
            const how = shownMeta(it.how ?? "");
            const isUncertain = uncertainIds.has(it.id);

            if (!isOpen) {
              const closed = isChanged
                ? { kind: "changed" as const }
                : closedOutcomeFor(bot, it, editedHereRef.current.has(it.id));
              const out = outcomeText(closed);
              return (
                <div key={it.id} className="card-batch-item" data-testid="card-batch-item">
                  <div className={`card-batch-item-closed ${out.tone}`}>
                    <span className="card-batch-ic" aria-hidden="true">
                      {out.icon}
                    </span>
                    <span className="card-batch-recipient" title={safeRecipient} data-testid="card-batch-recipient">
                      {t("card.toRecipient", { recipient: clipMiddle(safeRecipient) })}
                    </span>
                    <span>{out.text}</span>
                    {closed.kind === "send_failed" && <CopyRowButton item={it} />}
                    {closed.kind === "unknown" && <CheckRowButton bot={bot} item={it} />}
                  </div>
                </div>
              );
            }

            return (
              <div key={it.id} className="card-batch-item" data-testid="card-batch-item" {...(idx > 0 ? { "data-row": it.id } : {})}>
                <div className="card-batch-item-head">
                  <span className="card-batch-recipient" title={safeRecipient} data-testid="card-batch-recipient">
                    {t("card.toRecipient", { recipient: clipMiddle(safeRecipient) })}
                  </span>
                  {canChange(it, place?.access) && !elsewhere && !kept && !isUncertain && !isEditing && (
                    <button
                      type="button"
                      className="card-btn soft card-batch-change"
                      disabled={!!busy || editingId !== null}
                      aria-label={`${t("card.change")} · ${clipMiddle(safeRecipient, 24)}`}
                      onClick={() => {
                        editedHereRef.current.add(it.id);
                        setDraft(it.words ?? "");
                        setEditingId(it.id);
                      }}
                      data-testid="card-batch-change"
                    >
                      {t("card.change")}
                    </button>
                  )}
                </div>
                {isEditing ? (
                  <ChangeEditor
                    bot={bot}
                    item={it}
                    draft={draft}
                    setDraft={setDraft}
                    access={place?.access}
                    barredNow={barredNow}
                    onClose={() => {
                      editedHereRef.current.delete(it.id);
                      setEditingId(null);
                    }}
                  />
                ) : (
                  msg && (
                    <>
                      <MessageBox text={msg.text} how={how || undefined} whole={wholes[idx]} />
                      <CommandNotes unmasked={msg.key} hidden={msg.hidden} message />
                    </>
                  )
                )}
                {isUncertain && barred === undefined && (
                  <div className="card-acts">
                    <CheckRowButton bot={bot} item={it} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="card-acts team">
          {!elsewhere && (
            <>
              <button
                type="button"
                className={`card-btn soft ${!anyHidden ? "yes" : "once"}`}
                data-choice="once"
                data-testid="card-batch-send"
                disabled={!sendingYes && (sendingNo || editingId !== null || (!anyHidden && (kept || allUncertain)))}
                aria-busy={sendingYes || undefined}
                aria-disabled={sendingYes || (anyJustOpened && !anyHidden) || undefined}
                aria-expanded={anyHidden ? false : undefined}
                onClick={() => void settleBatch("once")}
              >
                {sendingYes ? <OnItsWay /> : anyHidden ? t("card.readAll") : sendLabel}
              </button>
              <button
                type="button"
                className="card-btn soft quiet deny"
                data-choice="deny"
                data-testid="card-batch-deny"
                disabled={!sendingNo && (sendingYes || editingId !== null || kept || allUncertain)}
                aria-busy={sendingNo || undefined}
                aria-disabled={sendingNo || undefined}
                onClick={() => void settleBatch("deny")}
              >
                {sendingNo ? <OnItsWay /> : t("card.deny")}
              </button>
            </>
          )}
          <OpenChat place={place} askId={ids.ask} />
          {more.length > 0 && (
            <Menu label={t("card.more")} items={more} side="top" align="right" testId="card-more">
              <Icon name="dots" />
            </Menu>
          )}
          {stillSending && (
            <span className="card-note" role="status" data-testid="card-still-sending">
              {t("card.stillSending")}
            </span>
          )}
          {barred !== undefined ? (
            <span className="card-note" data-testid="needs-restricted">
              {barred}
            </span>
          ) : elsewhere ? (
            <span className="card-note" data-testid="card-elsewhere">
              {t("card.heldElsewhere")}
            </span>
          ) : kept ? (
            <span className="card-note" data-testid="card-offline">
              {t("rt.connectToAnswer")}
            </span>
          ) : null}
          {err && <span className="card-err">{t("card.notSent", { error: err })}</span>}
        </div>
      </div>
      {revisedFollowups.map((it) => (
        <div key={`revised-${it.id}`} className="card-batch-followup" data-testid="card-batch-revised-followup">
          <Cards bot={bot} item={it} place={place} />
        </div>
      ))}
      {reviewDialog}
      {liveRegion}
    </>
  );
}
