import { useState } from "react";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import { getSessions, useSessions } from "./sessions";

/** The row and header share the same eligibility rule and copy action. A refusal stays where the person pressed. */
export function ForkLaneAction({ id, menu = false, done, onError }: { id: string; menu?: boolean; done?: () => void; onError?: (why: string) => void }) {
  useSessions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!getSessions().canForkLane(id)) return null;
  return (
    <>
      <button
        type="button"
        role={menu ? "menuitem" : undefined}
        className={menu ? "row-mi" : "ss-toggle"}
        aria-label={t("lane.fork.action")}
        title={t("lane.fork.action")}
        disabled={busy}
        data-testid={menu ? "lane-fork" : "session-fork"}
        onClick={() => {
          setBusy(true);
          setError("");
          // The menu closes at once: the copy's setup card (item 145) waits for the person's answer and must not sit under it.
          // A refusal is said where the row keeps its own words (`onError`), which outlives the menu.
          done?.();
          void getSessions().forkLane(id).catch((e: unknown) => {
            const why = t("lane.fork.failed", { why: e instanceof Error ? e.message : String(e) });
            if (onError) onError(why);
            else setError(why);
          }).finally(() => setBusy(false));
        }}
      >
        {/* a fork, never `copy`: that is the chat's Copy button's drawing, and this makes a lane of its own, not a copy of words (item 358) */}
        <Icon name="git-fork" />
        {menu && t("lane.fork.action")}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
