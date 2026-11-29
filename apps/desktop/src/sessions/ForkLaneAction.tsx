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
          void getSessions().forkLane(id).then(() => done?.()).catch((e: unknown) => {
            const why = t("lane.fork.failed", { why: e instanceof Error ? e.message : String(e) });
            if (onError) { onError(why); done?.(); }
            else setError(why);
          }).finally(() => setBusy(false));
        }}
      >
        <Icon name="copy" />
        {menu && t("lane.fork.action")}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
