// Manut's proactive job suggestion in Manut's main chat (item 383e; docs/design/team-first/README.md, "383e").
//
// Rules kept here:
// - Shown only in Manut's main chat for the workspace owner when `can("chatJobs")` is true, never for helpers,
//   never while showing a cached offline read, and never while Manut is actively answering a turn.
// - At most one suggestion at a time, waiting for the owner's explicit press.
// - Pressing "Yes, ..." sends ONLY `{ shop, key, request_id }` (stable per suggestion key for retry safety), starts
//   the job through the API, and opens the new chat of its own (listed in Recents and kept across reloads) when still
//   on the same workspace — or appends the unkept fallback line when the chat could not be written.
// - Pressing "Not yet" persists dismissal via `chat.suggestion.dismiss` so reloads do not repeat it and hides the block
//   immediately for the rest of this visit.
// - Uses `aria-disabled` (never HTML `disabled`) so focus is never dropped to `<body>` on refusal, and hands focus to
//   the composer on hide only when focus was still inside this suggestion block.
import { useEffect, useRef, useState } from "react";
import { Spinner } from "@manut/ui-kit";
import "./suggest.css";
import { lang, LANG_TAG, t, type Key } from "../../i18n";
import { isObj } from "../../lib/guards";
import { BUDDY } from "../../lib/lead";
import type { JobSuggestion, Op, OpParams, OpResult } from "../../lib/protocol";
import { helpedShop } from "../../lib/shops";
import { can, createRuntime, type RuntimeAdapter } from "../../runtime";
import { useShowingCache } from "../../runtime/link";
import { OpError } from "../../runtime/opError";
import type { SuggestionAcceptResult } from "../../runtime/suggestions";
import { getStore, useStore } from "../../state/store";
import { UNKEPT_LINE } from "../../threads/types";
import { Avatar } from "../../ui";

const FALLBACK_NAME: Record<string, string> = {
  nam: "Nam",
  pim: "Pim",
  ton: "Ton",
};

export interface SuggestionCalls {
  read: (shop: string) => Promise<{ shop: string | null; suggestion: JobSuggestion | null }>;
  dismiss: (shop: string, key: string) => Promise<{ ok: true; key: string }>;
  accept: (shop: string, key: string, requestId: string) => Promise<SuggestionAcceptResult>;
}

