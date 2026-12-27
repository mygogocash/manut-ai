// Where Buddy gets its AI (item 304, docs/buddy-ai.md). Four roads, picked in Settings › Buddy's AI:
//
// - sample: a local Practice reply, only by explicit choice. It uses no key or agent.
// - hosted: Manut AI's own free allowance, through apps/api (hosted.ts, item 304b). Off until the owner sets its size and
//   prices, so it shows as "coming soon" unless the backend says it is on (`GET /v1/buddy/hosted`), and is taken only where
//   the runtime hands `ChoosingBuddy` a hosted Buddy (Practice has no backend, so it hands none).
// - own: the person's own OpenAI or Anthropic key, kept in the keychain by the shell (src-tauri/src/own_key.rs) and sent
//   only to that provider, from the shell. The page never holds the key after it is pasted: it hands it to the shell once
//   and learns only whether one is kept.
// - agent: the coding agent on this computer (Claude Code), as before (mock/buddy.ts), for developers.
//
// With no choice made ("auto"), Buddy takes the first that can answer: hosted when it is on, then a kept key, then the
// coding agent. A computer with no keychain can still use its agent. An unreadable status or a failed key send
// stops the attempt without trying another provider. Status checks ask only whether items exist.
//
// On the key's road and the allowance's, Buddy answers in words only: the shell offers the model no tool, so nothing it says acts, and nothing
// here opens an ask. Anything that acts stays on the roads that go through approval-core, as today.
import type { AgentBox, ClarifyAnswers } from "../lib/protocol";
import { t } from "../i18n";
import type { BuddyLine, BuddyMind, BuddyOut, BuddyTurn, BuddyWho, BuddyChoice } from "./mock/buddy";
import type { AgentCommand } from "../chat/parts/commands";

/** The providers a person may bring a key for (`PROVIDERS` in own_key.rs). */
export const PROVIDERS = ["openai", "anthropic"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** Each provider's name, which stays the same in every language. */
export const PROVIDER_NAME: Record<Provider, string> = { openai: "OpenAI", anthropic: "Anthropic" };

/** The model each provider answers with (`model_of` in own_key.rs, which is what decides it). */
const PROVIDER_MODEL: Record<Provider, string> = { openai: "gpt-4.1-mini", anthropic: "claude-sonnet-5-5" };

/** Where to make a key, for the Settings row's link. */
export const KEY_PAGE: Record<Provider, string> = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
};

/** Why a key could not answer, as the shell words it (`Failure::word`). */
export type KeyFailure = "bad_key" | "no_credit" | "busy" | "model" | "offline" | "failed";
/** What a test of a kept key found. */
export type KeyTest = "ok" | "none" | KeyFailure;

/** One event of an answer through a key (`Out::wire` in own_key.rs). */
export type KeyEvent = { event: "delta"; text: string } | { event: "done" } | { event: "error"; kind: KeyFailure };

/** What the shell does for the key's road. None of it returns a key. */
export interface OwnKeyHost {
  ownKeyStatus(): Promise<Record<Provider, boolean>>;
  /** Keeps `key` in the keychain; refused (`refused`) when it is not a key of that provider's shape. */
  ownKeySave(provider: Provider, key: string): Promise<void>;
  ownKeyClear(provider: Provider): Promise<void>;
  ownKeyTest(provider: Provider): Promise<KeyTest>;
  ownKeyChat(provider: Provider, system: string, lines: BuddyLine[], onEvent: (ev: KeyEvent) => void): Promise<number>;
  ownKeyStop(id: number): Promise<void>;
}

/** The roads, and "auto" for no choice made. "sample" keeps Practice local with zero provider calls (UX G03, #1112). */
export type Runtime = "auto" | "hosted" | "own" | "agent" | "sample";
export interface AiChoice {
  runtime: Runtime;
  provider: Provider;
}
const DEFAULT_CHOICE: AiChoice = { runtime: "auto", provider: "openai" };

