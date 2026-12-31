import { memo, useId, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { getStore, type ChatItem, type MessageItem } from "../../state/store";
import { getDraft } from "../../app/drafts";
import { maskSecrets, revealHidden } from "../../lib/secrets";
import { openSpecialistPath, resolveSignedSpecialist, useReturnFocus } from "../../pages/specialistPath";
import { Avatar, SourceIcon } from "../../ui";
import { LiveFace } from "./Typing";
import { Markdown } from "./Markdown";
import { DrawingChatContext } from "../drawing/Drawing";
import { MediaList } from "./Media";
import { splitMedia } from "./mediaLines";
import { KeptFiles, SentFiles } from "./Attach";
import { SkillText } from "./Skills";
import { CopyButton } from "./Copy";
import { sayInBox } from "./boxNotes";
import { AgentChips } from "./AgentChip";
import { draftsAllowed, stripDrafts } from "./agentDraft";
import { t } from "../../i18n";
import { hhmm } from "../../app/time";
import { QueueExplain, QueueMark, type QueueChoice, type QueueOffReasons } from "./QueueMark";
import type { Quote } from "./answers";
import { Icon } from "../../ui/icons";
import { splitSent } from "../box/carry";
import { readFromChat } from "../../jobs/reachList";
import { readFromProgram } from "../../threadsMcp/list";
import { ANSWER_FACE } from "./faceSize";
import { answerKeys } from "./answerKeys";
import "../box/carry.css";
import { JobCard } from "../../canvas/JobCard";

const MAX_MODEL_NAME_LEN = 64;
const MODEL_SAFE_PROVIDERS = new Set([
  "anthropic",
  "openai",
  "google",
  "gemini",
  "deepseek",
  "xai",
  "x-ai",
  "mistral",
  "mistralai",
  "meta",
  "meta-llama",
  "qwen",
  "moonshot",
  "moonshotai",
  "zhipu",
  "cohere",
  "perplexity",
  "openrouter",
  "bedrock",
  "vertex",
  "azure",
  "ollama",
  "groq",
  "together",
  "fireworks",
  "huggingface",
  "minimax",
  "kimi",
]);
const MODEL_BLOCKED_PREFIX = /^(?:acct|org|usr|user|cus|cust|sk|pk|pat|rk|whsec|tok|key|proj|team|shop|ws|tenant)[_-]/i;
const MODEL_BLOCKED_WORDS = new Set([
  "usd",
  "eur",
  "gbp",
  "jpy",
  "krw",
  "cny",
  "rmb",
  "thb",
  "aud",
  "cad",
  "sgd",
  "baht",
  "satang",
  "cent",
  "cents",
  "dollar",
  "dollars",
  "cost",
  "price",
  "pricing",
  "bill",
  "billing",
  "credit",
  "credits",
  "quota",
  "allowance",
  "budget",
  "plan",
  "tier",
  "subscription",
  "free",
  "paid",
  "trial",
  "account",
  "accounts",
  "key",
  "keys",
  "apikey",
  "secret",
  "secrets",
  "token",
  "tokens",
  "bearer",
  "password",
  "passwd",
  "auth",
  "oauth",
  "login",
  "sample",
  "practice",
  "demo",
  "mock",
  "default",
  "auto",
  "unknown",
  "none",
  "null",
  "undefined",
  "local",
  "localhost",
  "computer",
  "machine",
  "device",
  "cloud",
  "hosted",
  "managed",
  "proxy",
  "gateway",
  "server",
  "endpoint",
  "ollama",
  "your",
  "my",
  "own",
  "manut",
  "workspace",
  "connected",
  "mode",
  "route",
  "custom",
  "starter",
  "enterprise",
  "business",
  "personal",
  "service",
  "reply",
  "answer",
  "assistant",
  "agent",
  "coding",
  "monthly",
  "daily",
  "limit",
  "usage",
  "spend",
  "balance",
  "cap",
  "organization",
  "project",
  "tenant",
  "customer",
  "email",
  "phone",
  "error",
  "failed",
  "offline",
  "unavailable",
  "available",
  "please",
  "check",
  "using",
  "via",
  "through",
  "on",
  "in",
  "of",
  "for",
  "the",
  "this",
  "that",
  "not",
]);
const MODEL_LEAF_RE = /^[A-Za-z][A-Za-z0-9 ._:+-]{0,63}$/;
const MODEL_IPV4_RE = /\b\d{1,3}(?:\.\d{1,3}){3}\b/;
const MODEL_HOST_PORT_RE = /:\d{1,5}(?=$|[\s/])/;
const MODEL_DOMAIN_RE = /\b[a-z0-9-]+\.[a-z]{2,}\b/i;

/** Fail-closed ASCII model-name allowlist: returns a clean display model name only, rejecting keys, accounts,
 *  org/user IDs, endpoints/IPs, prices, plans, localized route labels, and prose. */
export function safeModelName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_MODEL_NAME_LEN) return null;
  if (!/^[\x20-\x7e]+$/.test(trimmed)) return null;
  if (revealHidden(trimmed) !== trimmed || maskSecrets(trimmed) !== trimmed) return null;
  if (trimmed.includes("://") || /[^A-Za-z0-9 ._:/+-]/.test(trimmed)) return null;
  if (MODEL_IPV4_RE.test(trimmed) || MODEL_HOST_PORT_RE.test(trimmed) || MODEL_DOMAIN_RE.test(trimmed)) return null;

  let leaf = trimmed;
  if (trimmed.includes("/")) {
    const parts = trimmed.split("/");
    if (parts.length < 2 || parts.length > 3 || parts.some((p) => !p)) return null;
    const prefixes = parts.slice(0, -1);
    if (!prefixes.every((p) => MODEL_SAFE_PROVIDERS.has(p.toLowerCase()))) return null;
    leaf = parts[parts.length - 1];
  }

  if (!leaf || leaf.length > MAX_MODEL_NAME_LEN || !MODEL_LEAF_RE.test(leaf)) return null;
  if (/\s{2,}/.test(leaf) || /[.:+_-]$/.test(leaf)) return null;
  if ((leaf.match(/:/g)?.length ?? 0) > 1) return null;
  // Every dot in a model name must sit between version digits (e.g. gpt-5.4, Opus 5.5, llama3.2:8b), never a domain.
  if (/(?:^|[^\d])\.|\.(?:$|[^\d])/.test(leaf)) return null;

  const words = leaf.split(" ");
  if (words.length > 3) return null;
  for (const word of words) {
    if (MODEL_BLOCKED_PREFIX.test(word)) return null;
    const subtokens = word.split(/[-_:+]+/).filter(Boolean);
    for (const tok of subtokens) {
      if (MODEL_BLOCKED_PREFIX.test(tok) || MODEL_BLOCKED_WORDS.has(tok.toLowerCase())) return null;
    }
  }
  return leaf;
}

