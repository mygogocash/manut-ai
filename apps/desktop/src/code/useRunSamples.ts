// Which secrets a running preview is on a sample for. A running process keeps the environment it started with, so the notice
// names the secrets that were on samples when THIS pane pressed Start, not whatever the keychain holds now (a value saved since
// only counts for the next Start). A preview the pane did not start (one adopted after a reload) has no record of that, so it
// claims nothing. Shared by the chat lane's Preview tab and the terminal lane's pane so the two never disagree.
import { useEffect, useState } from "react";
import { isLive, type PreviewRun } from "./previewRun";

export function useRunSamples(run: PreviewRun, sampleNow: string[]): { samples: string[]; pressStart: () => void } {
  const [pressed, setPressed] = useState<{ names: string[]; from: number } | null>(null);
  const [launched, setLaunched] = useState<{ since: number; names: string[] } | null>(null);
  useEffect(() => {
    if (pressed === null || run.since === pressed.from || run.phase === "idle") return;
    setLaunched({ since: run.since, names: pressed.names });
    setPressed(null);
  }, [pressed, run.since, run.phase]);
  const samples = isLive(run) ? (launched !== null && launched.since === run.since ? launched.names : []) : sampleNow;
  return { samples, pressStart: () => setPressed({ names: sampleNow, from: run.since }) };
}