/** Where the choice is kept: this page's own storage. It holds no key, only which road and which provider. */
const CHOICE_KEY = "manut.buddy.ai";
const RUNTIMES: readonly string[] = ["auto", "hosted", "own", "agent", "sample"];

export type KeyStatusError = "locked" | "unavailable" | "unknown";

/** Tauri rejects with the shell's short codes. A bad provider or malformed reply tells us nothing about saved keys. */
export function classifyKeyStatusError(e: unknown): KeyStatusError {
  const code = e instanceof Error ? e.message : e;
  return code === "keychain" ? "locked" : code === "unavailable" ? "unavailable" : "unknown";
}

export function validKeyStatus(value: unknown): value is Record<Provider, boolean> {
  return !!value && typeof value === "object" && PROVIDERS.every((p) => typeof (value as Record<Provider, unknown>)[p] === "boolean");
}

export type ChoiceStore = Pick<Storage, "getItem" | "setItem">;

/** The choice kept in `raw`, each field read on its own; anything that is not one is the default. */
export function parseChoice(raw: string | null): AiChoice {
  try {
    const v = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return { ...DEFAULT_CHOICE };
    const runtime = typeof v.runtime === "string" && RUNTIMES.includes(v.runtime) ? (v.runtime as Runtime) : DEFAULT_CHOICE.runtime;
    const provider = (PROVIDERS as readonly unknown[]).includes(v.provider) ? (v.provider as Provider) : DEFAULT_CHOICE.provider;
    return { runtime, provider };
  } catch {
    return { ...DEFAULT_CHOICE };
  }
}

/** The plain words for a key that could not answer or be tested. */
export function failureSaid(kind: KeyFailure | "none" | "refused" | "locked" | "unavailable", provider: Provider): string {
  const name = PROVIDER_NAME[provider];
  switch (kind) {
    case "bad_key":
    case "refused":
      return t("bai.err.badKey", { provider: name });
    case "no_credit":
      return t("bai.err.noCredit", { provider: name });
    case "busy":
      return t("bai.err.busy", { provider: name });
    case "model":
      return t("bai.err.model", { provider: name, model: PROVIDER_MODEL[provider] });
    case "offline":
      return t("bai.err.offline", { provider: name });
    case "none":
      return t("bai.err.none", { provider: name });
    case "locked":
      return t("bai.err.keychainLocked");
    case "unavailable":
      return t("bai.unavailable");
    default:
      return t("bai.err.failed", { provider: name });
  }
}

/** The most of a conversation sent with each message, counted in bytes as JSON writes them, newest kept. The shell refuses a
 *  request over 200 KB, and 150 KB leaves room for the system prompt and the JSON around the lines. */
const SEND_BYTES = 150_000;
const encoder = new TextEncoder();
/** The bytes `text` takes inside a JSON string: a control character is six of them, so counting characters is not enough. */
function jsonBytes(text: string): number {
  return encoder.encode(JSON.stringify(text)).length - 2;
}

/** The conversation to send: what was said before, newest kept within `SEND_BYTES`, then the new message. It starts with the
 *  person, as both providers want. */
export function linesFor(before: readonly BuddyLine[], text: string): BuddyLine[] {
  const kept: BuddyLine[] = [];
  let size = jsonBytes(text);
  for (const l of [...before].reverse()) {
    if (!l.text.trim()) continue;
    const bytes = jsonBytes(l.text);
    if (size + bytes > SEND_BYTES) break;
    kept.unshift({ role: l.role, text: l.text });
    size += bytes;
  }
  while (kept.length && kept[0].role !== "user") kept.shift();
  // two lines of the same role in a row are joined, since Anthropic refuses them
  const merged: BuddyLine[] = [];
  for (const l of [...kept, { role: "user" as const, text }]) {
    const last = merged[merged.length - 1];
    if (last && last.role === l.role) last.text = `${last.text}\n\n${l.text}`;
    else merged.push({ ...l });
  }
  return merged;
}

const noop = () => {};

