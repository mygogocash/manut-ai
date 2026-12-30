// Parcels that need attention in Library beside Money Received (item 406).
//
// - Reads marketplace order files through the local reader (`seller_files.rs`), sharing the local mode-0600
//   store (`seller_payout_store.rs`) with Money Received so files never leave this computer and
//   never touch page storage or any AI model.
// - Four independent lists (an order can sit in more than one list):
//   1. To send within 24 hours
//   2. Sent, not delivered after N days (default 5, user-editable and persisted locally)
//   3. Delivered, not in income file after N days (default 14, user-editable and persisted locally)
//   4. Returns on their way back
// - Every list shows how old the file is; after 24 hours it asks for a fresh file and stops calling
//   anything late (checked per record so one fresh file never hides an older stale file).
// - Drafts a plain factual message to the carrier to copy.
// - When a carrier did not come, notes the time and a photo, types the appeal deadline from the
//   seller centre, and saves directly into the dispute evidence pack's folder and Thai statement
//   (item 391).

import { Tag } from "@manut/ui-kit";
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
  PARCEL_COLUMNS,
  PARCEL_FILE_STALE_MS,
  type Marketplace,
  type ParcelColumn,
  type ParcelHeaderColumn,
  type ParcelListId,
  type ParcelListResult,
  type ParcelOrderRecord,
} from "../../../../packages/seller-payout/src/index";
import { defaultStepForMarketplace, normalizeBangkokInput } from "../disputes/deadlines";
import {
  disputeSessionEpoch,
  getDisputesHost,
  isDisputeSessionShut,
  syncDisputeRoles,
} from "../disputes/host";
import { emitDisputeDataChanged, triggerDisputeReminderCheck } from "../disputes/reminders";
import { buildThaiStatement } from "../disputes/statement";
import type { DisputeCase, FactId, Marketplace as DisputeMarketplace } from "../disputes/types";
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
import { formatParcelListCopy } from "./marketplaceCompare";
import "./moneyReceived.css";
import "./sellersU12.css";

export interface ParcelsHubSummary {
  readonly workspace: string;
  readonly status: "loading" | "error" | "empty" | "ready";
  readonly attentionCount: number;
  readonly isStale: boolean;
  readonly fileAgeMs: number | null;
}

const PARCEL_HEADER_COL_SET: ReadonlySet<string> = new Set<string>([...PARCEL_COLUMNS, "returnStatus"]);

function toParcelHeaderColumns(raw: readonly string[] | undefined): ParcelHeaderColumn[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const matched = raw.filter((c): c is ParcelHeaderColumn => PARCEL_HEADER_COL_SET.has(c));
  return matched.length > 0 ? matched : undefined;
}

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

function parsePositiveDaysStrict(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 1 || n > 365) return null;
  return n;
}

function parsePositiveDays(raw: string, fallback: number): number {
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(365, Math.floor(n));
}

function damagedReason(code: string): string {
  switch (code) {
    case "unsupported_version":
      return t("payout.damaged.unsupportedVersion");
    case "corrupt_json":
      return t("payout.damaged.corruptJson");
    case "too_large":
      return t("payout.damaged.tooLarge");
    default:
      return code;
  }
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
    case "wrong_marketplace":
      return t("payout.refused.wrongMarketplace", {
        file,
        detectedMarketplace: reason.detectedMarketplace ? t(`payout.mkt.${reason.detectedMarketplace}` as Key) : "",
        expectedMarketplace: reason.expectedMarketplace ? t(`payout.mkt.${reason.expectedMarketplace}` as Key) : "",
      });
    case "missing_required_headers":
      return t("payout.refused.missingHeaders", {
        file,
        headers: (reason.missingHeaders ?? []).join(", "),
      });
    case "macro_workbook_refused":
      return t("payout.refused.macro", { file });
    case "legacy_xls_refused":
      return t("payout.refused.legacyXls", { file });
    case "password_protected":
      return t("payout.refused.password", { file });
    case "file_too_large":
    case "unpacked_too_large":
      return t("payout.refused.tooLarge", { file });
    case "too_many_rows":
      return t("payout.refused.tooManyRows", { file, cap: reason.cap ?? 100_000 });
    case "too_many_columns":
      return t("payout.refused.tooManyCols", { file, cap: reason.cap ?? 200 });
    case "too_many_archive_entries":
      return t("payout.refused.tooManyEntries", { file, cap: reason.cap ?? 100 });
    case "xml_entity_refused":
      return t("payout.refused.xmlEntity", { file });
    case "external_link_refused":
      return t("payout.refused.externalLink", { file });
    case "broken_archive":
    case "broken_csv":
      return t("payout.refused.broken", { file });
    case "unsupported_extension":
      return t("payout.refused.unsupported", { file });
    case "unrecognized_file":
      return t("payout.refused.unrecognized", { file });
    case "invalid_money_value":
      return t("payout.refused.invalidMoney", { file });
    case "formula_value_refused":
      return t("payout.refused.formula", { file });
    case "symlink_refused":
      return t("payout.refused.symlink", { file });
    case "missing_order_id":
      return t("payout.refused.missingOrderId", { file });
    case "duplicate_header":
      return t("payout.refused.duplicateHeader", {
        file,
        headers: (reason.missingHeaders ?? []).join(", "),
      });
    case "cell_too_large":
      return t("payout.refused.cellTooLarge", { file });
    default:
      return t("payout.refused.generic", { file, code: reason.code });
  }
}

