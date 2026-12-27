// Three-level model picker and 5-check smoke test ("try-out") card (item 398).
// Shows Save money / Recommended / Strongest for cloud providers, and the plain-word smoke test result
// (`ready`, `draft_only`, or `not_ready`) with a "Run check again" button. Never calls the check a quality score.
import { modelForLevel, type ModelLevel, type ModelSpec, type ProviderSpec } from "@manut/model-catalog";
import { t, type Key } from "../i18n";
import type { ConnectionTryout } from "../runtime/ownKey";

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

function modelDisplayLabel(model: ModelSpec): string {
  const r = model.reasoning;
  if (!r) return model.id;
  if (r.kind === "deepseek_thinking") {
    if (r.enabled === false) return `${model.id} (thinking off)`;
    return r.value ? `${model.id} (thinking ${r.value})` : `${model.id} (thinking on)`;
  }
  return r.value ? `${model.id} (${r.value})` : model.id;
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

  return (
    <div data-testid={`bai-tryout-card-${spec.id}`}>
      {!spec.local && spec.models.length > 0 && onSetLevel && (
        <div
          className="st-row"
          style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}
          role="radiogroup"
          aria-label={t("bai.lvl.title")}
          data-testid={`bai-level-${spec.id}`}
        >
          <div className="st-k">
            <b>{t("bai.lvl.title")}</b>
            {chosenModel && (
              <span data-testid={`bai-level-model-${spec.id}`}>
                {t("bai.lvl.activeModel", { model: modelDisplayLabel(chosenModel) })}
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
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
          className="st-note"
          data-testid={`bai-tryout-${spec.id}`}
          data-status={running ? "running" : (tryout?.status ?? "none")}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <div>
              <b>{t("bai.try.title")}: </b>
              <span role="status" data-testid={`bai-tryout-status-${spec.id}`}>
                {statusWords(tryout, running)}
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
          <div style={{ marginTop: 4 }}>{t("bai.try.note")}</div>
          {tryout?.model && chosenModel && tryout.model !== chosenModel.id && (
            <div style={{ marginTop: 4 }} data-testid={`bai-tryout-model-${spec.id}`}>
              {t("bai.try.checkedModel", { model: tryout.model })}
            </div>
          )}
          {tryout?.checks && tryout.checks.length > 0 && (
            <ul
              style={{ margin: "6px 0 0", paddingLeft: 18 }}
              aria-label={t("bai.try.title")}
              data-testid={`bai-tryout-checks-${spec.id}`}
            >
              {tryout.checks.map((c) => (
                <li key={c.id} data-check={c.id} data-passed={String(c.passed)}>
                  <span aria-hidden="true">{c.passed ? "✓ " : "× "}</span>
                  {CHECK_LABELS[c.id] ? t(CHECK_LABELS[c.id]) : c.id}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
