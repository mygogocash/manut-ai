// Buddy's answers in Practice: a message to Buddy goes to the coding agent the person already has on this computer,
// Claude Code signed in with their own account, and its answer streams into Buddy's chat or thread as Buddy's. Manut AI
// has no model key of its own yet (docs/decisions.md, 25 Nov 2026), so this is the only way Buddy answers; with no agent
// that can, Buddy says so and what to do, in the person's language, and never makes up an answer.
//
// The agent runs through the shell's Buddy chat (src-tauri/src/buddy_chat.rs) with the person's own MCP servers, skills
// and settings, starting in the careful mode where everything that acts asks first (the person may pick Plan, Auto or, after
// a card for that chat, Bypass: item 356, `BUDDY_MODES`). Each ask comes back here and goes on to the
// runtime (host.ts), which shows it as Buddy's card and settles it once through approval-core before the answer goes to
// the agent. Nothing here answers an ask.
//
// One agent process per conversation (Buddy's main chat, or one of its threads), kept for that conversation's next
// message. Once `LIVE` processes are open, a new start closes the idle one used longest ago; a process that is answering
// is never closed for another (`spare()`), so more than `LIVE` can run concurrently while they answer. A conversation
// whose process was closed starts a new one, which is handed what was said before so it can go on.
//
// The chat box's choices (item 80): each conversation keeps its own model, effort and approval level (`box`, `set`). A thread
// starts with the model and the effort picked in Buddy's main chat, and always asks first (`begin`, item 383c4b).
// The models and efforts are the ones the agent itself listed (any of Buddy's processes: the same agent, account and
// settings list the same), never a list of ours; the approval levels are `BUDDY_MODES`. A choice reaches a running
// process at once, and a process that starts later is set to it before the conversation's next message goes. The shell
// checks every one of them again (`buddy_chat::check`).
//
// Past a restart (item 248): the choices of a conversation that exists again when the app starts anew are kept in this
// computer's page storage and put back when Buddy is made (`PickKeeping`), checked as `set` checks them: an approval level
// only from `BUDDY_MODES`, a model or an effort only while the agent lists it. Practice makes its threads afresh at every
// start, so only Buddy's main chat is such a conversation; a thread's choices last as long as the thread does.
import type { HistoryModel } from "@manut/agent-events";
import type { AgentBox, AskTool, ClarifyAnswers, ClarifyQuestion, TurnUsage } from "../../lib/protocol";
import { isObj } from "../../lib/guards";
import { readUsage } from "../../state/usage";
import { listText, t } from "../../i18n";
import { agentDef, INSTALL, type AgentId, type AgentInfo, type BuiltinId } from "../../sessions/agents";
import type { BuddyChatInput, BuddyHost, ChatEvent } from "../../sessions/host";
import { parseCommands, type AgentCommand } from "../../chat/parts/commands";
import { registerBuddyComputerChat } from "../../computer/computerRun";

/** What answers Buddy now, as the model line names it: the agent's name, or that there is none. */
export interface BuddyWho {
  model: string;
  provider: string;
}

/** One line of a conversation, oldest first. */
export interface BuddyLine {
  role: "user" | "assistant";
  text: string;
}

/** One message to answer. `key` names the conversation (the runtime's chat key), `before` is what was said in it before
 *  this message, and `prompt` is Buddy's instructions (`buddyPrompt` in packages/agent-prompts). */
export interface BuddyTurn {
  /** The Practice conversation that will receive this answer. */
  routeScope?: string;
  key: string;
  text: string;
  before: readonly BuddyLine[];
  prompt: string;
  /** Active character key (`id:updatedAt` or empty): changing/editing the character restarts Buddy's process. */
  characterKey?: string;
  /** Validated MCP server names to deny for this character (`--disallowedTools mcp__<server> mcp__<server>__*`). */
  disallowedMcp?: readonly string[];
}

/** An ask the agent raised, as its card shows it. `id` is the agent's own request id. `plan`: the plan a "Plan first"
 *  turn asks to start on (Claude Code's ExitPlanMode), shown whole on the card. */
interface BuddyAsk {
  id: string;
  title: string;
  command: string;
  whole?: boolean;
  tool?: AskTool;
  plan?: string;
}

/** Buddy's approval levels, Claude Code's own permission modes and the only ones the shell takes for Buddy
 *  (`BUDDY_MODES` in src-tauri/src/buddy_chat.rs): `default`, where everything that acts asks first and every
 *  conversation starts; `plan`, where the agent says what it would do and changes nothing until the person says yes to
 *  the plan; `auto`, where it runs what it judges safe and asks for the rest; and `bypassPermissions`, where nothing asks
 *  (item 356, on item 355's rules). Bypass is confirmed on a card once per chat (chat/box/BuddySkip.tsx), is never a
 *  start's level unless the person picked it for that very chat in this run, is never kept past a restart (`KEPT_MODES`),
 *  and starts the conversation's process again (`set`), since Claude Code takes it only at a start. Never `acceptEdits`
 *  or `dontAsk`. */
export const BUDDY_MODES: readonly string[] = ["default", "plan", "auto", "bypassPermissions"];

