// A lane in the owner's view (item 251b; `docs/code-editor.md`, "The owner's view of Kit's work"). The view is a choice of what is drawn
// and nothing else (`codeView.ts`): the owner's lane is the conversation, Kit's state and the one button, and the developer's is that
// with the code beside it. This file holds the two parts of it that are functions of their props, so that a test can draw each view:
// which header is the owner's, and the lane's body (`LaneSplitView`), which `SessionView.tsx`'s `LaneSplit` fills with the live parts.
import type { ReactNode } from "react";
import { t } from "../i18n";
import { previewDisplayRun, stopPreview, usePreviewRecord } from "./previewStore";
import type { PreviewPhase } from "./previewRun";
import { showsCode, type CodeView } from "./viewChoice";

/** Whether a header is the owner's lane header. Only a lane has one, and only in the owner's view: every other session, and a lane in
 *  the developer's view, is drawn as it always was. The owner's header keeps the title, Kit's state and the one button, and drops the
 *  folder, the agent, the request's link, the branch tag, Fork, Open in a window and the pane and terminal toggles. */
export const ownerLane = (view: CodeView, lane: boolean): boolean => lane && !showsCode(view);

export interface LaneSplitViewProps {
  view: CodeView;
  /** The pane is not wanted beside the chat: its toggle or its key folded it away, or the lane is in its own window, which holds the
   *  lane's pane then. It is true in either view, and only the developer's has a pane to hide. */
  paneOff: boolean;
  /** The lane's next step (`LaneTop`): its button goes to the header and its panel is drawn here. It stands in the same place in both
   *  views, so a switch of view finds the same element there and keeps the step's flow, and with it an ask that waits. */
  top: ReactNode;
  chat: ReactNode;
  /** The handle that sizes the pane, and the pane: drawn together, and only in the developer's view. */
  edge: ReactNode;
  pane: ReactNode;
  /** The owner's preview pane beside the chat in the Simple view (item 372), when open; omitted or falsy when closed. */
  ownerPreview?: ReactNode;
}

/** A lane's body: the next step's panel over the conversation, and beside it, in the developer's view, the pane that says what to look
 *  at, or in the Simple view, the owner's preview pane when open (item 372). The step and the chat are children at the same positions
 *  in both views (React keeps a part by its position, its type and its key), which is what lets a switch or toggling the preview change
 *  what is drawn and nothing about what is asked. */
export function LaneSplitView({ view, paneOff, top, chat, edge, pane, ownerPreview }: LaneSplitViewProps) {
  const side = showsCode(view)
    ? !paneOff && (
        <>
          {edge}
          {pane}
        </>
      )
    : ownerPreview || false;
  return (
    <div className="ss-lane" data-testid="session-lane" data-code-view={view}>
      {top}
      <div className="ss-lane-body">
        {chat}
        {side}
      </div>
    </div>
  );
}

/** What the owner's header says of the lane's preview: one line while it is starting or running, and nothing otherwise. A preview that
 *  has started but printed no address yet (`quiet`) is still starting to an owner, and one that is stopping, stopped, ended or failed is
 *  not a running thing to be stopped, so none of those shows a line. The pane's own view says the rest in the developer's view. */
export type OwnerPreviewState = "starting" | "running" | null;
export const ownerPreviewState = (phase: PreviewPhase): OwnerPreviewState =>
  phase === "running" ? "running" : phase === "starting" || phase === "quiet" ? "starting" : null;

/** The line and its Stop, drawn from props so a test can draw each state. `onStop` is the pane's own Stop (`stopPreview`), never another. */
export function OwnerPreviewView({ state, onStop }: { state: OwnerPreviewState; onStop: () => void }) {
  if (!state) return null;
  return (
    <span className="ss-owner-preview" data-testid="owner-preview" data-state={state}>
      <span className="mut">{t(state === "running" ? "lane.owner.previewRunning" : "lane.owner.previewStarting")}</span>
      <button type="button" className="ss-head-stop" onClick={onStop} data-testid="owner-preview-stop">
        {t("lane.owner.previewStop")}
      </button>
    </span>
  );
}

/** The live line for one lane: it reads the same record the pane reads and stops through the same `stopPreview`.
 *  `onStopFocus`, when given, moves focus to a surviving header control before `stopPreview` unmounts the Stop button. */
export function OwnerPreview({ chatKey, onStopFocus }: { chatKey: string; onStopFocus?: () => void }) {
  const record = usePreviewRecord(chatKey);
  return (
    <OwnerPreviewView
      state={ownerPreviewState(previewDisplayRun(record).phase)}
      onStop={() => {
        onStopFocus?.();
        void stopPreview(chatKey);
      }}
    />
  );
}

/** What a lane's chat box draws beside the text (item 251c). The box always keeps Add files, the microphone, Send and Rewind, which
 *  are the box's own and not this list's. In the owner's view the rest is Kit's dial said as its level's words, and the agent, the model,
 *  its effort and the agent's own modes are not drawn, since they are the code's choices: a person who is not a developer is not asked
 *  which model writes the code. Only a lane has an owner's view, so any other chat keeps all four. */
export interface BoxChips {
  agent: boolean;
  model: boolean;
  /** The agent's own approval modes in the menu. The dial's level is the button's word in both views. */
  modes: boolean;
}
export const boxChips = (view: CodeView, lane: boolean): BoxChips => {
  const all = !ownerLane(view, lane);
  return { agent: all, model: all, modes: all };
};