/** Buddy answering through the person's own key. One answer per conversation at a time; Stop ends it. */
export class KeyBuddy implements BuddyMind {
  private provider: Provider;
  private readonly running = new Map<string, { id: Promise<number>; out: BuddyOut | null }>();
  private readonly whoListeners = new Set<() => void>();
  private readonly boxListeners = new Set<() => void>();

  constructor(
    private readonly host: () => OwnKeyHost,
    provider: Provider = "openai",
  ) {
    this.provider = provider;
  }

  /** Which provider's key answers. */
  use(provider: Provider): void {
    if (provider === this.provider) return;
    this.provider = provider;
    for (const fn of [...this.whoListeners]) fn();
    for (const fn of [...this.boxListeners]) fn();
  }

  who(): BuddyWho {
    return { model: t("bai.who", { provider: PROVIDER_NAME[this.provider] }), provider: this.provider };
  }
  onWho(fn: () => void): () => void {
    this.whoListeners.add(fn);
    return () => this.whoListeners.delete(fn);
  }
  ready(): Promise<void> {
    return Promise.resolve();
  }

  send(turn: BuddyTurn, out: BuddyOut): void {
    const provider = this.provider;
    let said = "";
    const run = { id: Promise.resolve(0), out: out as BuddyOut | null };
    this.running.set(turn.key, run);
    const finish = (fn: (o: BuddyOut) => void) => {
      const o = run.out;
      if (!o) return;
      run.out = null;
      if (this.running.get(turn.key) === run) this.running.delete(turn.key);
      fn(o);
    };
    run.id = Promise.resolve()
      .then(() =>
        this.host().ownKeyChat(provider, turn.prompt, linesFor(turn.before, turn.text), (ev) => {
          if (!run.out) return;
          if (ev.event === "delta") {
            said += ev.text;
            run.out.step("delta", { text: ev.text });
          } else if (ev.event === "done") {
            finish((o) => {
              if (said.trim()) o.say(said);
              else o.say(failureSaid("failed", provider));
              o.end(said.trim() ? "done" : "error");
            });
          } else {
            finish((o) => {
              // what came before the failure stays, and the reason follows it
              o.say(said.trim() ? `${said}\n\n${failureSaid(ev.kind, provider)}` : failureSaid(ev.kind, provider));
              o.end("error");
            });
          }
        }),
      )
      .catch((e: unknown) => {
        const word = String(e instanceof Error ? e.message : e);
        const kind =
          word === "none"
            ? "none"
            : word === "refused"
              ? "refused"
              : word === "unavailable"
                ? "unavailable"
                : classifyKeyStatusError(e) === "locked"
                  ? "locked"
                  : "failed";
        finish((o) => {
          o.say(failureSaid(kind, provider));
          o.end("error");
        });
        return 0;
      });
  }

  interrupt(key: string): void {
    const run = this.running.get(key);
    if (!run) return;
    run.out = null;
    this.running.delete(key);
    void run.id.then((id) => (id ? this.host().ownKeyStop(id) : undefined)).catch(noop);
  }

  // No asks and no questions are ever raised on this road, so there is nothing to answer.
  approve(_key: string, _id: string, _choice: "once" | "deny"): void {}
  answer(_key: string, _id: string, _answer: string | ClarifyAnswers): void {}

  close(key: string): void {
    this.interrupt(key);
  }
  closeAll(): void {
    for (const key of [...this.running.keys()]) this.interrupt(key);
  }

  box(_key: string): AgentBox {
    const model = PROVIDER_MODEL[this.provider];
    return {
      agent: this.provider,
      label: this.who().model,
      models: [{ id: model, label: model }],
      model,
      running: model,
      efforts: [],
      effort: "",
      approvals: ["default"],
      approval: "default",
    };
  }
  set(key: string, choice: BuddyChoice): AgentBox {
    const box = this.box(key);
    if (choice.model !== undefined && choice.model !== box.model) throw new Error(`not a model this key answers with: ${choice.model}`);
    if (choice.effort !== undefined || (choice.approval !== undefined && choice.approval !== "default")) throw new Error("this key's answers have no other level");
    return box;
  }
  onBox(fn: () => void): () => void {
    this.boxListeners.add(fn);
    return () => this.boxListeners.delete(fn);
  }
  commands(): AgentCommand[] {
    return [];
  }
  saveFile(_name: string, _data: Uint8Array): Promise<string> {
    // A model reached with a key cannot open a file on this computer, so a file is not taken rather than named and ignored.
    return Promise.reject(new Error(t("bai.noFiles")));
  }
}