/** Buddy's Bypass, the one level that skips every ask (`BUDDY_BYPASS` in buddy_chat.rs). */
export const BUDDY_BYPASS = "bypassPermissions";

/** The levels a conversation's choice may be kept at past a restart (item 248): every one but Bypass, so a chat that comes
 *  back after the app restarts never comes back in it. */
export const KEPT_MODES: readonly string[] = BUDDY_MODES.filter((m) => m !== BUDDY_BYPASS);

/** Manut's own MCP server for computer use, which a Bypass start does not hand over (buddy_chat.rs `BYPASS_DENIED`): left out
 *  of the servers the card names, which says so on a line of its own. */
export const COMPUTER_SERVER = "manut-computer";

/** The folder Buddy's agent works in, under the person's home (`chat_dir` in buddy_chat.rs), in the home's own separator. */
export function buddyFolder(home: string): string {
  const sep = home.includes("\\") && !home.includes("/") ? "\\" : "/";
  return [home.replace(/[\\/]+$/, ""), ".manut", "buddy", "chat"].join(sep);
}

/** A choice in a conversation's box: a model the agent listed, one of its effort levels, an approval level. */
export interface BuddyChoice {
  model?: string;
  effort?: string;
  approval?: string;
}

/** Where the choices are kept between runs of the app: this page's own storage, on this computer, which also keeps the
 *  resume snapshot and the unsent text of chats (app/resume.ts). Nothing here reaches the network, the shell or another
 *  machine, and nothing of a conversation but its three choices is kept. */
export const PICKS_KEY = "manut.buddy.picks";
const PICKS_VERSION = 1;
/** The most conversations whose choices are kept; the one chosen in longest ago goes first. */
export const PICKS_MAX = 50;
/** The longest model or effort name kept: the agent's own are short, so a longer one is not one. */
const NAME_MAX = 100;

/** What a page storage offers: a `Storage`, or a stand-in for one in a test. */
type PickStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** How and for which conversations the choices are kept. `lasts` says whether a conversation exists again when the app
 *  starts anew: only those are kept, since a choice kept under the key of one that does not would land on whichever
 *  conversation is given that key next (Practice counts a new thread's id from 1 at every start). */
export interface PickKeeping {
  store: PickStore;
  lasts(key: string): boolean;
}

/** This page's own storage as the keeper, or none where the page has no storage: the choices then last for the run. */
export function pageKeeping(lasts: (key: string) => boolean): PickKeeping | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : { store: localStorage, lasts };
  } catch {
    return undefined;
  }
}

/** One conversation's choices as kept, each field read as `set` would take it. An approval level that is not kept
 *  (`KEPT_MODES`) is dropped, so one written by hand (`acceptEdits`, Bypass) never comes back as a choice. */
function pickOf(o: Record<string, unknown>): BuddyChoice {
  const name = (x: unknown) => (typeof x === "string" && x.length > 0 && x.length <= NAME_MAX ? x : undefined);
  const model = name(o.model);
  const effort = name(o.effort);
  const approval = typeof o.approval === "string" && KEPT_MODES.includes(o.approval) ? o.approval : undefined;
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(approval ? { approval } : {}) };
}

/** A conversation's choices as they may be kept past a restart: all but an approval level that is not kept (Bypass). */
function keptOf(pick: BuddyChoice): BuddyChoice {
  if (pick.approval === undefined || KEPT_MODES.includes(pick.approval)) return pick;
  const { approval: _gone, ...rest } = pick;
  return rest;
}

/** The choices kept in `raw` (what the storage held), oldest chosen first: only for conversations that `lasts`, only fields
 *  that read as a choice, and never more than `PICKS_MAX` conversations. Anything that cannot be read is left out. */
export function parsePicks(raw: string | null, lasts: (key: string) => boolean): Map<string, BuddyChoice> {
  const out = new Map<string, BuddyChoice>();
  let v: unknown;
  try {
    v = JSON.parse(raw ?? "null");
  } catch {
    return out;
  }
  if (!isObj(v) || v.v !== PICKS_VERSION || !Array.isArray(v.picks)) return out;
  for (const e of v.picks) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || !lasts(e[0]) || !isObj(e[1])) continue;
    const pick = pickOf(e[1]);
    if (!Object.keys(pick).length) continue;
    // a conversation named twice keeps its later entry, in the later place
    out.delete(e[0]);
    out.set(e[0], pick);
  }
  return new Map([...out].slice(-PICKS_MAX));
}

/** A question the agent asked (Claude Code's AskUserQuestion). `id` is the agent's own request id. */
interface BuddyQuestion {
  id: string;
  question: string;
  choices?: string[];
  multi_select?: boolean;
  questions?: ClarifyQuestion[];
}

/** The steps of the agent's work the bot chat draws as they come, unchanged. */
type BuddyStep = "delta" | "thinking" | "status" | "tool.start" | "tool.end" | "subagent";
const STEPS: ReadonlySet<string> = new Set<BuddyStep>(["delta", "thinking", "status", "tool.start", "tool.end", "subagent"]);

