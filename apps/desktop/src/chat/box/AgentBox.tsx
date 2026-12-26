// The chat box's choices for a chat that answers through the person's own coding agent (item 80): Buddy's, in its main
// chat and each thread. The runtime keeps them (`agent.box`, runtime/mock/buddy.ts) with what the agent itself listed,
// and the shell checks each again (src-tauri/src/buddy_chat.rs); this draws them with the same model and approval menus
// as a coding chat's box (ModelMenu.tsx, ApprovalMenu.tsx). A chat whose runtime has no such box shows none.
// Since item 382d they stand apart: how much the agent asks at the row's start (`AgentBoxLevel`), which AI answers at its end, beside Send
// (`AgentBoxAi`).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AgentBox, Bot } from "../../lib/protocol";
import { getSessions, useSessions } from "../../sessions/sessions";
import type { Member } from "./context";
import { folderKey, useStore, type Actions, type AppState, type BoxChange } from "../../state/store";
import { statusIn, type MemberStatus } from "../../pages/team";
import { pauseStep } from "../../pages/pause";
import { listText, t, tx, type Key } from "../../i18n";
import { modeLabel, skipsEveryAsk } from "../../sessions/controls";
import { BUDDY_BYPASS, buddyFolder } from "../../runtime/mock/buddy";
import { aiChoice, onAiChoice, PROVIDER_NAME, type AiChoice } from "../../runtime/ownKey";
import { boxUsage } from "../../runtime/providerRoute";
import { ModelMenu } from "./ModelMenu";
import { ApprovalMenu } from "./ApprovalMenu";
import { SkipCard } from "./SkipCard";
import { buddySkips } from "./buddySkip";
import { useBoxDraft } from "./boxDraft";

/** The box of `bot`'s main chat, or of its thread `thread`: read when the chat opens, then kept current by the store
 *  (`agent.box` events). Null while unread and for a chat with none. */
export function useAgentBox(bot: string | null, thread?: string | null): AgentBox | null {
  const s = useStore();
  const load = s.loadAgentBox;
  useEffect(() => {
    if (bot) void load(bot, thread ?? undefined);
  }, [bot, thread, load]);
  if (!bot) return null;
  return s.agentBox[thread ? folderKey(bot, thread) : bot] ?? null;
}

/** The teammates a chat can mention with `@`: every member of the team but the one whose chat it is, each with what they are doing
 *  when `state` says (`stateOf`), so the list can grey a paused member. */
export const teammates = (bots: readonly Bot[], self: string, state?: (b: Bot) => MemberStatus): Member[] =>
  bots.filter((b) => b.name !== self).map((b) => ({ name: b.name, label: b.display_name, ...(state ? { state: state(b) } : {}) }));

/** Each member's status as the Team page reads it (pages/team.ts `statusIn`): paused first, then needs you, not connected, working,
 *  could not finish, idle. */
export const stateOf = (s: AppState): ((b: Bot) => MemberStatus) => (b) => statusIn(s, b);

/** Resume everyone, for the `@` list's offer on a paused member: the Team page's own call, so it is the same step with the same result.
 *  Null once it is taken; else the words for why it was not. The person chose it by pressing it, and it sends, posts, pays and deletes
 *  nothing: what the team then does still goes through its approvals. */
export async function resumeTeam(s: Pick<Actions, "teamResume">): Promise<string | null> {
  const step = await pauseStep(() => s.teamResume(), true);
  return step.action.type === "failed" ? step.action.message || t("box.mentionResumeFailed") : null;
}

/** Add context › Folder in a chat that answers through the person's own agent: the native picker, from the home folder.
 *  The folder is named by its path and never copied; the agent asks before it reads there (it runs in a folder of its
 *  own). */
export const pickFolder = () => getSessions().pickFolder(getSessions().getState().home ?? "");

/** The words under each of the agent's own approval levels, for a person who is not technical. */
const HINT: Record<string, Key> = { default: "box.hint.ask", plan: "box.hint.plan", auto: "box.hint.auto", [BUDDY_BYPASS]: "box.hint.bypass" };