/** Buddy answering locally with built-in Practice sample replies (UX G03, #1112). Never contacts a provider, the
 *  keychain or a local coding agent. Pending microtasks are cancelled on interrupt/close so a stopped turn stays silent. */
export class SampleBuddy implements BuddyMind {
  private readonly pending = new Map<string, { out: BuddyOut | null }>();

  who(): BuddyWho {
    return { model: t("bai.sampleWho"), provider: "sample" };
  }
  onWho(_fn: () => void): () => void {
    return noop;
  }
  ready(): Promise<void> {
    return Promise.resolve();
  }
  send(turn: BuddyTurn, out: BuddyOut): void {
    const run = { out: out as BuddyOut | null };
    this.pending.set(turn.key, run);
    queueMicrotask(() => {
      if (this.pending.get(turn.key) !== run || !run.out) return;
      const target = run.out;
      run.out = null;
      this.pending.delete(turn.key);
      target.say(t("bai.sampleAnswer"));
      target.end("done");
    });
  }
  interrupt(key: string): void {
    const run = this.pending.get(key);
    if (!run) return;
    run.out = null;
    this.pending.delete(key);
  }
  approve(_key: string, _id: string, _choice: "once" | "deny"): void {}
  answer(_key: string, _id: string, _answer: string | ClarifyAnswers): void {}
  close(key: string): void {
    this.interrupt(key);
  }
  closeAll(): void {
    for (const key of [...this.pending.keys()]) this.interrupt(key);
  }
  box(_key: string): AgentBox {
    return {
      agent: "sample",
      label: this.who().model,
      models: [],
      model: "",
      running: "",
      efforts: [],
      effort: "",
      approvals: ["default"],
      approval: "default",
    };
  }
  set(key: string, choice: BuddyChoice): AgentBox {
    if (choice.model !== undefined || choice.effort !== undefined || (choice.approval !== undefined && choice.approval !== "default")) {
      throw new Error("Practice sample has no provider choices");
    }
    return this.box(key);
  }
  onBox(_fn: () => void): () => void {
    return noop;
  }
  commands(): AgentCommand[] {
    return [];
  }
  saveFile(_name: string, _data: Uint8Array): Promise<string> {
    return Promise.reject(new Error(t("bai.sampleNoFiles")));
  }
}

// Remember only provider ids, never prompts or translated display names. Evict the oldest conversation first.
export const MAX_TRACKED_SCOPES = 50;
const sentRoutes = new Map<string, string>();
const routeListeners = new Set<() => void>();
export const routeScope = (shop: string | null, chat: string) => JSON.stringify([shop, chat]);
export const lastRoute = (scope: string) => sentRoutes.get(scope);
export function onRouteUsed(fn: () => void): () => void {
  routeListeners.add(fn);
  return () => routeListeners.delete(fn);
}
function rememberRoute(scope: string, provider: string): void {
  sentRoutes.delete(scope);
  if (provider) sentRoutes.set(scope, provider);
  if (sentRoutes.size > MAX_TRACKED_SCOPES) {
    const oldest = sentRoutes.keys().next();
    if (!oldest.done) sentRoutes.delete(oldest.value);
  }
  for (const fn of routeListeners) fn();
}

/** What the choosing Buddy reads to pick a road. */
export interface Roads {
  /** The choice the person made (or "auto"). */
  choice(): AiChoice;
  /** Which providers have a key kept. */
  keys(): Promise<Record<Provider, boolean>>;
  /** Whether the backend's hosted allowance is on. */
  hosted(): Promise<boolean>;
}

