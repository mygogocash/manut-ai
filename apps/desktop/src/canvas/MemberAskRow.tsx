// Member-to-member questions shown in the open on a member's desk (item 385c; docs/design/team-first, "The desk" rule 7):
// "Asking each other is open. One line with two faces says who asked whom, and opens what was said."
//
// Read-only visibility into worker-reported `ask_member` steps: never counts as an owner approval, and never shows a step
// as answered before the live service explicitly confirms completion (`confirmedDone === true` and `live.status === "done"`).
import { useId, useState } from "react";
import { Tag } from "@manut/ui-kit";
import { Avatar } from "../ui";
import { Icon } from "../ui/icons";
import { deskText } from "./deskCopy";
import { cleanDeskText, type DeskMemberAsk } from "./deskState";

export interface MemberAskListProps {
  asks: readonly DeskMemberAsk[];
  /** Resolves a member id (`nam`, `ton`, `pim`, ...) to its display name. */
  nameOf: (memberId: string) => string;
  /** Optional jump to open this member-ask step in the Page-in-hand lookback card. */
  onOpenStep?: (stepIndex: number) => void;
  /** Optional reset when the expanded member-ask row is collapsed. */
  onCloseStep?: () => void;
}

function statusMeta(ask: DeskMemberAsk, toName: string): { label: string; tone: "work" | "wait" | "ok" | "bad" | "idle" } {
  switch (ask.status) {
    case "done":
      return { label: deskText("desk.memberAsk.done"), tone: "ok" };
    case "failed":
      return { label: deskText("desk.memberAsk.failed"), tone: "bad" };
    case "stopped":
      return { label: deskText("desk.memberAsk.stopped"), tone: "idle" };
    case "waiting":
      return { label: deskText("desk.memberAsk.waiting", { to: toName }), tone: "wait" };
    case "working":
      return { label: deskText("desk.memberAsk.waiting", { to: toName }), tone: "work" };
  }
}

export function MemberAskList({ asks, nameOf, onOpenStep, onCloseStep }: MemberAskListProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const baseId = useId();
  if (asks.length === 0) return null;

  return (
    <section className="dk-asks" aria-label={deskText("desk.memberAsk.region")} data-testid="desk-member-asks">
      <ul className="dk-asks-list">
        {asks.map((ask, idx) => {
          const fromName = cleanDeskText(nameOf(ask.fromMember)) || ask.fromMember;
          const toName = cleanDeskText(nameOf(ask.toMember)) || ask.toMember;
          const open = openId === ask.id;
          const panelId = `${baseId}-panel-${idx}`;
          const status = statusMeta(ask, toName);
          const heading = deskText("desk.memberAsk.asked", { from: fromName, to: toName });
          return (
            <li
              key={ask.id}
              className="dk-ask-item"
              data-status={ask.status}
              data-mail-id={ask.mailMessageId ?? undefined}
              data-testid="desk-member-ask"
            >
              <button
                type="button"
                className="dk-ask-line"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => {
                  const next = open ? null : ask.id;
                  setOpenId(next);
                  if (next !== null) onOpenStep?.(ask.stepIndex);
                  else onCloseStep?.();
                }}
                data-testid="desk-member-ask-toggle"
              >
                <span className="dk-ask-faces" data-testid="desk-member-ask-faces" aria-hidden="true">
                  <Avatar bot={ask.fromMember} size={22} />
                  <Avatar bot={ask.toMember} size={22} className="dk-ask-face-to" />
                </span>
                <span className="dk-ask-main">
                  <span className="dk-ask-who" data-testid="desk-member-ask-who">
                    {heading}
                  </span>
                  <span className="dk-ask-summary">{ask.summary}</span>
                </span>
                <Tag tone={status.tone} testId="desk-member-ask-status">
                  {status.label}
                </Tag>
                <span className={`dk-ask-chev${open ? " open" : ""}`} aria-hidden="true">
                  <Icon name="chevron-right" size={14} />
                </span>
              </button>

              {open && (
                <div id={panelId} className="dk-ask-body" data-testid="desk-member-ask-body">
                  {ask.detail && (
                    <p className="dk-ask-said" data-testid="desk-member-ask-said">
                      {ask.detail}
                    </p>
                  )}
                  <p className="dk-ask-note" data-testid="desk-member-ask-boundary">
                    {deskText("desk.memberAsk.notApproval")}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