/** Resolve the model name that produced an assistant answer without leaking a different turn's model or unsafe metadata. */
export function resolveAnswerModel(opts: {
  prop?: string;
  bot?: string;
  messageId?: string | null;
  watch?: boolean;
  items?: readonly ChatItem[];
  last?: boolean;
  cost?: boolean;
  chatModel?: string;
  modelPicked?: boolean;
  hasAgentBox?: boolean;
  hasLiveTurn?: boolean;
}): string | null {
  if (opts.watch) return null;
  if (opts.prop !== undefined) return safeModelName(opts.prop);
  const storeState = opts.items === undefined && opts.bot ? getStore().getState() : undefined;
  const storeChat = storeState && opts.bot ? storeState.chats[opts.bot] : undefined;
  const items = opts.items ?? storeChat?.items;
  if (!opts.messageId || !items?.length) return null;
  const idx = items.findIndex((entry) => entry.kind === "assistant" && entry.id === opts.messageId);
  if (idx < 0) return null;
  const target = items[idx];
  if (target.kind !== "assistant" || target.watch) return null;

  let activityTurnId: string | null = null;
  for (let i = idx - 1; i >= 0; i -= 1) {
    const prev = items[i];
    if (prev.kind === "user") break;
    if (prev.kind === "assistant" && prev.watch) break;
    if (prev.kind === "activity") {
      activityTurnId = prev.turn.id;
      const calls = prev.turn.calls ?? [];
      for (let c = calls.length - 1; c >= 0; c -= 1) {
        if (calls[c].model !== undefined) {
          // Fail closed on the latest recorded model call: never skip an unsafe call to credit an earlier step.
          return safeModelName(calls[c].model);
        }
      }
      break;
    }
  }

  if (opts.last && opts.cost) {
    // Only allow chat-level model fallback when this item is genuinely the latest non-watch assistant answer,
    // not an agent:* or AgentBox chat, backed by a live turn in this session, and with no post-turn model switch.
    if (opts.bot?.startsWith("agent:")) return null;
    const hasAgentBox = opts.hasAgentBox ?? Boolean(opts.bot && storeState?.agentBox[opts.bot]);
    if (hasAgentBox) return null;
    const liveTurnId = storeChat?.turn?.id ?? storeChat?.lastTurn?.id ?? null;
    const hasLiveTurn = opts.hasLiveTurn ?? (opts.items === undefined ? Boolean(liveTurnId) : false);
    if (!hasLiveTurn) return null;
    if (
      opts.items === undefined &&
      (activityTurnId === null || (activityTurnId !== storeChat?.turn?.id && activityTurnId !== storeChat?.lastTurn?.id))
    ) {
      return null;
    }
    for (let i = items.length - 1; i > idx; i -= 1) {
      const later = items[i];
      if ((later.kind === "assistant" && !later.watch) || later.kind === "activity") return null;
    }
    const picked = opts.items !== undefined ? Boolean(opts.modelPicked) : Boolean(storeChat?.picked?.model);
    if (!picked) {
      const fallback = opts.items !== undefined ? opts.chatModel : storeChat?.model;
      return safeModelName(fallback);
    }
  }
  return null;
}