/** Buddy on the road the person chose: each message picks it afresh, so a key pasted or a choice changed counts at once.
 *  A conversation keeps the road of its last message for Stop and its answers. */
export class ChoosingBuddy implements BuddyMind {
  private road: BuddyMind;
  private readonly whoListeners = new Set<() => void>();
  private readonly boxListeners = new Set<() => void>();
  private readonly used = new Map<string, BuddyMind>();
  /** The newest call of `pick`, so a slower earlier one cannot write its road over a later one's. */
  private picks = 0;
  /** Turns that are still choosing a road, by conversation. Stop or close drops the entry, and a turn whose entry is not
   *  its own does not send, so a provider is never asked (on the person's own key) after the person said Stop. */
  private readonly pending = new Map<string, { out: BuddyOut }>();

  /** `hosted`: Buddy on Manut AI's free allowance (hosted.ts), where this runtime can reach it; without one (Practice, which has
   *  no backend) the allowance is never taken and a choice of it says it is coming. `sampleMind`: local Practice sample mind
   *  that never contacts any provider when `runtime === "sample"` is explicitly selected. */
  constructor(
    private readonly agent: BuddyMind,
    private readonly key: KeyBuddy,
    private readonly roads: Roads,
    private readonly hostedMind: BuddyMind | null = null,
    private readonly sampleMind: BuddyMind | null = null,
  ) {
    this.road = agent;
    for (const m of [agent, key, hostedMind, sampleMind].filter((x): x is BuddyMind => x !== null)) {
      m.onWho(() => m === this.road && this.whoChanged());
      m.onBox(() => m === this.road && this.boxChanged());
    }
    void this.pick();
  }

  private whoChanged(): void {
    for (const fn of [...this.whoListeners]) fn();
  }
  private boxChanged(): void {
    for (const fn of [...this.boxListeners]) fn();
  }

  /** The road the next message takes, or a refusal sentinel when none can answer. Explicit "sample" never queries keys,
   *  hosted or agents. A locked keychain refuses rather than silently falling back to another provider (UX G03, #1112). */
  async pick(): Promise<BuddyMind | "hosted" | "sample" | KeyStatusError | null> {
    const seq = ++this.picks;
    const choice = this.roads.choice();
    if (choice.runtime === "sample") {
      const next: BuddyMind | "sample" = this.sampleMind ?? "sample";
      const mind = this.sampleMind ?? this.road;
      if (seq === this.picks && mind !== this.road) {
        this.road = mind;
        this.whoChanged();
        this.boxChanged();
      }
      return next;
    }
    const hostedOn = this.hostedMind && (choice.runtime === "auto" || choice.runtime === "hosted") ? await this.roads.hosted().catch(() => false) : false;
    const wantsKeys = (choice.runtime === "auto" && !hostedOn) || choice.runtime === "own";
    let keys: Record<Provider, boolean> = { openai: false, anthropic: false };
    let keyError: KeyStatusError | null = null;
    if (wantsKeys) {
      try {
        const result = await this.roads.keys();
        if (validKeyStatus(result)) keys = result;
        else keyError = "unknown";
      } catch (e: unknown) {
        const error = classifyKeyStatusError(e);
        if (error !== "unavailable" || choice.runtime === "own") keyError = error;
      }
    }
    let next: BuddyMind | "hosted" | "sample" | KeyStatusError | null;
    if (hostedOn && this.hostedMind) next = this.hostedMind;
    else if (choice.runtime === "hosted") next = "hosted";
    else if (choice.runtime === "agent") next = this.agent;
    else if (keyError) {
      if (seq === this.picks) this.key.use(choice.provider);
      next = keyError;
    } else if (choice.runtime === "own") {
      if (seq === this.picks) this.key.use(choice.provider);
      next = this.key;
    } else {
      const provider = keys[choice.provider] ? choice.provider : PROVIDERS.find((p) => keys[p]);
      if (provider) {
        if (seq === this.picks) this.key.use(provider);
        next = this.key;
      } else {
        await this.agent.ready();
        next = this.agent.who().provider ? this.agent : null;
      }
    }
    const mind = typeof next === "string" || next === null ? (keyError ? this.key : this.agent) : next;
    if (seq === this.picks && mind !== this.road) {
      this.road = mind;
      this.whoChanged();
      this.boxChanged();
    }
    return next;
  }

