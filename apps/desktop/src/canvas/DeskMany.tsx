// Multi-member split job desk overview (DeskMany / ChatSplit).
// Strictly gated OFF by default (`DESK_MANY_ENABLED = false`) until item 385d lands multi-member split orchestration
// beyond #1342's single-member job flow. Never renders in production unless explicitly switched on in tests or 385d.
import { Button, Tag } from "@manut/ui-kit";
import { t } from "../i18n";
import { u3Text } from "../chat/u3Copy";
import type { Bot } from "../lib/protocol";
import { memberName } from "../lib/lead";
import { Avatar, IconButton } from "../ui";
import { Icon } from "../ui/icons";
import { canvasTag } from "./steps";
import type { CanvasTab } from "./tabs";

/** Multi-member split desk stays OFF until item 385d provides multi-member job splitting. */
export const DESK_MANY_ENABLED = false;

/** Returns true only when explicitly enabled (default false, keeping DeskMany unrendered until item 385d). */
export function isDeskManyEnabled(override?: boolean): boolean {
  return override === true;
}

export interface DeskManyProps {
  tabs: readonly CanvasTab[];
  bots: readonly Bot[];
  onSelect: (tab: CanvasTab) => void;
  onViewOne: () => void;
  onClose?: () => void;
}

export function DeskMany({ tabs, bots, onSelect, onViewOne, onClose }: DeskManyProps) {
  return (
    <section className="dm-wrap" aria-label={u3Text("u3.deskMany.title")} data-testid="desk-many">
      <header className="cv-head dm-head">
        <div className="cv-titles">
          <h2 className="cv-title" data-testid="desk-many-title">
            {u3Text("u3.deskMany.title")}
          </h2>
          <div className="cv-meta">
            <span className="mut" data-testid="desk-many-count">
              {u3Text("u3.deskMany.count", { n: tabs.length })}
            </span>
          </div>
        </div>
        <div className="cv-acts">
          <Button kind="secondary" onClick={onViewOne} testId="desk-many-single">
            {u3Text("u3.deskMany.singleView")}
          </Button>
        </div>
        {onClose && (
          <IconButton label={t("canvas.close")} className="cv-close" onClick={onClose} data-testid="canvas-close">
            <Icon name="x" />
          </IconButton>
        )}
      </header>
      <div className="cv-body dm-body">
        <ul className="dm-list" data-testid="desk-many-list">
          {tabs.map((tab, i) => {
            const botId = tab.bot ?? "buddy";
            const name = tab.bot ? memberName(bots, tab.bot) : (tab.who ?? memberName(bots, "buddy"));
            const title = tab.title ?? t("canvas.tabJob", { n: i + 1 });
            const tag = tab.stage ? canvasTag(tab.stage) : null;
            const faceState = tab.stage === "working" || tab.stage === "approved" ? "work" : tab.stage === "proposed" ? "ask" : undefined;
            const cardLabel = [u3Text("u3.deskMany.openMember", { name }), title, tag ? t(tag.word) : null].filter(Boolean).join(", ");
            return (
              <li key={tab.id}>
                <button
                  type="button"
                  className="dm-card"
                  aria-label={cardLabel}
                  onClick={() => onSelect(tab)}
                  data-testid="desk-many-card"
                  data-job={tab.id}
                >
                  <Avatar bot={botId} size={36} state={faceState} />
                  <span className="dm-card-text">
                    <span className="dm-card-who">{name}</span>
                    <span className="dm-card-title">{title}</span>
                    {tag && (
                      <span className="dm-card-tag">
                        <Tag tone={tag.tone}>{t(tag.word)}</Tag>
                      </span>
                    )}
                  </span>
                  <span className="dm-card-go" aria-hidden="true">
                    <Icon name="chevron-right" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
