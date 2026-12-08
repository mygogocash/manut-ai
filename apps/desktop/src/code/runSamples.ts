// Which secrets a running preview is on a sample for. A running process keeps the environment it started with, so the notice
// names the secrets the Start that launched it put on samples (recorded by `startPreview` from its fresh read, in the store, so a
// pane that closes and reopens or a switch between Chat and Terminal view keeps it), not whatever the keychain holds now. A
// preview nobody here started (one adopted after a reload) has no record, so it claims nothing. Shared by the chat lane's Preview
// tab and the terminal lane's pane so the two never disagree.
import { isLive } from "./previewRun";
import type { PreviewRecord } from "./previewStore";

export function runSamples(record: PreviewRecord, sampleNow: string[]): string[] {
  if (!isLive(record.run)) return sampleNow;
  const launched = record.launchSamples;
  return launched && launched.since === record.run.since ? launched.names : [];
}