  who(): BuddyWho {
    return this.road.who();
  }
  onWho(fn: () => void): () => void {
    this.whoListeners.add(fn);
    return () => this.whoListeners.delete(fn);
  }
  ready(): Promise<void> {
    return this.agent.ready().then(() => this.pick().then(noop));
  }

  send(turn: BuddyTurn, out: BuddyOut): void {
    const mine = { out };
    this.pending.set(turn.key, mine);
    const current = () => this.pending.get(turn.key) === mine;
    void this.pick()
      .then((road) => {
        // Stop or close came while the road was being chosen: Stop already ended the turn for the person.
        if (!current()) return;
        this.pending.delete(turn.key);
        if (road === "sample") {
          out.say(t("bai.sampleAnswer"));
          out.end("done");
          return;
        }
        if (road === "unknown") {
          out.say(t("chat.route.state.unknown"));
          out.end("error");
          return;
        }
        if (road === "locked") {
          out.say(t("bai.err.keychainLocked"));
          out.end("error");
          return;
        }
        if (road === "unavailable") {
          out.say(t("bai.unavailable"));
          out.end("error");
          return;
        }
        if (road === "hosted") {
          out.say(t("bai.hostedSoon"));
          out.end("error");
          return;
        }
        if (road === null) {
          out.say(t("bai.none"));
          out.end("error");
          return;
        }
        this.used.set(turn.key, road);
        const provider = road.who().provider;
        road.send(turn, out);
        if (turn.routeScope) rememberRoute(turn.routeScope, provider);
      })
      .catch(() => {
        if (!current()) return;
        this.pending.delete(turn.key);
        out.say(t("bai.none"));
        out.end("error");
      });
  }

  private on(key: string): BuddyMind {
    return this.used.get(key) ?? this.road;
  }
  interrupt(key: string): void {
    this.pending.delete(key);
    this.on(key).interrupt(key);
  }
  approve(key: string, id: string, choice: "once" | "deny"): void {
    this.on(key).approve(key, id, choice);
  }
  answer(key: string, id: string, answer: string | ClarifyAnswers): void {
    this.on(key).answer(key, id, answer);
  }
  close(key: string): void {
    this.pending.delete(key);
    this.agent.close(key);
    this.key.close(key);
    this.hostedMind?.close(key);
    this.sampleMind?.close(key);
    this.used.delete(key);
  }
  closeAll(): void {
    this.pending.clear();
    this.agent.closeAll();
    this.key.closeAll();
    this.hostedMind?.closeAll();
    this.sampleMind?.closeAll();
    this.used.clear();
    sentRoutes.clear();
    for (const fn of routeListeners) fn();
  }
  box(key: string): AgentBox {
    return this.road.box(key);
  }
  set(key: string, choice: BuddyChoice): AgentBox {
    return this.road.set(key, choice);
  }
  /** The agent's own picks, on whichever road the chat starts: the agent may be the one that answers in it later. */
  begin(key: string, like: string): void {
    this.agent.begin?.(key, like);
  }
  onBox(fn: () => void): () => void {
    this.boxListeners.add(fn);
    return () => this.boxListeners.delete(fn);
  }
  commands(): AgentCommand[] {
    return this.road.commands();
  }
  saveFile(name: string, data: Uint8Array): Promise<string> {
    return this.road.saveFile(name, data);
  }
  knownMcpServers(): string[] {
    return this.agent?.knownMcpServers?.() ?? [];
  }
}