/** The levels a box's menu lists. Home's box (`unmade`) holds picks for a chat it has not made yet, which starts in Ask (item 356):
 *  Bypass is offered only in a chat that exists, where its card is asked for that chat. */
export const boxLevels = (approvals: readonly string[], unmade: boolean): string[] => (unmade ? approvals.filter((m) => m !== BUDDY_BYPASS) : [...approvals]);

/** The chat key a box's choices are kept under: the main chat's, or its thread's. */
const chatOf = (bot: string, thread?: string) => (thread ? folderKey(bot, thread) : bot);

/** Bypass in force in this chat (item 356): the chat's header marks it with the chip's words, as a lane's header does. */
export function BuddySkipMark({ box }: { box: AgentBox | null }) {
  if (!box || !skipsEveryAsk(box.agent, box.approval)) return null;
  return (
    <span className="ss-head-skip" data-testid="chat-skip-mark" data-mode={box.approval} title={t("box.hint.bypass")}>
      {modeLabel(box.approval, box.agent)}
    </span>
  );
}

/** What Bypass's card says of this chat besides 355's lines (item 356, call 3): the folder its agent works in, each MCP server
 *  connected to it by name and that their tools then run unasked, and that Manut's own computer use is off while it is on. */
/** `ChatSkipLines` with the person's home as the sessions store knows it, read when the card opens if it was not read yet: until it
 *  comes, the card names the folder in words, and it redraws with the path once the home is known. */
function CardHome({ box }: { box: AgentBox }) {
  const home = useSessions().home;
  useEffect(() => {
    if (home === null) void getSessions().loadAgents();
  }, [home]);
  return <ChatSkipLines box={box} home={home ?? ""} />;
}

export function ChatSkipLines({ box, home }: { box: AgentBox; home: string }) {
  const servers = box.servers;
  const names = servers ? listText(servers.names) : "";
  return (
    <>
      <p data-testid="skip-card-folder">{home ? t("box.skip.folder", { folder: buddyFolder(home) }) : t("box.skip.folderOwn")}</p>
      <p data-testid="skip-card-servers">
        {!servers
          ? t("box.skip.serversUnknown", { agent: box.label })
          : !servers.names.length
            ? t("box.skip.serversNone")
            : t(servers.more ? "box.skip.serversMore" : "box.skip.servers", { names })}
      </p>
      <p>{t("box.skip.computer")}</p>
    </>
  );
}

/** What the card names: a model the chat picked (other than the agent's own default), else what the agent says it
 *  runs, else the agent itself. */
export function boxLabel(box: AgentBox): string {
  const picked = box.model && box.model !== "default" ? box.models.find((m) => m.id === box.model)?.label : "";
  return picked || box.running || box.label;
}

/** The row that is on: the chat's pick, else the agent's own `default` entry when it listed one. */
export const boxOn = (box: AgentBox): string => box.model || (box.models.some((m) => m.id === "default") ? "default" : "");

/** The model picked in this chat, "" for none. The agent's own `default` is no pick, nor is the one model a key or the free allowance
 *  answers with, which is on without anyone choosing it. Before the agent has listed its models again (the app has just started) a pick
 *  that was kept is named by its id, and one the agent has dropped is not named. */
function pickedModel(box: AgentBox): string {
  if (!box.model || box.model === "default" || box.models.length === 1) return "";
  return box.models.length ? (box.models.find((m) => m.id === box.model)?.label ?? "") : box.model;
}

/** The AI chosen by name in Settings › Manut's AI, by its id and its name. Null while it is left to Manut, and for the person's coding
 *  agent, which the chat's box itself names. */