/** What one answer tells the runtime, for its own turn. */
export interface BuddyOut {
  step(event: BuddyStep, fields: Record<string, unknown>): void;
  /** Emits the answer to the chat. `omitFromHistory` keeps it visible on screen while omitting the turn from future model context. */
  say(text: string, options?: { omitFromHistory?: boolean }): void;
  ask(ask: BuddyAsk): void;
  question(q: BuddyQuestion): void;
  /** The agent took back an ask or a question it had asked. */
  withdrawn(id: string): void;
  /** The turn ended. `usage`: what its model calls used, as the agent reported it (item 247), read strictly; null when it said none. */
  end(outcome: "done" | "interrupted" | "error", usage?: TurnUsage | null): void;
  /** What the turn used, reported after the person stopped it and it ended (item 247). Never answer text: only the figures. */
  late?(usage: TurnUsage): void;
}

/** What the runtime asks of whatever answers Buddy. */
export interface BuddyMind {
  who(): BuddyWho;
  /** `fn` runs whenever `who` changes. */
  onWho(fn: () => void): () => void;
  /** Settles once the first look for an agent has. */
  ready(): Promise<void>;
  send(turn: BuddyTurn, out: BuddyOut): void;
  interrupt(key: string): void;
  approve(key: string, id: string, choice: "once" | "deny"): void;
  answer(key: string, id: string, answer: string | ClarifyAnswers): void;
  close(key: string): void;
  closeAll(): void;
  /** Conversation `key`'s box: what the agent offers and what this conversation chose. */
  box(key: string): AgentBox;
  /** A choice in conversation `key`'s box. Throws for anything the agent did not offer. */
  set(key: string, choice: BuddyChoice): AgentBox;
  /** Conversation `key` has just been made: it goes on with the model and the effort picked in `like`, and with no more of it (`AgentBuddy`).
   *  Missing where the box has nothing to pick. */
  begin?(key: string, like: string): void;
  /** `fn` runs whenever a box may have changed (a choice, or what the agent listed or runs). */
  onBox(fn: () => void): () => void;
  /** The commands and skills the agent listed (its `session.commands`), for the `/` menu. */
  commands(): AgentCommand[];
  /** Keeps a copy of a file the person attached and gives its path (the shell's `buddy_file_save`). */
  saveFile(name: string, data: Uint8Array): Promise<string>;
  /** Returns MCP server names reported by the local agent (excluding internal computer-use server), if known. */
  knownMcpServers?(): string[];
  /** Describes whether the active road for `key` calls a real AI (and which model metadata to record in `HistoryEntryV1`).
   *  Sample replies and unavailable roads return `{ real: false }` so nothing is written to `~/.manut/chats`. */
  describeRoad?(key: string): Promise<{ real: boolean; model?: HistoryModel }>;
}

/** The MCP servers a Bypass card names: `names`, and whether the agent connected more than the card lists. */
export interface BuddyServers {
  names: string[];
  more: boolean;
}

/** The most MCP server names kept for Bypass's card; past it the card says there are others (rule 6). */
export const SERVERS_MAX = 30;

/** The line a message carries for each file attached to it in Buddy's chat: the copy's path, which the agent reads with
 *  its own tools and asks before it does (the copy is outside the folder it runs in). English, as the agent reads it. */
export const fileLine = (path: string) => `Attached file (a copy Manut AI saved; open it with your tools): ${path}`;

/** The agents that may answer as Buddy, best first (`BUDDY_AGENTS` in src-tauri/src/buddy_chat.rs). */
const BUDDY_AGENTS: readonly BuiltinId[] = ["claude"];

/** How an agent of `BUDDY_AGENTS` is signed in, in a terminal (the CLI's own command; Manut AI never runs it). */
const SIGN_IN: Record<string, string> = { claude: "claude auth login" };

/** Agents a person may well have that do not answer as Buddy yet: Buddy names them when it cannot answer. */
const NOT_YET: readonly BuiltinId[] = ["codex", "omo"];

/** How many agent processes Buddy keeps at once. Each is a whole Claude Code, and the smallest Mac this runs on has 8 GB. */
export const LIVE = 2;

/** The most of an earlier conversation handed to a new process, newest kept. */
const BEFORE_CHARS = 6_000;

/** The agent that answers as Buddy on a computer with `agents`, or null. One turned off on Settings › Providers never
 *  does (the shell would refuse its start). */
export function answering(agents: readonly AgentInfo[]): AgentId | null {
  return BUDDY_AGENTS.find((id) => agents.some((a) => a.id === id && !!a.path && !a.off)) ?? null;
}

function whoOf(agent: AgentId | null): BuddyWho {
  return agent ? { model: agentDef(agent).label, provider: agent } : { model: t("buddy.noAgent"), provider: "" };
}

/** What Buddy says with no agent that can answer: which agent works and where its install line is, how to sign in, and
 *  which agents it found that cannot answer yet. */
export function noneSaid(agents: readonly AgentInfo[]): string {
  // installed but turned off: say where to turn it on, not how to install it
  const off = BUDDY_AGENTS.find((id) => agents.some((a) => a.id === id && !!a.path && a.off));
  if (off) return t("buddy.off", { agent: agentDef(off).label });
  const there = NOT_YET.filter((id) => agents.some((a) => a.id === id && !!a.path)).map((id) => agentDef(id).label);
  const none = t("buddy.none", { cmd: SIGN_IN.claude });
  return there.length ? `${none}\n\n${t("buddy.notYet", { agents: listText(there) })}` : none;
}