/** The backend's answer to `GET /v1/buddy/hosted`: on only when it says exactly so. */
export const HOSTED_PATH = "/v1/buddy/hosted";
export function decodeHosted(json: unknown): boolean {
  return !!json && typeof json === "object" && (json as { on?: unknown }).on === true;
}

/** What made a model call, as the API's meter names it (item 304f; apps/api/src/model-features.ts), in the order the API
 *  lists them, and `before_features` for spend from before features were counted. */
export const METER_FEATURES = ["manut_chat", "team_work", "daily_summary", "buddy_chat", "buddy_stream", "buddy_routine", "before_features"] as const;
export type MeterFeature = (typeof METER_FEATURES)[number];
/** One feature's part of this month's spend, in whole satang rounded up. */
export type FeatureSpend = { feature: MeterFeature; spentSatang: number };

/** Built-in team member ids in display order, matching `apps/api/src/model-members.ts` (item 412). */
export const METER_ROSTER_MEMBERS = ["manut", "nam", "pim", "ton", "kit"] as const;
export type MeterRosterMember = (typeof METER_ROSTER_MEMBERS)[number];
/** Custom workspace character id shape (`packages/character-agents`, `CHARACTER_ID_RE`). */
export const METER_CHARACTER_ID_RE = /^ch-[a-z0-9][a-z0-9_-]{1,40}$/;
export type MeterCharacterMember = `ch-${string}`;
/** Explicit bucket for a call that no team member made (a chat's title, reading routine words). */
export const METER_NO_MEMBER = "no_member";
/** Reading-only bucket for spend kept before item 412 counted spend by member. */
export const METER_BEFORE_MEMBERS = "before_members";
export type MeterMember = MeterRosterMember | MeterCharacterMember | typeof METER_NO_MEMBER | typeof METER_BEFORE_MEMBERS;
/** Maximum decoded entries in `byMember` so an untrusted payload cannot grow unboundedly. */
export const MAX_BY_MEMBER_ROWS = 256;
/** One team member's part of this month's spend, in whole satang rounded up. */
export type MemberSpend = { member: MeterMember; spentSatang: number };

/** Whether `value` is a valid member key a month's spend breakdown can carry. */
export function isMeterMember(value: unknown): value is MeterMember {
  if (typeof value !== "string") return false;
  return (
    (METER_ROSTER_MEMBERS as readonly string[]).includes(value) ||
    value === METER_NO_MEMBER ||
    value === METER_BEFORE_MEMBERS ||
    METER_CHARACTER_ID_RE.test(value)
  );
}

