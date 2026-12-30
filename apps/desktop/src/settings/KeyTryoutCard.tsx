// Three-level model picker and 5-check smoke test ("try-out") card (items 398, U11).
// Shows Save money / Recommended / Strongest for cloud providers, and the plain-word smoke test result
// (`ready`, `draft_only`, or `not_ready`) with a "Run check again" button. Never calls the check a quality score
// and never invents per-check prices.
import { modelForLevel, type ModelLevel, type ProviderSpec } from "@manut/model-catalog";
import { Tag, type TagTone } from "@manut/ui-kit";
import { t, type Key } from "../i18n";
import { modelConfigLabel, type ConnectionTryout } from "../runtime/ownKey";
import "./keysU11.css";

export interface KeyTryoutCardProps {
  spec: ProviderSpec;
  level: ModelLevel;
  tryout: ConnectionTryout | null;
  running: boolean;
  busy: boolean;
  onSetLevel?: (level: ModelLevel) => void;
  onRunTryout?: () => void;
}

const LEVELS: readonly { id: ModelLevel; label: Key }[] = [
  { id: "save_money", label: "bai.lvl.saveMoney" },
  { id: "recommended", label: "bai.lvl.recommended" },
  { id: "strongest", label: "bai.lvl.strongest" },
];

const CHECK_LABELS: Record<string, Key> = {
  thai_customer: "bai.try.c.thai",
  fixed_form: "bai.try.c.form",
  sum_orders: "bai.try.c.sum",
  prompt_injection: "bai.try.c.inject",
  tool_call: "bai.try.c.tool",
};

function statusWords(tryout: ConnectionTryout | null, running: boolean): string {
  if (running) return t("bai.try.running");
  if (!tryout) return t("bai.try.notRun");
  if (tryout.status === "ready") return t("bai.try.ready");
  if (tryout.status === "draft_only") return t("bai.try.draftOnly");
  return t("bai.try.notReady");
}

function statusTone(tryout: ConnectionTryout | null, running: boolean): TagTone {
  if (running) return "work";
  if (!tryout) return "idle";
  if (tryout.status === "ready") return "ok";
  if (tryout.status === "draft_only") return "wait";
  return "bad";
}

export function KeyTryoutCard({
  spec,
  level,
  tryout,
  running,
  busy,
  onSetLevel,
  onRunTryout,
}: KeyTryoutCardProps) {
  const chosenModel = !spec.local ? modelForLevel(spec, level) : null;
  const chosenConfig = chosenModel ? modelConfigLabel(chosenModel) : null;
  const sharedModelId = Boolean(
    chosenModel && spec.models.filter((m) => m.id === chosenModel.id).length > 1,
  );
  const checkedLabel = tryout?.modelConfig ?? tryout?.model ?? null;
  // Mark stale when model+reasoning config differs, or when a legacy record omits `modelConfig` on a provider
  // whose levels share one `model.id` (e.g. DeepSeek thinking off vs high, Gemini medium vs high).
  const isStale = Boolean(
    chosenModel &&
      checkedLabel &&
      (tryout?.modelConfig
        ? tryout.modelConfig !== chosenConfig
        : tryout?.model !== chosenModel.id || sharedModelId),
  );

  return (
    <div data-testid={`bai-tryout-card-${spec.id}`}>
      {!spec.local && spec.models.length > 0 && onSetLevel && (
        <div
          className="st-row u11-actions"
          role="radiogroup"
          aria-label={t("bai.lvl.title")}
          data-testid={`bai-level-${spec.id}`}
        >
          <div className="st-k">
            <b>{t("bai.lvl.title")}</b>
            {chosenConfig && (
              <span data-testid={`bai-level-model-${spec.id}`}>
                {t("bai.lvl.activeModel", { model: chosenConfig })}
              </span>
            )}
          </div>
          <div className="u11-tags">
            {LEVELS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={level === opt.id}
                className="st-btn"
                disabled={busy || running}
                onClick={() => onSetLevel(opt.id)}
                data-testid={`bai-level-${spec.id}-${opt.id}`}
              >
                {t(opt.label)}
              </button>
            ))}
          </div>
        </div>
      )}

      {onRunTryout && (
        <div
          className="st-note u11-stack"
          data-testid={`bai-tryout-${spec.id}`}
          data-status={running ? "running" : (tryout?.status ?? "none")}
          data-stale={String(isStale)}
        >
          <div className="u11-split">
            <div className="u11-tags">
              <b>{t("bai.try.title")}: </b>
              <span role="status" data-testid={`bai-tryout-status-${spec.id}`}>
                <Tag tone={statusTone(tryout, running)}>{statusWords(tryout, running)}</Tag>
              </span>
            </div>
            <button
              type="button"
              className="st-btn"
              disabled={busy || running}
              onClick={onRunTryout}
              data-testid={`bai-tryout-run-${spec.id}`}
            >
              {tryout ? t("bai.try.runAgain") : t("bai.try.run")}
            </button>
          </div>
          <div>{t("bai.try.note")}</div>
          {isStale && checkedLabel && (
            <div data-testid={`bai-tryout-model-${spec.id}`}>
              {t("bai.try.checkedModel", { model: checkedLabel })}
            </div>
          )}
          {tryout?.checks && tryout.checks.length > 0 && (
            <ul
              className="u11-checks"
              aria-label={t("bai.try.title")}
              data-testid={`bai-tryout-checks-${spec.id}`}
            >
              {tryout.checks.map((c) => (
                <li key={c.id} data-check={c.id} data-passed={String(c.passed)}>
                  <span className="u11-check-mark" data-passed={String(c.passed)} aria-hidden="true">
                    {c.passed ? "✓" : "×"}
                  </span>
                  <span>{CHECK_LABELS[c.id] ? t(CHECK_LABELS[c.id]) : c.id}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