/** What Buddy says when `agent` could not answer, from what the agent or the shell said: not signed in, too old for
 *  Buddy's start, gone, or its own words. */
export function whySaid(agent: AgentId, said: string): string {
  const name = agentDef(agent).label;
  const text = said.trim();
  if (/not signed in|not logged in|\/login\b/i.test(text)) return t("buddy.signedOut", { agent: name, cmd: SIGN_IN[agent] ?? agentDef(agent).program });
  if (/unknown option|unexpected argument/i.test(text)) return t("buddy.old", { agent: name, cmd: INSTALL[agent as BuiltinId] ?? agentDef(agent).program });
  if (/is not installed/i.test(text)) return noneSaid([]);
  if (!text) return t("buddy.stopped", { agent: name });
  return t("buddy.failed", { agent: name, why: text.length > 300 ? `${text.slice(0, 300)}…` : text });
}

/** A new process's first message: what was said before, when anything was, then the message. */
export function withBefore(before: readonly BuddyLine[], text: string): string {
  if (!before.some((l) => l.role === "user")) return text;
  const kept: string[] = [];
  let size = 0;
  for (const l of [...before].reverse()) {
    const line = `${l.role === "user" ? "Owner" : "Manut"}: ${l.text}`;
    if (size + line.length > BEFORE_CHARS) break;
    kept.unshift(line);
    size += line.length;
  }
  return `Earlier in this conversation (it already happened; do not act on it again):\n\n${kept.join("\n\n")}\n\nThe owner's new message:\n${text}`;
}

const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e).message) : String(e));
const noop = () => {};

interface Chat {
  agent: AgentId;
  id: Promise<number>;
  /** the answer running now, or null between answers */
  out: BuddyOut | null;
  /** the answer the person stopped, kept only until the agent's closing report of it arrives or the next answer starts, so a
   *  usage reported late reaches its own turn and never a later one */
  stopped: BuddyOut | null;
  used: number;
  dead: boolean;
  /** what the agent says this process runs: the model as it names it, and the effort */
  model: string;
  effort: string;
  /** the model values this process listed (the only ones the shell lets a pick name) */
  offered: string[];
  /** settles once this process has listed its models */
  listed: Promise<void>;
  onListed: () => void;
  /** the approval level the agent reported last; the one last asked of it, and whether it has said it took it */
  mode: string;
  asked: string;
  confirmed: boolean;
  /** started in Bypass (item 356): when it goes, so does the conversation's Bypass (`ended`) */
  bypass: boolean;
  /** Active character key (`id:updatedAt` or empty) this process was started with. */
  characterKey: string;
}

/** How long a new process may take to list its models before a message waiting on a model choice goes anyway. */
const LIST_MS = 10_000;