/** Deterministic display order for per-member spend: roster order, custom characters alphabetically, `no_member`, then `before_members` last. */
export function compareMeterMembers(a: MeterMember, b: MeterMember): number {
  const rank = (m: MeterMember): number => {
    const rosterIdx = (METER_ROSTER_MEMBERS as readonly string[]).indexOf(m);
    if (rosterIdx >= 0) return rosterIdx;
    if (m === METER_NO_MEMBER) return METER_ROSTER_MEMBERS.length + 1;
    if (m === METER_BEFORE_MEMBERS) return METER_ROSTER_MEMBERS.length + 2;
    return METER_ROSTER_MEMBERS.length;
  };
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** The allowance's state: off, or on with this month's allowance and spend in whole satang, and the spend by feature and
 *  by team member, or "unknown" when a breakdown could not be read (missing, from an older API, or with an entry this
 *  app does not know). */
export type HostedStatus =
  | { on: false }
  | {
      on: true;
      allowanceSatang: number;
      spentSatang: number;
      byFeature: FeatureSpend[] | "unknown";
      byMember: MemberSpend[] | "unknown";
    };
const isSatang = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** `GET /v1/buddy/hosted`'s answer read strictly: on only with both amounts as whole, non-negative satang; null for anything
 *  that is not one of the two shapes, which the reader says it could not tell. */
export function decodeHostedStatus(json: unknown): HostedStatus | null {
  if (!json || typeof json !== "object") return null;
  const v = json as { on?: unknown; allowanceSatang?: unknown; spentSatang?: unknown; byFeature?: unknown; byMember?: unknown };
  if (v.on === false) return { on: false };
  if (v.on === true && isSatang(v.allowanceSatang) && isSatang(v.spentSatang)) {
    return {
      on: true,
      allowanceSatang: v.allowanceSatang,
      spentSatang: v.spentSatang,
      byFeature: decodeByFeature(v.byFeature),
      byMember: decodeByMember(v.byMember),
    };
  }
  return null;
}

/** `byFeature` read strictly: an array of at most one entry per known feature, each exactly `{ feature, spentSatang }` with a
 *  feature this app knows, once, and whole non-negative satang. Anything else is "unknown", never a guess and never zero: a
 *  feature the API added after this app is not put under another's name. */
export function decodeByFeature(json: unknown): FeatureSpend[] | "unknown" {
  if (!Array.isArray(json) || json.length > METER_FEATURES.length) return "unknown";
  const seen = new Set<string>();
  const out: FeatureSpend[] = [];
  for (const one of json) {
    if (!one || typeof one !== "object" || Array.isArray(one) || Object.keys(one).length !== 2) return "unknown";
    const { feature, spentSatang } = one as { feature?: unknown; spentSatang?: unknown };
    if (typeof feature !== "string" || !(METER_FEATURES as readonly string[]).includes(feature) || seen.has(feature) || !isSatang(spentSatang)) {
      return "unknown";
    }
    seen.add(feature);
    out.push({ feature: feature as MeterFeature, spentSatang });
  }
  return out;
}

/** `byMember` read strictly: an array of at most `MAX_BY_MEMBER_ROWS` entries, each exactly `{ member, spentSatang }` with
 *  a valid member id, once, and whole non-negative satang. Anything else is "unknown", never a guess and never zero. */
export function decodeByMember(json: unknown): MemberSpend[] | "unknown" {
  if (!Array.isArray(json) || json.length > MAX_BY_MEMBER_ROWS) return "unknown";
  const seen = new Set<string>();
  const out: MemberSpend[] = [];
  for (const one of json) {
    if (!one || typeof one !== "object" || Array.isArray(one) || Object.keys(one).length !== 2) return "unknown";
    const { member, spentSatang } = one as { member?: unknown; spentSatang?: unknown };
    if (!isMeterMember(member) || seen.has(member) || !isSatang(spentSatang)) {
      return "unknown";
    }
    seen.add(member);
    out.push({ member, spentSatang });
  }
  return out;
}

/** The choice as page storage keeps it, read and written safely: a storage that is missing or refused keeps the default. */
export function readChoice(store: ChoiceStore | undefined): AiChoice {
  try {
    return parseChoice(store?.getItem(CHOICE_KEY) ?? null);
  } catch {
    return { ...DEFAULT_CHOICE };
  }
}
export function writeChoice(store: ChoiceStore | undefined, choice: AiChoice): void {
  try {
    store?.setItem(CHOICE_KEY, JSON.stringify({ runtime: choice.runtime, provider: choice.provider }));
  } catch {
    /* the choice lasts for this run */
  }
}

/** This page's storage, or none where there is none. */
function pageStore(): ChoiceStore | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The choice for this run, shared by Settings and Buddy, so a change in Settings counts at Buddy's next message. */
let current: AiChoice | null = null;
const choiceListeners = new Set<() => void>();
export function aiChoice(): AiChoice {
  return (current ??= readChoice(pageStore()));
}
export function setAiChoice(next: AiChoice): void {
  current = { ...next };
  writeChoice(pageStore(), current);
  for (const fn of [...choiceListeners]) fn();
}
/** A key was saved or removed: Buddy picks its road again, as for a new choice. */
export function keysChanged(): void {
  // A new snapshot lets useSyncExternalStore see a key edit even when the selected provider stays the same.
  current = { ...aiChoice() };
  for (const fn of [...choiceListeners]) fn();
}
export function onAiChoice(fn: () => void): () => void {
  choiceListeners.add(fn);
  return () => choiceListeners.delete(fn);
}
