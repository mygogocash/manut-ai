// One-button setup banner shown in Practice Buddy chat when no AI is set up yet (item 396).
// Opens Settings › Manut's AI directly to the one key box; Manut never asks for a key in chat.
import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { BUDDY } from "../../lib/lead";
import { runtimeKind } from "../../runtime";
import { aiChoice, onAiChoice, type OwnKeyHost } from "../../runtime/ownKey";
import { answering } from "../../runtime/mock/buddy";
import { getHost, type BuddyHost } from "../../sessions/host";
import { getStore } from "../../state/store";
import { requestKeyBoxFocus } from "./keyBoxFocus";

export interface NoAiSetupButtonProps {
  botName: string;
  host?: Pick<OwnKeyHost, "ownKeyStatus"> & Pick<BuddyHost, "agents">;
  onOpenKeyBox?: () => void;
}

export function NoAiSetupButton({ botName, host = getHost(), onOpenKeyBox }: NoAiSetupButtonProps) {
  const [missing, setMissing] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => onAiChoice(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    if (botName !== BUDDY || runtimeKind() !== "mock") {
      setMissing(false);
      return;
    }
    const choice = aiChoice();
    if (choice.runtime === "sample" || choice.runtime === "hosted") {
      setMissing(false);
      return;
    }
    let live = true;
    void Promise.all([
      host.ownKeyStatus().catch(() => null),
      host.agents().catch(() => []),
    ]).then(([keys, agents]) => {
      if (!live) return;
      const hasAnyKey = !!keys && typeof keys === "object" && Object.values(keys).some((v) => v === true);
      const hasAgent = answering(agents) !== null;
      if (choice.runtime === "own") {
        setMissing(!keys || !keys[choice.provider]);
      } else if (choice.runtime === "agent") {
        setMissing(!hasAgent);
      } else {
        setMissing(!hasAnyKey && !hasAgent);
      }
    });
    return () => {
      live = false;
    };
  }, [botName, host, tick]);

  if (!missing) return null;

  const openBox = () => {
    requestKeyBoxFocus();
    if (onOpenKeyBox) onOpenKeyBox();
    else getStore().actions.openSettings("ai");
  };

  return (
    <div
      className="st-note"
      role="region"
      aria-label={t("bai.noAi.label")}
      data-testid="chat-no-ai-setup"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        margin: "6px 12px",
        padding: "8px 12px",
        border: "1px solid var(--border, #ccc)",
        borderRadius: 8,
      }}
    >
      <span>{t("bai.noAi.hint")}</span>
      <button
        type="button"
        className="st-btn"
        onClick={openBox}
        data-testid="chat-no-ai-open-keybox"
      >
        {t("bai.noAi.button")}
      </button>
    </div>
  );
}
