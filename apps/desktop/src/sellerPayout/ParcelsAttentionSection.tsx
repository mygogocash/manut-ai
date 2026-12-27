// Parcels that need attention in Library beside Money Received (item 406).
//
// - Reads marketplace order files through the local reader (`seller_files.rs`), sharing the local mode-0600
//   store (`seller_payout_store.rs`) with Money Received so files never leave this computer and
//   never touch page storage or any AI model.
// - Four independent lists (an order can sit in more than one list):
//   1. To send within 24 hours
//   2. Sent, not delivered after N days (default 5, user-editable)
//   3. Delivered, not in income file after N days (default 14, user-editable)
//   4. Returns on their way back
// - Every list shows how old the file is; after 24 hours it asks for a fresh file and stops calling
//   anything late.
// - Drafts a plain factual message to the carrier to copy.
// - When a carrier did not come, notes the time and a photo, types the appeal deadline from the
//   seller centre, and saves directly into the dispute evidence pack's folder and Thai statement
//   (item 391, merged from `feat/dispute-evidence`).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import { runtimeKind, startedRuntime } from "../runtime";
import { useStore } from "../state/store";
import { getSellerFilesHost, type RefusalDetail, type SellerReadOk } from "../sellerFiles/host";
import {
  buildCarrierMessage,
  buildParcelsAttention,
  DEFAULT_DELIVERED_UNPAID_DAYS,
  DEFAULT_SENT_NOT_DELIVERED_DAYS,
  HOUR_MS,
  type Marketplace,
  type ParcelColumn,
  type ParcelListId,
  type ParcelListResult,
  type ParcelOrderRecord,
  type ProductCost,
} from "../../../../packages/seller-payout/src/index";
import { defaultStepForMarketplace, normalizeBangkokInput } from "../disputes/deadlines";
import { getDisputesHost, syncDisputeRoles } from "../disputes/host";
import { emitDisputeDataChanged, triggerDisputeReminderCheck } from "../disputes/reminders";
import { buildThaiStatement } from "../disputes/statement";
import type { DisputeCase, Marketplace as DisputeMarketplace } from "../disputes/types";
import {
  emitSellerPayoutDataChanged,
  getSellerPayoutHost,
  onSellerPayoutDataChanged,
  onSellerPayoutSignOut,
  resolveSellerScope,
  syncSellerRoles,
  type StoredIncomeFile,
  type StoredOrderFile,
} from "./host";
import "./moneyReceived.css";

