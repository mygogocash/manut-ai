// Calm desktop long-chat controls for Manut/Buddy chats:
// - Honest context fullness pill (percentage + message/byte count, zero fake token guesses, hidden on empty/short chats)
// - Explicit user-triggered "Make shorter" (clearly discloses it sends an AI call; never auto-runs; Stop/error/PII-guard safe)
// - "Start clean" to open a fresh empty chat immediately while keeping existing history untouched
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { draftGen, shopOf } from "../app/draftScope";
import { t } from "../i18n";
import { BUDDY } from "../lib/lead";
import type { Bot } from "../lib/protocol";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { runtimeKind } from "../runtime";
import {
  aiChoice,
  classifyKeyStatusError,
  failureSaid,
  lastRoute,
  needsFreePrivacyGuard,
  onAiChoice,
  onRouteUsed,
  routeScope,
  type ConnectionView,
  type KeyFailure,
  type OwnKeyHost,
} from "../runtime/ownKey";
import { getHost } from "../sessions/host";
import { getStore, selectTimeline, useStore } from "../state/store";
import { maskChatTitle } from "../threads/title";
import type { ThreadRow } from "../threads/types";
import { threadKey } from "../threads/types";
import { Icon } from "../ui/icons";
import { carry } from "./box/carry";
import { chatScope } from "./box/scope";
import { askFreeGeminiPii, clearFreeGeminiPii } from "./keyBox/FreeGeminiPiiCard";
import { detectPersonalInfo, stripWorkspaceMemoryForFreeTier } from "./keyBox/freeGeminiGuard";
import { reportKeyLimitStop, reportKeyLimitWarning } from "./keyLimit/keyLimitState";
import { turnEnds } from "./parts/turnEnd";
import {
  activeOwnKeyProvider,
  buildShortenInput,
  buildSummaryContext,
  chatItemsToOwnKeyLines,
  connectedContextFullness,
  countConnectedMessages,
  fullnessTone,
  ownKeyContextFullness,
  shouldShowLongChat,
  type ChatContextFullness,
} from "./longChat";
import { findProvider, CATALOG } from "@manut/model-catalog";

const INCOMPLETE_STOP_REASONS = new Set(["refusal", "stream_timeout", "stopped", "cut", "stream_error", "max_tokens"]);

export interface LongChatBarProps {
  chatKey: string;
  bot: Bot;
  thread?: string;
  threadRow?: ThreadRow;
  running: boolean;
  offline: boolean;
  helped: boolean;
  onStartClean?: () => void;
  /** Opens a fresh clean chat carrying `summary` without modifying or deleting the original chat. */
  onOpenFreshWithSummary?: (summary: string, truncated?: boolean) => Promise<unknown>;
  /** Test seam for own-key host; defaults to `getHost()`. */
  ownKeyHost?: () => OwnKeyHost;
  /** Test seam for Connected summarization. */
  connectedSummarize?: (input: { prompt: string; atCap: boolean }) => Promise<string>;
}

const kb = (bytes: number): string => String(Math.max(1, Math.round(bytes / 1000)));

/** Default helper that opens a fresh clean thread under `botName` carrying the masked summary chip
 *  and a readable summary note without deleting or modifying the original chat. Re-verifies run cancellation,
 *  session generation, and active workspace after awaiting thread creation so Stop, navigation, sign-out, or
 *  workspace switches never leak carry/notes or switch chats. */