function chosenAi(choice: AiChoice): Pick<AgentBox, "agent" | "label"> | null {
  switch (choice.runtime) {
    case "auto":
    case "agent":
      return null;
    case "own":
      return { agent: choice.provider, label: t("bai.who", { provider: PROVIDER_NAME[choice.provider] }) };
    case "hosted":
      return { agent: "manut", label: t("bai.hosted") };
    case "sample":
      return { agent: "sample", label: t("bai.sampleWho") };
  }
}

/** The box of whoever answers this chat now. The chat's own box follows the setting only once the runtime has looked the key up, and stays
 *  the last one's where the chosen one is not on yet. Until then nothing in it is the chosen one's, neither its models nor what was picked
 *  of them, so this is an empty box in the chosen one's name. */
export function answeringBox(box: AgentBox, choice: AiChoice): AgentBox {
  const chosen = chosenAi(choice);
  if (!chosen) return box;
  const own = chosen.agent === box.agent;
  return { ...box, ...chosen, ...(own ? {} : { models: [], model: "", running: "", efforts: [], effort: "", effortPicked: false }) };
}

/** What the button says of `now` (`answeringBox`) with no model picked in this chat: the AI chosen by name in Settings, else that any may
 *  answer. Which one that is while nobody has chosen is for the menu to say. */
const unpicked = (now: AgentBox, choice: AiChoice): string => (choice.runtime === "auto" ? t("box.anyAi") : now.label);

/** What the button beside Send says of `now` (`answeringBox`), item 382d. */
export const aiWords = (now: AgentBox, choice: AiChoice): string => pickedModel(now) || unpicked(now, choice);

export interface AgentBoxProps {
  bot: string;
  thread?: string;
  box: AgentBox;
  /** Another place for a choice than the chat itself, which answers why it was not taken (null: taken). Home's box gives one for a chat it
   *  has not made yet, whose choices it keeps until the first message goes (pages/HomeBox.tsx). */
  onChoose?: (change: BoxChange) => Promise<string | null>;
  /** Where the menu opens: below the box on Home, where it sits high on its page, and above it in a chat, whose box sits at the foot. */
  side?: "top" | "bottom";
}

const noop = () => {};

/** Makes a choice in the box of `bot`'s chat (or its thread `thread`), or where `onChoose` keeps it, and tells `say` why one was not taken.
 *  The next choice, another chat in this box and the control's going each take those words back, and an answer that comes after any of them
 *  is not said. `say` must be the same function from one draw to the next, as a state's setter is. */
function useChoose({ bot, thread, onChoose }: AgentBoxProps, say: (why: string | null) => void): (change: BoxChange) => Promise<void> {
  const s = useStore();
  const turn = useRef(0);
  const chat = chatOf(bot, thread);
  // Manut's main chat and a chat Home has not made yet are two places under one name
  const kept = !!onChoose;
  useEffect(
    () => () => {
      turn.current += 1;
      say(null);
    },
    [say, chat, kept],
  );
  return async (change) => {
    const mine = ++turn.current;
    say(null);
    const why = await (onChoose ? onChoose(change) : s.setAgentBox(change, bot, thread));
    if (why && mine === turn.current) say(t("box.notChanged", { error: why }));
  };
}

