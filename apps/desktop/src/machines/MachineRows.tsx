// Rows marked by machine (item 108e, docs/multi-machine.md, part 12): the chats of the machines this desktop is connected to,
// each with its state's dot and its machine's name, in the side menu ("On other machines") and under the Lanes band. A row only
// opens that machine's chat through the shared client (MachineChat.tsx): it answers nothing, sends nothing and touches no
// approval. What each row says comes from the machine's own `list`, which is read again every five seconds while the app is
// in view; a machine that is not connected shows no rows.
import { type ReactNode } from "react";
import "./machines.css";
import { LaneDot } from "../code/LaneDot";
import { t } from "../i18n";
import { openMachineChat } from "./chat";
import { useMachines } from "./client";
import { type MachineChat, machineChats } from "./view";

/** The dot's tone for a chat's state: the lane marks' own (a turn running, an ask waiting, nothing). */
const TONE: Record<MachineChat["state"], "run" | "warn" | ""> = { working: "run", needs_you: "warn", done: "" };

export function machineWords(chat: Pick<MachineChat, "machine">): string {
  return chat.machine || t("machines.aMachine");
}

function stateWords(state: MachineChat["state"]): string {
  return t(`machines.chat.state.${state}`);
}

/** The rows, drawn from whatever list they are given, so a test can draw any state. `variant` is where they sit. */
export function MachineRowsView({ chats, variant, onOpen }: { chats: readonly MachineChat[]; variant: "menu" | "band"; onOpen(chat: MachineChat): void }): ReactNode {
  if (chats.length === 0) return null;
  const rows = chats.map((c) => (
    <li key={`${c.host}:${c.chat}`} className={variant === "menu" ? "rec-li machine-li" : "machine-li mrow-li"} data-status={c.state} data-ask={c.state === "needs_you" || undefined} data-machine={c.host} data-testid={`machine-row-${variant}`}>
      <button
        type="button"
        className={variant === "menu" ? "rec" : "mrow-open"}
        title={`${c.title} · ${machineWords(c)} · ${stateWords(c.state)}`}
        onClick={() => onOpen(c)}
        data-testid={`machine-row-open-${variant}`}
      >
        <LaneDot mark={{ tone: TONE[c.state], status: c.state }} testId="machine-row-mark" />
        <span className="mrow-title">{c.title}</span>
        <span className={variant === "menu" ? "rec-why mrow-machine" : "mrow-machine"} data-testid="machine-row-name">
          {machineWords(c)}
        </span>
        <span className="vh">, {stateWords(c.state)}</span>
      </button>
    </li>
  ));
  return variant === "menu" ? (
    <>
      <div className="sb-h" id="menu-machines-h" data-testid="menu-machines-h">
        {t("machines.rows.title")}
      </div>
      <ul className="sb-recent sb-machines" aria-labelledby="menu-machines-h" data-testid="menu-machines">
        {rows}
      </ul>
    </>
  ) : (
    <div className="mrow-band" role="group" aria-label={t("machines.rows.title")} data-testid="band-machines">
      <div className="mrow-h">{t("machines.rows.title")}</div>
      <ul className="mrow-list">{rows}</ul>
    </div>
  );
}

/** The rows of the machines connected now, from the app's client. Nothing is drawn with none. */
export function MachineRows({ variant }: { variant: "menu" | "band" }) {
  const machines = useMachines();
  return <MachineRowsView chats={machineChats(machines)} variant={variant} onOpen={(c) => openMachineChat({ host: c.host, chat: c.chat })} />;
}
