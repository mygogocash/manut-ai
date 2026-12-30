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
import type { ThreadRow } from "../threads/types";
import { threadKey } from "../threads/types";
import { Icon } from "../ui/icons";
import { carry } from "./box/carry";
import { chatScope } from "./box/scope";
import { askFreeGeminiPii, clearFreeGeminiPii } from "./keyBox/FreeGeminiPiiCard";
import { detectPersonalInfo, stripMessageForFreeTier, stripWorkspaceMemoryForFreeTier } from "./keyBox/freeGeminiGuard";
import { reportKeyLimitStop, reportKeyLimitWarning } from "./keyLimit/keyLimitState";
import { turnEnds } from "./parts/turnEnd";
import {
  buildShortenInput,
  buildSummaryContext,
  chatItemsToOwnKeyLines,
  connectedContextFullness,
  countConnectedMessages,
  fullnessTone,
  isOwnKeyChatActive,
  ownKeyContextFullness,
  shouldShowLongChat,
  type ChatContextFullness,
} from "./longChat";
import { findProvider, CATALOG } from "@manut/model-catalog";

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
  onOpenFreshWithSummary?: (summary: string) => Promise<unknown>;
  /** Test seam for own-key host; defaults to `getHost()`. */
  ownKeyHost?: () => OwnKeyHost;
  /** Test seam for Connected summarization. */
  connectedSummarize?: (input: { prompt: string; atCap: boolean }) => Promise<string>;
}

const kb = (bytes: number): string => String(Math.max(1, Math.round(bytes / 1000)));

/** Default helper that opens a fresh clean thread under `botName` carrying the masked summary chip
 *  and a readable summary note without deleting or modifying the original chat. */
