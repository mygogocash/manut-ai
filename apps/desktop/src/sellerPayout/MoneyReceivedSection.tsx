// Money Received screen inside Library (Artifacts), shown by Ton (item 405).
//
// Section order:
//   1. Money received and what was taken
//   2. Fees by kind (largest first, unknown fees kept under file name)
//   3. Products that lose money (and per-product costs / 30-day suggested price estimate)
//   4. Orders that do not add up (left out of totals and profit without adjustment)
//
// Every number opens the backing orders behind it, with Escape/Close restoring keyboard focus.
// Never calls any AI model, never makes any network request, never writes page storage, and
// shows no total (never ฿0.00) when a file read fails or is refused.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import { runtimeKind, startedRuntime } from "../runtime";
import { memberName } from "../runtime/http/view";
import { useStore } from "../state/store";
import { getSellerFilesHost, type RefusalDetail, type SellerReadOk } from "../sellerFiles/host";
import {
  formatMoney,
  formatSignedMoney,
  payoutOrdersCsv,
  payoutProductsCsv,
  reconcilePayouts,
  suggestProductPrice,
  UNKNOWN_FEE_FALLBACK_LABEL,
  type FeeBreakdownRow,
  type Marketplace,
  type MismatchedOrder,
  type OrderKey,
  type ProductCost,
  type ProductProfitRow,
  type RepeatedOrder,
  type SellerFileKind,
  type VerifiedOrder,
} from "../../../../packages/seller-payout/src/index";
import {
  consumePendingMoneyReceivedSignal,
  subscribeMoneyReceivedOpen,
} from "./chatRoute";
import {
  emitSellerPayoutDataChanged,
  getSellerPayoutHost,
  onSellerPayoutDataChanged,
  onSellerPayoutSignOut,
  resolveSellerScope,
  SELLER_PAYOUT_RETENTION_MONTHS,
  syncSellerRoles,
  type SellerPayoutStoreState,
  type StoredIncomeFile,
  type StoredOrderFile,
} from "./host";
import {
  compareMarketplaces,
  computeFeeRateBasisPoints,
  formatBasisPointsPercent,
} from "./marketplaceCompare";
import "./moneyReceived.css";
import "./sellersU12.css";

export interface MoneyHubSummary {
  readonly workspace: string;
  readonly status: "loading" | "error" | "empty" | "no_verified" | "ready";
  readonly verifiedOrders: number;
  readonly paidOutSatang: number;
  readonly feeRateBasisPoints: number | null;
}

type DrillSelection =
  | { readonly kind: "verified"; readonly label: string; readonly keys: readonly OrderKey[] }
  | { readonly kind: "mismatched"; readonly label: string; readonly items: readonly MismatchedOrder[] }
  | { readonly kind: "repeats"; readonly label: string; readonly items: readonly RepeatedOrder[] };

function formatDayBangkok(ms: number): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(new Date(ms));
}

function marketplaceLabel(m: Marketplace): string {
  return t(`payout.mkt.${m}` as Key);
}

function fileKindLabel(k: SellerFileKind): string {
  return t(`payout.kind.${k}` as Key);
}

