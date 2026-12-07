// The banner over every page while everyone is paused (item 327; the redesign's team flow, "Pause everyone": "A banner on every
// page", "Resume is the first focusable thing on every page while paused", in the page after the side menu; "the banner can't be dismissed"). It says what the
// pause holds, in the words the team's own state chooses (pause.ts `pauseWords`: this runtime's pause stops every member, or
// only routines), since when, and has the one button that undoes it. A screen reader hears "Everyone is paused." once as it
// arrives, politely: the person can still chat and read.
//
// The state is read here when the app starts, whenever a member is paused or resumed, from any page, and whenever the connection
// opens again, and My team puts what it reads in the same place (pages/pauseShared.ts), so the banner follows the team without a
// page of its own having to know of it. The state is the shop's that is shown: a person with two shops sees the pause of the one in
// view, a switch reads the other's, and nothing read for one is drawn over the other (pages/pauseShared.ts).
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

/** The banner of the shop shown. A team is a shop's, and the runtime's team ops name no shop (they act on the one it shows), so another
 *  shop is another banner: what a Resume was doing when the switcher moved, and what it said, are not carried to it (CodeRabbit, 5 Dec
 *  2026). */
export function PauseBanner() {
  const shop = useStore().shops.current;
  return <ShopPauseBanner key={shop ?? ""} shop={shop} />;
}

function ShopPauseBanner({ shop }: { shop: string | null }) {
  const s = useStore();
  // Only this shop's team is drawn, and only this shop's is read and settled here: a state read for another shop, or one that has not been
  // read for this one yet, draws nothing, so a Resume is never offered for a pause that is not the one shown.
  const state = useSharedPause(shop);
  const helped = helpedShop(s.shops);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Who is paused, by name: the team is read again whenever that changes, from anywhere, and when the switcher shows another shop. Two
  // shops can hold the same names (a pause that holds routines alone flags no member), so the shop is a dependency of its own below.
  const held = s.bots.map((b) => (b.paused ? b.name : "")).join();
  // The connection too: nothing is asked of one that is down, and when it opens again the team is read again, since a pause made
  // meanwhile, or a read that failed for want of the connection, would otherwise leave the banner missing over a paused team until a
  // member's own flag changed (CodeRabbit, 5 Dec 2026). A read that failed with the connection open is not tried again, as a runtime
  // with no team would then be asked for ever.
  const online = s.conn === "open";
  // And a switch of shops whose end the app has not seen: the runtime may show the other shop meanwhile, so the team is read once the shop is
  // known again (state/createStore.ts `whileShown`, CodeRabbit, 5 Dec 2026).
  const unsure = s.shops.switching !== null;
  useEffect(() => {
    if (helped) {
      sharedPause.set(null, shop);
      return;
    }
    if (!online || unsure) return;
    let live = true;
    const at = sharedPause.mark(shop);
    void load(() => getStore().actions.teamState()).then((r) => {
      // A read that failed or is still on its way says nothing: the last state read stays, and no page is told the team is not paused.
      // One that an operation (a Resume here, or on My team) answered ahead of is older than the operation, so it says nothing too.
      if (live && r.kind === "ready" && sharedPause.since(at)) sharedPause.set(r.value, shop);
    });
    return () => {
      // a switch to another shop lets the read of this one go (it is another banner then), so it cannot publish after the switch
      live = false;
    };
    // `helped` is read by its id: a new object for the same shop reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, helped?.id, online, shop, unsure]);
  const resume = async () => {
    setBusy(true);
    setError(null);
    const order = sharedPause.issue(shop);
    const step = await pauseStep(() => s.teamResume(), true);
    // Kept for the shop the button was pressed in, which is the one drawn. A switch pressed while the Resume was out waits for it, so the
    // runtime answered for this shop; and an answer that came after the shop moved all the same (the switch gave up waiting) is refused by the
    // store, so no other shop's team is kept under this one (state/createStore.ts `whileShown`, CodeRabbit, 5 Dec 2026).
    if (step.state) sharedPause.settle(step.state, shop, order);
    if (step.action.type === "failed") setError(step.action.message);
    // The banner goes as the team resumes, so something has to say why: a toast, which stays when the page is another one's.
    // My team's own Resume says it under its title instead (pages/TeamPage.tsx, `pause-back`).
    else sayToast(t("pause.back"));
    setBusy(false);
  };
  return <PauseBannerView state={helped ? null : state} nowMs={Date.now()} busy={busy} error={error} onResume={() => void resume()} />;
}
