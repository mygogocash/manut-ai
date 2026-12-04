// The banner over every page while everyone is paused (item 327; the redesign's team flow, "Pause everyone": "A banner on every
// page", "Resume is the first focusable thing on every page while paused", "the banner can't be dismissed"). It says what the
// pause holds, in the words the team's own state chooses (pause.ts `pauseWords`: this runtime's pause stops every member, or
// only routines), since when, and has the one button that undoes it. A screen reader hears "Everyone is paused." once as it
// arrives, politely: the person can still chat and read.
//
// The state is read here when the app starts, whenever a member is paused or resumed, from any page, and whenever the connection
// opens again, and My team puts what it reads in the same place (pages/pauseShared.ts), so the banner follows the team without a
// page of its own having to know of it.
// A shop the person only helps at has no pause to show: its team and Pause everyone are its owner's.
import { useEffect, useState } from "react";
import { Banner, Button } from "@manut/ui-kit";
import { t } from "../i18n";
import { helpedShop } from "../lib/shops";
import type { TeamState } from "../runtime/mission";
import { getStore, useStore } from "../state/store";
import { Icon } from "../ui/icons";
import { sayToast } from "../ui/toasts";
import { load } from "../pages/load";
import { pauseStep, pauseWords, sinceText } from "../pages/pause";
import { sharedPause, useSharedPause } from "../pages/pauseShared";

/** The banner for a team state, drawn where it is put; nothing for a team that is not paused. The Resume button waits as it
 *  works (the kit's busy button keeps its width) and a refusal is said under the words, in the runtime's own. */
export function PauseBannerView({ state, nowMs, busy, error, onResume }: { state: TeamState | null; nowMs: number; busy: boolean; error: string | null; onResume: () => void }) {
  if (!state?.paused) return null;
  const since = sinceText(state.since ?? nowMs / 1000, nowMs);
  return (
    <div className="pause-bar" data-testid="pause-banner">
      <Banner
        tone="warn"
        icon={<Icon name="pause" />}
        say={t("pause.say")}
        action={
          <Button kind="secondary" busy={busy} busyLabel={t("pause.resuming")} onClick={onResume} testId="pause-banner-resume">
            {t("pause.resume")}
          </Button>
        }
      >
        {t(pauseWords(state).banner, { since })}
        {error && (
          <span className="pause-bar-err" role="alert" data-testid="pause-banner-error">
            {" "}
            {error}
          </span>
        )}
      </Banner>
    </div>
  );
}

export function PauseBanner() {
  const s = useStore();
  const state = useSharedPause();
  const helped = helpedShop(s.shops);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Who is paused, by name: the team is read again whenever that changes, from anywhere, and when the switcher shows another shop.
  const held = s.bots.map((b) => (b.paused ? b.name : "")).join();
  // The connection too: nothing is asked of one that is down, and when it opens again the team is read again, since a pause made
  // meanwhile, or a read that failed for want of the connection, would otherwise leave the banner missing over a paused team until a
  // member's own flag changed (CodeRabbit, 5 Dec 2026). A read that failed with the connection open is not tried again, as a runtime
  // with no team would then be asked for ever.
  const online = s.conn === "open";
  useEffect(() => {
    if (helped) {
      sharedPause.set(null);
      return;
    }
    if (!online) return;
    let live = true;
    const at = sharedPause.mark();
    void load(() => getStore().actions.teamState()).then((r) => {
      // A read that failed or is still on its way says nothing: the last state read stays, and no page is told the team is not paused.
      // One that an operation (a Resume here, or on My team) answered ahead of is older than the operation, so it says nothing too.
      if (live && r.kind === "ready" && sharedPause.since(at)) sharedPause.set(r.value);
    });
    return () => {
      live = false;
    };
    // `helped` is read by its id: a new object for the same shop reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, helped?.id, online]);
  const resume = async () => {
    setBusy(true);
    setError(null);
    const step = await pauseStep(() => s.teamResume(), true);
    if (step.state) sharedPause.settle(step.state);
    if (step.action.type === "failed") setError(step.action.message);
    // The banner goes as the team resumes, so something has to say why: a toast, which stays when the page is another one's.
    // My team's own Resume says it under its title instead (pages/TeamPage.tsx, `pause-back`).
    else sayToast(t("pause.back"));
    setBusy(false);
  };
  return <PauseBannerView state={helped ? null : state} nowMs={Date.now()} busy={busy} error={error} onResume={() => void resume()} />;
}