async function opened(client: RuntimeAdapter): Promise<void> {
  if (client.status === "open") return;
  await Promise.race([client.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
}

function makeRequestId(): string {
  const rand = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `sug-${rand}`;
}

function focusComposer(): void {
  const box = document.querySelector<HTMLElement>(`.pane[data-pane="${BUDDY}"] textarea`);
  box?.focus();
}

/** Reads `{ code, message }` from either a plain `BridgeError` thrown by `HttpRuntime` or an `Error` / `OpError`. */
function errorOf(err: unknown): { code: string; message: string } {
  if (err instanceof OpError) return { code: err.code, message: err.message };
  if (isObj(err)) {
    const code = typeof err.code === "string" ? err.code : "";
    const message = typeof err.message === "string" ? err.message : "";
    return { code, message };
  }
  if (err instanceof Error) return { code: "", message: err.message };
  return { code: "", message: "" };
}

/** Formats an ISO calendar day (`YYYY-MM-DD`) in the active app language rather than showing a raw ISO string. */
export function formatSuggestionDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (!Number.isFinite(dt.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(LANG_TAG[lang()], { dateStyle: "medium", timeZone: "UTC" }).format(dt);
  } catch {
    return iso;
  }
}

export function suggestionSentence(s: JobSuggestion, member: string): string {
  if (s.reason === "upcoming_date") {
    const event = t(`chat.suggest.event.${s.event}` as Key);
    return s.daysUntil === 1
      ? t("chat.suggest.seasonOne", { event, member })
      : t("chat.suggest.seasonDays", { event, days: s.daysUntil, member });
  }
  if (s.reason === "yesterday_sales") {
    return t("chat.suggest.yesterdaySales", { day: formatSuggestionDay(s.day), member });
  }
  if (s.waitingCount === 1) {
    return s.customerName
      ? t("chat.suggest.waitingOneNamed", { customer: s.customerName, member })
      : t("chat.suggest.waitingOne", { member });
  }
  return s.customerName
    ? t("chat.suggest.waitingManyNamed", { n: s.waitingCount, customer: s.customerName, member })
    : t("chat.suggest.waitingMany", { n: s.waitingCount, member });
}

export function suggestionYesLabel(s: JobSuggestion, member: string): string {
  if (s.job.kind === "post") return t("chat.suggest.yesPost", { member });
  if (s.job.kind === "daily_summary") return t("chat.suggest.yesSummary", { member });
  return t("chat.suggest.yesReply", { member });
}

export function ManutSuggestion({ running, calls }: { running: boolean; calls?: SuggestionCalls }) {
  const s = useStore();
  const showingCache = useShowingCache();
  const shop = s.shops.current;
  const helped = helpedShop(s.shops) !== null;
  const eligible = (calls !== undefined || can("chatJobs")) && s.conn === "open" && !!shop && !helped && !showingCache;

  const [suggestion, setSuggestion] = useState<JobSuggestion | null>(null);
  const [busy, setBusy] = useState<"accept" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  // Monotonic fence so late reads/writes after unmount or workspace switch change nothing.
  const genRef = useRef(0);
  const mountedRef = useRef(true);
  const rowRef = useRef<HTMLElement | null>(null);
  const reqIdsRef = useRef(new Map<string, string>());
  const clientRef = useRef<RuntimeAdapter | null>(null);
  const callsRef = useRef(calls);
  callsRef.current = calls;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!eligible || callsRef.current) return;
    const own = createRuntime();
    clientRef.current = own;
    return () => {
      clientRef.current = null;
      own.close();
    };
  }, [eligible]);

  const ask = async <K extends Op>(op: K, params: OpParams<K>): Promise<OpResult<K>> => {
    const own = clientRef.current;
    if (!own) throw new OpError("disconnected", t("rt.offline"));
    await opened(own);
    return own.request(op, params);
  };

  useEffect(() => {
    const myGen = ++genRef.current;
    setSuggestion(null);
    setBusy(null);
    setError(null);
    setStale(false);
    reqIdsRef.current.clear();

    if (!eligible || !shop) return;
    let active = true;
    const readOp = callsRef.current
      ? callsRef.current.read(shop)
      : ask("chat.suggestion", { shop });
    void readOp
      .then((res) => {
        if (!active || !mountedRef.current || genRef.current !== myGen) return;
        if (res.shop !== shop) return;
        setSuggestion(res.suggestion);
      })
      .catch(() => {
        // Proactive suggestions stay silent on read failure; never show an error banner for an optional offer.
      });
    return () => {
      active = false;
    };
  }, [eligible, shop]);

  if (!eligible || !shop || running || !suggestion) return null;

  const manut = s.bots.find((b) => b.name === BUDDY)?.display_name ?? "Manut";
  const member = s.bots.find((b) => b.name === suggestion.job.member)?.display_name ?? FALLBACK_NAME[suggestion.job.member] ?? suggestion.job.member;
  const sentence = suggestionSentence(suggestion, member);
  const yesText = suggestionYesLabel(suggestion, member);
  const keyScope = `${shop}:${suggestion.key}`;

  async function onAccept() {
    if (busy || !shop || !suggestion || stale) return;
    const myGen = genRef.current;
    const reqId = reqIdsRef.current.get(keyScope) ?? makeRequestId();
    reqIdsRef.current.set(keyScope, reqId);
    setBusy("accept");
    setError(null);
    try {
      const res = callsRef.current
        ? await callsRef.current.accept(shop, suggestion.key, reqId)
        : await ask("chat.suggestion.accept", { shop, key: suggestion.key, request_id: reqId });
      reqIdsRef.current.delete(keyScope);
      const hadFocus = rowRef.current?.contains(document.activeElement) ?? false;
      const store = getStore();
      const cur = store.getState();
      if (cur.shops.current === shop) {
        if (res.thread_id) {
          // Open the new chat of its own created for this suggestion so the given-work line persists across reloads.
          void store.actions.openThread(BUDDY, res.thread_id);
        } else if (res.given) {
          // Unkept fallback (e.g. threads_full): show the given-work line and honest note in Manut's main chat.
          const items = cur.chats[BUDDY]?.items ?? [];
          if (!items.some((i) => i.id === res.given!.line.id)) {
            const userId = res.user?.id ?? `${UNKEPT_LINE}req:${res.task_id}`;
            const userText = res.user?.text ?? yesText;
            const nowMs = (res.user?.ts ?? Date.now() / 1000) * 1000;
            store.dispatch({ type: "local.user", bot: BUDDY, id: userId, text: userText, now: nowMs });
            store.dispatch({ type: "send.ok", bot: BUDDY, id: userId, now: nowMs, given: res.given });
          }
        }
      }
      if (!mountedRef.current || genRef.current !== myGen) return;
      setSuggestion(null);
      setBusy(null);
      if (hadFocus && !res.thread_id) focusComposer();
    } catch (err) {
      if (!mountedRef.current || genRef.current !== myGen) return;
      setBusy(null);
      const { code, message } = errorOf(err);
      if (code === "suggestion_stale" || code === "feature_disabled") {
        setStale(true);
      }
      setError(message || t("rt.unavailable"));
    }
  }

  async function onDismiss() {
    if (busy || !shop || !suggestion) return;
    // If the suggestion already went stale on the server, hide locally without sending another write.
    if (stale) {
      const hadFocus = rowRef.current?.contains(document.activeElement) ?? false;
      setSuggestion(null);
      setError(null);
      if (hadFocus) focusComposer();
      return;
    }
    const myGen = genRef.current;
    setBusy("dismiss");
    setError(null);
    try {
      if (callsRef.current) {
        await callsRef.current.dismiss(shop, suggestion.key);
      } else {
        await ask("chat.suggestion.dismiss", { shop, key: suggestion.key });
      }
      if (!mountedRef.current || genRef.current !== myGen) return;
      const hadFocus = rowRef.current?.contains(document.activeElement) ?? false;
      setSuggestion(null);
      setBusy(null);
      if (hadFocus) focusComposer();
    } catch (err) {
      if (!mountedRef.current || genRef.current !== myGen) return;
      setBusy(null);
      const { message } = errorOf(err);
      setError(message || t("chat.suggest.dismissFailed"));
    }
  }

  return (
    <section
      ref={rowRef}
      className="suggest-row"
      aria-label={t("chat.suggest.label")}
      data-testid="manut-suggestion"
      data-suggestion-key={suggestion.key}
    >
      <div className="suggest-head">
        <Avatar bot={BUDDY} size={34} />
        <span className="suggest-who">{manut}</span>
      </div>
      <p className="suggest-text" data-testid="manut-suggestion-text">
        {sentence}
      </p>
      <div className="suggest-acts">
        {!stale && (
          <button
            type="button"
            className="suggest-btn suggest-yes"
            aria-disabled={busy !== null || undefined}
            aria-busy={busy === "accept" || undefined}
            onClick={() => void onAccept()}
            data-testid="manut-suggestion-yes"
          >
            {busy === "accept" ? (
              <>
                <Spinner />
                {t("chat.suggest.starting")}
              </>
            ) : (
              yesText
            )}
          </button>
        )}
        <button
          type="button"
          className="suggest-btn suggest-not-yet"
          aria-disabled={busy !== null || undefined}
          aria-busy={busy === "dismiss" || undefined}
          onClick={() => void onDismiss()}
          data-testid="manut-suggestion-not-yet"
        >
          {t("chat.suggest.notYet")}
        </button>
      </div>
      {error && (
        <p className="suggest-err" role="alert" data-testid="manut-suggestion-error">
          {error}
        </p>
      )}
    </section>
  );
}