function extractPickupTimeFromCase(existing: DisputeCase): string {
  if (existing.requestAt) {
    return existing.requestAt.replace("T", " ");
  }
  const m = /\b(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?)\b/.exec(existing.notes ?? "");
  return m ? m[1].replace("T", " ") : "";
}

let nextParcelFileSeq = 0;

export interface ParcelsAttentionSectionProps {
  /** Optional deterministic clock for tests. */
  nowMs?: number;
  /** Optional Library "Find something" query narrowing displayed parcels. */
  searchQuery?: string;
  /** Reports parcel attention counts to the Online sellers summary hub (null when empty or signed out). */
  onSummaryChange?: (summary: ParcelsHubSummary | null) => void;
}

export function ParcelsAttentionSection({
  nowMs,
  searchQuery,
  onSummaryChange,
}: ParcelsAttentionSectionProps = {}) {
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
  const [reloadTick, setReloadTick] = useState(0);

  const [sentDaysInput, setSentDaysInput] = useState(String(DEFAULT_SENT_NOT_DELIVERED_DAYS));
  const [unpaidDaysInput, setUnpaidDaysInput] = useState(String(DEFAULT_DELIVERED_UNPAID_DAYS));

  const [clockMs, setClockMs] = useState(() => Date.now());
  const [phase, setPhase] = useState<"loading" | "ready" | "reading" | "saving" | "damaged" | "error">("loading");
  const [dataWorkspace, setDataWorkspace] = useState<string | null>(null);
  const [damagedCode, setDamagedCode] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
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
  const [confirmPackedReady, setConfirmPackedReady] = useState(false);
  const [appealCase, setAppealCase] = useState<DisputeCase | null>(null);
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealError, setAppealError] = useState<string | null>(null);
  const [appealNotice, setAppealNotice] = useState<string | null>(null);

  // Separate generation counters so background reloads from Money Received never abort user actions or appeal ops.
  const loadGenRef = useRef(0);
  const actionGenRef = useRef(0);
  const appealGenRef = useRef(0);
  const workspaceRef = useRef(scope.workspace);
  const prevScopeRef = useRef<{ workspace: string; owner: boolean } | null>(null);
  const panelOpenerRef = useRef<HTMLElement | null>(null);
  const msgCloseRef = useRef<HTMLButtonElement | null>(null);
  const appealCloseRef = useRef<HTMLButtonElement | null>(null);

  const resetLocal = useCallback(() => {
    appealGenRef.current += 1;
    setDataWorkspace(null);
    setIncomeFiles([]);
    setOrderFiles([]);
    setSentDaysInput(String(DEFAULT_SENT_NOT_DELIVERED_DAYS));
    setUnpaidDaysInput(String(DEFAULT_DELIVERED_UNPAID_DAYS));
    setDamagedCode(null);
    setLoadFailed(false);
    setRefusal(null);
    setErrorMsg(null);
    setStatusMsg(null);
    setMsgTarget(null);
    setMsgNotice(null);
    setAppealTarget(null);
    setAppealCase(null);
    setPickupTimeInput("");
    setDeadlineInput("");
    setConfirmPackedReady(false);
    setAppealBusy(false);
    setAppealError(null);
    setAppealNotice(null);
  }, []);

  // Tick file-age / 24h staleness clock every 60s and on tab visibility return when running on live clock.
  useEffect(() => {
    if (nowMs !== undefined) return;
    const tick = () => setClockMs(Date.now());
    const id = window.setInterval(tick, 60_000);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [nowMs]);

  useEffect(
    () =>
      onSellerPayoutDataChanged((src) => {
        if (src !== "parcels") setReloadTick((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    return onSellerPayoutSignOut(() => {
      loadGenRef.current += 1;
      actionGenRef.current += 1;
      resetLocal();
      setPhase("ready");
    });
  }, [resetLocal]);

  useEffect(() => {
    const scopeChanged =
      prevScopeRef.current === null ||
      prevScopeRef.current.workspace !== scope.workspace ||
      prevScopeRef.current.owner !== scope.owner;
    prevScopeRef.current = { workspace: scope.workspace, owner: scope.owner };

    workspaceRef.current = scope.workspace;
    loadGenRef.current += 1;
    if (scopeChanged) {
      actionGenRef.current += 1;
      resetLocal();
    }
    const myLoadGen = loadGenRef.current;
    const myWs = scope.workspace;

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

    if (scopeChanged) setPhase("loading");
    void (async () => {
      try {
        await syncSellerRoles(payoutHost, shopsRef.current, connected);
        if (loadGenRef.current !== myLoadGen || workspaceRef.current !== myWs) return;
        const loaded = await payoutHost.load(myWs, "owner");
        if (loadGenRef.current !== myLoadGen || workspaceRef.current !== myWs) return;
        setLoadFailed(false);
        if (loaded.status === "damaged") {
          setIncomeFiles([]);
          setOrderFiles([]);
          setDamagedCode(loaded.code);
          setDataWorkspace(myWs);
          setPhase("damaged");
        } else if (loaded.status === "loaded") {
          setDamagedCode(null);
          setIncomeFiles(loaded.state.incomeFiles);
          setOrderFiles(loaded.state.orderFiles);
          if (typeof loaded.state.parcelSentDays === "number") {
            setSentDaysInput(String(loaded.state.parcelSentDays));
          }
          if (typeof loaded.state.parcelUnpaidDays === "number") {
            setUnpaidDaysInput(String(loaded.state.parcelUnpaidDays));
          }
          setDataWorkspace(myWs);
          setPhase("ready");
        } else {
          setDamagedCode(null);
          setIncomeFiles([]);
          setOrderFiles([]);
          setSentDaysInput(String(DEFAULT_SENT_NOT_DELIVERED_DAYS));
          setUnpaidDaysInput(String(DEFAULT_DELIVERED_UNPAID_DAYS));
          setMsgTarget(null);
          setAppealTarget(null);
          setDataWorkspace(myWs);
          setPhase("ready");
        }
      } catch {
        if (loadGenRef.current !== myLoadGen || workspaceRef.current !== myWs) return;
        setLoadFailed(true);
        setErrorMsg(t("parcels.loadFailed"));
        setDataWorkspace(myWs);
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
      appealGenRef.current += 1;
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

  const effectiveNowMs = nowMs ?? clockMs;
  const sentNotDeliveredDays = parsePositiveDays(sentDaysInput, DEFAULT_SENT_NOT_DELIVERED_DAYS);
  const deliveredUnpaidDays = parsePositiveDays(unpaidDaysInput, DEFAULT_DELIVERED_UNPAID_DAYS);
  const thresholdsRef = useRef({ sent: sentNotDeliveredDays, unpaid: deliveredUnpaidDays });
  thresholdsRef.current = { sent: sentNotDeliveredDays, unpaid: deliveredUnpaidDays };

  const attention = useMemo(() => {
    return buildParcelsAttention({
      orderFiles: orderFiles.map((f) => {
        const cols = toParcelHeaderColumns(f.presentColumns);
        return {
          fileId: f.fileId,
          fileName: f.fileName,
          importedAt: f.importedAt,
          ...(f.exportedAt !== undefined ? { exportedAt: f.exportedAt } : {}),
          marketplace: f.marketplace,
          lines: f.lines,
          ...(cols ? { presentColumns: cols } : {}),
        };
      }),
      incomeFiles: incomeFiles.map((f) => ({
        fileId: f.fileId,
        fileName: f.fileName,
        importedAt: f.importedAt,
        ...(f.statementAt !== undefined ? { statementAt: f.statementAt } : {}),
        marketplace: f.marketplace,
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

  const persistThresholds = useCallback(async () => {
    if (!scope.owner || scope.pending || phase === "damaged" || loadFailed) return;
    const myWs = scope.workspace;
    const myActionGen = actionGenRef.current;
    try {
      const payoutHost = getSellerPayoutHost();
      await syncSellerRoles(payoutHost, shopsRef.current, connected);
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;
      const latest = await payoutHost.load(myWs, "owner");
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;
      if (latest.status === "damaged") {
        setDamagedCode(latest.code);
        setPhase("damaged");
        return;
      }
      const base = latest.status === "loaded" ? latest.state : null;
      await payoutHost.save({
        workspace: myWs,
        role: "owner",
        incomeFiles: base ? base.incomeFiles : [],
        orderFiles: base ? base.orderFiles : [],
        costs: base ? base.costs : {},
        parcelSentDays: thresholdsRef.current.sent,
        parcelUnpaidDays: thresholdsRef.current.unpaid,
      });
    } catch {
      // Keep the typed threshold active in the current session even if saving fails.
    }
  }, [scope.owner, scope.pending, scope.workspace, phase, loadFailed, connected]);

  const handleSentDaysChange = useCallback(
    (val: string) => {
      setSentDaysInput(val);
      const parsed = parsePositiveDaysStrict(val);
      if (parsed !== null) {
        thresholdsRef.current = { ...thresholdsRef.current, sent: parsed };
        void persistThresholds();
      }
    },
    [persistThresholds],
  );

  const handleUnpaidDaysChange = useCallback(
    (val: string) => {
      setUnpaidDaysInput(val);
      const parsed = parsePositiveDaysStrict(val);
      if (parsed !== null) {
        thresholdsRef.current = { ...thresholdsRef.current, unpaid: parsed };
        void persistThresholds();
      }
    },
    [persistThresholds],
  );

  const handleReadOrderFile = useCallback(async () => {
    if (!scope.owner || scope.pending || phase === "damaged" || loadFailed) return;
    actionGenRef.current += 1;
    const myActionGen = actionGenRef.current;
    const myWs = scope.workspace;
    const prevPhase = phase === "error" ? "ready" : phase;

    setPhase("reading");
    setRefusal(null);
    setErrorMsg(null);
    setStatusMsg(t("parcels.reading"));

    let outcome;
    try {
      const payoutHost = getSellerPayoutHost();
      await syncSellerRoles(payoutHost, shopsRef.current, connected);
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;

      outcome = await getSellerFilesHost().readFile({
        workspace: myWs,
        role: "owner",
        expectedKind: "orders",
      });
    } catch {
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;
      setErrorMsg(t("payout.readFailed"));
      setStatusMsg(null);
      setPhase(prevPhase);
      return;
    }
    if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;

    if (outcome.status === "cancelled") {
      setStatusMsg(null);
      setPhase(prevPhase);
      return;
    }
    if (outcome.status === "refused") {
      setRefusal(outcome.reason);
      setStatusMsg(null);
      setPhase(prevPhase);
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
      ...(ok.presentColumns ? { presentColumns: [...ok.presentColumns] } : {}),
      unmappedHeaders: [...ok.unmappedHeaders],
      lines: [...ok.orderLines],
    };

    setPhase("saving");
    try {
      const payoutHost = getSellerPayoutHost();
      await syncSellerRoles(payoutHost, shopsRef.current, connected);
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;

      // Reload latest on-disk state before saving so concurrent Money Received edits are never clobbered
      // and a damaged/newer-version file is never overwritten.
      const latest = await payoutHost.load(myWs, "owner");
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;
      if (latest.status === "damaged") {
        setIncomeFiles([]);
        setOrderFiles([]);
        setDamagedCode(latest.code);
        setStatusMsg(null);
        setPhase("damaged");
        return;
      }

      const base = latest.status === "loaded" ? latest.state : null;
      const saved = await payoutHost.save({
        workspace: myWs,
        role: "owner",
        incomeFiles: base ? base.incomeFiles : [],
        orderFiles: [...(base ? base.orderFiles : []), entry],
        costs: base ? base.costs : {},
        parcelSentDays: sentNotDeliveredDays,
        parcelUnpaidDays: deliveredUnpaidDays,
      });
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;
      setOrderFiles(saved.orderFiles);
      setIncomeFiles(saved.incomeFiles);
      setDamagedCode(null);
      setStatusMsg(null);
      setPhase("ready");
      emitSellerPayoutDataChanged("parcels");
    } catch {
      if (actionGenRef.current !== myActionGen || workspaceRef.current !== myWs) return;
      setErrorMsg(t("parcels.saveFailed"));
      setStatusMsg(null);
      setPhase(prevPhase);
    }
  }, [
    scope.owner,
    scope.pending,
    scope.workspace,
    phase,
    loadFailed,
    connected,
    nowMs,
    sentNotDeliveredDays,
    deliveredUnpaidDays,
  ]);

  const openMessagePanel = useCallback(
    (parcel: ParcelOrderRecord, kind: "follow_up" | "pickup_no_show", opener: HTMLElement | null) => {
      panelOpenerRef.current = opener;
      appealGenRef.current += 1;
      setAppealTarget(null);
      setMsgNotice(null);
      setMsgTarget({ parcel, kind });
    },
    [],
  );

  const openAppealPanel = useCallback(
    async (parcel: ParcelOrderRecord, opener: HTMLElement | null) => {
      panelOpenerRef.current = opener;
      appealGenRef.current += 1;
      const myAppealGen = appealGenRef.current;
      const myEpoch = disputeSessionEpoch();
      setMsgTarget(null);
      setAppealTarget(parcel);
      setAppealError(null);
      setAppealNotice(null);
      setAppealCase(null);
      setPickupTimeInput("");
      setDeadlineInput("");
      setConfirmPackedReady(false);

      if (!scope.owner || isDisputeSessionShut()) return;
      const myWs = scope.workspace;
      const expectedMkt = toDisputeMarketplace(parcel.marketplace);
      try {
        const dHost = getDisputesHost();
        await syncDisputeRoles(dHost, shopsRef.current, connected);
        if (
          appealGenRef.current !== myAppealGen ||
          workspaceRef.current !== myWs ||
          isDisputeSessionShut() ||
          disputeSessionEpoch() !== myEpoch
        ) {
          return;
        }
        const listed = await dHost.list(myWs, "owner");
        if (
          appealGenRef.current !== myAppealGen ||
          workspaceRef.current !== myWs ||
          isDisputeSessionShut() ||
          disputeSessionEpoch() !== myEpoch
        ) {
          return;
        }
        const existing = listed.cases.find(
          (c) =>
            c.reason === "carrier_no_pickup" &&
            c.marketplace === expectedMkt &&
            c.orderNumber === parcel.orderId,
        );
        if (existing) {
          setAppealCase(existing);
          setPickupTimeInput(extractPickupTimeFromCase(existing));
          setDeadlineInput(existing.manualDeadline ?? "");
          setConfirmPackedReady((existing.tickedFacts ?? []).includes("parcels_ready_at_pickup_time"));
        }
      } catch {
        // Keep panel open so owner can still create a new appeal case.
      }
    },
    [scope.owner, scope.workspace, connected],
  );

  const handleSaveAppeal = useCallback(async () => {
    if (!appealTarget || !scope.owner || isDisputeSessionShut()) return;
    const trimmedTime = pickupTimeInput.trim();
    const normalizedPickup = trimmedTime
      ? normalizeBangkokInput(trimmedTime)
      : (appealCase?.requestAt ?? null);
    if (!trimmedTime && !normalizedPickup) {
      setAppealError(t("parcels.appeal.errTimeRequired"));
      return;
    }
    if (trimmedTime && !normalizedPickup) {
      setAppealError(t("parcels.appeal.errTimeInvalid"));
      return;
    }
    const normalizedDeadline = normalizeBangkokInput(deadlineInput);
    if (!normalizedDeadline) {
      setAppealError(t("parcels.appeal.errDeadlineRequired"));
      return;
    }

    const myWs = scope.workspace;
    const myAppealGen = appealGenRef.current;
    const myEpoch = disputeSessionEpoch();
    setAppealBusy(true);
    setAppealError(null);
    setAppealNotice(null);
    try {
      const dHost = getDisputesHost();
      await syncDisputeRoles(dHost, shopsRef.current, connected);
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      const mkt = toDisputeMarketplace(appealTarget.marketplace);
      const displayPickup = (normalizedPickup ?? "").replace("T", " ");
      const noteParts: string[] = [];
      if (displayPickup) noteParts.push(t("parcels.appeal.notePickup", { time: displayPickup }));
      if (appealTarget.carrier) noteParts.push(t("parcels.appeal.noteCarrier", { carrier: appealTarget.carrier }));
      if (appealTarget.trackingNumber) {
        noteParts.push(t("parcels.appeal.noteTracking", { tracking: appealTarget.trackingNumber }));
      }

      const tickedFacts: FactId[] = confirmPackedReady
        ? ["parcels_ready_at_pickup_time", "carrier_did_not_arrive_pickup"]
        : ["carrier_did_not_arrive_pickup"];

      const saved = await dHost.save(myWs, "owner", {
        ...(appealCase ? { id: appealCase.id } : {}),
        marketplace: mkt,
        step: appealCase?.step ?? defaultStepForMarketplace(mkt),
        orderNumber: appealTarget.orderId,
        reason: "carrier_no_pickup",
        requestAt: normalizedPickup,
        noticeAt: appealCase?.noticeAt ?? null,
        refundAt: appealCase?.refundAt ?? null,
        returnSentAt: appealCase?.returnSentAt ?? null,
        returnArrivedAt: appealCase?.returnArrivedAt ?? null,
        staffAskedAt: appealCase?.staffAskedAt ?? null,
        manualDeadline: normalizedDeadline,
        outcome: appealCase?.outcome ?? "open",
        amountSatang: appealCase?.amountSatang ?? null,
        notes: noteParts.join(" | ").slice(0, 1000) || appealCase?.notes || "",
        tickedFacts,
      });
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      setAppealCase(saved);
      if (saved.requestAt) setPickupTimeInput(saved.requestAt.replace("T", " "));
      setAppealNotice(t("parcels.appeal.saved"));
      emitDisputeDataChanged();
      triggerDisputeReminderCheck();
    } catch (e) {
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      const code = e instanceof Error ? e.message : "failed";
      setAppealError(t("parcels.appeal.errFailed", { code }));
    } finally {
      if (appealGenRef.current === myAppealGen && !isDisputeSessionShut() && disputeSessionEpoch() === myEpoch) {
        setAppealBusy(false);
      }
    }
  }, [
    appealTarget,
    appealCase,
    pickupTimeInput,
    deadlineInput,
    confirmPackedReady,
    scope.owner,
    scope.workspace,
    connected,
  ]);

  const handleAddAppealPhoto = useCallback(async () => {
    if (!appealCase || !scope.owner || isDisputeSessionShut()) return;
    const myWs = scope.workspace;
    const myAppealGen = appealGenRef.current;
    const myEpoch = disputeSessionEpoch();
    setAppealBusy(true);
    setAppealError(null);
    setAppealNotice(null);
    try {
      const dHost = getDisputesHost();
      await syncDisputeRoles(dHost, shopsRef.current, connected);
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      const res = await dHost.pickEvidence(myWs, "owner", appealCase.id, "pickup_wait_photo");
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      if (res.status === "added") {
        setAppealCase(res.case);
        setAppealNotice(t("parcels.appeal.photoAdded"));
        emitDisputeDataChanged();
      }
    } catch (e) {
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      const code = e instanceof Error ? e.message : "failed";
      setAppealError(t("parcels.appeal.errFailed", { code }));
    } finally {
      if (appealGenRef.current === myAppealGen && !isDisputeSessionShut() && disputeSessionEpoch() === myEpoch) {
        setAppealBusy(false);
      }
    }
  }, [appealCase, scope.owner, scope.workspace, connected]);

  const handleOpenAppealFolder = useCallback(async () => {
    if (!appealCase || !scope.owner || isDisputeSessionShut()) return;
    const myWs = scope.workspace;
    const myAppealGen = appealGenRef.current;
    const myEpoch = disputeSessionEpoch();
    setAppealError(null);
    try {
      const dHost = getDisputesHost();
      await syncDisputeRoles(dHost, shopsRef.current, connected);
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      await dHost.openCaseFolder(myWs, "owner", appealCase.id);
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      setAppealNotice(t("parcels.appeal.folderOpened"));
    } catch (e) {
      if (
        appealGenRef.current !== myAppealGen ||
        workspaceRef.current !== myWs ||
        isDisputeSessionShut() ||
        disputeSessionEpoch() !== myEpoch
      ) {
        return;
      }
      const code = e instanceof Error ? e.message : "failed";
      setAppealError(t("parcels.appeal.errFailed", { code }));
    }
  }, [appealCase, scope.owner, scope.workspace, connected]);

  const draftedMessage = useMemo(() => {
    if (!msgTarget) return "";
    const lang = ui?.lang === "th" ? "th" : "en";
    const parcelStale = Math.max(0, effectiveNowMs - msgTarget.parcel.fileTimestampMs) > PARCEL_FILE_STALE_MS;
    return buildCarrierMessage(msgTarget.parcel, {
      lang,
      kind: msgTarget.kind,
      nowMs: effectiveNowMs,
      isStale: parcelStale,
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
  const oldestAgeLabel = attention.oldestFileAgeMs !== null ? formatFileAge(attention.oldestFileAgeMs) : null;
  const normalizedQuery = (searchQuery ?? "").trim().toLowerCase();

  const orderedLists: readonly ParcelListResult[] = useMemo(
    () => [
      attention.lists.toSend24h,
      attention.lists.sentNotDelivered,
      attention.lists.deliveredNotInIncome,
      attention.lists.returnsInTransit,
    ],
    [attention.lists],
  );

  useEffect(() => {
    if (!onSummaryChange) return;
    if (!scope.owner) {
      onSummaryChange(null);
      return;
    }
    if (scope.pending || phase === "loading" || dataWorkspace !== scope.workspace) {
      onSummaryChange({
        workspace: scope.workspace,
        status: "loading",
        attentionCount: 0,
        isStale: false,
        fileAgeMs: null,
      });
      return;
    }
    if (phase === "damaged" || phase === "error" || loadFailed || refusal !== null) {
      onSummaryChange({
        workspace: scope.workspace,
        status: "error",
        attentionCount: 0,
        isStale: false,
        fileAgeMs: null,
      });
      return;
    }
    if (!attention.hasOrderFiles) {
      onSummaryChange({
        workspace: scope.workspace,
        status: "empty",
        attentionCount: 0,
        isStale: false,
        fileAgeMs: null,
      });
      return;
    }
    const uniqueKeys = new Set<string>();
    for (const l of orderedLists) {
      for (const item of l.items) uniqueKeys.add(item.record.key);
    }
    onSummaryChange({
      workspace: scope.workspace,
      status: "ready",
      attentionCount: uniqueKeys.size,
      isStale: attention.isStale,
      fileAgeMs: attention.fileAgeMs,
    });
  }, [
    onSummaryChange,
    scope.workspace,
    scope.owner,
    scope.pending,
    dataWorkspace,
    phase,
    loadFailed,
    refusal,
    attention.hasOrderFiles,
    attention.isStale,
    attention.fileAgeMs,
    orderedLists,
  ]);

  return (
    <section
      className="mp-section"
      aria-labelledby="mp-parcels-heading"
      data-testid="parcels-attention-section"
      data-stale={attention.isStale ? "1" : "0"}
      data-phase={phase}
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
              disabled={busy || phase === "damaged" || loadFailed}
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

          {phase === "damaged" && damagedCode && (
            <div className="mp-banner mp-banner-err" role="alert" data-testid="parcels-damaged">
              <p>{t("payout.damaged", { reason: damagedReason(damagedCode) })}</p>
            </div>
          )}

          {refusal && (
            <div className="mp-banner mp-banner-err" role="alert" data-testid="parcels-refusal">
              <p className="mp-banner-title">{t("payout.refused.title")}</p>
              <p>{refusalSummary(refusal)}</p>
            </div>
          )}

          {!busy && !attention.hasOrderFiles && !refusal && phase === "ready" && (
            <div className="mp-empty-box" data-testid="parcels-empty">
              <p className="mp-banner-title">{t("parcels.emptyTitle")}</p>
              <p className="mp-note">{t("parcels.emptyBody")}</p>
            </div>
          )}

          {attention.hasOrderFiles && phase !== "damaged" && (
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

              {!attention.isStale && attention.hasStaleFiles && oldestAgeLabel && (
                <div className="mp-banner mp-banner-warn" role="note" data-testid="parcels-partial-stale-banner">
                  <p>{t("parcels.partialStaleBanner", { age: oldestAgeLabel })}</p>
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
                    onChange={(e) => handleSentDaysChange(e.target.value)}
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
                    onChange={(e) => handleUnpaidDaysChange(e.target.value)}
                    data-testid="parcels-input-unpaid-days"
                  />
                </label>
              </div>

              <div className="mp-parcels-grid" data-testid="parcels-grid">
              {orderedLists.map((list) => {
                const heading = listTitle(list.id, attention.sentNotDeliveredDays, attention.deliveredUnpaidDays);
                const visibleItems = normalizedQuery
                  ? list.items.filter((item) => {
                      const r = item.record;
                      return (
                        r.orderId.toLowerCase().includes(normalizedQuery) ||
                        r.marketplace.toLowerCase().includes(normalizedQuery) ||
                        t(`payout.mkt.${r.marketplace}` as Key).toLowerCase().includes(normalizedQuery) ||
                        (r.carrier ?? "").toLowerCase().includes(normalizedQuery) ||
                        (r.trackingNumber ?? "").toLowerCase().includes(normalizedQuery) ||
                        (r.returnStatus ?? r.orderStatus ?? "").toLowerCase().includes(normalizedQuery)
                      );
                    })
                  : list.items;
                const countTone =
                  visibleItems.length === 0
                    ? "idle"
                    : list.id === "sent_not_delivered"
                      ? "bad"
                      : list.id === "to_send_24h" || list.id === "delivered_not_in_income"
                        ? "wait"
                        : "idle";
                return (
                  <div key={list.id} className="mp-block" data-testid={`parcels-list-${list.id}`}>
                    <div className="mp-list-head">
                      <h3 className="mp-block-title">{heading}</h3>
                      <div className="mp-list-head-right">
                        <Tag tone={countTone} testId={`parcels-count-${list.id}`}>
                          {t("libui.parcels.countTag", { n: visibleItems.length })}
                        </Tag>
                        {fileAgeLabel && (
                          <span className="mp-note" data-testid={`parcels-age-${list.id}`}>
                            {t("parcels.ageFresh", { age: fileAgeLabel })}
                          </span>
                        )}
                      </div>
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

                    {list.items.length > 0 && visibleItems.length === 0 && normalizedQuery && (
                      <p className="mp-note" data-testid={`parcels-nomatch-${list.id}`}>
                        {t("libui.parcels.noMatchSearch", { query: searchQuery?.trim() ?? "" })}
                      </p>
                    )}

                    {visibleItems.length > 0 && (
                      <>
                      <ul className="mp-parcel-list">
                        {visibleItems.map((item) => {
                          const r = item.record;
                          const alsoNames = item.alsoInLists.map((otherId) =>
                            listTitle(otherId, attention.sentNotDeliveredDays, attention.deliveredUnpaidDays),
                          );
                          const remainingMs = r.shipByAt !== null ? r.shipByAt - effectiveNowMs : null;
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
                                {item.hoursUntilShipBy !== null && remainingMs !== null && (
                                  <span className={item.overdue ? "mp-loss" : undefined}>
                                    {item.overdue
                                      ? t("parcels.meta.overdue", {
                                          hours: Math.max(1, Math.ceil(Math.abs(remainingMs / HOUR_MS))),
                                        })
                                      : remainingMs < HOUR_MS
                                        ? t("parcels.meta.dueUnder1h")
                                        : t("parcels.meta.dueIn", { hours: item.hoursUntilShipBy })}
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
                      <div className="mp-actions">
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() =>
                            void copyPlainText(
                              formatParcelListCopy(heading, { ...list, items: visibleItems }),
                              () => setStatusMsg(t("libui.parcels.listCopied")),
                              () => setErrorMsg(t("parcels.msg.copyFailed")),
                            )
                          }
                          data-testid={`parcels-copy-list-${list.id}`}
                        >
                          {t("libui.parcels.copyList")}
                        </button>
                      </div>
                      </>
                    )}
                  </div>
                );
              })}
              </div>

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
                        appealGenRef.current += 1;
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

                  <label className="mp-check-row">
                    <input
                      type="checkbox"
                      checked={confirmPackedReady}
                      onChange={(e) => setConfirmPackedReady(e.target.checked)}
                      data-testid="parcels-appeal-confirm-ready"
                    />
                    <span>{t("parcels.appeal.confirmReadyLabel")}</span>
                  </label>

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