const noopSubscribe = () => () => undefined;

/** Subscribing action row for a finished assistant answer: reads only the primitive resolved model string from the
 *  store via useSyncExternalStore so React.memo(Bubble) stays cheap while live model.call and model.set updates
 *  render immediately. */
function AnswerActions({
  shown,
  bot,
  msgId,
  watch,
  last,
  cost,
  model,
  partial,
  onRegenerate,
  onContinue,
  continueDisabled,
  onStop,
  flip,
  prevBtn,
  nextBtn,
  step,
}: {
  shown: string;
  bot?: string;
  msgId: string | null;
  watch?: boolean;
  last?: boolean;
  cost?: boolean;
  model?: string;
  partial?: MessageItem["partial"];
  onRegenerate?: () => void;
  onContinue?: () => void;
  continueDisabled?: string;
  onStop?: () => void;
  flip?: { n: number; m: number; onPrev: () => void; onNext: () => void };
  prevBtn: React.RefObject<HTMLButtonElement | null>;
  nextBtn: React.RefObject<HTMLButtonElement | null>;
  step: (dir: -1 | 1) => void;
}) {
  const flipPrevWhyId = useId();
  const flipNextWhyId = useId();
  const continueWhyId = useId();
  const subscribe = !watch && model === undefined && bot && msgId ? getStore().subscribe : noopSubscribe;
  const getModel = () => resolveAnswerModel({ prop: model, bot, messageId: msgId, watch, last, cost });
  const answerModel = useSyncExternalStore(subscribe, getModel, getModel);
  const showContinue = partial === "stopped" && !onStop && Boolean(onContinue);
  if (!(shown.trim() || onRegenerate || showContinue || (flip && flip.m > 1) || answerModel)) return null;
  return (
    <div className={`msg-acts${last ? " last" : ""}`} role="group" aria-label={t("ans.acts")} data-testid="answer-acts">
      {/* "Copied" on the button for 2 seconds and in the box's toast for 4 (the flow's Copy); a copy the system blocked says only on
          the button, in its own words */}
      {flip && flip.m > 1 && (
        <span className="msg-flip" role="group" aria-label={t("ans.versionOf", { n: flip.n, m: flip.m })} data-testid="answer-flip">
          <button
            type="button"
            className="msg-act"
            ref={prevBtn}
            onClick={() => step(-1)}
            disabled={flip.n <= 1}
            aria-label={t("ans.versionPrev")}
            title={flip.n <= 1 ? t("bub.firstAnswer") : undefined}
            aria-describedby={flip.n <= 1 ? flipPrevWhyId : undefined}
            data-testid="answer-flip-prev"
          >
            <Icon name="chevron-left" />
          </button>
          {flip.n <= 1 && (
            <span id={flipPrevWhyId} className="k-vh">
              {t("bub.firstAnswer")}
            </span>
          )}
          <span aria-hidden="true" data-testid="answer-flip-at">
            {flip.n} / {flip.m}
          </span>
          <button
            type="button"
            className="msg-act"
            ref={nextBtn}
            onClick={() => step(1)}
            disabled={flip.n >= flip.m}
            aria-label={t("ans.versionNext")}
            title={flip.n >= flip.m ? t("bub.latestAnswer") : undefined}
            aria-describedby={flip.n >= flip.m ? flipNextWhyId : undefined}
            data-testid="answer-flip-next"
          >
            <Icon name="chevron-right" />
          </button>
          {flip.n >= flip.m && (
            <span id={flipNextWhyId} className="k-vh">
              {t("bub.latestAnswer")}
            </span>
          )}
        </span>
      )}
      {shown.trim() && <CopyButton className="msg-act" words text={() => shown} testId="copy-answer" onDone={bot ? () => sayInBox(bot, t("copy.done")) : undefined} />}
      {onRegenerate && (
        <button
          type="button"
          className="msg-act msg-regen"
          onClick={onStop ?? onRegenerate}
          title={onStop ? t("cmp.stop") : t("cmp.regenTip")}
          data-testid={onStop ? "bubble-stop" : "bubble-regenerate"}
        >
          <Icon name={onStop ? "stop" : "rotate-cw"} />
          {/* an answer that was stopped or failed halfway offers Try again where a whole one offers Regenerate: the same send */}
          <span>{onStop ? t("cmp.stop") : partial ? t("ans.tryAgain") : t("cmp.regen")}</span>
        </button>
      )}
      {showContinue && (
        <>
          <button
            type="button"
            className="msg-act msg-continue"
            onClick={(e) => {
              if (continueDisabled) return;
              // Move focus to the enabled composer BEFORE sending removes this Continue button.
              if (document.activeElement === e.currentTarget) {
                const pane = e.currentTarget.closest("[data-pane]");
                const composer =
                  pane?.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled)') ??
                  document.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled)');
                composer?.focus();
              }
              onContinue?.();
            }}
            disabled={Boolean(continueDisabled)}
            title={continueDisabled || t("ans.continueTip")}
            aria-describedby={continueDisabled ? continueWhyId : undefined}
            data-testid="bubble-continue"
          >
            <Icon name="chevron-right" />
            <span>{t("ans.continue")}</span>
          </button>
          {continueDisabled && (
            <span id={continueWhyId} className="k-vh">
              {continueDisabled}
            </span>
          )}
        </>
      )}
      {answerModel && (
        <span className="msg-cost" data-testid="answer-model">
          <span className="k-vh">{t("bub.model", { model: answerModel })}</span>
          <span aria-hidden="true">{answerModel}</span>
        </span>
      )}
      {cost && (
        <span className="msg-cost" data-testid="answer-cost">
          {t("ans.noCost")}
        </span>
      )}
    </div>
  );
}