export async function openFreshChatWithSummary(
  botName: string,
  sourceTitle: string,
  summary: string,
  sourceRef: string,
  expected?: { gen: number; shop: string; isCancelled?: () => boolean; truncated?: boolean },
): Promise<string | null> {
  const expectedGen = expected?.gen ?? draftGen();
  const expectedShop = expected?.shop ?? shopOf();
  const aborted = () => Boolean(expected?.isCancelled?.()) || draftGen() !== expectedGen || shopOf() !== expectedShop;
  if (aborted()) return null;
  const store = getStore();
  // Create away first so we never switch `ui.thread` if Stop, navigation, sign-out, or a workspace switch raced with `newThread`.
  const thread = await store.actions.newThread(botName, true);
  if (!thread) return null;
  if (aborted()) {
    void store.actions.removeThread(botName, thread).catch(() => undefined);
    return null;
  }
  const newKey = threadKey(botName, thread);
  const maskedSummary = revealHidden(maskSecrets(summary)).trim();
  const truncated = Boolean(expected?.truncated);
  const chipText = buildSummaryContext(sourceTitle, maskedSummary, truncated);
  const scope = chatScope(newKey, store.getState().shops.current, null, null);
  carry(newKey, {
    kind: "thread",
    id: `sum-${Date.now().toString(36)}`,
    ref: `summary:${sourceRef}`,
    title: t("chat.long.summaryChip", { title: sourceTitle }),
    text: chipText,
    scope,
  });
  store.dispatch({
    type: "system.note",
    bot: newKey,
    text: t(truncated ? "chat.long.summaryReadyTruncated" : "chat.long.summaryReady"),
    detail: { label: t("chat.long.summaryView"), text: maskedSummary },
    now: Date.now(),
  });
  store.dispatch({ type: "ui.thread", bot: botName, thread });
  return thread;
}