/** How much the agent does in this chat before it asks: the approval level, at the start of the box's row. */
export function AgentBoxLevel(p: AgentBoxProps) {
  const { bot, thread, box, onChoose, side } = p;
  const s = useStore();
  // its menu closes as a level is picked, so why one was not taken is said in the box's red line (item 382d)
  const choose = useChoose(p, useBoxDraft()?.refused ?? noop);
  // Bypass waits on its card (item 356); the chip takes the focus back on every way out, since the menu row that opened it is gone
  const [asking, setAsking] = useState(false);
  const chip = useRef<HTMLSpanElement>(null);
  const chat = chatOf(bot, thread);
  const closeCard = () => {
    setAsking(false);
    requestAnimationFrame(() => chip.current?.querySelector<HTMLButtonElement>("button[data-testid]")?.focus());
  };
  const pickLevel = (m: string) => {
    if (m === BUDDY_BYPASS && !buddySkips.has(s.shops?.current ?? null, chat)) setAsking(true);
    else void choose({ approval: m });
  };
  return (
    <>
      {asking && (
        <SkipCard
          agent={box.agent}
          mode={BUDDY_BYPASS}
          scope="chat"
          onCancel={closeCard}
          onConfirm={() => {
            // remembered for this chat in the workspace shown when the person pressed it, then set as any pick is
            buddySkips.add(s.shops?.current ?? null, chat);
            closeCard();
            void choose({ approval: BUDDY_BYPASS });
          }}
        >
          <CardHome box={box} />
        </SkipCard>
      )}
      <span ref={chip} className="ss-skip-anchor">
        <ApprovalMenu
          modes={boxLevels(box.approvals, !!onChoose)}
          // the agent's own names (Auto, Bypass) and the chip's warning tone while Bypass is on, as a lane's
          agent={box.agent || undefined}
          current={box.approval}
          live
          onPick={pickLevel}
          hint={(m) => (HINT[m] ? t(HINT[m]) : "")}
          foot={box.agent ? t("box.buddyFoot", { agent: box.label }) : undefined}
          testId="box-approval"
          side={side}
        />
      </span>
    </>
  );
}

/** Which AI answers this chat (item 382d): one quiet button at the row's end, beside Send. It says "Any AI" until the person picks one, and
 *  carries no maker's mark. Its menu has the models the agent listed and how hard they think, who answers and on whose account, and the way
 *  to the setting for every chat. */
export function AgentBoxAi(p: AgentBoxProps) {
  const { bot, thread, box, onChoose, side } = p;
  const s = useStore();
  const choice = useSyncExternalStore(onAiChoice, aiChoice, aiChoice);
  // the menu stays open as a model or a level is picked, so why one was not taken is said in it
  const [note, setNote] = useState<string | null>(null);
  const choose = useChoose(p, setNote);
  const now = answeringBox(box, choice);
  const on = boxOn(now);
  const usage = boxUsage(now);
  return (
    <ModelMenu
      label={boxLabel(now)}
      button={{ label: aiWords(now, choice), effort: now.effortPicked ? now.effort : "", title: t("box.aiTitle") }}
      // The agent's own choice is said as the button says it, which makes its row the way back to that.
      options={now.models.map((m) => (m.id === "default" ? { ...m, label: unpicked(now, choice) } : m))}
      isOn={(o) => o.id === on}
      onPick={(o) => choose({ model: o.id })}
      canPick={now.models.length > 0}
      efforts={now.efforts}
      effort={now.effort}
      onEffort={(v) => choose({ effort: v })}
      // Ultrathink is Claude Code's keyword: the card offers its row when that is the agent answering (item 132)
      ultrathink={now.agent === "claude"}
      // a coding agent lists its models once it has started; a key, the free allowance and the Practice sample have none to list later
      empty={!now.agent ? t("box.noModels") : now.agent === "claude" ? t("box.modelsLater", { agent: now.label }) : t("ef.none")}
      notes={
        <>
          {note && (
            <div className="mp-note" role="status" title={note} data-testid="model-note">
              {note}
            </div>
          )}
          <div className="mp-note" data-testid="model-answers">
            {t("chat.route.answering", { responder: now.label })}
          </div>
          {usage && (
            <div className="mp-note" data-testid="model-usage">
              {usage}
            </div>
          )}
        </>
      }
      foot={(close) =>
        tx("mp.appliesChat", {
          link: (
            <button
              type="button"
              className="mp-link"
              onClick={() => {
                close();
                s.openSettings("ai");
              }}
              data-testid="model-settings"
            >
              {t("box.aiSettings")}
            </button>
          ),
        })
      }
      side={side}
      align="right"
      // a chat's own thread can open this menu (askModel.ts); Home's box, which has no thread beside it, is left out (`onChoose`)
      chat={onChoose ? undefined : chatOf(bot, thread)}
    />
  );
}
