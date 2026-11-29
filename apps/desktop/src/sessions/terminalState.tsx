// Terminal lifecycle observations share the lane's dot and colours, but done never claims tests passed.
import { LaneDot } from "../code/LaneDot";
import { laneMarkOf, type LaneTone } from "../code/laneMark";
import { t, type Key } from "../i18n";
import type { SessionRec, Unseen } from "./agents";

export interface TerminalState {
  state: "working" | "needs_you" | "done";
  /** Time observed by the relay, in milliseconds. No hook payload reaches the page. */
  at: number;
}

export interface TerminalMark {
  status: "working" | "needs_you" | "done" | "failed";
  tone: LaneTone;
  words: Key;
  pulses: boolean;
  notLooked: boolean;
}

export function terminalMark(rec: Pick<SessionRec, "status" | "terminalState">, unseen?: Unseen): TerminalMark | null {
  if (!rec.terminalState || (rec.status !== "running" && rec.status !== "starting")) return null;
  const { state } = rec.terminalState;
  // "Done", a status word as Working and Needs you are, not ss.at.done, which reads inside a sentence
  if (state === "done") return { status: "done", tone: "", words: "ss.done", pulses: false, notLooked: unseen === "end" };
  return { ...laneMarkOf(state), status: state };
}

/** The row and terminal header use this same mark. Its hidden words keep a compact dot accessible. */
export function TerminalStateMark({ mark }: { mark: TerminalMark }) {
  return <span className="terminal-state-mark" title={t(mark.words)} data-testid="terminal-state-mark" data-not-looked={mark.notLooked || undefined}>
    <LaneDot mark={mark} />
    <span className="vh">{t(mark.words)}{mark.notLooked ? ` · ${t("lane.notLooked")}` : ""}</span>
  </span>;
}

/** One read at a time, even if the host is slow. Disposing a run also ignores its in-flight response. */
export function followTerminalState(read: () => Promise<TerminalState | null>, accept: (state: TerminalState) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    const next = await read().catch(() => null);
    if (stopped) return;
    if (next && ["working", "needs_you", "done"].includes(next.state) && Number.isFinite(next.at) && next.at > 0) accept(next);
    timer = setTimeout(() => void tick(), 500);
  };
  void tick();
  return () => { stopped = true; clearTimeout(timer); };
}