/** Messenger bubble, filled on both sides. Bot text renders markdown; user text stays plain. Files the bot
 * sent (`MEDIA:` lines) leave the text and show under it in the same column as the bubble, in order; while
 * streaming the lines are only hidden. Files the person sent sit under their own bubble, on the right.
 * Memoized: a store change elsewhere (a streamed token) must not re-render every bubble and its face. */
export const Bubble = memo(function Bubble({
  item,
  streaming,
  bot,
  face,
  faceEl,
  live,
  waiting,
  onEdit,
  editKeepsFiles,
  from,
  onQueue,
  queueBusy,
  queueOff,
  last,
  quote,
  onQuote,
  drawingsBy,
  onRegenerate,
  onContinue,
  continueDisabled,
  flip,
  onStop,
  who,
  onRetry,
  cost,
  model,
  queuedFor,
}: {
  item: Pick<MessageItem, "kind" | "text" | "error" | "reply" | "files" | "kept" | "skills" | "wait" | "held" | "steered" | "readAt" | "steerReply" | "steerUnknown" | "steerUnused" | "unsure" | "autoSteer" | "partial"> & Partial<Pick<MessageItem, "id" | "job" | "watch">>;
  streaming?: boolean;
  /** The bot whose face sits beside its bubble; `face` false keeps the indent without repeating it. */
  bot?: string;
  face?: boolean;
  /** Drawn in the face column instead of the bot's picture (a SESSIONS chat's agent mark). */
  faceEl?: ReactNode;
  /** The answer being written: its face wears the live ring (the bot is still working). */
  live?: boolean;
  /** The turn waits on a card of its own: the face wears its waiting look in the ring's place (item 167b). */
  waiting?: boolean;
  /** A user bubble the agent can take back (a SESSIONS chat's last message): its Edit control. */
  onEdit?: () => void;
  /** The turn Edit takes back changed files: a quiet line beside it says they stay as they are. */
  editKeepsFiles?: boolean;
  /** A user bubble someone else sent (a parent agent, in a read-only agent-to-agent chat): their small mark and name
   *  above it. */
  from?: ReactNode;
  /** A held message (steer queue): its ↵ mark's menu. */
  onQueue?: (c: QueueChoice) => void;
  /** Its steer is on the way: the mark waits. */
  queueBusy?: boolean;
  /** The person's last message in the chat: it carries the "Read" mark. The chat's last answer: its row stays shown (item
   *  324). */
  last?: boolean;
  /** Menu items that are off, with their reasons (a SESSIONS chat's agent). */
  queueOff?: QueueOffReasons;
  /** A bot answer: the message of the person's it replies to, when that is not plain from where it sits; a click
   *  scrolls to that message. */
  quote?: Quote | null;
  onQuote?: (id: string) => void;
  /** A chat's timeline: who its answers' drawings are by. A finished answer's html and svg blocks then offer Show
   *  drawing (src/chat/drawing/); a bubble anywhere else never does. */
  drawingsBy?: string;
  /** The chat's last answer (regenerate.ts): Regenerate beside Copy, which is Stop while the new answer is being written. */
  onRegenerate?: () => void;
  /** Sends an explicit localized continuation prompt for a stopped answer (`partial === "stopped"`), never auto-sent. */
  onContinue?: () => void;
  /** Reason Continue is disabled (e.g., another turn is running or chat is offline). */
  continueDisabled?: string;
  /** The "1 / 2" flip between this answer and the ones it replaced (answerVersions.ts): `n` is the one shown, 1-based, of `m`. */
  flip?: { n: number; m: number; onPrev: () => void; onNext: () => void };
  /** Stops the answer being written; the control is Stop in place of Regenerate while it is given and one is. */
  onStop?: () => void;
  /** An answer: the member who said it, by the name the team uses. The answer is an article named so (item 324). */
  who?: string;
  /** A message that did not send: Try again puts its words back in the box (in front of anything typed there since), for
   *  the person to send them as any message goes. */
  onRetry?: () => void;
  /** The turn's cost goes in this answer's row: the chat's last answer, when it answers something the person sent. */
  cost?: boolean;
  /** Optional explicit model name that produced this answer (sanitized to model name only). */
  model?: string;
  /** A message that waits for the member to finish (held by Manut, or queued in the agent): who it waits for, by the name the team
   *  uses. The bubble says so in a blue chip, the flow's "Queued: sends when Mali finishes" (item 324). A string, so the bubble stays
   *  memoized. */
  queuedFor?: string;
}) {
  // The flip's two buttons. A step that leaves the focused arrow disabled hands focus to the other arrow, which is itself disabled until
  // the step lands (at "2 / 2" Next is off), so the hand-over is noted here and made in the layout effect once the buttons have
  // their new state, before the browser paints: a keyboard person is never dropped to the page. Hooks stay above the user bubble's
  // early return.
  const prevBtn = useRef<HTMLButtonElement>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);
  const signedLinkBtn = useRef<HTMLButtonElement>(null);
  const handOver = useRef<"prev" | "next" | null>(null);
  const at = flip?.n;
  useLayoutEffect(() => {
    const to = handOver.current;
    handOver.current = null;
    (to === "next" ? nextBtn : to === "prev" ? prevBtn : null)?.current?.focus();
  }, [at]);
  // Restore exact scroll offset and keyboard focus onto the signed-reply link when returning from the specialist panel (UX C03, #1157).
  const msgId = item.id ?? null;
  const hasSignedJob = item.kind === "assistant" && !streaming && Boolean(item.job);
  useReturnFocus(hasSignedJob ? bot : undefined, msgId, signedLinkBtn);
  const step = (dir: -1 | 1) => {
    if (!flip) return;
    const to = flip.n + dir;
    if (dir < 0 ? to <= 1 : to >= flip.m) handOver.current = dir < 0 ? "next" : "prev";
    (dir < 0 ? flip.onPrev : flip.onNext)();
  };
  if (item.kind === "user") {
    // one being steered into the running answer reads as a plain sent message (messenger style), not a held one
    const held = !!item.held && !item.autoSteer;
    // a SESSIONS chat's waiting message carries the mark too (held by manut, or already with the agent)
    const marked = (held || item.wait === "queued" || !!item.steerUnknown) && !!onQueue;
    // copy the prompt, as typed (on hover; it takes no room). Not a held one: it is not sent yet, and its ↓ puts it
    // back in the box; one whose steer never answered may have reached the bot, so it has it (promptHistory.ts)
    const copy = item.text.trim() && !(held && !item.steerUnknown) && (
      <CopyButton className="msg-prompt" text={() => item.text} testId="copy-prompt" />
    );
    // messenger-style receipt: the bot has it (sent, its turn started, or the steer was queued). Under the last
    // message only, small and muted beside the bubble's bottom-left corner, as KakaoTalk shows time and read state
    const read = item.readAt !== undefined && last && (
      <span className="msg-read" data-testid="bubble-read">
        {item.readAt ? t("bub.readAt", { time: hhmm(new Date(item.readAt)) }) : t("bub.read")}
      </span>
    );
    return (
      <div
        className={`msg u${item.wait ? ` ${item.wait}` : ""}${held ? " held" : ""}`}
        data-testid="bubble-user"
        data-wait={item.wait}
        data-held={held || undefined}
        data-steered={item.steered || undefined}
      >
        {from && (
          <div className="msg-from" data-testid="bubble-from">
            {from}
          </div>
        )}
        {(item.text || !item.files?.length) &&
          (marked && onQueue ? (
            // a held message: its ↵ mark before the bubble, on the bubble's first line
            <div className="msg-line">
              {copy}
              <QueueMark onPick={onQueue} busy={queueBusy} off={queueOff} unknown={!!item.steerUnknown} />
              <div className="b">
                <SentText text={item.text} skills={item.skills} />
              </div>
            </div>
          ) : read ? (
            // the read mark beside the bubble's bottom edge; the copy button before it, so the two never overlap
            <div className="msg-line msg-line-read">
              <span className="msg-side">
                {copy}
                {read}
              </span>
              <div className="b">
                <SentText text={item.text} skills={item.skills} />
              </div>
            </div>
          ) : (
            <div className="b">
              <SentText text={item.text} skills={item.skills} />
              {copy}
            </div>
          ))}
        {/* the flow's blue Queued chip: this message waits and goes when the turn ends. Its ↵ ↓ × are the buttons beside the bubble
            (the flow's Edit and ×). One whose steer never answered may already be in the answer, and says that instead. */}
        {(held || item.wait === "queued") && !item.steerUnknown && queuedFor && (
          <div className="msg-queued" data-testid="queued-chip">
            <span className="msg-queued-dot" aria-hidden="true" />
            {t("sq.queued", { name: queuedFor })}
          </div>
        )}
        {marked && (
          <QueueExplain off={queueOff} unknown={!!item.steerUnknown} unused={!!item.steerUnused} />
        )}
        {item.files?.length ? <SentFiles files={item.files} /> : item.kept?.length ? <KeptFiles files={item.kept} /> : null}
        {item.reply && (
          <div className="msg-reply" data-testid="bubble-reply">
            {t("bub.replyTarget")} <SourceIcon source={item.reply.source} size={11} /> {item.reply.label}
          </div>
        )}
        {/* files only: the read mark goes under them */}
        {!(item.text || !item.files?.length) && read}
        {item.steered && item.steerReply && (
          <div className="msg-wait msg-steer-reply" data-testid="bubble-steer-reply">
            <span className="msg-steer-arrow" aria-hidden>
              ↳
            </span>
            {item.steerReply}
          </div>
        )}
        {item.steerUnknown && (
          <div className="msg-wait" data-testid="bubble-steer-unknown">
            {item.steerUnused ? t("sq.unused") : t("sq.unknown")}
          </div>
        )}
        {item.wait === "dropped" && (
          <div className="msg-wait" data-testid="bubble-dropped">
            {t("ctl.dropped")}
          </div>
        )}
        {/* the flow's "Didn't send · Try again" (item 324), with what went wrong between: the words stay in the bubble, and
            Try again puts them back in the box, so they go again only through the box's own send. One nobody knows of (`unsure`)
            is never said not to have gone: what is known stands alone. */}
        {item.error && (
          <div className="msg-err" data-testid="bubble-error">
            <span>{item.unsure ? item.error : `${t("ans.didntSend")} · ${item.error}`}</span>
            {onRetry && (
              <button type="button" className="msg-retry" onClick={onRetry} title={t("ans.tryTip")} data-testid="bubble-retry">
                {t("ans.tryAgain")}
              </button>
            )}
          </div>
        )}
        {onEdit && (
          <button type="button" className="msg-edit" onClick={onEdit} title={t("rw.tip")} data-testid="bubble-edit">
            {t("rw.edit")}
          </button>
        )}
        {onEdit && editKeepsFiles && (
          <div className="msg-edit-note" data-testid="bubble-edit-note">
            {t("rw.filesStay")}
          </div>
        )}
      </div>
    );
  }
  const { text, paths } = splitMedia(item.text);
  // a draft block shows only as its chip under the reply (where the chip can show); the chips still read `text`
  const shown = bot ? draftless(text, bot, !!streaming) : text;
  const faceNode =
    bot &&
    (faceEl ? (
      <span className={`msg-face${face === false ? " blank" : ""}`}>{faceEl}</span>
    ) : (
      <Avatar bot={bot} size={ANSWER_FACE} className={`msg-face${face === false ? " blank" : ""}`} />
    ));
  // the answer's row (item 324, the design system's Message): Copy, then Regenerate (Stop while the new answer is written),
  // then the clean model name (when known) and the turn's cost. Always shown under the chat's last answer, on hover or focus
  // under an earlier one. No runtime reports a turn's cost to the chat yet, so the row says so, as the flow asks of a runtime
  // that reports none.
  // a version with only media lines has no words to copy, but its flip must stay: the row is kept for it
  const acts = !streaming && (
    <AnswerActions
      shown={shown}
      bot={bot}
      msgId={msgId}
      watch={Boolean(item.watch)}
      last={last}
      cost={cost}
      model={model}
      partial={item.partial}
      onRegenerate={onRegenerate}
      onContinue={onContinue}
      continueDisabled={continueDisabled}
      onStop={onStop}
      flip={flip}
      prevBtn={prevBtn}
      nextBtn={nextBtn}
      step={step}
    />
  );
  const body = (
    <div
      className={`msg a${streaming ? " streaming" : ""}${bot ? " face" : ""}`}
      // each answer is an article named by its member; with the focus in it, C copies and R regenerates (the flow's keyboard)
      role={who ? "article" : undefined}
      aria-label={who}
      onKeyDown={who ? answerKeys : undefined}
      data-testid={streaming ? "bubble-streaming" : "bubble-bot"}
      data-partial={item.partial}
    >
      {bot && live && face !== false ? (
        // the ring, or while the turn waits on a card the face's waiting look: LiveFace says which (the same node as `faceNode`)
        <LiveFace bot={bot} face={faceEl ? faceNode : undefined} waiting={waiting} />
      ) : (
        faceNode
      )}
      {/* one column beside the face: the caption, then the files under it */}
      <div className="msg-col">
        {(shown || streaming || (paths.length === 0 && shown === text)) && (
          <div className="b md">
            {/* a drawing only once the answer is finished: never while it is written */}
            <DrawingChatContext.Provider value={bot ?? null}>
              <Markdown text={shown} drawingsBy={streaming ? undefined : drawingsBy} />
            </DrawingChatContext.Provider>
          </div>
        )}
        {bot && !streaming && paths.length > 0 && <MediaList bot={bot} paths={paths} />}
        {/* an `manut-agent` draft in a finished reply: its Add agent chip (main and folder chats only; `bot` is the chat) */}
        {bot && !streaming && <AgentChips chatKey={bot} text={text} />}
        {/* an answer about one of the team's jobs: its draft as a card, or See the steps, each opening the canvas beside the chat (item 325) */}
        {/* the card names the draft's writer when the job says who it is (Connected: Nam's draft in Manut's thread), else the chat's member */}
        {item.job && !streaming && <JobCard job={item.job} who={item.job.who ?? who ?? ""} />}
        {/* signed specialist reply attribution (UX C03, #1157): connects the reply directly to its specialist panel, job, and source thread */}
        {item.job && !streaming && <SignedReplyLink btnRef={signedLinkBtn} job={item.job} bot={bot} who={who} messageId={msgId} />}
        {/* the words kept from a turn the person stopped: marked, so they are never taken for a whole answer */}
        {item.partial === "stopped" && !streaming && (
          <div className="msg-stopped" data-testid="answer-stopped">
            {t("ans.stoppedMark")}
          </div>
        )}
        {acts}
      </div>
    </div>
  );
  if (!quote) return body;
  // what this answer replies to, above it in the bubbles' column (the face stays beside the bubble): each message's
  // first line, a click brings that message into view
  return (
    <>
      <div className={`msg-quotes${bot ? " face" : ""}`} data-testid="bubble-quote">
        <span className="msg-quote-h" data-testid="bubble-quote-head">
          <Icon name="reply" />
          {t("bub.repliedTo", { n: quote.lines.length + quote.more })}
        </span>
        {quote.more > 0 && <span className="msg-quote-n">{t("bub.quoteMore", { n: quote.more })}</span>}
        {quote.lines.map((l) => (
          <button key={l.id} type="button" className="msg-quote" onClick={() => onQuote?.(l.id)} title={t("bub.quoteTip")} data-testid="bubble-quote-line">
            {l.text}
          </button>
        ))}
      </div>
      {body}
    </>
  );
});