export async function openFreshChatWithSummary(
  botName: string,
  sourceTitle: string,
  summary: string,
  sourceRef: string,
): Promise<string | null> {
  const store = getStore();
  const thread = await store.actions.newThread(botName);
  if (!thread) return null;
  const newKey = threadKey(botName, thread);
  const maskedSummary = revealHidden(maskSecrets(summary)).trim();
  const chipText = buildSummaryContext(sourceTitle, maskedSummary);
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
    text: t("chat.long.summaryReady"),
    detail: { label: t("chat.long.summaryView"), text: maskedSummary },
    now: Date.now(),
  });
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
  const ownKeyActive = isOwnKeyChatActive(
    chatKey,
    bot.provider,
    chat?.provider,
    s.agentBox[chatKey]?.agent,
    s.agentBox.buddy?.agent,
    recentRoute,
    choice,
    kind,
  );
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

  // Close popover on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!fullness || (!shouldShowLongChat(fullness) && !shortening && !status)) return null;

  const tone = fullnessTone(fullness);
  const hasEligible = fullness.usedMessages > 0;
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
    cur.cancelled = true;
    cur.stop();
    activeRun.current = null;
    setShortening(false);
    setStatus({ kind: "info", text: t("chat.long.shortenStopped") });
  };

  const finishWithSummary = async (summary: string, run: NonNullable<typeof activeRun.current>) => {
    const trimmed = revealHidden(maskSecrets(summary)).trim();
    if (!trimmed) {
      if (!run.cancelled) setStatus({ kind: "error", text: t("chat.long.shortenEmpty") });
      return;
    }
    if (run.cancelled || draftGen() !== run.gen || shopOf() !== run.shop) return;
    const handler =
      onOpenFreshWithSummary ??
      ((text: string) => openFreshChatWithSummary(BUDDY, sourceTitle, text, thread || chatKey));
    await handler(trimmed);
    if (!run.cancelled) {
      setOpen(false);
      setStatus(null);
    }
  };

  const runOwnKeyShorten = async (run: NonNullable<typeof activeRun.current>) => {
    const input = buildShortenInput(items, { mode: "own_key" });
    if (!input) {
      setStatus({ kind: "error", text: t("chat.long.disabledEmpty") });
      return;
    }
    const provider = choice.connectionId ?? choice.provider;
    const host: OwnKeyHost = (ownKeyHost ?? getHost)();
    const spec = findProvider(provider, CATALOG);
    const mayBeGemini = provider === "gemini" || !spec;
    let activeConn: ConnectionView | undefined;
    if (mayBeGemini) {
      if (!host.ownKeyConnections) throw new Error("keychain");
      const conns = await host.ownKeyConnections();
      if (run.cancelled) return;
      activeConn = conns.find((c) => c.id === provider) ?? conns.find((c) => c.provider === provider && c.kept);
    } else if (host.ownKeyConnections) {
      const conns = await host.ownKeyConnections().catch(() => null);
      if (run.cancelled) return;
      activeConn = conns?.find((c) => c.id === provider) ?? conns?.find((c) => c.provider === provider && c.kept);
    }

    let system = input.system;
    let prompt = input.prompt;
    if (mayBeGemini && activeConn?.provider === "gemini" && needsFreePrivacyGuard(activeConn)) {
      system = stripWorkspaceMemoryForFreeTier(system);
      prompt = stripMessageForFreeTier(prompt);
      if (!prompt.trim()) {
        setStatus({ kind: "info", text: t("bai.pii.cancelled") });
        return;
      }
      const kinds = [...new Set([...detectPersonalInfo(system), ...detectPersonalInfo(prompt)])];
      if (kinds.length > 0) {
        run.stop = () => clearFreeGeminiPii(chatKey);
        const allowed = await askFreeGeminiPii(chatKey, kinds);
        if (run.cancelled) return;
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
    await finishWithSummary(res.text, run);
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
      await finishWithSummary(summary, run);
      return;
    }
    const store = getStore();
    if (atCap) {
      // At the 1,000-message server limit the current thread cannot take another message, so start a fresh thread
      // with the bounded secret-masked transcript and summarize request (never triggering team jobs).
      const made = await store.actions.newThreadWith(BUDDY, input.prompt, false, { shop: run.shop });
      if (run.cancelled) return;
      if (!made || made.refused) {
        setStatus({ kind: "error", text: made?.refused?.error || t("chat.long.shortenFailed") });
      } else {
        setOpen(false);
        setStatus(null);
      }
      return;
    }
    // Capture the assistant summary emitted by Connected chat.send on the current thread without triggering team jobs.
    let captured = "";
    const off = store.actions.onBridgeEvent((ev) => {
      if (ev.event !== "message" || ev.bot !== BUDDY) return;
      if ((thread ?? undefined) !== (ev.session ?? undefined)) return;
      if (typeof ev.text === "string" && ev.text.trim()) captured = ev.text;
    });
    run.stop = () => off();
    try {
      const refused = thread
        ? await store.actions.threadSend(BUDDY, thread, t("chat.long.shortenPrompt"))
        : await store.actions.sendAway(BUDDY, t("chat.long.shortenPrompt"), undefined, run.shop);
      if (run.cancelled) return;
      if (refused) {
        setStatus({ kind: "error", text: refused.error });
        return;
      }
      await finishWithSummary(captured, run);
    } finally {
      off();
    }
  };

  const handleMakeShorter = async () => {
    if (shortenWhy || shortening) return;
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
          <span className="lc-busy" role="status" data-testid="long-chat-shortening">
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

      {status && !shortening && (
        <div
          className={`lc-status ${status.kind}`}
          role={status.kind === "error" ? "alert" : "status"}
          data-testid="long-chat-status"
        >
          <span>{status.text}</span>
          <button
            type="button"
            className="lc-dismiss"
            aria-label={t("chat.long.dismiss")}
            onClick={() => setStatus(null)}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      )}

      {open && (
        <div id={menuId} className="lc-menu" role="region" aria-label={t("chat.long.menuLabel")} data-testid="long-chat-menu">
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
                title={shortenWhy || t("chat.long.shortenTip")}
                aria-describedby={shortenWhy ? shortenWhyId : undefined}
                onClick={() => void handleMakeShorter()}
                data-testid="long-chat-shorten"
              >
                {t("chat.long.shorten")}
              </button>
              <span className="lc-note" data-testid="long-chat-shorten-note">
                {t("chat.long.shortenNote")}
              </span>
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
