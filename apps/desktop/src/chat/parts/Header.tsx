import { useState } from "react";
import { Tag } from "@manut/ui-kit";
import { lookOf } from "@manut/faces";
import type { Bot } from "../../lib/protocol";
import { runtimeKind } from "../../runtime";
import { requestOpenStudio, useActiveCharacter } from "../../runtime/characters";
import { useStore } from "../../state/store";
import { slots } from "../../features";
import { Avatar, DrawnFace } from "../../ui";
import { keyedProps, useKeyShown } from "../../app/keyHints";

import { t } from "../../i18n";
import { PanelButton } from "./PanelButton";
import { spentWords } from "./costWords";
import { BuddySkipMark } from "../box/AgentBox";
import type { ChatSpent } from "../../state/usage";

/** Header: avatar + name (toggles Details), the places chip slot, and on the right the right panel's button. No model
 *  and no other company's mark here (item 85f, docs/design-audit.md finding 7): the model and its effort are in the
 *  chat box, where item 80 put Buddy's, and what the member runs on is told in Details. */
export function Header({ bot }: { bot: Bot }) {
  const s = useStore();
  const Places = slots.headerPlaces;
  // the person's own key for Details, not a ⌘. written here (item 167d)
  const details = useKeyShown("details");
  const shopId = s.shops?.current ?? "";
  const activeChar = useActiveCharacter(shopId);
  const [inspecting, setInspecting] = useState(false);
  return (
    <header className="head" data-testid="header">
      <button
        type="button"
        className="who-btn"
        onClick={() => s.togglePanel()}
        aria-expanded={s.ui.panelOpen}
        {...keyedProps(t("head.details"), details)}
        data-testid="who"
      >
        <Avatar bot={bot.name} size={26} />
        <span className="head-title">{bot.display_name}</span>
      </button>
      {bot.is_default && activeChar && (
        <span className="head-char-wrap">
          <button
            type="button"
            className="head-char-pill"
            aria-expanded={inspecting}
            onClick={() => setInspecting((v) => !v)}
            data-testid="head-char-badge"
          >
            <DrawnFace look={lookOf(activeChar.look)} size={18} label="" />
            <span>{activeChar.name}</span>
          </button>
          {inspecting && (
            <div className="head-char-pop" role="dialog" aria-label={t("char.inspectorTitle")} data-testid="char-inspector">
              <div className="head-char-pop-h">
                <DrawnFace look={lookOf(activeChar.look)} size={28} label={activeChar.name} />
                <div>
                  <div className="head-char-pop-n">{activeChar.name}</div>
                  <div className="head-char-pop-r">{activeChar.role}</div>
                </div>
              </div>
              {activeChar.skills.length > 0 && (
                <div className="head-char-pop-sec">
                  <div className="head-char-pop-k">{t("char.inspectorSkills")}</div>
                  <div className="head-char-pop-v">{activeChar.skills.join(", ")}</div>
                </div>
              )}
              {activeChar.connectors.length > 0 && (
                <div className="head-char-pop-sec">
                  <div className="head-char-pop-k">{t("char.inspectorConnectors")}</div>
                  <div className="head-char-pop-v">{activeChar.connectors.map((c) => c.label).join(", ")}</div>
                </div>
              )}
              <div className="head-char-pop-sec">
                <div className="head-char-pop-k">{t("char.inspectorSafety")}</div>
                <div className="head-char-pop-v">{t("char.powersNote")}</div>
              </div>
              <div className="head-char-pop-acts">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setInspecting(false);
                    requestOpenStudio(activeChar.id);
                    s.openPage("team");
                  }}
                  data-testid="char-inspector-edit"
                >
                  {t("char.inspectorEdit")}
                </button>
              </div>
            </div>
          )}
        </span>
      )}
      {/* Bypass on in this chat (item 356): the chip's words, beside the name while it is on */}
      <BuddySkipMark box={s.ui.thread ? null : (s.agentBox[bot.name] ?? null)} />
      {/* Keep Practice workspace labels clearly separate from Connected without adding to head-right (UX G03, #1112). */}
      <WorkspaceModeBadge />
      {Places && <Places bot={bot} />}
      {/* Manut's own chat is the Manut page, whose updates from the team are a page of their own (item 333a). The button sits
          beside the right side rather than in it, which keeps the panel's button alone there as item 85f left it. */}
      {bot.is_default && (
        <button type="button" className="btn head-updates" onClick={() => s.openUpdates()} data-testid="head-updates">
          {t("mfeed.open")}
        </button>
      )}
      <div className="head-right" data-testid="head-right">
        <CostLine spent={s.chats[bot.name]?.spent} />
        <PanelButton bot={bot} />
      </div>
    </header>
  );
}

export function WorkspaceModeBadge() {
  const kind = runtimeKind();
  if (kind !== "mock" && kind !== "http") return null;
  const mode = kind === "http" ? "connected" : "practice";
  return (
    <span className="head-ws-mode">
      <Tag
        tone="idle"
        testId="head-workspace-mode"
        extra={{ "data-workspace-mode": mode }}
      >
        {t(mode === "connected" ? "chat.route.workspace.connected" : "chat.route.workspace.practice")}
      </Tag>
    </span>
  );
}

/** The canvas's cost line (item 247): what this chat's answers used since it was opened, as its runtime reported them. A chat
 *  whose runtime reported nothing draws nothing, never "฿0", since nothing reported is not nothing spent. */
export function CostLine({ spent }: { spent: ChatSpent | undefined }) {
  const what = spentWords(spent);
  if (!spent || !what) return null;
  return (
    <span className="head-cost" title={t("cost.lineTitle", { what, n: spent.turns })} data-testid="head-cost">
      {t("cost.line", { what })}
    </span>
  );
}