/** Signed specialist reply attribution under a job-backed answer (UX C03, #1157): opens the specialist's team panel while
 *  keeping Manut as the main conversation, and saves the source thread, message, scroll, and draft for Back restoration. */
function SignedReplyLink({
  btnRef,
  job,
  bot,
  who,
  messageId,
}: {
  btnRef: React.RefObject<HTMLButtonElement | null>;
  job: NonNullable<MessageItem["job"]>;
  bot?: string;
  who?: string;
  messageId: string | null;
}) {
  const store = getStore();
  const state = store.getState();
  const signed = resolveSignedSpecialist({
    job,
    chatBot: bot,
    bots: state.bots,
    who,
  });
  if (!signed) return null;
  const open = (e: React.MouseEvent<HTMLButtonElement>) => {
    const sourceChat = bot || "buddy";
    const leadBot = state.bots.find((b) => b.name === sourceChat) ?? state.bots.find((b) => b.name === "buddy");
    const sourceLabel = leadBot?.display_name || who || "Manut";
    const scroller = e.currentTarget.closest<HTMLElement>(".thread");
    openSpecialistPath({
      shopId: state.shops.current,
      sourceChat,
      sourceLabel,
      messageId,
      jobId: signed.jobId,
      signedMemberId: signed.memberId,
      signedMemberName: signed.displayName,
      signedMemberRole: signed.role,
      scrollTop: scroller ? scroller.scrollTop : null,
      draftText: getDraft(sourceChat),
      returnFocusSelector: messageId
        ? `[data-row="${messageId}"] [data-testid="signed-reply-link"]`
        : '[data-testid="signed-reply-link"]',
    });
    store.actions.openMemberPage(signed.memberId);
  };
  return (
    <div className="msg-reply" data-testid="signed-reply-row">
      <button
        ref={btnRef}
        type="button"
        className="lk"
        onClick={open}
        aria-label={t("member.signedOpen", { name: signed.displayName })}
        data-testid="signed-reply-link"
        data-member={signed.memberId}
        data-job={signed.jobId ?? ""}
        data-msg={messageId ?? ""}
      >
        {t("member.signedBy", { name: signed.displayName })} · {t("member.viewSpecialist")}
      </button>
    </div>
  );
}