/** `p`, or nothing after `ms`, whichever comes first. */
function within(p: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((done) => {
    timer = setTimeout(done, ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** The models of a `session.models` event, as the agent listed them; odd entries dropped. */
function modelsOf(raw: unknown): AgentBox["models"] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((o) => {
    const m = o as Record<string, unknown>;
    const id = typeof m?.id === "string" ? m.id : "";
    if (!id) return [];
    const label = typeof m.label === "string" && m.label ? m.label : id;
    return [{ id, label, ...(typeof m.detail === "string" && m.detail ? { detail: m.detail } : {}) }];
  });
}

/** Buddy answering through the person's own coding agent, on `host` (the shell in the app, a stand-in elsewhere). */
export class AgentBuddy implements BuddyMind {
  private current: BuddyWho = { model: t("buddy.anyAgent"), provider: "" };
  private looked: Promise<AgentInfo[]> | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly chats = new Map<string, Chat>();
  /** A reload keeps the shell, and any chat the page before this one started: those stop before the first starts. */
  private cleared: Promise<void> | null = null;
  private tick = 0;
  /** Each conversation's own choices in its box, kept for it whatever process answers it, and, for a conversation that
   *  exists again when the app starts anew, past a restart (`keeping`). */
  private readonly picks: Map<string, BuddyChoice>;
  /** What the agent listed last, in any of Buddy's processes: its models, effort levels, commands and skills. */
  private listed: { models: AgentBox["models"]; efforts: string[]; commands: AgentCommand[] } = { models: [], efforts: [], commands: [] };
  private readonly boxListeners = new Set<() => void>();
  /** The level each conversation was at when Bypass was picked for it, to go back to when the shell refuses the start. */
  private readonly before = new Map<string, string>();
  /** The MCP servers the agent last said it connected (its `session.info` `mcp`), names only; null before it said. */
  private mcp: BuddyServers | null = null;

  /** `keeping`: where the choices are kept between runs of the app. Without it they last for this run only. */
  constructor(
    private readonly host: () => BuddyHost,
    private readonly keeping?: PickKeeping,
  ) {
    this.picks = this.restored();
    void this.look();
  }

  /** The choices an earlier run kept, as `parsePicks` reads them; none when there is no keeper or it cannot be read. */
  private restored(): Map<string, BuddyChoice> {
    const keeping = this.keeping;
    if (!keeping) return new Map();
    try {
      return parsePicks(keeping.store.getItem(PICKS_KEY), keeping.lasts);
    } catch {
      return new Map();
    }
  }

  /** The one place a conversation's choices change: held in the map, the one chosen in last going last, and kept for the
   *  next run of the app. */
  private choose(key: string, pick: BuddyChoice): void {
    this.picks.delete(key);
    this.picks.set(key, pick);
    this.save();
  }

  /** Keeps the choices of the conversations that last. A storage that is missing, full or refused changes nothing: the
   *  choices last for this run, as they did before they were kept. */
  private save(): void {
    const keeping = this.keeping;
    if (!keeping) return;
    // Bypass is never kept (item 356): a conversation that comes back after a restart comes back in Ask
    const kept = [...this.picks]
      .map(([key, pick]): [string, BuddyChoice] => [key, keptOf(pick)])
      .filter(([key, pick]) => keeping.lasts(key) && Object.keys(pick).length)
      .slice(-PICKS_MAX);
    try {
      if (kept.length) keeping.store.setItem(PICKS_KEY, JSON.stringify({ v: PICKS_VERSION, picks: kept }));
      else keeping.store.removeItem(PICKS_KEY);
    } catch {
      /* the choices last for this run */
    }
  }

  /** A model or an effort the agent does not list is let go, as `apply` lets go of one the agent refuses: the box never
   *  shows one the agent does not run. It matters for the choices an earlier run kept, made against a list the agent may
   *  have changed since. A list not read yet is not a reason to let anything go. */
  private prune(): void {
    const { models, efforts } = this.listed;
    let dropped = false;
    for (const [key, pick] of this.picks) {
      const { model, effort, ...rest } = pick;
      const keepModel = model !== undefined && (!models.length || models.some((m) => m.id === model));
      const keepEffort = effort !== undefined && (!efforts.length || efforts.includes(effort));
      if (keepModel === (model !== undefined) && keepEffort === (effort !== undefined)) continue;
      // the conversation keeps its place in the order: letting a choice go is not choosing
      this.picks.set(key, { ...rest, ...(keepModel ? { model } : {}), ...(keepEffort ? { effort } : {}) });
      dropped = true;
    }
    // the caller tells the app the box changed
    if (dropped) this.save();
  }

  who(): BuddyWho {
    return { ...this.current };
  }

  async describeRoad(key: string): Promise<{ real: boolean; model?: HistoryModel }> {
    await this.ready();
    if (!this.current.provider) return { real: false };
    const b = this.box(key);
    return {
      real: true,
      model: {
        road: "coding_agent",
        maker: this.current.provider,
        name: b.running || b.model || this.current.model || this.current.provider,
      },
    };
  }

  onWho(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  ready(): Promise<void> {
    return (this.looked ?? this.look()).then(noop);
  }

  /** Looks for the agents on this computer again: each message does, so one installed or removed since counts. */
  private look(): Promise<AgentInfo[]> {
    const p = Promise.resolve()
      .then(() => this.host().agents())
      .catch(() => [] as AgentInfo[]);
    this.looked = p;
    void p.then((agents) => {
      if (this.looked !== p) return;
      const next = whoOf(answering(agents));
      if (next.model === this.current.model && next.provider === this.current.provider) return;
      this.current = next;
      for (const fn of [...this.listeners]) fn();
      this.changed();
    });
    return p;
  }

  // ---- the chat box -----------------------------------------------------------------------------------------------

  box(key: string): AgentBox {
    const pick = this.picks.get(key) ?? {};
    const chat = this.chats.get(key);
    const live = chat && !chat.dead ? chat : null;
    return {
      agent: this.current.provider,
      label: this.current.model,
      models: this.listed.models.map((m) => ({ ...m })),
      model: pick.model ?? "",
      running: live?.model ?? "",
      efforts: [...this.listed.efforts],
      effort: pick.effort ?? live?.effort ?? "",
      ...(pick.effort === undefined ? {} : { effortPicked: true }),
      approvals: [...BUDDY_MODES],
      // what the agent says it runs, once it has said so; until then what this conversation chose
      approval: live?.confirmed ? live.mode : (pick.approval ?? "default"),
      // what the agent last said it connected, in any of Buddy's processes (the same agent, account and settings connect the same)
      servers: this.mcp ? { names: [...this.mcp.names], more: this.mcp.more } : null,
    };
  }

  set(key: string, choice: BuddyChoice): AgentBox {
    const next: BuddyChoice = { ...this.picks.get(key) };
    const bypass = choice.approval === BUDDY_BYPASS;
    if (choice.approval !== undefined) {
      if (!BUDDY_MODES.includes(choice.approval)) throw new Error(`not an approval level Manut offers: ${choice.approval}`);
      // Bypass starts the conversation's process again, which would end an answer and its asks: between answers only (item 356)
      if (bypass && this.chats.get(key)?.out) throw new Error(t("box.bypassBusy"));
      next.approval = choice.approval;
    }
    if (choice.effort !== undefined) {
      if (!this.listed.efforts.includes(choice.effort)) throw new Error(`not an effort level the agent offers: ${choice.effort}`);
      next.effort = choice.effort;
    }
    if (choice.model !== undefined) {
      if (!this.listed.models.some((m) => m.id === choice.model)) throw new Error(`not a model the agent offers: ${choice.model}`);
      next.model = choice.model;
    }
    if (bypass) {
      // Claude Code takes Bypass only at a start (buddy_chat.rs `claude_argv`): the idle process goes, and the conversation's
      // next message starts one in Bypass, handed what was said before as any new process is. The level it was at is kept,
      // so a start the shell refuses puts the conversation back on it (`run`).
      this.before.set(key, this.box(key).approval);
      this.close(key);
      const { approval: _bypass, ...rest } = choice;
      this.choose(key, next);
      this.changed();
      if (Object.keys(rest).length) return this.set(key, rest);
      return this.box(key);
    }
    this.choose(key, next);
    const chat = this.chats.get(key);
    if (chat && !chat.dead) void this.apply(key, chat, choice);
    this.changed();
    return this.box(key);
  }

  /** A chat of its own goes on with the AI picked in `like`, Manut's main chat (item 383c4b): Home makes one for each thing asked, and an AI
   *  picked for Manut would have to be picked again in every one of them. The approval level stays behind, since it is a yes to one
   *  conversation: a new one asks first. From here on what is picked in either is that one's alone. */
  begin(key: string, like: string): void {
    const { model, effort } = this.picks.get(like) ?? {};
    this.choose(key, { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) });
  }

  /** Conversation `key`'s process `chat` went (closed, ended or refused). A process started in Bypass takes the conversation's
   *  Bypass with it (item 356): its next process starts in Ask, as a restart does, and the person turns Bypass on again in
   *  the box, with no second card for the same chat. */
  private ended(key: string, chat: Chat): void {
    const pick = this.picks.get(key);
    if (!chat.bypass || pick?.approval !== BUDDY_BYPASS) return;
    this.choose(key, { ...pick, approval: "default" });
  }

  onBox(fn: () => void): () => void {
    this.boxListeners.add(fn);
    return () => this.boxListeners.delete(fn);
  }

  commands(): AgentCommand[] {
    return this.listed.commands.map((c) => ({ ...c }));
  }

  saveFile(name: string, data: Uint8Array): Promise<string> {
    return Promise.resolve().then(() => this.host().buddySaveFile(name, data));
  }

  private changed(): void {
    for (const fn of [...this.boxListeners]) fn();
  }

  /** Sends `choice` to conversation `key`'s process. A model goes once the process has listed its models, since the
   *  shell takes only one it listed. A choice the agent or the shell refuses is let go, so the box never shows one the
   *  agent does not run. */
  private async apply(key: string, chat: Chat, choice: BuddyChoice): Promise<void> {
    const send = async (field: keyof BuddyChoice, input: BuddyChatInput) => {
      try {
        await this.host().buddyInput(await chat.id, input);
      } catch {
        const pick = this.picks.get(key);
        if (pick && pick[field] === choice[field]) {
          const { [field]: _gone, ...rest } = pick;
          // a choice the agent or the shell refused is not kept for the next run either
          this.choose(key, rest);
        }
        if (field === "approval") chat.asked = chat.mode;
        this.changed();
      }
    };
    if (choice.approval !== undefined) {
      chat.asked = choice.approval;
      chat.confirmed = false;
      await send("approval", { kind: "mode", mode: choice.approval });
    }
    if (choice.effort !== undefined) await send("effort", { kind: "effort", effort: choice.effort });
    if (choice.model !== undefined) {
      await within(chat.listed, LIST_MS);
      if (chat.offered.includes(choice.model)) await send("model", { kind: "model", model: choice.model });
    }
  }

  /** The agent says it runs approval level `mode`. Once it has taken the one asked of it, a change it makes by itself (a
   *  plan the person said yes to takes it back to `default`) becomes the conversation's choice too. */
  private reportedMode(chat: Chat, mode: string): void {
    chat.mode = mode;
    if (mode === chat.asked) {
      chat.confirmed = true;
      return;
    }
    if (!chat.confirmed) return;
    chat.asked = mode;
    const key = [...this.chats.entries()].find(([, c]) => c === chat)?.[0];
    // what the agent went back to is what the next run is set to, not the plan it left
    if (key !== undefined && BUDDY_MODES.includes(mode)) this.choose(key, { ...this.picks.get(key), approval: mode });
  }

  send(turn: BuddyTurn, out: BuddyOut): void {
    void this.run(turn, out).catch((e) => {
      const chat = this.chats.get(turn.key);
      if (chat && chat.out !== out) return;
      if (chat) chat.out = null;
      out.say(whySaid(chat?.agent ?? "claude", errText(e)));
      out.end("error");
    });
  }

  private async run(turn: BuddyTurn, out: BuddyOut): Promise<void> {
    const agents = await this.look();
    const agent = answering(agents);
    if (!agent) {
      out.say(noneSaid(agents));
      out.end("error");
      return;
    }
    let chat = this.chats.get(turn.key);
    const charKey = turn.characterKey ?? "";
    const fresh = !chat || chat.dead || chat.agent !== agent || chat.characterKey !== charKey;
    if (fresh) {
      if (chat) this.close(turn.key);
      // Bypass, picked for this very conversation in this run, is a start's level; every other one is set once it runs
      chat = this.start(turn.key, agent, turn.prompt, this.picks.get(turn.key)?.approval === BUDDY_BYPASS, charKey, turn.disallowedMcp);
    }
    const live = chat!;
    live.out = out;
    live.stopped = null;
    live.used = ++this.tick;
    let id: number;
    try {
      id = await live.id;
    } catch (e) {
      if (!live.bypass || live.out !== out) throw e;
      // The shell refused the Bypass start (another window, say): the conversation goes back to the level it was at, says
      // why, and this message is answered there (rule 2). Bypass is no longer the pick, so this runs once.
      const was = this.before.get(turn.key);
      this.choose(turn.key, { ...this.picks.get(turn.key), approval: was && was !== BUDDY_BYPASS ? was : "default" });
      this.changed();
      // said in the answer, where it stays, and not as a passing status line
      out.say(t("box.bypassNot", { error: errText(e) }));
      return this.run(turn, out);
    }
    // stopped, or closed, while the agent started
    if (live.out !== out) return;
    // a new process is set to this conversation's choices before its first message (it starts in `default`, or in Bypass)
    const pick = this.picks.get(turn.key);
    if (fresh && pick) {
      const { approval, ...rest } = pick;
      await this.apply(turn.key, live, approval && approval !== "default" && approval !== BUDDY_BYPASS ? pick : rest);
      if (live.out !== out) return;
    }
    // a slash command (one of the person's own skills) goes as typed, since the agent reads it only at the start of a message
    const first = fresh && !turn.text.startsWith("/");
    await this.host().buddyInput(id, { kind: "send", text: first ? withBefore(turn.before, turn.text) : turn.text });
  }

  knownMcpServers(): string[] {
    return this.mcp?.names ?? [];
  }

  private start(key: string, agent: AgentId, prompt: string, bypass = false, characterKey = "", disallowedMcp?: readonly string[]): Chat {
    this.spare();
    const host = this.host();
    this.cleared ??= host.buddyCloseAll().catch(noop);
    let onListed: () => void = noop;
    const listed = new Promise<void>((done) => (onListed = done));
    const mode = bypass ? BUDDY_BYPASS : "default";
    const chat: Chat = {
      agent,
      id: Promise.resolve(0),
      out: null,
      stopped: null,
      used: ++this.tick,
      dead: false,
      model: "",
      effort: "",
      offered: [],
      listed,
      onListed,
      mode,
      asked: mode,
      confirmed: false,
      bypass,
      characterKey,
    };
    const denied = disallowedMcp && disallowedMcp.length > 0 ? disallowedMcp : undefined;
    // Optional mode / denied list are passed only when set, keeping default starts unchanged.
    chat.id = this.cleared.then(() =>
      denied
        ? host.buddyStart(agent, prompt, (ev) => this.onEvent(chat, ev), bypass ? BUDDY_BYPASS : undefined, denied)
        : bypass
          ? host.buddyStart(agent, prompt, (ev) => this.onEvent(chat, ev), BUDDY_BYPASS)
          : host.buddyStart(agent, prompt, (ev) => this.onEvent(chat, ev)),
    );
    chat.id.catch(() => {
      chat.dead = true;
      if (this.chats.get(key) === chat) {
        this.chats.delete(key);
        registerBuddyComputerChat(key, null);
      }
    });
    void chat.id.then(
      (id) => {
        if (this.chats.get(key) === chat && !chat.dead) registerBuddyComputerChat(key, id);
      },
      () => undefined,
    );
    this.chats.set(key, chat);
    return chat;
  }

  /** Closes the idle processes used longest ago until a new one fits within `LIVE`. One that is answering is never
   *  closed for another: then more than `LIVE` run for a while. */
  private spare(): void {
    for (;;) {
      const live = [...this.chats.entries()].filter(([, c]) => !c.dead);
      if (live.length < LIVE) return;
      const idle = live.filter(([, c]) => !c.out).sort((a, b) => a[1].used - b[1].used)[0];
      if (!idle) return;
      this.close(idle[0]);
    }
  }

  private onEvent(chat: Chat, ev: ChatEvent): void {
    const out = chat.out;
    switch (ev.event) {
      case "message":
        if (out && typeof ev.text === "string" && ev.text.trim()) out.say(ev.text);
        return;
      case "approval.request":
        out?.ask({
          id: String(ev.request_id),
          title: typeof ev.title === "string" ? ev.title : "",
          command: typeof ev.command === "string" ? ev.command : "",
          ...(ev.whole === true ? { whole: true } : {}),
          ...(ev.tool && typeof ev.tool === "object" ? { tool: ev.tool as AskTool } : {}),
          ...(typeof ev.plan === "string" && ev.plan ? { plan: ev.plan } : {}),
        });
        return;
      // what the box shows: what this process runs, and what the agent lists
      case "session.info":
        if (typeof ev.model === "string" && ev.model) chat.model = ev.model;
        if (typeof ev.effort === "string" && ev.effort) chat.effort = ev.effort;
        if (typeof ev.mode === "string" && ev.mode) this.reportedMode(chat, ev.mode);
        // the servers it connected, by name, for Bypass's card; computer use is Manut's own and goes with Ask (buddy_chat.rs)
        if (Array.isArray(ev.mcp)) {
          const names = ev.mcp.flatMap((s) => (isObj(s) && typeof s.name === "string" && s.name && s.status === "connected" && s.name !== COMPUTER_SERVER ? [s.name] : []));
          const all = [...new Set(names)];
          this.mcp = { names: all.slice(0, SERVERS_MAX), more: all.length > SERVERS_MAX };
        }
        this.changed();
        return;
      case "session.models": {
        const models = modelsOf(ev.options);
        chat.offered = models.map((m) => m.id);
        if (models.length) {
          this.listed = { ...this.listed, models };
          this.prune();
        }
        chat.onListed();
        this.changed();
        return;
      }
      case "session.efforts": {
        const levels = Array.isArray(ev.levels) ? ev.levels.filter((x): x is string => typeof x === "string" && !!x) : [];
        if (levels.length) {
          this.listed = { ...this.listed, efforts: levels };
          this.prune();
        }
        this.changed();
        return;
      }
      case "session.commands": {
        // a list may come in parts: each entry kept once, the newest words winning
        const next = parseCommands(ev.commands);
        const seen = new Set(next.map((c) => c.prefix + c.name));
        this.listed = { ...this.listed, commands: [...this.listed.commands.filter((c) => !seen.has(c.prefix + c.name)), ...next] };
        return;
      }
      case "clarify.request":
        out?.question({
          id: String(ev.request_id),
          question: typeof ev.question === "string" ? ev.question : "",
          ...(Array.isArray(ev.choices) ? { choices: ev.choices as string[] } : {}),
          ...(typeof ev.multi_select === "boolean" ? { multi_select: ev.multi_select } : {}),
          ...(Array.isArray(ev.questions) ? { questions: ev.questions as ClarifyQuestion[] } : {}),
        });
        return;
      case "prompt.expired":
        out?.withdrawn(String(ev.request_id));
        return;
      case "turn.end":
        if (!out) {
          // the report of a turn the person stopped: its figures are kept, its words (dropped above) are not
          const late = chat.stopped;
          chat.stopped = null;
          const usage = readUsage(ev.usage);
          if (late && usage) late.late?.(usage);
          return;
        }
        chat.out = null;
        if (ev.outcome === "error") {
          out.say(whySaid(chat.agent, typeof ev.error === "string" ? ev.error : ""));
          out.end("error", readUsage(ev.usage));
        } else out.end(ev.outcome === "interrupted" ? "interrupted" : "done", readUsage(ev.usage));
        return;
      case "exit":
        chat.dead = true;
        chat.onListed();
        for (const [k, c] of this.chats)
          if (c === chat) {
            this.chats.delete(k);
            registerBuddyComputerChat(k, null);
            this.ended(k, chat);
          }
        this.changed();
        if (!out) return;
        chat.out = null;
        out.say(whySaid(chat.agent, typeof ev.error === "string" ? ev.error : ""));
        out.end("error");
        return;
      default:
        if (out && STEPS.has(ev.event)) {
          const { event, ...fields } = ev;
          out.step(event as BuddyStep, fields);
        }
    }
  }

  /** Runs `fn` with the process of conversation `key`, when there is one; a process that is gone takes nothing. */
  private with(key: string, fn: (id: number) => Promise<void>): void {
    const chat = this.chats.get(key);
    if (chat) void chat.id.then(fn).catch(noop);
  }

  interrupt(key: string): void {
    const chat = this.chats.get(key);
    if (chat) {
      chat.stopped = chat.out;
      chat.out = null;
    }
    this.with(key, (id) => this.host().buddyInput(id, { kind: "interrupt" }));
  }

  approve(key: string, id: string, choice: "once" | "deny"): void {
    this.with(key, (n) => this.host().buddyInput(n, { kind: "approve", request_id: id, choice }));
  }

  answer(key: string, id: string, answer: string | ClarifyAnswers): void {
    this.with(key, (n) => this.host().buddyInput(n, { kind: "clarify", request_id: id, answer }));
  }

  close(key: string): void {
    const chat = this.chats.get(key);
    if (!chat) return;
    this.chats.delete(key);
    registerBuddyComputerChat(key, null);
    this.ended(key, chat);
    chat.dead = true;
    chat.out = null;
    chat.onListed();
    void chat.id.then((id) => this.host().buddyClose(id)).catch(noop);
    this.changed();
  }

  closeAll(): void {
    for (const key of [...this.chats.keys()]) this.close(key);
  }
}

/** A computer with no agent at all: the runtime's default when nothing else is handed to it (tests, and a page outside
 *  the app). Buddy then says what to install. */
export const NO_AGENTS: BuddyHost = {
  agents: async () => [],
  buddyStart: async () => {
    throw new Error("no coding agent here");
  },
  buddyInput: async () => {},
  buddyClose: async () => {},
  buddyCloseAll: async () => {},
  buddySaveFile: async () => {
    throw new Error("no coding agent here");
  },
};