function formatFileAge(ms: number): string {
  const clamped = Math.max(0, ms);
  const mins = Math.floor(clamped / 60_000);
  if (mins < 1) return t("parcels.ageJustNow");
  if (mins < 60) return t("parcels.ageMins", { m: mins });
  const totalHours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (totalHours < 24) {
    return remMins > 0
      ? t("parcels.ageHoursMins", { h: totalHours, m: remMins })
      : t("parcels.ageHours", { h: totalHours });
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return t("parcels.ageDays", { d: days, h: remHours });
}

function columnLabel(col: ParcelColumn): string {
  return t(`parcels.col.${col}` as Key);
}

function listTitle(id: ParcelListId, sentDays: number, unpaidDays: number): string {
  if (id === "sent_not_delivered") return t("parcels.list.sent_not_delivered", { days: sentDays });
  if (id === "delivered_not_in_income") return t("parcels.list.delivered_not_in_income", { days: unpaidDays });
  return t(`parcels.list.${id}` as Key);
}

function toDisputeMarketplace(m: Marketplace): DisputeMarketplace {
  return m === "tiktok" ? "tiktok_shop" : m;
}

function parsePositiveDays(raw: string, fallback: number): number {
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(365, Math.floor(n));
}

function refusalSummary(reason: RefusalDetail): string {
  const file = reason.fileName ?? "";
  switch (reason.code) {
    case "wrong_file_kind":
      return t("payout.refused.wrongFileKind", {
        file,
        detectedMarketplace: reason.detectedMarketplace ? t(`payout.mkt.${reason.detectedMarketplace}` as Key) : "",
        detectedKind: reason.detectedKind ? t(`payout.kind.${reason.detectedKind}` as Key) : "",
        expectedKind: reason.expectedKind ? t(`payout.kind.${reason.expectedKind}` as Key) : "",
      });
    case "missing_required_headers":
      return t("payout.refused.missingHeaders", {
        file,
        headers: (reason.missingHeaders ?? []).join(", "),
      });
    default:
      return t("payout.refused.generic", { file, code: reason.code });
  }
}

let nextParcelFileSeq = 0;

export interface ParcelsAttentionSectionProps {
  /** Optional deterministic clock for tests. */
  nowMs?: number;
}

export function ParcelsAttentionSection({ nowMs }: ParcelsAttentionSectionProps = {}) {
  const { shops, ui } = useStore();
  const connected = runtimeKind(startedRuntime()) === "http";
  const scope = resolveSellerScope(shops, connected);
  const rolesKey = (Array.isArray(shops?.list) ? shops.list : [])
    .map((s) => `${s.id}:${s.role}`)
    .join("|");
  const shopsRef = useRef(shops);
  shopsRef.current = shops;

  const [incomeFiles, setIncomeFiles] = useState<readonly StoredIncomeFile[]>([]);
  const [orderFiles, setOrderFiles] = useState<readonly StoredOrderFile[]>([]);
  const [costs, setCosts] = useState<Readonly<Record<string, ProductCost>>>({});
  const [reloadTick, setReloadTick] = useState(0);

  const [sentDaysInput, setSentDaysInput] = useState(String(DEFAULT_SENT_NOT_DELIVERED_DAYS));
  const [unpaidDaysInput, setUnpaidDaysInput] = useState(String(DEFAULT_DELIVERED_UNPAID_DAYS));

  const [phase, setPhase] = useState<"loading" | "ready" | "reading" | "saving" | "error">("loading");
  const [refusal, setRefusal] = useState<RefusalDetail | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Carrier message modal/panel state
  const [msgTarget, setMsgTarget] = useState<{
    readonly parcel: ParcelOrderRecord;
    readonly kind: "follow_up" | "pickup_no_show";
  } | null>(null);
  const [msgNotice, setMsgNotice] = useState<string | null>(null);

  // Carrier pickup no-show appeal panel (integrated with dispute evidence pack, item 391)
  const [appealTarget, setAppealTarget] = useState<ParcelOrderRecord | null>(null);
  const [pickupTimeInput, setPickupTimeInput] = useState("");
  const [deadlineInput, setDeadlineInput] = useState("");
  const [appealCase, setAppealCase] = useState<DisputeCase | null>(null);
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealError, setAppealError] = useState<string | null>(null);
  const [appealNotice, setAppealNotice] = useState<string | null>(null);

  const genRef = useRef(0);
  const workspaceRef = useRef(scope.workspace);
  const panelOpenerRef = useRef<HTMLElement | null>(null);
  const msgCloseRef = useRef<HTMLButtonElement | null>(null);
  const appealCloseRef = useRef<HTMLButtonElement | null>(null);

  const resetLocal = useCallback(() => {
    setIncomeFiles([]);
    setOrderFiles([]);
    setCosts({});
    setRefusal(null);
    setErrorMsg(null);
    setStatusMsg(null);
    setMsgTarget(null);
    setMsgNotice(null);
    setAppealTarget(null);
    setAppealCase(null);
    setPickupTimeInput("");
    setDeadlineInput("");
    setAppealError(null);
    setAppealNotice(null);
  }, []);

  useEffect(() => onSellerPayoutDataChanged((src) => {
    if (src !== "parcels") setReloadTick((n) => n + 1);
  }), []);

  useEffect(() => {
    return onSellerPayoutSignOut(() => {
      genRef.current += 1;
      resetLocal();
      setPhase("ready");
    });
  }, [resetLocal]);

  useEffect(() => {
    workspaceRef.current = scope.workspace;
    genRef.current += 1;
    const myGen = genRef.current;
    const myWs = scope.workspace;
    if (reloadTick === 0) resetLocal();

    if (scope.pending) {
      setPhase("loading");
      return;
    }
    const payoutHost = getSellerPayoutHost();
    if (!scope.owner) {
      setPhase("ready");
      void syncSellerRoles(payoutHost, shopsRef.current, connected).catch(() => undefined);
      return;
    }

    setPhase("loading");
    void (async () => {
      try {
        await syncSellerRoles(payoutHost, shopsRef.current, connected);
        if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
        const loaded = await payoutHost.load(myWs, "owner");
        if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
        if (loaded.status === "loaded") {
          setIncomeFiles(loaded.state.incomeFiles);
          setOrderFiles(loaded.state.orderFiles);
          setCosts(loaded.state.costs);
        } else {
          setIncomeFiles([]);
          setOrderFiles([]);
          setCosts({});
        }
        setPhase("ready");
      } catch {
        if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
        setErrorMsg(t("parcels.loadFailed"));
        setPhase("error");
      }
    })();
  }, [scope.workspace, scope.owner, scope.pending, rolesKey, connected, resetLocal, reloadTick]);

  // Escape closes message or appeal panel and restores focus.
  useEffect(() => {
    if (!msgTarget && !appealTarget) return;
    if (msgTarget) msgCloseRef.current?.focus();
    else if (appealTarget) appealCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setMsgTarget(null);
      setMsgNotice(null);
      setAppealTarget(null);
      setAppealError(null);
      setAppealNotice(null);
      panelOpenerRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [msgTarget, appealTarget]);

  const effectiveNowMs = nowMs ?? Date.now();
  const sentNotDeliveredDays = parsePositiveDays(sentDaysInput, DEFAULT_SENT_NOT_DELIVERED_DAYS);
  const deliveredUnpaidDays = parsePositiveDays(unpaidDaysInput, DEFAULT_DELIVERED_UNPAID_DAYS);

  const attention = useMemo(() => {
    return buildParcelsAttention({
      orderFiles: orderFiles.map((f) => ({
        fileId: f.fileId,
        fileName: f.fileName,
        importedAt: f.importedAt,
        ...(f.exportedAt !== undefined ? { exportedAt: f.exportedAt } : {}),
        marketplace: f.marketplace,
        lines: f.lines,
      })),
      incomeFiles: incomeFiles.map((f) => ({
        fileId: f.fileId,
        fileName: f.fileName,
        importedAt: f.importedAt,
        ...(f.statementAt !== undefined ? { statementAt: f.statementAt } : {}),
        orders: f.orders,
      })),
      nowMs: effectiveNowMs,
      sentNotDeliveredDays,
      deliveredUnpaidDays,
    });
  }, [orderFiles, incomeFiles, effectiveNowMs, sentNotDeliveredDays, deliveredUnpaidDays]);

  const uncheckedMaps = useMemo(() => {
    const names = new Set<string>();
    for (const f of orderFiles) if (!f.checked) names.add(f.mapId);
    return [...names];
  }, [orderFiles]);

  const handleReadOrderFile = useCallback(async () => {
    if (!scope.owner || scope.pending) return;
    genRef.current += 1;
    const myGen = genRef.current;
    const myWs = scope.workspace;
    const prevOrders = orderFiles;

    setPhase("reading");
    setRefusal(null);
    setErrorMsg(null);
    setStatusMsg(t("parcels.reading"));

    try {
      const payoutHost = getSellerPayoutHost();
      await syncSellerRoles(payoutHost, shops, connected);
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;

      const outcome = await getSellerFilesHost().readFile({
        workspace: myWs,
        role: "owner",
        expectedKind: "orders",
      });
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;

      if (outcome.status === "cancelled") {
        setStatusMsg(null);
        setPhase("ready");
        return;
      }
      if (outcome.status === "refused") {
        setRefusal(outcome.reason);
        setStatusMsg(null);
        setPhase("ready");
        return;
      }

      const ok: SellerReadOk = outcome;
      nextParcelFileSeq += 1;
      const importedAt = nowMs ?? Date.now();
      const entry: StoredOrderFile = {
        fileId: `orders-${importedAt}-${nextParcelFileSeq}`,
        fileName: ok.fileName,
        importedAt,
        ...(ok.fileModifiedAtMs !== null ? { exportedAt: ok.fileModifiedAtMs } : {}),
        mapId: ok.mapId,
        marketplace: ok.marketplace,
        checked: ok.checked,
        source: ok.source,
        unmappedHeaders: [...ok.unmappedHeaders],
        lines: [...ok.orderLines],
      };

      setPhase("saving");
      const saved = await payoutHost.save({
        workspace: myWs,
        role: "owner",
        incomeFiles,
        orderFiles: [...prevOrders, entry],
        costs,
      });
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
      setOrderFiles(saved.orderFiles);
      setIncomeFiles(saved.incomeFiles);
      setCosts(saved.costs);
      setStatusMsg(null);
      setPhase("ready");
      emitSellerPayoutDataChanged("parcels");
    } catch {
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
      setErrorMsg(t("parcels.saveFailed"));
      setStatusMsg(null);
      setPhase("ready");
    }
  }, [scope.owner, scope.pending, scope.workspace, orderFiles, incomeFiles, costs, shops, connected, nowMs]);

  const openMessagePanel = useCallback(
    (parcel: ParcelOrderRecord, kind: "follow_up" | "pickup_no_show", opener: HTMLElement | null) => {
      panelOpenerRef.current = opener;
      setAppealTarget(null);
      setMsgNotice(null);
      setMsgTarget({ parcel, kind });
    },
    [],
  );

  const openAppealPanel = useCallback(
    async (parcel: ParcelOrderRecord, opener: HTMLElement | null) => {
      panelOpenerRef.current = opener;
      setMsgTarget(null);
      setAppealTarget(parcel);
      setAppealError(null);
      setAppealNotice(null);
      setAppealCase(null);
      setPickupTimeInput("");
      setDeadlineInput("");

      if (!scope.owner) return;
      const myWs = scope.workspace;
      try {
        const dHost = getDisputesHost();
        await syncDisputeRoles(dHost, shops, connected);
        const listed = await dHost.list(myWs, "owner");
        if (workspaceRef.current !== myWs) return;
        const existing = listed.cases.find(
          (c) => c.reason === "carrier_no_pickup" && c.orderNumber === parcel.orderId,
        );
        if (existing) {
          setAppealCase(existing);
          setDeadlineInput(existing.manualDeadline ?? "");
        }
      } catch {
        // Keep panel open so owner can still create a new appeal case.
      }
    },
    [scope.owner, scope.workspace, shops, connected],
  );

  const handleSaveAppeal = useCallback(async () => {
    if (!appealTarget || !scope.owner) return;
    const trimmedTime = pickupTimeInput.trim();
    if (!trimmedTime && !appealCase) {
      setAppealError(t("parcels.appeal.errTimeRequired"));
      return;
    }
    const normalizedDeadline = normalizeBangkokInput(deadlineInput);
    if (!normalizedDeadline) {
      setAppealError(t("parcels.appeal.errDeadlineRequired"));
      return;
    }

    const myWs = scope.workspace;
    setAppealBusy(true);
    setAppealError(null);
    setAppealNotice(null);
    try {
      const dHost = getDisputesHost();
      await syncDisputeRoles(dHost, shops, connected);
      const mkt = toDisputeMarketplace(appealTarget.marketplace);
      const noteParts: string[] = [];
      if (trimmedTime) noteParts.push(`Pickup missed: ${trimmedTime}`);
      if (appealTarget.carrier) noteParts.push(`Carrier: ${appealTarget.carrier}`);
      if (appealTarget.trackingNumber) noteParts.push(`Tracking: ${appealTarget.trackingNumber}`);

      const saved = await dHost.save(myWs, "owner", {
        ...(appealCase ? { id: appealCase.id } : {}),
        marketplace: mkt,
        step: appealCase?.step ?? defaultStepForMarketplace(mkt),
        orderNumber: appealTarget.orderId,
        reason: "carrier_no_pickup",
        requestAt: appealCase?.requestAt ?? null,
        noticeAt: appealCase?.noticeAt ?? null,
        refundAt: appealCase?.refundAt ?? null,
        returnSentAt: appealCase?.returnSentAt ?? null,
        returnArrivedAt: appealCase?.returnArrivedAt ?? null,
        staffAskedAt: appealCase?.staffAskedAt ?? null,
        manualDeadline: normalizedDeadline,
        outcome: appealCase?.outcome ?? "open",
        amountSatang: appealCase?.amountSatang ?? null,
        notes: noteParts.join(" | ").slice(0, 1000) || appealCase?.notes || "",
        tickedFacts: ["parcels_ready_at_pickup_time", "carrier_did_not_arrive_pickup"],
      });
      if (workspaceRef.current !== myWs) return;
      setAppealCase(saved);
      setAppealNotice(t("parcels.appeal.saved"));
      emitDisputeDataChanged();
      triggerDisputeReminderCheck();
    } catch (e) {
      const code = e instanceof Error ? e.message : "failed";
      setAppealError(t("parcels.appeal.errFailed", { code }));
    } finally {
      setAppealBusy(false);
    }
  }, [appealTarget, appealCase, pickupTimeInput, deadlineInput, scope.owner, scope.workspace, shops, connected]);

  const handleAddAppealPhoto = useCallback(async () => {
    if (!appealCase || !scope.owner) return;
    const myWs = scope.workspace;
    setAppealBusy(true);
    setAppealError(null);
    setAppealNotice(null);
    try {
      const dHost = getDisputesHost();
      await syncDisputeRoles(dHost, shops, connected);
      const res = await dHost.pickEvidence(myWs, "owner", appealCase.id, "pickup_wait_photo");
      if (workspaceRef.current !== myWs) return;
      if (res.status === "added") {
        setAppealCase(res.case);
        setAppealNotice(t("parcels.appeal.photoAdded"));
        emitDisputeDataChanged();
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : "failed";
      setAppealError(t("parcels.appeal.errFailed", { code }));
    } finally {
      setAppealBusy(false);
    }
  }, [appealCase, scope.owner, scope.workspace, shops, connected]);

  const handleOpenAppealFolder = useCallback(async () => {
    if (!appealCase || !scope.owner) return;
    setAppealError(null);
    try {
      const dHost = getDisputesHost();
      await syncDisputeRoles(dHost, shops, connected);
      await dHost.openCaseFolder(scope.workspace, "owner", appealCase.id);
      setAppealNotice(t("parcels.appeal.folderOpened"));
    } catch (e) {
      const code = e instanceof Error ? e.message : "failed";
      setAppealError(t("parcels.appeal.errFailed", { code }));
    }
  }, [appealCase, scope.owner, scope.workspace, shops, connected]);

  const draftedMessage = useMemo(() => {
    if (!msgTarget) return "";
    const lang = ui?.lang === "th" ? "th" : "en";
    return buildCarrierMessage(msgTarget.parcel, {
      lang,
      kind: msgTarget.kind,
      nowMs: effectiveNowMs,
    });
  }, [msgTarget, effectiveNowMs, ui?.lang]);

  const appealStatement = useMemo(() => {
    if (!appealCase) return null;
    return buildThaiStatement(appealCase);
  }, [appealCase]);

  const copyPlainText = useCallback(
    async (text: string, onOk: () => void, onFail: () => void) => {
      try {
        await navigator.clipboard.writeText(text);
        onOk();
      } catch {
        onFail();
      }
    },
    [],
  );

  const busy = phase === "loading" || phase === "reading" || phase === "saving";
  const fileAgeLabel = attention.fileAgeMs !== null ? formatFileAge(attention.fileAgeMs) : null;

  const orderedLists: readonly ParcelListResult[] = [
    attention.lists.toSend24h,
    attention.lists.sentNotDelivered,
    attention.lists.deliveredNotInIncome,
    attention.lists.returnsInTransit,
  ];

  return (
    <section
      className="mp-section"
      aria-labelledby="mp-parcels-heading"
      data-testid="parcels-attention-section"
      data-stale={attention.isStale ? "1" : "0"}
      data-owner={scope.owner ? "1" : "0"}
    >
      <div className="mp-head">
        <div className="mp-title-group">
          <h2 id="mp-parcels-heading" className="mp-title">
            {t("parcels.title")}
          </h2>
          <p className="mp-sub">{t("parcels.subtitle")}</p>
        </div>
      </div>

      {scope.pending && (
        <p className="mp-status-line" role="status" data-testid="parcels-loading">
          {t("parcels.loading")}
        </p>
      )}

      {!scope.pending && !scope.owner && (
        <div className="mp-banner mp-banner-warn" role="alert" data-testid="parcels-owner-only">
          <p className="mp-banner-title">{t("parcels.ownerOnlyTitle")}</p>
          <p>{t("parcels.ownerOnlyBody")}</p>
        </div>
      )}

      {!scope.pending && scope.owner && (
        <>
          <div className="mp-actions">
            <button
              type="button"
              className="btn dark"
              disabled={busy}
              onClick={() => void handleReadOrderFile()}
              data-testid="parcels-read-orders"
            >
              {t("parcels.readOrders")}
            </button>
          </div>

          <p className="mp-status-line" role="status" aria-live="polite" data-testid="parcels-status">
            {phase === "reading"
              ? t("parcels.reading")
              : phase === "saving"
                ? t("parcels.saving")
                : phase === "loading"
                  ? t("parcels.loading")
                  : (statusMsg ?? "")}
          </p>

          {errorMsg && (
            <div className="mp-banner mp-banner-err" role="alert" data-testid="parcels-error">
              <p>{errorMsg}</p>
            </div>
          )}

          {refusal && (
            <div className="mp-banner mp-banner-err" role="alert" data-testid="parcels-refusal">
              <p className="mp-banner-title">{t("payout.refused.title")}</p>
              <p>{refusalSummary(refusal)}</p>
            </div>
          )}

          {!busy && !attention.hasOrderFiles && !refusal && (
            <div className="mp-empty-box" data-testid="parcels-empty">
              <p className="mp-banner-title">{t("parcels.emptyTitle")}</p>
              <p className="mp-note">{t("parcels.emptyBody")}</p>
            </div>
          )}

          {attention.hasOrderFiles && (
            <>
              {uncheckedMaps.length > 0 && (
                <div className="mp-banner mp-banner-warn" role="note" data-testid="parcels-unchecked">
                  <p className="mp-banner-title">{t("parcels.uncheckedTitle")}</p>
                  <p>{t("parcels.uncheckedBody", { maps: uncheckedMaps.join(", ") })}</p>
                </div>
              )}

              {attention.isStale && fileAgeLabel && (
                <div className="mp-banner mp-banner-warn" role="alert" data-testid="parcels-stale-banner">
                  <p className="mp-banner-title">{t("parcels.staleBannerTitle")}</p>
                  <p>{t("parcels.staleBannerBody", { age: fileAgeLabel })}</p>
                </div>
              )}

              {attention.missingColumns.length > 0 && (
                <div className="mp-banner mp-banner-info" role="note" data-testid="parcels-missing-cols">
                  <p>
                    {t("parcels.missingColsBanner", {
                      cols: attention.missingColumns.map(columnLabel).join(", "),
                    })}
                  </p>
                </div>
              )}

              <div className="mp-thresholds">
                <label className="mp-field">
                  <span>{t("parcels.threshold.sentDays")}</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={sentDaysInput}
                    onChange={(e) => setSentDaysInput(e.target.value)}
                    data-testid="parcels-input-sent-days"
                  />
                </label>
                <label className="mp-field">
                  <span>{t("parcels.threshold.unpaidDays")}</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={unpaidDaysInput}
                    onChange={(e) => setUnpaidDaysInput(e.target.value)}
                    data-testid="parcels-input-unpaid-days"
                  />
                </label>
              </div>

              {orderedLists.map((list) => {
                const heading = listTitle(list.id, attention.sentNotDeliveredDays, attention.deliveredUnpaidDays);
                return (
                  <div key={list.id} className="mp-block" data-testid={`parcels-list-${list.id}`}>
                    <div className="mp-list-head">
                      <h3 className="mp-block-title">{heading}</h3>
                      {fileAgeLabel && (
                        <span className="mp-note" data-testid={`parcels-age-${list.id}`}>
                          {t("parcels.ageFresh", { age: fileAgeLabel })}
                        </span>
                      )}
                    </div>

                    {list.isStale && fileAgeLabel && (
                      <p className="mp-note" data-testid={`parcels-stale-${list.id}`}>
                        {t("parcels.staleListNote", { age: fileAgeLabel })}
                      </p>
                    )}

                    {!list.suppressedBecauseStale && list.missingColumns.length > 0 && (
                      <p className="mp-note" data-testid={`parcels-missing-${list.id}`}>
                        {t("parcels.missingColListNote", {
                          cols: list.missingColumns.map(columnLabel).join(", "),
                        })}
                      </p>
                    )}

                    {!list.suppressedBecauseStale && list.needsIncomeFile && (
                      <p className="mp-note" data-testid="parcels-need-income">
                        {t("parcels.needIncomeNote")}
                      </p>
                    )}

                    {!list.suppressedBecauseStale &&
                      list.missingColumns.length === 0 &&
                      !list.needsIncomeFile &&
                      list.items.length === 0 && <p className="mp-note">{t("parcels.listEmpty")}</p>}

                    {list.items.length > 0 && (
                      <ul className="mp-parcel-list">
                        {list.items.map((item) => {
                          const r = item.record;
                          const alsoNames = item.alsoInLists.map((otherId) =>
                            listTitle(otherId, attention.sentNotDeliveredDays, attention.deliveredUnpaidDays),
                          );
                          return (
                            <li
                              key={`${list.id}-${r.key}`}
                              className="mp-parcel-card"
                              data-testid={`parcels-item-${list.id}-${r.orderId}`}
                            >
                              <div className="mp-parcel-head">
                                <strong>{r.orderId}</strong>
                                <span className="mp-tag">{t(`payout.mkt.${r.marketplace}` as Key)}</span>
                              </div>

                              <div className="mp-parcel-meta">
                                {item.hoursUntilShipBy !== null && (
                                  <span className={item.overdue ? "mp-loss" : undefined}>
                                    {item.overdue
                                      ? t("parcels.meta.overdue", {
                                          hours: Math.max(1, Math.ceil(Math.abs((r.shipByAt! - effectiveNowMs) / HOUR_MS))),
                                        })
                                      : t("parcels.meta.dueIn", { hours: Math.max(0, item.hoursUntilShipBy) })}
                                  </span>
                                )}
                                {item.daysElapsed !== null && (
                                  <span className={item.isLate ? "mp-loss" : undefined}>
                                    {t("parcels.meta.daysElapsed", { days: item.daysElapsed })}
                                  </span>
                                )}
                                {r.carrier && <span>{t("parcels.meta.carrier", { carrier: r.carrier })}</span>}
                                {r.trackingNumber && (
                                  <span>{t("parcels.meta.tracking", { tracking: r.trackingNumber })}</span>
                                )}
                                {(r.returnStatus || r.orderStatus) && (
                                  <span>
                                    {t("parcels.meta.status", { status: r.returnStatus ?? r.orderStatus ?? "" })}
                                  </span>
                                )}
                              </div>

                              {alsoNames.length > 0 && (
                                <div className="mp-note" data-testid={`parcels-overlap-${r.orderId}`}>
                                  {t("parcels.meta.alsoIn", { lists: alsoNames.join(", ") })}
                                </div>
                              )}

                              <div className="mp-parcel-actions">
                                <button
                                  type="button"
                                  className="btn ghost"
                                  onClick={(e) => openMessagePanel(r, "follow_up", e.currentTarget)}
                                  data-testid={`parcels-msg-btn-${list.id}-${r.orderId}`}
                                >
                                  {t("parcels.action.carrierMsg")}
                                </button>
                                <button
                                  type="button"
                                  className="btn ghost"
                                  onClick={(e) => void openAppealPanel(r, e.currentTarget)}
                                  data-testid={`parcels-appeal-btn-${list.id}-${r.orderId}`}
                                >
                                  {t("parcels.action.noPickup")}
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}

              {msgTarget && (
                <div
                  className="mp-drill"
                  role="region"
                  aria-label={t("parcels.msg.title", { order: msgTarget.parcel.orderId })}
                  data-testid="parcels-msg-panel"
                >
                  <div className="mp-drill-head">
                    <strong>{t("parcels.msg.title", { order: msgTarget.parcel.orderId })}</strong>
                    <button
                      ref={msgCloseRef}
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        setMsgTarget(null);
                        setMsgNotice(null);
                        panelOpenerRef.current?.focus();
                      }}
                      data-testid="parcels-msg-close"
                    >
                      {t("parcels.msg.close")}
                    </button>
                  </div>
                  <p className="mp-note">{t("parcels.msg.hint")}</p>
                  <pre className="mp-pre" data-testid="parcels-msg-text">
                    {draftedMessage}
                  </pre>
                  {msgNotice && (
                    <p className="mp-note" role="status" data-testid="parcels-msg-notice">
                      {msgNotice}
                    </p>
                  )}
                  <div className="mp-confirm-btns">
                    <button
                      type="button"
                      className="btn dark"
                      onClick={() =>
                        void copyPlainText(
                          draftedMessage,
                          () => setMsgNotice(t("parcels.msg.copied")),
                          () => setMsgNotice(t("parcels.msg.copyFailed")),
                        )
                      }
                      data-testid="parcels-msg-copy"
                    >
                      {t("parcels.msg.copy")}
                    </button>
                  </div>
                </div>
              )}

              {appealTarget && (
                <div
                  className="mp-drill"
                  role="region"
                  aria-label={t("parcels.appeal.title", { order: appealTarget.orderId })}
                  data-testid="parcels-appeal-panel"
                >
                  <div className="mp-drill-head">
                    <strong>{t("parcels.appeal.title", { order: appealTarget.orderId })}</strong>
                    <button
                      ref={appealCloseRef}
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        setAppealTarget(null);
                        setAppealError(null);
                        setAppealNotice(null);
                        panelOpenerRef.current?.focus();
                      }}
                      data-testid="parcels-appeal-close"
                    >
                      {t("parcels.msg.close")}
                    </button>
                  </div>
                  <p className="mp-note">{t("parcels.appeal.hint")}</p>

                  <div className="mp-cost-grid">
                    <label className="mp-field">
                      <span>{t("parcels.appeal.pickupTimeLabel")}</span>
                      <input
                        type="text"
                        placeholder={t("parcels.appeal.pickupTimePlaceholder")}
                        value={pickupTimeInput}
                        onChange={(e) => setPickupTimeInput(e.target.value)}
                        data-testid="parcels-appeal-time"
                      />
                    </label>
                    <label className="mp-field">
                      <span>{t("parcels.appeal.deadlineLabel")}</span>
                      <input
                        type="text"
                        placeholder={t("parcels.appeal.deadlinePlaceholder")}
                        value={deadlineInput}
                        onChange={(e) => setDeadlineInput(e.target.value)}
                        data-testid="parcels-appeal-deadline"
                      />
                    </label>
                  </div>

                  {appealError && (
                    <p className="mp-loss" role="alert" data-testid="parcels-appeal-error">
                      {appealError}
                    </p>
                  )}

                  {appealNotice && (
                    <p className="mp-note" role="status" data-testid="parcels-appeal-notice">
                      {appealNotice}
                    </p>
                  )}

                  <div className="mp-actions">
                    <button
                      type="button"
                      className="btn dark"
                      disabled={appealBusy}
                      onClick={() => void handleSaveAppeal()}
                      data-testid="parcels-appeal-save"
                    >
                      {appealBusy ? t("parcels.appeal.saving") : t("parcels.appeal.save")}
                    </button>

                    {appealCase && (
                      <>
                        <button
                          type="button"
                          className="btn"
                          disabled={appealBusy}
                          onClick={() => void handleAddAppealPhoto()}
                          data-testid="parcels-appeal-add-photo"
                        >
                          {t("parcels.appeal.addPhoto")}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={appealBusy}
                          onClick={() => void handleOpenAppealFolder()}
                          data-testid="parcels-appeal-open-folder"
                        >
                          {t("parcels.appeal.openFolder")}
                        </button>
                      </>
                    )}
                  </div>

                  {appealCase && (
                    <div className="mp-block" data-testid="parcels-appeal-evidence">
                      <p className="mp-note" data-testid="parcels-appeal-photos-count">
                        {t("parcels.appeal.photosCount", { count: appealCase.evidence?.length ?? 0 })}
                      </p>
                      {appealStatement && appealStatement.hasContent && (
                        <>
                          <p className="mp-banner-title">{t("parcels.appeal.statementTitle")}</p>
                          <pre className="mp-pre" data-testid="parcels-appeal-statement">
                            {appealStatement.text}
                          </pre>
                          <button
                            type="button"
                            className="btn"
                            onClick={() =>
                              void copyPlainText(
                                appealStatement.text,
                                () => setAppealNotice(t("parcels.appeal.statementCopied")),
                                () => setAppealError(t("parcels.msg.copyFailed")),
                              )
                            }
                            data-testid="parcels-appeal-copy-stmt"
                          >
                            {t("parcels.appeal.copyStatement")}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