/** The reply text the bubble shows: without the manut-agent blocks of a chat that turns them into chips. */
function draftless(text: string, chatKey: string, streaming: boolean): string {
  let out = text;
  if (draftsAllowed(chatKey)) out = stripDrafts(out, streaming);
  return out;
}

/** The person's own message: the notes it carried in front (item 97, chat/box/carry.ts) drawn as their quote with their note
 *  under it, another chat's context folded under its title, then what they typed. A message with none is the typed text. One that
 *  came from another chat (item 102k) says where from, above its words. */
function SentText({ text, skills }: { text: string; skills?: string[] }) {
  // a message that arrived from another chat on its card's Send there, or a lane's brief from Start lane (item 102k): the chat it
  // came from above its words, so it never reads as typed here
  const from = readFromChat(text);
  if (from) {
    return (
      <>
        <span className="msg-reached" data-testid="bubble-reached-from">
          <Icon name="link" size={12} />
          {t("reach.from", { title: from.title })}
        </span>
        <SkillText text={from.words} skills={skills} />
      </>
    );
  }
  // a message a program outside Manut AI asked to send and the person sent on (item 103c): the program above its words
  const program = readFromProgram(text);
  if (program) {
    return (
      <>
        <span className="msg-reached" data-testid="bubble-from-program">
          <Icon name="plug" size={12} />
          {t("tm.from", { name: program.name })}
        </span>
        <SkillText text={program.words} skills={skills} />
      </>
    );
  }
  const parts = splitSent(text);
  if (!parts.quotes.length && !parts.contexts.length) return <SkillText text={text} skills={skills} />;
  return (
    <>
      {parts.quotes.map((q, i) => (
        <blockquote key={`q${i}`} className="msg-carry" aria-label={t("carry.quoted")} data-testid="bubble-carry">
          <p className="msg-carry-q">{q.quote}</p>
          {q.note && (
            <p className="msg-carry-n" data-testid="bubble-carry-note">
              {q.note}
            </p>
          )}
        </blockquote>
      ))}
      {parts.contexts.map((c, i) => (
        <details key={`c${i}`} className="msg-ctx" data-testid="bubble-context">
          <summary>{c.title}</summary>
          <pre>{c.body}</pre>
        </details>
      ))}
      {parts.rest.trim() && <SkillText text={parts.rest} skills={skills} />}
    </>
  );
}
