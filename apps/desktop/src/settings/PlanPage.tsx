// Settings › Plan and usage (U9): shows the person's current workspace mode and AI-key billing
// model with zero invented prices, zero fabricated usage counters, and a clear note that paid
// plans are not on sale yet and nothing bills automatically.
import { t } from "../i18n";
import { runtimeKind } from "../runtime";
import { useStore } from "../state/store";
import { Icon } from "../ui/icons";
import { Row } from "./DevRow";

export interface PlanPageViewProps {
  workspaceName: string;
  mode: "practice" | "connected";
  memberCount: number;
  onOpenAi: () => void;
}

export function PlanPageView({ workspaceName, mode, memberCount, onOpenAi }: PlanPageViewProps) {
  const modeLabel = mode === "practice" ? t("dev.practice") : t("dev.connected");
  const modeSummary = mode === "practice" ? t("set.plan.modePracticeHint") : t("set.plan.modeConnectedHint");

  return (
    <div className="st-page" data-testid="plan-page">
      <div className="st-u9-plan-card" data-testid="plan-summary">
        <div className="st-u9-plan-top">
          <div>
            <h3 className="st-u9-plan-name">{t("set.plan.currentTitle")}</h3>
            <p className="st-u9-plan-sub">{modeSummary}</p>
          </div>
          <span className="st-u9-pill" data-testid="plan-mode-pill">
            {modeLabel}
          </span>
        </div>
        <div className="st-u9-meta">
          <span>
            {t("set.plan.workspaceLabel")} <strong>{workspaceName}</strong>
          </span>
          <span>
            {t("set.plan.membersLabel")}{" "}
            <strong>{memberCount === 1 ? t("set.plan.members1") : t("set.plan.membersN", { n: memberCount })}</strong>
          </span>
        </div>
      </div>

      <div className="st-u9-ban" data-testid="plan-no-charge-banner">
        <span className="st-u9-ban-i" aria-hidden="true">
          <Icon name="info" />
        </span>
        <div className="st-u9-ban-copy">
          <b>{t("set.plan.notOnSaleTitle")}</b>
          <span>{t("set.plan.notOnSaleBody")}</span>
        </div>
      </div>

      <div className="st-gh">{t("set.plan.aiSection")}</div>
      <div className="st-grp">
        <Row title={t("set.plan.ownKeyTitle")} hint={t("set.plan.ownKeyHint")} testId="plan-own-key-row">
          <button type="button" className="st-btn" onClick={onOpenAi} data-testid="plan-open-ai">
            {t("set.plan.openAi")}
          </button>
        </Row>
      </div>

      <div className="st-gh">{t("set.plan.billingSection")}</div>
      <div className="st-grp">
        <Row title={t("set.plan.statusTitle")} hint={t("set.plan.statusHint")} testId="plan-status-row">
          <span className="st-val">{t("set.plan.statusValue")}</span>
        </Row>
        <Row title={t("set.plan.receiptsTitle")} hint={t("set.plan.receiptsHint")} testId="plan-receipts-row">
          <span className="st-val">{t("set.plan.receiptsValue")}</span>
        </Row>
      </div>
    </div>
  );
}

export function PlanPage() {
  const s = useStore();
  const currentShop = s.shops.list.find((r) => r.id === s.shops.current);
  const workspaceName = currentShop?.name?.trim() || s.ui.shop?.shop?.trim() || t("set.data.defaultWorkspace");
  const mode = runtimeKind() === "mock" ? "practice" : "connected";
  return (
    <PlanPageView
      workspaceName={workspaceName}
      mode={mode}
      memberCount={s.bots.length}
      onOpenAi={() => s.openSettings("ai")}
    />
  );
}