function feeLabel(row: FeeBreakdownRow): string {
  if (row.kind === "other") {
    const raw = (row.label ?? "").trim();
    const display = !raw || raw === UNKNOWN_FEE_FALLBACK_LABEL ? t("payout.unknownFeeLabel") : raw;
    return t("payout.fee.other", { label: display });
  }
  return t(`payout.fee.${row.kind}` as Key);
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

function refusalMessage(reason: RefusalDetail): string {
  const file = reason.fileName ?? "";
  switch (reason.code) {
    case "wrong_file_kind":
      return t("payout.refused.wrongFileKind", {
        file,
        detectedMarketplace: reason.detectedMarketplace ? marketplaceLabel(reason.detectedMarketplace) : "",
        detectedKind: reason.detectedKind ? fileKindLabel(reason.detectedKind) : "",
        expectedKind: reason.expectedKind ? fileKindLabel(reason.expectedKind) : "",
      });
    case "wrong_marketplace":
      return t("payout.refused.wrongMarketplace", {
        file,
        detectedMarketplace: reason.detectedMarketplace ? marketplaceLabel(reason.detectedMarketplace) : "",
        expectedMarketplace: reason.expectedMarketplace ? marketplaceLabel(reason.expectedMarketplace) : "",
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
    case "conflicting_payout_total":
      return t("payout.refused.conflictingTotal", { file });
    case "cell_too_large":
      return t("payout.refused.cellTooLarge", { file });
    default:
      return t("payout.refused.generic", { file, code: reason.code });
  }
}

/** Derive an income file's statement date from the latest `paidAt` inside the file (never OS mtime). */
function latestOrderPaidAtMs(orders: readonly { readonly paidAt: number | null }[]): number | undefined {
  let latest: number | null = null;
  for (const o of orders) {
    if (typeof o.paidAt === "number" && Number.isFinite(o.paidAt)) {
      if (latest === null || o.paidAt > latest) latest = o.paidAt;
    }
  }
  return latest ?? undefined;
}

/** Check whether an optional summary metric column is absent across every loaded income file that reported present columns. */
function isSummaryFieldNotInFiles(
  files: readonly StoredIncomeFile[],
  candidateFields: readonly string[],
): boolean {
  if (files.length === 0) return false;
  if (!files.every((f) => Array.isArray(f.presentColumns) && f.presentColumns.length > 0)) {
    return false;
  }
  for (const f of files) {
    // Ledger-style exports (`one_row_per_fee`) carry refunds/discounts/support via `feeName` rows, not separate columns.
    if (f.presentColumns!.includes("feeName")) return false;
    for (const field of candidateFields) {
      if (f.presentColumns!.includes(field)) return false;
    }
  }
  return true;
}

/** Parse a non-negative baht text input (accepting `0`, `150`, `150.50`) into integer satang. */
function parseNonNegativeBaht(text: string): number | null {
  const trimmed = text.trim();
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!m) return null;
  const baht = Number(m[1]);
  const frac = Number((m[2] ?? "").padEnd(2, "0"));
  const satang = baht * 100 + frac;
  if (!Number.isSafeInteger(satang) || satang < 0) return null;
  return satang;
}

function satangToInput(satang: number | null): string {
  if (satang === null) return "";
  const baht = Math.floor(satang / 100);
  const rest = satang % 100;
  return rest === 0 ? String(baht) : `${baht}.${String(rest).padStart(2, "0")}`;
}

let nextFileSeq = 0;

export interface MoneyReceivedSectionProps {
  /** Optional reference clock for deterministic suggested-price period display in tests. */
  asOfMs?: number;
  /** Optional Library "Find something" query narrowing displayed products and mismatch rows. */
  searchQuery?: string;
  /** Reports loaded owner payout totals to the Online sellers summary hub (null when empty or signed out). */
  onSummaryChange?: (summary: MoneyHubSummary | null) => void;
}

export function MoneyReceivedSection({
  asOfMs,
  searchQuery,
  onSummaryChange,
}: MoneyReceivedSectionProps = {}) {
  const { shops } = useStore();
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
  const [retentionMonths, setRetentionMonths] = useState<number>(SELLER_PAYOUT_RETENTION_MONTHS);

  const [phase, setPhase] = useState<"loading" | "ready" | "reading" | "saving" | "damaged" | "error">("loading");
  const [dataWorkspace, setDataWorkspace] = useState<string | null>(null);
  const [damagedCode, setDamagedCode] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refusal, setRefusal] = useState<RefusalDetail | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [drill, setDrill] = useState<DrillSelection | null>(null);
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [costInput, setCostInput] = useState("");
  const [packingInput, setPackingInput] = useState("");
  const [wantedProfitInput, setWantedProfitInput] = useState("");
  const [costError, setCostError] = useState<string | null>(null);

  const genRef = useRef(0);
  const workspaceRef = useRef(scope.workspace);
  const sectionRef = useRef<HTMLElement | null>(null);
  const drillOpenerRef = useRef<HTMLElement | null>(null);
  const drillCloseRef = useRef<HTMLButtonElement | null>(null);
  const deleteOpenerRef = useRef<HTMLButtonElement | null>(null);
  const readIncomeRef = useRef<HTMLButtonElement | null>(null);
  const focusReadAfterDeleteRef = useRef(false);
  const costOpenerRef = useRef<HTMLElement | null>(null);
  const costInputRef = useRef<HTMLInputElement | null>(null);

  const resetLocalView = useCallback(() => {
    setDataWorkspace(null);
    setIncomeFiles([]);
    setOrderFiles([]);
    setCosts({});
    setDamagedCode(null);
    setLoadFailed(false);
    setRefusal(null);
    setErrorMsg(null);
    setStatusMsg(null);
    setConfirmDelete(false);
    setDrill(null);
    setEditingSku(null);
    setCostError(null);
  }, []);

  // Listen for chat redirects asking to open Money Received.
  useEffect(() => {
    const applySignal = (blocked: boolean) => {
      setChatNotice(blocked);
      sectionRef.current?.scrollIntoView?.({ block: "start" });
      sectionRef.current?.focus?.();
    };
    const pending = consumePendingMoneyReceivedSignal();
    if (pending) applySignal(pending.blockedSpreadsheet || pending.fromChat);
    return subscribeMoneyReceivedOpen((sig) => {
      applySignal(sig.blockedSpreadsheet || sig.fromChat);
    });
  }, []);

  // Clear all state immediately on deliberate sign-out so nothing remains rendered.
  useEffect(() => {
    return onSellerPayoutSignOut(() => {
      genRef.current += 1;
      resetLocalView();
      setChatNotice(false);
      setPhase("ready");
    });
  }, [resetLocalView]);

  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => onSellerPayoutDataChanged((src) => {
    if (src !== "payout") setReloadTick((n) => n + 1);
  }), []);

  // Synchronize roles and load workspace data whenever workspace or ownership changes.
  useEffect(() => {
    workspaceRef.current = scope.workspace;
    genRef.current += 1;
    const myGen = genRef.current;
    const myWs = scope.workspace;
    resetLocalView();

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
        if (loaded.status === "empty") {
          setRetentionMonths(loaded.retentionMonths);
          setDataWorkspace(myWs);
          setPhase("ready");
        } else if (loaded.status === "damaged") {
          setDamagedCode(loaded.code);
          setDataWorkspace(myWs);
          setPhase("damaged");
        } else {
          setIncomeFiles(loaded.state.incomeFiles);
          setOrderFiles(loaded.state.orderFiles);
          setCosts(loaded.state.costs);
          setRetentionMonths(loaded.state.retentionMonths);
          setDataWorkspace(myWs);
          setPhase("ready");
        }
      } catch {
        if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
        setLoadFailed(true);
        setErrorMsg(t("payout.loadFailed"));
        setDataWorkspace(myWs);
        setPhase("error");
      }
    })();
  }, [scope.workspace, scope.owner, scope.pending, rolesKey, connected, resetLocalView, reloadTick]);

  // Move focus into newly opened cost editor or drill-down panel for keyboard and screen-reader users.
  useEffect(() => {
    if (editingSku) costInputRef.current?.focus();
  }, [editingSku]);

  useEffect(() => {
    if (drill) drillCloseRef.current?.focus();
  }, [drill]);

  // After delete completes and React re-enables the primary Read button, relocate keyboard focus cleanly.
  useEffect(() => {
    if (!focusReadAfterDeleteRef.current || phase !== "ready") return;
    focusReadAfterDeleteRef.current = false;
    (readIncomeRef.current ?? sectionRef.current)?.focus();
  }, [phase]);

  // Single Escape handler closing only the topmost open panel (`confirmDelete` > `editingSku` > `drill`).
  useEffect(() => {
    if (!confirmDelete && !editingSku && !drill) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (confirmDelete) {
        setConfirmDelete(false);
        deleteOpenerRef.current?.focus();
      } else if (editingSku) {
        setEditingSku(null);
        setCostError(null);
        costOpenerRef.current?.focus();
      } else if (drill) {
        setDrill(null);
        drillOpenerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDelete, editingSku, drill]);

  const closeDrill = useCallback(() => {
    setDrill(null);
    drillOpenerRef.current?.focus();
  }, []);

  const openDrill = useCallback((selection: DrillSelection, opener: HTMLElement | null) => {
    drillOpenerRef.current = opener;
    setDrill(selection);
  }, []);

  const persistState = useCallback(
    async (
      nextIncome: readonly StoredIncomeFile[],
      nextOrders: readonly StoredOrderFile[],
      nextCosts: Readonly<Record<string, ProductCost>>,
      myGen: number,
      myWs: string,
    ): Promise<SellerPayoutStoreState | null> => {
      const payoutHost = getSellerPayoutHost();
      await syncSellerRoles(payoutHost, shops, connected);
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return null;
      const saved = await payoutHost.save({
        workspace: myWs,
        role: "owner",
        incomeFiles: nextIncome,
        orderFiles: nextOrders,
        costs: nextCosts,
      });
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return null;
      emitSellerPayoutDataChanged("payout");
      return saved;
    },
    [shops, connected],
  );

  const handleReadFile = useCallback(
    async (expectedKind: SellerFileKind) => {
      if (!scope.owner || scope.pending || phase === "damaged" || loadFailed) return;
      genRef.current += 1;
      const myGen = genRef.current;
      const myWs = scope.workspace;
      const prevPhase = phase === "error" ? "ready" : phase;
      const prevIncome = incomeFiles;
      const prevOrders = orderFiles;
      const prevCosts = costs;

      setPhase("reading");
      setRefusal(null);
      setErrorMsg(null);
      setStatusMsg(t("payout.reading"));
      setDrill(null);
      setConfirmDelete(false);

      let outcome;
      try {
        const payoutHost = getSellerPayoutHost();
        await syncSellerRoles(payoutHost, shops, connected);
        if (genRef.current !== myGen || workspaceRef.current !== myWs) return;

        outcome = await getSellerFilesHost().readFile({
          workspace: myWs,
          role: "owner",
          expectedKind,
        });
      } catch {
        if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
        // A failed read must hide any stale totals (never showing old numbers or ฿0.00).
        setErrorMsg(t("payout.readFailed"));
        setStatusMsg(null);
        setPhase("error");
        return;
      }
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;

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
      nextFileSeq += 1;
      const importedAt = asOfMs ?? Date.now();
      const fileId = `${expectedKind}-${importedAt}-${nextFileSeq}`;

      let nextIncome = prevIncome;
      let nextOrders = prevOrders;
      if (ok.fileKind === "income") {
        const statementAt = latestOrderPaidAtMs(ok.paidOrders);
        const entry: StoredIncomeFile = {
          fileId,
          fileName: ok.fileName,
          importedAt,
          ...(statementAt !== undefined ? { statementAt } : {}),
          mapId: ok.mapId,
          marketplace: ok.marketplace,
          checked: ok.checked,
          source: ok.source,
          ...(ok.presentColumns ? { presentColumns: [...ok.presentColumns] } : {}),
          unmappedHeaders: [...ok.unmappedHeaders],
          hasExplicitPayoutTotal: ok.hasExplicitPayoutTotal,
          orders: [...ok.paidOrders],
        };
        nextIncome = [...prevIncome, entry];
      } else {
        const entry: StoredOrderFile = {
          fileId,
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
        nextOrders = [...prevOrders, entry];
      }

      setPhase("saving");
      try {
        const saved = await persistState(nextIncome, nextOrders, prevCosts, myGen, myWs);
        if (!saved) return;
        setIncomeFiles(saved.incomeFiles);
        setOrderFiles(saved.orderFiles);
        setCosts(saved.costs);
        setRetentionMonths(saved.retentionMonths);
        setDamagedCode(null);
        setStatusMsg(
          t("payout.filesLoaded", {
            income: saved.incomeFiles.length,
            orders: saved.orderFiles.length,
          }),
        );
        setPhase("ready");
      } catch {
        if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
        setIncomeFiles(prevIncome);
        setOrderFiles(prevOrders);
        setCosts(prevCosts);
        setErrorMsg(t("payout.saveFailed"));
        setStatusMsg(null);
        setPhase(prevPhase);
      }
    },
    [scope.owner, scope.pending, scope.workspace, phase, loadFailed, incomeFiles, orderFiles, costs, shops, connected, persistState, asOfMs],
  );

  const reconciled = useMemo(() => {
    if (incomeFiles.length === 0 && orderFiles.length === 0) return null;
    return reconcilePayouts({
      files: incomeFiles.map((f) => ({
        fileId: f.fileId,
        fileName: f.fileName,
        importedAt: f.importedAt,
        ...(f.statementAt !== undefined ? { statementAt: f.statementAt } : {}),
        hasExplicitPayoutTotal: f.hasExplicitPayoutTotal,
        orders: f.orders,
      })),
      orderFiles: orderFiles.map((f) => ({
        fileId: f.fileId,
        fileName: f.fileName,
        importedAt: f.importedAt,
        ...(f.exportedAt !== undefined ? { exportedAt: f.exportedAt } : {}),
        lines: f.lines,
      })),
      costs,
    });
  }, [incomeFiles, orderFiles, costs]);

  const activeConflictingRepeats = useMemo(() => {
    if (!reconciled) return [];
    const excluded = new Set<OrderKey>();
    for (const m of reconciled.doesNotAddUp) {
      if (m.key && (m.reason === "inferred_cross_file_conflict" || m.reason === "duplicate_in_file")) {
        excluded.add(m.key);
      }
    }
    return reconciled.conflictingRepeats.filter((r) => !excluded.has(r.key));
  }, [reconciled]);

  const verifiedByKey = useMemo(() => {
    const map = new Map<OrderKey, VerifiedOrder>();
    if (!reconciled) return map;
    for (const v of reconciled.verifiedOrders) map.set(v.key, v);
    return map;
  }, [reconciled]);

  const uncheckedMaps = useMemo(() => {
    const names = new Set<string>();
    for (const f of incomeFiles) if (!f.checked) names.add(f.mapId);
    for (const f of orderFiles) if (!f.checked) names.add(f.mapId);
    return [...names];
  }, [incomeFiles, orderFiles]);

  const allUnmappedHeaders = useMemo(() => {
    const set = new Set<string>();
    for (const f of incomeFiles) for (const h of f.unmappedHeaders) set.add(h);
    for (const f of orderFiles) for (const h of f.unmappedHeaders) set.add(h);
    return [...set];
  }, [incomeFiles, orderFiles]);

  const marketplaceComparison = useMemo(
    () => (reconciled ? compareMarketplaces(reconciled) : []),
    [reconciled],
  );

  const normalizedQuery = (searchQuery ?? "").trim().toLowerCase();

  const visibleProducts = useMemo(() => {
    if (!reconciled) return [];
    if (!normalizedQuery) return reconciled.products;
    return reconciled.products.filter(
      (row) =>
        row.productName.toLowerCase().includes(normalizedQuery) ||
        row.sku.toLowerCase().includes(normalizedQuery),
    );
  }, [reconciled, normalizedQuery]);

  const visibleMismatches = useMemo(() => {
    if (!reconciled) return [];
    if (!normalizedQuery) return reconciled.doesNotAddUp;
    return reconciled.doesNotAddUp.filter(
      (item) =>
        item.order.orderId.toLowerCase().includes(normalizedQuery) ||
        item.fileName.toLowerCase().includes(normalizedQuery) ||
        marketplaceLabel(item.order.marketplace).toLowerCase().includes(normalizedQuery),
    );
  }, [reconciled, normalizedQuery]);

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
        verifiedOrders: 0,
        paidOutSatang: 0,
        feeRateBasisPoints: null,
      });
      return;
    }
    if (phase === "damaged" || phase === "error" || loadFailed || refusal !== null) {
      onSummaryChange({
        workspace: scope.workspace,
        status: "error",
        verifiedOrders: 0,
        paidOutSatang: 0,
        feeRateBasisPoints: null,
      });
      return;
    }
    if (incomeFiles.length === 0 && orderFiles.length === 0) {
      onSummaryChange({
        workspace: scope.workspace,
        status: "empty",
        verifiedOrders: 0,
        paidOutSatang: 0,
        feeRateBasisPoints: null,
      });
      return;
    }
    if (!reconciled || reconciled.verifiedOrders.length === 0) {
      onSummaryChange({
        workspace: scope.workspace,
        status: "no_verified",
        verifiedOrders: 0,
        paidOutSatang: 0,
        feeRateBasisPoints: null,
      });
      return;
    }
    const netAfterDiscount =
      BigInt(Math.trunc(reconciled.summary.grossSatang)) -
      BigInt(Math.trunc(reconciled.summary.sellerDiscountSatang));
    const feeRateBasisPoints = computeFeeRateBasisPoints(reconciled.summary.netFeesSatang, netAfterDiscount);
    onSummaryChange({
      workspace: scope.workspace,
      status: "ready",
      verifiedOrders: reconciled.verifiedOrders.length,
      paidOutSatang: reconciled.summary.paidOutSatang,
      feeRateBasisPoints,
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
    reconciled,
    incomeFiles.length,
    orderFiles.length,
  ]);

  const openCostEditor = useCallback(
    (row: ProductProfitRow, opener: HTMLElement | null) => {
      costOpenerRef.current = opener;
      const existing = costs[row.sku];
      setEditingSku(row.sku);
      setCostInput(satangToInput(existing?.productCostSatang ?? null));
      setPackingInput(satangToInput(existing?.packingCostSatang ?? null));
      setWantedProfitInput("");
      setCostError(null);
    },
    [costs],
  );

  const closeCostEditor = useCallback(() => {
    setEditingSku(null);
    setCostError(null);
    costOpenerRef.current?.focus();
  }, []);

  const saveEditedCost = useCallback(async () => {
    if (!editingSku || !scope.owner) return;
    const prod = parseNonNegativeBaht(costInput);
    const pack = parseNonNegativeBaht(packingInput);
    if (prod === null || pack === null) {
      setCostError(t("payout.products.badCostInput"));
      return;
    }

    genRef.current += 1;
    const myGen = genRef.current;
    const myWs = scope.workspace;
    const prevCosts = costs;
    const nextCosts: Record<string, ProductCost> = {
      ...prevCosts,
      [editingSku]: { productCostSatang: prod, packingCostSatang: pack },
    };

    setPhase("saving");
    setCostError(null);
    setErrorMsg(null);
    try {
      const saved = await persistState(incomeFiles, orderFiles, nextCosts, myGen, myWs);
      if (!saved) return;
      setCosts(saved.costs);
      setPhase("ready");
      setEditingSku(null);
      costOpenerRef.current?.focus();
    } catch {
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
      setCosts(prevCosts);
      setCostError(t("payout.saveFailed"));
      setPhase("ready");
    }
  }, [editingSku, scope.owner, scope.workspace, costInput, packingInput, costs, incomeFiles, orderFiles, persistState]);

  const handleDeleteAll = useCallback(async () => {
    if (!scope.owner) return;
    genRef.current += 1;
    const myGen = genRef.current;
    const myWs = scope.workspace;

    setPhase("saving");
    setErrorMsg(null);
    try {
      const payoutHost = getSellerPayoutHost();
      await syncSellerRoles(payoutHost, shops, connected);
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
      await payoutHost.deleteAll(myWs, "owner");
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
      emitSellerPayoutDataChanged("payout");
      resetLocalView();
      setDataWorkspace(myWs);
      setStatusMsg(t("payout.deleted"));
      focusReadAfterDeleteRef.current = true;
      setPhase("ready");
    } catch {
      if (genRef.current !== myGen || workspaceRef.current !== myWs) return;
      setErrorMsg(t("payout.deleteFailed"));
      setPhase("ready");
    }
  }, [scope.owner, scope.workspace, shops, connected, resetLocalView]);

  const handleExportCsv = useCallback(async () => {
    if (!scope.owner || !reconciled) return;
    const parts: string[] = [];
    if (reconciled.products.length > 0) {
      parts.push(payoutProductsCsv(reconciled.products));
    }
    parts.push(payoutOrdersCsv(reconciled.verifiedOrders, reconciled.doesNotAddUp));
    const csv = parts.join("\r\n\r\n");
    try {
      const res = await getSellerPayoutHost().exportCsv("manut-money-received.csv", csv);
      setStatusMsg(res === "saved" ? t("payout.exported") : t("payout.exportCancelled"));
    } catch {
      setErrorMsg(t("payout.exportFailed"));
    }
  }, [scope.owner, reconciled]);

  const editingSuggestion = useMemo(() => {
    if (!editingSku || !reconciled) return null;
    const prod = parseNonNegativeBaht(costInput);
    const pack = parseNonNegativeBaht(packingInput);
    const wanted = wantedProfitInput.trim() === "" ? 0 : parseNonNegativeBaht(wantedProfitInput);
    if (wanted === null) return null;
    return suggestProductPrice({
      reconciled,
      sku: editingSku,
      cost: { productCostSatang: prod, packingCostSatang: pack },
      wantedProfitSatang: wanted,
      asOfMs: asOfMs ?? Date.now(),
    });
  }, [editingSku, reconciled, costInput, packingInput, wantedProfitInput, asOfMs]);

  const busy = phase === "loading" || phase === "reading" || phase === "saving";
  const hasData = incomeFiles.length > 0 || orderFiles.length > 0;
  // Rule: a failed or refused read shows NO total (never ฿0.00).
  const showNumbers = scope.owner && !scope.pending && refusal === null && phase !== "damaged" && phase !== "error" && hasData && reconciled !== null;

  const tonName = memberName("ton");

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="mp-section"
      aria-labelledby="mp-heading"
      data-testid="money-received-section"
      data-phase={phase}
      data-has-refusal={refusal ? "1" : "0"}
      data-owner={scope.owner ? "1" : "0"}
    >
      <div className="mp-head">
        <div className="mp-title-group">
          <div className="mp-title-row">
            <h2 id="mp-heading" className="mp-title">
              {t("payout.title")}
            </h2>
            <span className="mp-ton-badge" data-testid="mp-ton-badge">
              {t("payout.byTon", { name: tonName })}
            </span>
          </div>
          <p className="mp-sub">{t("payout.subtitle")}</p>
          <p className="mp-retention" data-testid="mp-retention">
            {t("payout.retention", { months: retentionMonths })}
          </p>
        </div>
      </div>

      {chatNotice && (
        <div className="mp-banner mp-banner-info" role="status" data-testid="mp-chat-notice">
          <p>{t("payout.chatRedirect")}</p>
        </div>
      )}

      {scope.pending && (
        <p className="mp-status-line" role="status" data-testid="mp-loading">
          {t("payout.loading")}
        </p>
      )}

      {!scope.pending && !scope.owner && (
        <div className="mp-banner mp-banner-warn" role="alert" data-testid="mp-owner-only">
          <p className="mp-banner-title">{t("payout.ownerOnlyTitle")}</p>
          <p>{t("payout.ownerOnlyBody")}</p>
        </div>
      )}

      {!scope.pending && scope.owner && (
        <>
          <div className="mp-actions">
            <button
              ref={readIncomeRef}
              type="button"
              className="btn dark"
              disabled={busy || phase === "damaged" || loadFailed}
              onClick={() => void handleReadFile("income")}
              data-testid="mp-read-income"
            >
              {t("payout.readIncome")}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || phase === "damaged" || loadFailed}
              onClick={() => void handleReadFile("orders")}
              data-testid="mp-read-orders"
            >
              {t("payout.readOrders")}
            </button>
            {showNumbers && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void handleExportCsv()}
                data-testid="mp-export-csv"
              >
                {t("payout.exportCsv")}
              </button>
            )}
            {(hasData || phase === "damaged") && (
              <button
                ref={deleteOpenerRef}
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                data-testid="mp-delete-all"
              >
                {t("payout.deleteAll")}
              </button>
            )}
          </div>

          <p className="mp-status-line" role="status" aria-live="polite" data-testid="mp-status">
            {phase === "reading"
              ? t("payout.reading")
              : phase === "saving"
                ? t("payout.saving")
                : phase === "loading"
                  ? t("payout.loading")
                  : (statusMsg ?? "")}
          </p>

          {confirmDelete && (
            <div className="mp-confirm-bar" role="alertdialog" aria-label={t("payout.deleteConfirm")} data-testid="mp-delete-confirm">
              <span>{t("payout.deleteConfirm")}</span>
              <div className="mp-confirm-btns">
                <button
                  type="button"
                  className="btn dark"
                  disabled={busy}
                  onClick={() => void handleDeleteAll()}
                  data-testid="mp-delete-yes"
                >
                  {t("payout.deleteYes")}
                </button>
                <button
                  type="button"
                  className="btn"
                  autoFocus
                  disabled={busy}
                  onClick={() => {
                    setConfirmDelete(false);
                    deleteOpenerRef.current?.focus();
                  }}
                  data-testid="mp-delete-no"
                >
                  {t("payout.deleteNo")}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="mp-banner mp-banner-err" role="alert" data-testid="mp-error">
              <p>{errorMsg}</p>
            </div>
          )}

          {phase === "damaged" && damagedCode && (
            <div className="mp-banner mp-banner-err" role="alert" data-testid="mp-damaged">
              <p>{t("payout.damaged", { reason: damagedReason(damagedCode) })}</p>
            </div>
          )}

          {refusal && (
            <div className="mp-banner mp-banner-err" role="alert" data-testid="mp-refusal" data-code={refusal.code}>
              <p className="mp-banner-title">{t("payout.refused.title")}</p>
              <p>{refusalMessage(refusal)}</p>
              <p>{t("payout.refused.noTotal")}</p>
            </div>
          )}

          {!busy && !hasData && !refusal && phase === "ready" && (
            <div className="mp-empty-box" data-testid="mp-empty">
              <p className="mp-banner-title">{t("payout.emptyTitle")}</p>
              <p className="mp-note">{t("payout.emptyBody")}</p>
            </div>
          )}

          {showNumbers && reconciled && (
            <>
              {uncheckedMaps.length > 0 && (
                <div className="mp-banner mp-banner-warn" role="note" data-testid="mp-unchecked-banner">
                  <p className="mp-banner-title">{t("payout.uncheckedTitle")}</p>
                  <p>{t("payout.uncheckedBody", { maps: uncheckedMaps.join(", ") })}</p>
                </div>
              )}

              {incomeFiles.some((f) => !f.hasExplicitPayoutTotal) && (
                <div className="mp-banner mp-banner-warn" role="note" data-testid="mp-no-explicit-total">
                  <p>{t("payout.noExplicitTotalBanner")}</p>
                </div>
              )}

              {activeConflictingRepeats.length > 0 && (
                <div className="mp-banner mp-banner-warn" role="note" data-testid="mp-repeats-banner">
                  <p>{t("payout.repeatsNotice", { count: activeConflictingRepeats.length })}</p>
                  <button
                    type="button"
                    className="mp-link-btn"
                    onClick={(e) =>
                      openDrill(
                        {
                          kind: "repeats",
                          label: t("payout.repeatsTitle"),
                          items: activeConflictingRepeats,
                        },
                        e.currentTarget,
                      )
                    }
                    data-testid="mp-repeats-open"
                  >
                    {t("payout.repeatsAction")}
                  </button>
                </div>
              )}

              {/* Loaded files summary (item U12) */}
              {(incomeFiles.length > 0 || orderFiles.length > 0) && (
                <div className="mp-block" data-testid="mp-loaded-files">
                  <h3 className="mp-block-title">{t("libui.payout.filesTitle")}</h3>
                  <p className="mp-note">{t("libui.payout.filesPrivacy")}</p>
                  <ul className="mp-files-list">
                    {incomeFiles.map((f) => (
                      <li key={f.fileId} className="mp-file-item" data-testid="mp-loaded-file-row">
                        <span className="mp-file-name">{f.fileName}</span>
                        <span className="mp-note">
                          {`${marketplaceLabel(f.marketplace)} · ${fileKindLabel("income")}`}
                        </span>
                      </li>
                    ))}
                    {orderFiles.map((f) => (
                      <li key={f.fileId} className="mp-file-item" data-testid="mp-loaded-file-row">
                        <span className="mp-file-name">{f.fileName}</span>
                        <span className="mp-note">
                          {`${marketplaceLabel(f.marketplace)} · ${fileKindLabel("orders")}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Marketplace comparison (item U12): compares only marketplaces whose income files were read. */}
              {marketplaceComparison.length >= 2 && (
                <div className="mp-block" data-testid="mp-market-compare">
                  <h3 className="mp-block-title">{t("libui.payout.compareTitle")}</h3>
                  <p className="mp-note">{t("libui.payout.compareNote")}</p>
                  <div className="mp-table-wrap">
                    <table className="mp-table">
                      <thead>
                        <tr>
                          <th scope="col">{t("libui.payout.compare.colMkt")}</th>
                          <th scope="col" className="mp-num">
                            {t("libui.payout.compare.colOrders")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("libui.payout.compare.colNet")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("libui.payout.compare.colFees")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("libui.payout.compare.colRate")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {marketplaceComparison.map((row) => (
                          <tr key={row.marketplace} data-testid={`mp-compare-row-${row.marketplace}`}>
                            <td>{marketplaceLabel(row.marketplace)}</td>
                            <td className="mp-num">{row.verifiedOrders}</td>
                            <td className="mp-num">{formatSignedMoney(row.paidOutSatang, { always: true })}</td>
                            <td className="mp-num">{formatSignedMoney(row.totalFeesSatang, { always: true })}</td>
                            <td className="mp-num">
                              {row.feeRateBasisPoints !== null
                                ? `${formatBasisPointsPercent(row.feeRateBasisPoints, 2)}%`
                                : "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 1. Money received and what was taken */}
              <div className="mp-block" data-testid="mp-summary">
                <h3 className="mp-block-title">{t("payout.section.summary")}</h3>
                {reconciled.verifiedOrders.length === 0 ? (
                  <p className="mp-note" data-testid="mp-no-verified">
                    {t("payout.noVerified")}
                  </p>
                ) : (
                  <div className="mp-metrics">
                    {(
                      [
                        {
                          id: "paidOut",
                          label: t("payout.metric.paidOut"),
                          val: formatSignedMoney(reconciled.summary.paidOutSatang, { always: true }),
                          primary: true,
                          keys: reconciled.verifiedOrders.map((o) => o.key),
                        },
                        {
                          id: "gross",
                          label: t("payout.metric.gross"),
                          val: formatMoney(reconciled.summary.grossSatang, { always: true }),
                          primary: false,
                          keys: reconciled.verifiedOrders.filter((o) => o.order.grossSatang > 0).map((o) => o.key),
                        },
                        {
                          id: "sellerDiscount",
                          label: t("payout.metric.sellerDiscount"),
                          val: isSummaryFieldNotInFiles(incomeFiles, ["sellerDiscount", "sellerVoucher"])
                            ? t("payout.notInFile")
                            : formatMoney(reconciled.summary.sellerDiscountSatang, { always: true }),
                          primary: false,
                          keys: reconciled.verifiedOrders
                            .filter((o) => o.order.sellerDiscountSatang > 0)
                            .map((o) => o.key),
                        },
                        {
                          id: "refunds",
                          label: t("payout.metric.refunds"),
                          val: isSummaryFieldNotInFiles(incomeFiles, ["refund"])
                            ? t("payout.notInFile")
                            : formatMoney(reconciled.summary.refundSatang, { always: true }),
                          primary: false,
                          keys: reconciled.verifiedOrders.filter((o) => o.order.refundSatang > 0).map((o) => o.key),
                        },
                        {
                          id: "platformSupport",
                          label: t("payout.metric.platformSupport"),
                          val: isSummaryFieldNotInFiles(incomeFiles, ["platformSupport"])
                            ? t("payout.notInFile")
                            : formatMoney(reconciled.summary.platformSupportSatang, { always: true }),
                          primary: false,
                          keys: reconciled.verifiedOrders
                            .filter((o) => o.order.platformSupportSatang > 0)
                            .map((o) => o.key),
                        },
                        {
                          id: "buyerShipping",
                          label: t("payout.metric.buyerShipping"),
                          val: isSummaryFieldNotInFiles(incomeFiles, ["buyerShipping"])
                            ? t("payout.notInFile")
                            : formatMoney(reconciled.summary.buyerShippingSatang, { always: true }),
                          primary: false,
                          keys: reconciled.verifiedOrders
                            .filter((o) => o.order.buyerShippingSatang > 0)
                            .map((o) => o.key),
                        },
                        {
                          id: "fees",
                          label: t("payout.metric.fees"),
                          val: formatSignedMoney(reconciled.summary.netFeesSatang, { always: true }),
                          primary: false,
                          keys: reconciled.verifiedOrders.filter((o) => o.order.fees.length > 0).map((o) => o.key),
                        },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`mp-metric-btn${m.primary ? " mp-metric-primary" : ""}`}
                        onClick={(e) =>
                          openDrill({ kind: "verified", label: m.label, keys: m.keys }, e.currentTarget)
                        }
                        data-testid={`mp-metric-${m.id}`}
                      >
                        <span className="mp-metric-label">{m.label}</span>
                        <span className="mp-metric-val">{m.val}</span>
                        <span className="mp-metric-meta">
                          {t("payout.metric.ordersCount", { count: m.keys.length })}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Fees by kind (largest first) */}
              <div className="mp-block" data-testid="mp-fees">
                <h3 className="mp-block-title">{t("payout.section.fees")}</h3>
                {reconciled.feesByKind.length === 0 ? (
                  <p className="mp-note">{t("payout.noFees")}</p>
                ) : (
                  <div className="mp-table-wrap">
                    <table className="mp-table">
                      <thead>
                        <tr>
                          <th scope="col">{t("payout.fee.colKind")}</th>
                          <th scope="col" className="mp-num">
                            {t("payout.fee.colOrders")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("payout.fee.colNet")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {reconciled.feesByKind.map((row) => {
                          const label = feeLabel(row);
                          const rowKey = `${row.kind}:${row.label ?? ""}`;
                          return (
                            <tr key={rowKey} data-testid={`mp-fee-row-${row.kind}`}>
                              <td>{label}</td>
                              <td className="mp-num">
                                <button
                                  type="button"
                                  className="mp-link-btn"
                                  aria-label={`${label}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                  onClick={(e) =>
                                    openDrill(
                                      { kind: "verified", label, keys: row.orderKeys },
                                      e.currentTarget,
                                    )
                                  }
                                  data-testid={`mp-fee-open-${row.kind}`}
                                >
                                  {row.orderKeys.length}
                                </button>
                              </td>
                              <td className="mp-num">
                                <button
                                  type="button"
                                  className="mp-link-btn"
                                  aria-label={`${label} ${formatSignedMoney(row.netSatang, { always: true })}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                  onClick={(e) =>
                                    openDrill(
                                      { kind: "verified", label, keys: row.orderKeys },
                                      e.currentTarget,
                                    )
                                  }
                                  data-testid={`mp-fee-amount-${row.kind}`}
                                >
                                  {formatSignedMoney(row.netSatang, { always: true })}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 3. Products that lose money + profit by product */}
              <div className="mp-block" data-testid="mp-losing">
                <h3 className="mp-block-title">{t("payout.section.losing")}</h3>
                {reconciled.hasOrderLines && reconciled.unmatchedOrderKeys.length > 0 && (
                  <div className="mp-banner mp-banner-warn" role="note" data-testid="mp-unattributed-banner">
                    <p>
                      {t("payout.unattributedNotice", {
                        count: reconciled.unmatchedOrderKeys.length,
                        mismatch: reconciled.lineMismatchOrders.length,
                        multiRefund: reconciled.multiLineRefundOrderKeys.length,
                        missing: Math.max(
                          0,
                          reconciled.unmatchedOrderKeys.length -
                            reconciled.lineMismatchOrders.length -
                            reconciled.multiLineRefundOrderKeys.length,
                        ),
                      })}
                    </p>
                    <button
                      type="button"
                      className="mp-link-btn"
                      aria-label={t("payout.drill.openOrders", { count: reconciled.unmatchedOrderKeys.length })}
                      onClick={(e) =>
                        openDrill(
                          {
                            kind: "verified",
                            label: t("payout.unattributedTitle"),
                            keys: reconciled.unmatchedOrderKeys,
                          },
                          e.currentTarget,
                        )
                      }
                      data-testid="mp-unattributed-open"
                    >
                      {t("payout.unattributedOpen")}
                    </button>
                  </div>
                )}
                {!reconciled.hasOrderLines ? (
                  <p className="mp-note" data-testid="mp-need-orders">
                    {t("payout.products.needOrders")}
                  </p>
                ) : reconciled.losingProducts.length === 0 ? (
                  <p className="mp-note" data-testid="mp-no-losing">
                    {reconciled.unmatchedOrderKeys.length > 0
                      ? t("payout.losing.noneWithUnattributed", { count: reconciled.unmatchedOrderKeys.length })
                      : t("payout.losing.none")}
                  </p>
                ) : (
                  <div className="mp-table-wrap">
                    <table className="mp-table">
                      <thead>
                        <tr>
                          <th scope="col">{t("payout.products.colProduct")}</th>
                          <th scope="col" className="mp-num">
                            {t("payout.products.colUnits")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("payout.products.colProfit")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {reconciled.losingProducts.map((row) => {
                          const lossDisplay = formatSignedMoney(row.profitSatang ?? row.afterFeesSatang, { always: true });
                          return (
                            <tr key={`loss-${row.sku}`} data-testid={`mp-loss-row-${row.sku}`}>
                              <td>
                                <div>{row.productName}</div>
                                {row.costStatus !== "set" && (
                                  <span className="mp-tag">{t("payout.products.lossAfterFees")}</span>
                                )}
                              </td>
                              <td className="mp-num">
                                <button
                                  type="button"
                                  className="mp-link-btn"
                                  aria-label={`${row.productName}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                  onClick={(e) =>
                                    openDrill(
                                      { kind: "verified", label: row.productName, keys: row.orderKeys },
                                      e.currentTarget,
                                    )
                                  }
                                >
                                  {row.unitCount}
                                </button>
                              </td>
                              <td className="mp-num mp-loss">
                                <button
                                  type="button"
                                  className="mp-link-btn mp-loss"
                                  aria-label={`${row.productName} ${lossDisplay}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                  onClick={(e) =>
                                    openDrill(
                                      { kind: "verified", label: row.productName, keys: row.orderKeys },
                                      e.currentTarget,
                                    )
                                  }
                                >
                                  {lossDisplay}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {reconciled.hasOrderLines && reconciled.products.length > 0 && (
                <div className="mp-block" data-testid="mp-products">
                  <h3 className="mp-block-title">{t("payout.section.products")}</h3>
                  {visibleProducts.length === 0 && normalizedQuery ? (
                    <p className="mp-note" data-testid="mp-products-nomatch">
                      {t("libui.payout.noMatchSearch", { query: searchQuery?.trim() ?? "" })}
                    </p>
                  ) : (
                  <div className="mp-table-wrap">
                    <table className="mp-table">
                      <thead>
                        <tr>
                          <th scope="col">{t("payout.products.colProduct")}</th>
                          <th scope="col" className="mp-num">
                            {t("payout.products.colUnits")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("payout.products.colAfterFees")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("payout.products.colCost")}
                          </th>
                          <th scope="col" className="mp-num">
                            {t("payout.products.colProfit")}
                          </th>
                          <th scope="col">{t("payout.products.colActions")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleProducts.map((row) => (
                          <tr key={row.sku} data-testid={`mp-product-row-${row.sku}`}>
                            <td>
                              <div>{row.productName}</div>
                              <span className="mp-tag">{row.sku}</span>
                            </td>
                            <td className="mp-num">
                              <button
                                type="button"
                                className="mp-link-btn"
                                aria-label={`${row.productName}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                onClick={(e) =>
                                  openDrill(
                                    { kind: "verified", label: row.productName, keys: row.orderKeys },
                                    e.currentTarget,
                                  )
                                }
                                data-testid={`mp-product-open-${row.sku}`}
                              >
                                {row.unitCount}
                              </button>
                            </td>
                            <td className="mp-num">
                              <button
                                type="button"
                                className="mp-link-btn"
                                aria-label={`${row.productName} ${formatSignedMoney(row.afterFeesSatang, { always: true })}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                onClick={(e) =>
                                  openDrill(
                                    { kind: "verified", label: row.productName, keys: row.orderKeys },
                                    e.currentTarget,
                                  )
                                }
                              >
                                {formatSignedMoney(row.afterFeesSatang, { always: true })}
                              </button>
                            </td>
                            <td className="mp-num" data-testid={`mp-product-cost-${row.sku}`}>
                              {row.costStatus === "set" && row.totalCostSatang !== null ? (
                                <button
                                  type="button"
                                  className="mp-link-btn"
                                  aria-label={`${row.productName} ${formatMoney(row.totalCostSatang, { always: true })}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                  onClick={(e) =>
                                    openDrill(
                                      { kind: "verified", label: row.productName, keys: row.orderKeys },
                                      e.currentTarget,
                                    )
                                  }
                                >
                                  {formatMoney(row.totalCostSatang, { always: true })}
                                </button>
                              ) : row.costStatus === "invalid_cost" ? (
                                t("payout.products.invalidCost")
                              ) : (
                                t("payout.products.costNotSet")
                              )}
                            </td>
                            <td
                              className={`mp-num${row.isLosingMoney ? " mp-loss" : ""}`}
                              data-testid={`mp-product-profit-${row.sku}`}
                            >
                              {row.costStatus === "set" && row.profitSatang !== null ? (
                                <button
                                  type="button"
                                  className={`mp-link-btn${row.isLosingMoney ? " mp-loss" : ""}`}
                                  aria-label={`${row.productName} ${formatSignedMoney(row.profitSatang, { always: true })}: ${t("payout.drill.openOrders", { count: row.orderKeys.length })}`}
                                  onClick={(e) =>
                                    openDrill(
                                      { kind: "verified", label: row.productName, keys: row.orderKeys },
                                      e.currentTarget,
                                    )
                                  }
                                >
                                  {formatSignedMoney(row.profitSatang, { always: true })}
                                </button>
                              ) : (
                                t("payout.products.afterFeesLabel")
                              )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn ghost"
                                onClick={(e) => openCostEditor(row, e.currentTarget)}
                                data-testid={`mp-edit-cost-${row.sku}`}
                              >
                                {t("payout.products.editCost")}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  )}

                  {editingSku && (
                    <div className="mp-cost-form" role="region" aria-label={t("payout.products.editCost")} data-testid="mp-cost-form">
                      <strong>{editingSku}</strong>
                      <div className="mp-cost-grid">
                        <label className="mp-field">
                          <span>{t("payout.products.costLabel")}</span>
                          <input
                            ref={costInputRef}
                            type="text"
                            inputMode="decimal"
                            value={costInput}
                            onChange={(e) => setCostInput(e.target.value)}
                            data-testid="mp-cost-input"
                          />
                        </label>
                        <label className="mp-field">
                          <span>{t("payout.products.packingLabel")}</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={packingInput}
                            onChange={(e) => setPackingInput(e.target.value)}
                            data-testid="mp-packing-input"
                          />
                        </label>
                        <label className="mp-field">
                          <span>{t("payout.products.wantedProfitLabel")}</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={wantedProfitInput}
                            onChange={(e) => setWantedProfitInput(e.target.value)}
                            data-testid="mp-wanted-profit-input"
                          />
                        </label>
                      </div>

                      {editingSuggestion && (
                        <div className="mp-banner mp-banner-info" data-testid="mp-suggested-price">
                          <p className="mp-banner-title">{t("payout.suggest.title")}</p>
                          {editingSuggestion.ok ? (
                            <p>
                              {t("payout.suggest.value", {
                                price: formatMoney(editingSuggestion.suggestedPriceAfterDiscountSatang),
                                orders: editingSuggestion.orderCount,
                                start: formatDayBangkok(editingSuggestion.periodStartMs),
                                end: formatDayBangkok(editingSuggestion.periodEndMs),
                                rate: (editingSuggestion.feeRateBasisPoints / 100).toFixed(2),
                              })}
                            </p>
                          ) : editingSuggestion.reason === "too_few_orders" ? (
                            <p>
                              {t("payout.suggest.tooFew", {
                                orders: editingSuggestion.orderCount,
                                min: editingSuggestion.minOrders,
                                start: formatDayBangkok(editingSuggestion.periodStartMs),
                                end: formatDayBangkok(editingSuggestion.periodEndMs),
                              })}
                            </p>
                          ) : editingSuggestion.reason === "cost_not_set" ? (
                            <p>{t("payout.suggest.needCost")}</p>
                          ) : (
                            <p>{t("payout.suggest.unavailable")}</p>
                          )}
                        </div>
                      )}

                      {costError && (
                        <p className="mp-loss" role="alert" data-testid="mp-cost-error">
                          {costError}
                        </p>
                      )}

                      <div className="mp-confirm-btns">
                        <button
                          type="button"
                          className="btn dark"
                          disabled={busy}
                          onClick={() => void saveEditedCost()}
                          data-testid="mp-cost-save"
                        >
                          {t("payout.products.saveCost")}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={closeCostEditor}
                          data-testid="mp-cost-cancel"
                        >
                          {t("payout.products.cancelCost")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 4. Orders that do not add up */}
              <div className="mp-block" data-testid="mp-mismatch">
                <h3 className="mp-block-title">{t("payout.section.mismatch")}</h3>
                {reconciled.doesNotAddUp.length === 0 ? (
                  <p className="mp-note" data-testid="mp-no-mismatch">
                    {incomeFiles.some((f) => !f.hasExplicitPayoutTotal)
                      ? t("payout.noExplicitTotalBanner")
                      : t("payout.mismatch.none")}
                  </p>
                ) : visibleMismatches.length === 0 ? (
                  <p className="mp-note" data-testid="mp-mismatch-nomatch">
                    {t("libui.payout.noMatchSearch", { query: (searchQuery ?? "").trim() })}
                  </p>
                ) : (
                  <>
                    <p className="mp-note">{t("payout.mismatch.note")}</p>
                    <div className="mp-table-wrap">
                      <table className="mp-table">
                        <thead>
                          <tr>
                            <th scope="col">{t("payout.mismatch.colOrder")}</th>
                            <th scope="col" className="mp-num">
                              {t("payout.mismatch.colExpected")}
                            </th>
                            <th scope="col" className="mp-num">
                              {t("payout.mismatch.colFile")}
                            </th>
                            <th scope="col" className="mp-num">
                              {t("payout.mismatch.colDiff")}
                            </th>
                            <th scope="col">{t("payout.mismatch.colReason")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleMismatches.map((item, idx) => {
                            const reasonText =
                              item.reason === "mismatch"
                                ? t("payout.mismatch.reasonMismatch")
                                : item.reason === "duplicate_in_file"
                                  ? t("payout.mismatch.reasonDuplicate")
                                  : item.reason === "inferred_cross_file_conflict"
                                    ? t("payout.mismatch.reasonInferredConflict")
                                    : t("payout.mismatch.reasonInvalid");
                            return (
                              <tr key={`${item.key ?? "bad"}-${idx}`} data-testid={`mp-mismatch-row-${item.order.orderId || idx}`}>
                                <td>
                                  <button
                                    type="button"
                                    className="mp-link-btn"
                                    aria-label={`${item.order.orderId || item.fileName}: ${t("payout.drill.openOrders", { count: 1 })}`}
                                    onClick={(e) =>
                                      openDrill(
                                        {
                                          kind: "mismatched",
                                          label: item.order.orderId || reasonText,
                                          items: [item],
                                        },
                                        e.currentTarget,
                                      )
                                    }
                                  >
                                    {item.order.orderId || item.fileName}
                                  </button>
                                </td>
                                <td className="mp-num">
                                  {item.expectedPaidOutSatang !== null ? (
                                    <button
                                      type="button"
                                      className="mp-link-btn"
                                      aria-label={`${t("payout.mismatch.colExpected")} ${formatSignedMoney(item.expectedPaidOutSatang, { always: true })}: ${t("payout.drill.openOrders", { count: 1 })}`}
                                      onClick={(e) =>
                                        openDrill(
                                          {
                                            kind: "mismatched",
                                            label: item.order.orderId || reasonText,
                                            items: [item],
                                          },
                                          e.currentTarget,
                                        )
                                      }
                                    >
                                      {formatSignedMoney(item.expectedPaidOutSatang, { always: true })}
                                    </button>
                                  ) : (
                                    "-"
                                  )}
                                </td>
                                <td className="mp-num">
                                  {item.paidOutSatang !== null ? (
                                    <button
                                      type="button"
                                      className="mp-link-btn"
                                      aria-label={`${t("payout.mismatch.colFile")} ${formatSignedMoney(item.paidOutSatang, { always: true })}: ${t("payout.drill.openOrders", { count: 1 })}`}
                                      onClick={(e) =>
                                        openDrill(
                                          {
                                            kind: "mismatched",
                                            label: item.order.orderId || reasonText,
                                            items: [item],
                                          },
                                          e.currentTarget,
                                        )
                                      }
                                    >
                                      {formatSignedMoney(item.paidOutSatang, { always: true })}
                                    </button>
                                  ) : (
                                    "-"
                                  )}
                                </td>
                                <td className="mp-num mp-loss">
                                  {item.differenceSatang !== null ? (
                                    <button
                                      type="button"
                                      className="mp-link-btn mp-loss"
                                      aria-label={`${t("payout.mismatch.colDiff")} ${formatSignedMoney(item.differenceSatang, { always: true })}: ${t("payout.drill.openOrders", { count: 1 })}`}
                                      onClick={(e) =>
                                        openDrill(
                                          {
                                            kind: "mismatched",
                                            label: item.order.orderId || reasonText,
                                            items: [item],
                                          },
                                          e.currentTarget,
                                        )
                                      }
                                    >
                                      {formatSignedMoney(item.differenceSatang, { always: true })}
                                    </button>
                                  ) : (
                                    "-"
                                  )}
                                </td>
                                <td>{reasonText}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>

              {allUnmappedHeaders.length > 0 && (
                <p className="mp-note mp-block" data-testid="mp-unmapped-headers">
                  {t("payout.unmappedNote", { headers: allUnmappedHeaders.join(", ") })}
                </p>
              )}

              {/* Backing-orders drill-down panel */}
              {drill && (
                <div
                  className="mp-drill"
                  role="region"
                  aria-label={t("payout.drill.title", { label: drill.label })}
                  data-testid="mp-drill"
                >
                  <div className="mp-drill-head">
                    <strong>{t("payout.drill.title", { label: drill.label })}</strong>
                    <button
                      ref={drillCloseRef}
                      type="button"
                      className="btn ghost"
                      onClick={closeDrill}
                      data-testid="mp-drill-close"
                    >
                      {t("payout.drill.close")}
                    </button>
                  </div>

                  {drill.kind === "verified" && (
                    <div className="mp-table-wrap">
                      {drill.keys.length === 0 ? (
                        <p className="mp-note">{t("payout.drill.empty")}</p>
                      ) : (
                        <table className="mp-table">
                          <thead>
                            <tr>
                              <th scope="col">{t("payout.drill.colOrder")}</th>
                              <th scope="col">{t("payout.drill.colMarketplace")}</th>
                              <th scope="col" className="mp-num">
                                {t("payout.drill.colGross")}
                              </th>
                              <th scope="col" className="mp-num">
                                {t("payout.drill.colFees")}
                              </th>
                              <th scope="col" className="mp-num">
                                {t("payout.drill.colPaidOut")}
                              </th>
                              <th scope="col">{t("payout.drill.colFile")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {drill.keys.map((k) => {
                              const v = verifiedByKey.get(k);
                              if (!v) return null;
                              return (
                                <tr key={k} data-testid={`mp-drill-order-${v.order.orderId}`}>
                                  <td>{v.order.orderId}</td>
                                  <td>{marketplaceLabel(v.order.marketplace)}</td>
                                  <td className="mp-num">
                                    {formatMoney(v.order.grossSatang, { always: true })}
                                  </td>
                                  <td className="mp-num">
                                    {formatSignedMoney(v.netFeesSatang, { always: true })}
                                  </td>
                                  <td className="mp-num">
                                    {formatSignedMoney(v.order.paidOutSatang, { always: true })}
                                  </td>
                                  <td>{v.fileName}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}

                  {drill.kind === "mismatched" && (
                    <div className="mp-table-wrap">
                      <table className="mp-table">
                        <thead>
                          <tr>
                            <th scope="col">{t("payout.drill.colOrder")}</th>
                            <th scope="col" className="mp-num">
                              {t("payout.mismatch.colExpected")}
                            </th>
                            <th scope="col" className="mp-num">
                              {t("payout.mismatch.colFile")}
                            </th>
                            <th scope="col" className="mp-num">
                              {t("payout.mismatch.colDiff")}
                            </th>
                            <th scope="col">{t("payout.drill.colFile")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {drill.items.map((item, idx) => (
                            <tr key={`${item.key ?? "m"}-${idx}`}>
                              <td>{item.order.orderId}</td>
                              <td className="mp-num">
                                {item.expectedPaidOutSatang !== null
                                  ? formatSignedMoney(item.expectedPaidOutSatang, { always: true })
                                  : "-"}
                              </td>
                              <td className="mp-num">
                                {item.paidOutSatang !== null
                                  ? formatSignedMoney(item.paidOutSatang, { always: true })
                                  : "-"}
                              </td>
                              <td className="mp-num mp-loss">
                                {item.differenceSatang !== null
                                  ? formatSignedMoney(item.differenceSatang, { always: true })
                                  : "-"}
                              </td>
                              <td>{item.fileName}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {drill.kind === "repeats" && (
                    <div className="mp-table-wrap">
                      <table className="mp-table">
                        <thead>
                          <tr>
                            <th scope="col">{t("payout.drill.colOrder")}</th>
                            <th scope="col">{t("payout.drill.colFile")}</th>
                            <th scope="col" className="mp-num">
                              {t("payout.drill.colPaidOut")}
                            </th>
                            <th scope="col">{t("payout.mismatch.colReason")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {drill.items.flatMap((rep) =>
                            rep.versions.map((v, vIdx) => (
                              <tr key={`${rep.key}-${v.fileId}-${vIdx}`}>
                                <td>{v.order.orderId}</td>
                                <td>{v.fileName}</td>
                                <td className="mp-num">
                                  {formatSignedMoney(v.order.paidOutSatang, { always: true })}
                                </td>
                                <td>
                                  {vIdx === 0
                                    ? t("payout.drill.versionNewer")
                                    : t("payout.drill.versionOlder")}
                                </td>
                              </tr>
                            )),
                          )}
                        </tbody>
                      </table>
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