export function LongChatBar({
  chatKey,
  bot,
  thread,
  threadRow,
  running,
  offline,
  helped,
  onStartClean,
  onOpenFreshWithSummary,
  ownKeyHost,
  connectedSummarize,
}: LongChatBarProps) {
  const s = useStore();
  const menuId = useId();
  const shortenWhyId = useId();
  const [open, setOpen] = useState(false);
  const [shortening, setShortening] = useState(false);
  const [status, setStatus] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const activeRun = useRef<{
    cancelled: boolean;
    stop: () => void;
    chatKey: string;
    shop: string;
    gen: number;
  } | null>(null);

  const items = selectTimeline(s, chatKey);
  const chat = s.chats[chatKey];
  const ends = useMemo(() => turnEnds(items), [items]);
  const choice = useSyncExternalStore(onAiChoice, aiChoice, aiChoice);
  const ownKeyScope = routeScope(s.shops.current, chatKey);
  const recentRoute = useSyncExternalStore(
    onRouteUsed,
    () => lastRoute(ownKeyScope),
    () => undefined,
  );
  const kind = runtimeKind();
  const ownKeyProvider = activeOwnKeyProvider(
    chatKey,
    bot.provider,
    chat?.provider,
    s.agentBox[chatKey]?.agent,
    s.agentBox.buddy?.agent,
    recentRoute,
    choice,
    kind,
  );
  const ownKeyActive = ownKeyProvider !== null;
  const connectedActive =
    kind === "http" &&
    (bot.name === BUDDY || chatKey === BUDDY || chatKey.startsWith("fold:buddy:")) &&
    !helped &&
    threadRow?.kind !== "task";

  const fullness: ChatContextFullness | null = useMemo(() => {
    if (ownKeyActive) {
      return ownKeyContextFullness(chatItemsToOwnKeyLines(items, ends));
    }
    if (connectedActive) {
      const inMemory = countConnectedMessages(items);
      const count = Math.max(inMemory, threadRow?.message_count ?? 0);
      return connectedContextFullness(count);
    }
    return null;
  }, [ownKeyActive, connectedActive, items, ends, threadRow?.message_count]);

  const shortenTruncated = useMemo(() => {
    if (!open || !fullness) return false;
    return Boolean(buildShortenInput(items, { mode: fullness.kind === "own_key" ? "own_key" : "connected" })?.truncated);
  }, [open, fullness, items]);

  const currentShop = s.shops.current ?? "";

  // Cancel any in-flight summary and reset menu/status when switching chats or workspaces.
  useEffect(() => {
    setOpen(false);
    setStatus(null);
    return () => {
      const cur = activeRun.current;
      if (cur) {
        cur.cancelled = true;
        cur.stop();
        activeRun.current = null;
      }
      setShortening(false);
    };
  }, [chatKey, currentShop]);

  // Close popover on Escape and restore focus to the toggle button when focus was inside the menu.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const inMenu = Boolean(menuRef.current && document.activeElement && menuRef.current.contains(document.activeElement));
      setOpen(false);
      if (inMenu) toggleRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!fullness || (!shouldShowLongChat(fullness) && !shortening && !status)) return null;

  const tone = fullnessTone(fullness);
  const hasEligible = (fullness.kind === "own_key" ? fullness.totalMessages : fullness.usedMessages) > 0;
  const shortenWhy = running
    ? t("chat.long.disabledBusy")
    : offline
      ? t("chat.long.disabledOffline")
      : helped
        ? t("chat.long.disabledHelper")
        : !hasEligible
          ? t("chat.long.disabledEmpty")
          : shortening
            ? t("chat.long.shortening")
            : undefined;
  const startCleanDisabled = offline || helped || shortening || !onStartClean;
  const sourceTitle = threadRow?.title || bot.display_name || "Manut";

  const detailText =
    fullness.kind === "own_key"
      ? t("chat.long.detailOwnKey", {
          pct: fullness.pct,
          used: fullness.usedMessages,
          max: fullness.maxMessages,
          kb: kb(fullness.usedBytes),
          maxKb: kb(fullness.maxBytes),
        })
      : t("chat.long.detailConnected", {
          pct: fullness.pct,
          used: fullness.usedMessages,
          max: fullness.maxMessages,
        });

  const pillCount =
    fullness.kind === "own_key" && fullness.usedBytes / fullness.maxBytes >= fullness.usedMessages / fullness.maxMessages
      ? t("chat.long.countKb", { kb: kb(fullness.usedBytes), maxKb: kb(fullness.maxBytes) })
      : t("chat.long.countMsgs", { used: fullness.usedMessages, max: fullness.maxMessages });

  const stopShorten = () => {
    const cur = activeRun.current;
    if (!cur) return;
    // Move focus to the stable toggle button BEFORE state updates remove the Stop button.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.dataset.testid === "long-chat-shorten-stop") {
      toggleRef.current?.focus();
    }
    cur.cancelled = true;
    cur.stop();
    activeRun.current = null;
    setShortening(false);
    setStatus({
      kind: "info",
      text: t(connectedActive ? "chat.long.shortenStoppedConnected" : "chat.long.shortenStopped"),
    });
  };

  const finishWithSummary = async (summary: string, run: NonNullable<typeof activeRun.current>, truncated: boolean) => {
    const trimmed = revealHidden(maskSecrets(summary)).trim();
    if (!trimmed) {
      if (!run.cancelled) setStatus({ kind: "error", text: t("chat.long.shortenEmpty") });
      return;
    }
    if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) return;
    const result = onOpenFreshWithSummary
      ? await onOpenFreshWithSummary(trimmed, truncated)
      : await openFreshChatWithSummary(BUDDY, sourceTitle, trimmed, thread || chatKey, {
          gen: run.gen,
          shop: run.shop,
          isCancelled: () => run.cancelled,
          truncated,
        });
    if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) return;
    if (result === null || result === false) {
      setStatus({ kind: "error", text: t("chat.long.shortenFailed") });
      return;
    }
    setOpen(false);
    setStatus(null);
  };

  const runOwnKeyShorten = async (run: NonNullable<typeof activeRun.current>) => {
    const provider = ownKeyProvider ?? choice.connectionId ?? choice.provider;
    const host: OwnKeyHost = (ownKeyHost ?? getHost)();
    const spec = findProvider(provider, CATALOG);
    const mayBeGemini = provider === "gemini" || !spec;
    let activeConn: ConnectionView | undefined;
    if (mayBeGemini) {
      if (!host.ownKeyConnections) throw new Error("keychain");
      const conns = await host.ownKeyConnections();
      if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) return;
      activeConn = conns.find((c) => c.id === provider) ?? conns.find((c) => c.provider === provider && c.kept);
    } else if (host.ownKeyConnections) {
      const conns = await host.ownKeyConnections().catch(() => null);
      if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) return;
      activeConn = conns?.find((c) => c.id === provider) ?? conns?.find((c) => c.provider === provider && c.kept);
    }

    const freeTier = Boolean(mayBeGemini && activeConn?.provider === "gemini" && needsFreePrivacyGuard(activeConn));
    const input = buildShortenInput(items, { mode: "own_key", freeTier });
    if (!input) {
      setStatus(
        freeTier
          ? { kind: "info", text: t("bai.pii.cancelled") }
          : { kind: "error", text: t("chat.long.disabledEmpty") },
      );
      return;
    }

    let system = input.system;
    const prompt = input.prompt;
    if (freeTier) {
      system = stripWorkspaceMemoryForFreeTier(system);
      const kinds = [...new Set([...detectPersonalInfo(system), ...detectPersonalInfo(prompt)])];
      if (kinds.length > 0) {
        run.stop = () => clearFreeGeminiPii(chatKey);
        const allowed = await askFreeGeminiPii(chatKey, kinds);
        if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) return;
        if (!allowed) {
          setStatus({ kind: "info", text: t("bai.pii.cancelled") });
          return;
        }
      }
    }

    let said = "";
    let runId = 0;
    const done = new Promise<{ ok: true; text: string } | { ok: false; kind: KeyFailure | "cancelled" }>((resolve) => {
      let settled = false;
      const settle = (v: { ok: true; text: string } | { ok: false; kind: KeyFailure | "cancelled" }) => {
        if (settled) return;
        settled = true;
        resolve(v);
      };
      run.stop = () => {
        clearFreeGeminiPii(chatKey);
        if (runId) void host.ownKeyStop(runId).catch(() => undefined);
        settle({ ok: false, kind: "cancelled" });
      };
      void host
        .ownKeyChat(
          provider,
          system,
          [{ role: "user", text: prompt }],
          (ev) => {
            if (run.cancelled) return;
            if (ev.event === "warning" && ev.kind === "near_limit") {
              reportKeyLimitWarning(chatKey, provider);
              return;
            }
            if (ev.event === "delta") {
              said += ev.text;
            } else if (ev.event === "done") {
              settle(said.trim() ? { ok: true, text: said } : { ok: false, kind: "failed" });
            } else if (ev.event === "error") {
              if (ev.kind === "cap_reached" || ev.kind === "no_credit" || ev.kind === "rate_brake") {
                reportKeyLimitStop(chatKey, provider, ev.kind);
              }
              settle({ ok: false, kind: ev.kind });
            }
          },
          `shorten:${chatKey}`,
        )
        .then(
          (id) => {
            runId = id;
            if (run.cancelled && id) void host.ownKeyStop(id).catch(() => undefined);
          },
          (e: unknown) => {
            const word = String(e instanceof Error ? e.message : e);
            const mapped =
              word === "cap_reached" ||
              word === "no_credit" ||
              word === "rate_brake" ||
              word === "offline" ||
              word === "bad_key" ||
              word === "declined" ||
              word === "prompt_too_long"
                ? (word as KeyFailure)
                : classifyKeyStatusError(e) === "locked"
                  ? "failed"
                  : "failed";
            settle({ ok: false, kind: mapped });
          },
        );
    });

    const res = await done;
    if (run.cancelled) return;
    if (!res.ok) {
      if (res.kind !== "cancelled") {
        setStatus({ kind: "error", text: failureSaid(res.kind, provider, CATALOG) });
      }
      return;
    }
    await finishWithSummary(res.text, run, input.truncated);
  };

  const runConnectedShorten = async (run: NonNullable<typeof activeRun.current>) => {
    const input = buildShortenInput(items, { mode: "connected" });
    if (!input) {
      setStatus({ kind: "error", text: t("chat.long.disabledEmpty") });
      return;
    }
    const atCap = fullness.trimmed;
    if (connectedSummarize) {
      const summary = await connectedSummarize({ prompt: input.prompt, atCap });
      if (run.cancelled) return;
      await finishWithSummary(summary, run, input.truncated);
      return;
    }
    const store = getStore();
    if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) return;
    // Always run summarization on an isolated background thread (`away: true`) named clearly as a summary helper chat so
    // the original Connected chat is NEVER mutated, `chatKey` never switches prematurely (preventing self-cancellation),
    // and a 401 expiry never re-holds the synthetic summarize prompt. Note that Connected `chat.interrupt` does not take
    // back an already-sent Connected Buddy turn, so Stop discards the summary on screen while the started call may still
    // count and the helper chat may remain in the chat list.
    const helperTitle = maskChatTitle(t("chat.long.summaryChip", { title: sourceTitle }));
    const scratchThread = await store.actions.newThread(BUDDY, true, helperTitle || undefined);
    if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) {
      if (scratchThread) void store.actions.removeThread(BUDDY, scratchThread).catch(() => undefined);
      return;
    }
    if (!scratchThread) {
      setStatus({ kind: "error", text: t("chat.long.shortenFailed") });
      return;
    }
    let captured = "";
    let capturedStopReason: string | undefined;
    const off = store.actions.onBridgeEvent((ev) => {
      if (ev.event !== "message" || ev.bot !== BUDDY) return;
      if (ev.session !== scratchThread) return;
      if (typeof ev.stopReason === "string" && ev.stopReason) capturedStopReason = ev.stopReason;
      if (typeof ev.text === "string" && ev.text.trim()) captured = ev.text;
    });
    let interrupted = false;
    run.stop = () => {
      if (interrupted) return;
      interrupted = true;
      off();
      void store.actions.threadInterrupt(BUDDY, scratchThread).catch(() => undefined);
    };
    try {
      const refused = await store.actions.threadSend(BUDDY, scratchThread, input.prompt, undefined, false, { noRehold: true });
      if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) {
        if (refused && !refused.unsure) void store.actions.removeThread(BUDDY, scratchThread).catch(() => undefined);
        return;
      }
      if (refused) {
        if (!refused.unsure) void store.actions.removeThread(BUDDY, scratchThread).catch(() => undefined);
        setStatus({ kind: "error", text: refused.error || t("chat.long.shortenFailed") });
        return;
      }
      if (capturedStopReason && INCOMPLETE_STOP_REASONS.has(capturedStopReason)) {
        setStatus({ kind: "error", text: t("chat.long.shortenFailed") });
        return;
      }
      await finishWithSummary(captured, run, input.truncated);
    } finally {
      off();
    }
  };

  const handleMakeShorter = async () => {
    if (shortenWhy || shortening || activeRun.current) return;
    // Move focus to the enabled toggle button BEFORE state updates disable Make shorter.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.dataset.testid === "long-chat-shorten") {
      toggleRef.current?.focus();
    }
    setStatus(null);
    setShortening(true);
    const run = {
      cancelled: false,
      stop: () => undefined,
      chatKey,
      shop: shopOf(),
      gen: draftGen(),
    };
    activeRun.current = run;
    try {
      if (ownKeyActive) {
        await runOwnKeyShorten(run);
      } else if (connectedActive) {
        await runConnectedShorten(run);
      }
    } catch (e: unknown) {
      if (!run.cancelled) {
        const msg = e instanceof Error && e.message.trim() ? e.message : t("chat.long.shortenFailed");
        setStatus({ kind: "error", text: msg });
      }
    } finally {
      if (activeRun.current === run) {
        activeRun.current = null;
        setShortening(false);
      }
    }
  };

  const handleStartClean = () => {
    if (startCleanDisabled || !onStartClean) return;
    setOpen(false);
    setStatus(null);
    onStartClean();
  };

  return (
    <div className="lc-bar" data-testid="long-chat-bar" data-tone={tone}>
      <div className="lc-row">
        <button
          ref={toggleRef}
          type="button"
          className={`lc-pill ${tone}`}
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          title={detailText}
          onClick={() => setOpen((v) => !v)}
          data-testid="long-chat-toggle"
          data-pct={fullness.pct}
        >
          <span className="ss-ring lc-ring" style={{ ["--p" as string]: `${fullness.pct}%` }} aria-hidden="true" />
          <span className="lc-pct">{t("chat.long.pill", { pct: fullness.pct })}</span>
          <span className="lc-count">{pillCount}</span>
          <Icon name={open ? "chevron-up" : "chevron-down"} size={12} />
        </button>
        {shortening && (
          <span className="lc-busy" data-testid="long-chat-shortening">
            <span>{t("chat.long.shortening")}</span>
            <button
              type="button"
              className="lc-stop"
              onClick={stopShorten}
              data-testid="long-chat-shorten-stop"
            >
              {t("cmp.stop")}
            </button>
          </span>
        )}
      </div>

      {/* One persistent polite live region announcing shortening, status, and error changes without role="alert". */}
      <div className="lc-live" role="status" aria-live="polite">
        {shortening && <span className="k-vh">{t("chat.long.shortening")}</span>}
        {status && !shortening && (
          <div className={`lc-status ${status.kind}`} data-testid="long-chat-status">
            <span>{status.text}</span>
            <button
              type="button"
              className="lc-dismiss"
              aria-label={t("chat.long.dismiss")}
              onClick={(e) => {
                // Move focus to the stable toggle button BEFORE state updates remove this dismiss button.
                if (document.activeElement === e.currentTarget) toggleRef.current?.focus();
                setStatus(null);
              }}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
        )}
      </div>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          className="lc-menu"
          role="region"
          aria-label={t("chat.long.menuLabel")}
          data-testid="long-chat-menu"
        >
          <p className="lc-detail" data-testid="long-chat-detail">
            {detailText}
          </p>
          {fullness.trimmed && (
            <p className="lc-trimmed" data-testid="long-chat-trimmed">
              {t(fullness.kind === "own_key" ? "chat.long.trimmedOwnKey" : "chat.long.trimmedConnected")}
            </p>
          )}
          <div className="lc-actions">
            <div className="lc-action">
              <button
                type="button"
                className="lc-act primary"
                disabled={Boolean(shortenWhy)}
                title={shortenWhy || t(connectedActive ? "chat.long.shortenTipConnected" : "chat.long.shortenTip")}
                aria-describedby={shortenWhy ? shortenWhyId : undefined}
                onClick={() => void handleMakeShorter()}
                data-testid="long-chat-shorten"
              >
                {t("chat.long.shorten")}
              </button>
              <span className="lc-note" data-testid="long-chat-shorten-note">
                {t(connectedActive ? "chat.long.shortenNoteConnected" : "chat.long.shortenNote")}
              </span>
              {shortenTruncated && (
                <p className="lc-truncated" data-testid="long-chat-shorten-truncated">
                  {t("chat.long.shortenTruncatedBefore")}
                </p>
              )}
              {shortenWhy && (
                <span id={shortenWhyId} className="k-vh">
                  {shortenWhy}
                </span>
              )}
            </div>
            <div className="lc-action">
              <button
                type="button"
                className="lc-act"
                disabled={startCleanDisabled}
                onClick={handleStartClean}
                data-testid="long-chat-start-clean"
              >
                {t("chat.long.startClean")}
              </button>
              <span className="lc-note">{t("chat.long.startCleanNote")}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
