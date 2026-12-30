// Models on this computer (items 397, U11; S1, S8, S9).
// Scans Ollama (127.0.0.1:11434) and LM Studio (127.0.0.1:1234) only when this page opens or the person presses
// "Find a model on this computer". Refuses Ollama < 0.17.1 (CVE-2026-7482), warns if the server answers on the
// computer's network address, labels remote_host/remote_model entries as Ollama Cloud (never "on this computer"),
// suggests models by RAM, and never installs, starts, downloads, or deletes models.
import { useState } from "react";
import { EmptyState, Tag, type TagTone } from "@manut/ui-kit";
import { t } from "../i18n";
import type {
  CompanyConsent,
  ConnectionView,
  LocalModelInfo,
  LocalScanResult,
  LocalServerReport,
  Provider,
} from "../runtime/ownKey";
import "./keysU11.css";

export type LocalKeyNote = { kind: "ok" | "error"; text: string } | null;

export interface LocalModelsSectionProps {
  scan: LocalScanResult | null;
  scanning: boolean;
  scanError: string | null;
  connections: Record<Provider, ConnectionView>;
  consents: readonly CompanyConsent[];
  notes?: Record<Provider, LocalKeyNote>;
  busy: Provider | null;
  onScan: () => void;
  onSaveLocal: (args: {
    provider: "ollama" | "lmstudio";
    model: string;
    contextTokens?: number;
    cloudBacked: boolean;
    consentWords?: string;
  }) => void;
  onTest: (provider: Provider) => void;
  onRemove: (provider: Provider) => void;
}

const SERVER_META: Record<"ollama" | "lmstudio", { name: string; address: string }> = {
  ollama: { name: "Ollama", address: "127.0.0.1:11434" },
  lmstudio: { name: "LM Studio", address: "127.0.0.1:1234" },
};

function memoryNote(scan: LocalScanResult): string {
  const tags = scan.recommendation.suggestedModels.map((m) => m.tag).join(", ");
  if (scan.memoryGb === null) return t("bai.local.ramUnknown");
  if (scan.recommendation.tier === "large") {
    return t("bai.local.ramLarge", { gb: String(scan.memoryGb), tags });
  }
  if (scan.recommendation.tier === "medium") {
    return t("bai.local.ramMedium", { gb: String(scan.memoryGb), tags });
  }
  return t("bai.local.ramSmall", { gb: String(scan.memoryGb) });
}

function serverStatusLine(server: LocalServerReport): string {
  const meta = SERVER_META[server.provider];
  if (server.status === "not_found") return t("bai.local.notFound", { address: meta.address });
  if (server.status === "timeout") return t("bai.local.timeout", { address: meta.address });
  if (server.status === "old_version") {
    const min = server.minVersion ?? "0.17.1";
    return server.version
      ? t("bai.local.oldOllama", { version: server.version, min })
      : t("bai.local.oldOllamaUnknown", { min });
  }
  return t("bai.local.error", { provider: meta.name, address: meta.address });
}

function serverStatusTone(status: LocalServerReport["status"]): TagTone {
  if (status === "ready") return "ok";
  if (status === "old_version" || status === "error") return "bad";
  if (status === "timeout") return "wait";
  return "idle";
}

export function LocalModelsSection({
  scan,
  scanning,
  scanError,
  connections,
  consents,
  notes,
  busy,
  onScan,
  onSaveLocal,
  onTest,
  onRemove,
}: LocalModelsSectionProps) {
  const [pendingCloud, setPendingCloud] = useState<{
    provider: "ollama" | "lmstudio";
    model: LocalModelInfo;
  } | null>(null);

  const hasCloudConsent = (provider: Provider) =>
    consents.some((c) => c.provider === provider && c.noteId === "ollama_cloud");
  const savedLocal = (["ollama", "lmstudio"] as const)
    .map((id) => connections[id])
    .filter((c): c is ConnectionView => !!c && c.kept);

  const pickModel = (provider: "ollama" | "lmstudio", model: LocalModelInfo) => {
    if (model.cloud && !hasCloudConsent(provider)) {
      setPendingCloud({ provider, model });
      return;
    }
    setPendingCloud(null);
    onSaveLocal({
      provider,
      model: model.id,
      contextTokens: model.contextTokens,
      cloudBacked: model.cloud,
    });
  };

  return (
    <div data-testid="bai-local-section">
      <div className="st-gh">{t("bai.local.title")}</div>
      <div className="st-grp">
        <div className="st-row u11-actions">
          <div className="st-k">
            <b>{t("bai.local.title")}</b>
            <span>{t("bai.local.intro")}</span>
          </div>
          <button
            type="button"
            className="st-btn"
            disabled={scanning || busy !== null}
            onClick={onScan}
            data-testid="bai-local-scan"
          >
            {scanning ? t("bai.local.finding") : t("bai.local.find")}
          </button>
        </div>

        {scan && (
          <div className="st-note" data-testid="bai-local-ram" data-tier={scan.recommendation.tier}>
            {memoryNote(scan)}
          </div>
        )}

        <div className="st-note" data-testid="bai-local-brake-note">
          {t("bai.local.noMoneyCap")}
        </div>

        {scanError && (
          <div className="u11-panel u11-panel-bad" role="alert" data-testid="bai-local-error">
            {scanError}
          </div>
        )}

        {savedLocal.map((conn) => (
          <div key={`saved-${conn.provider}`} data-testid={`bai-local-saved-${conn.provider}`}>
            <div className="st-row u11-actions">
              <div className="st-k">
                <b>{conn.label}</b>
                <span>{t("bai.local.active", { model: conn.model ?? conn.label })}</span>
              </div>
              <div className="u11-tags">
                <Tag
                  tone={conn.cloudBacked ? "wait" : "ok"}
                  testId={conn.cloudBacked ? "bai-local-saved-cloud" : "bai-local-saved-on-device"}
                >
                  {conn.cloudBacked ? t("bai.local.badgeCloud") : t("bai.local.badgeLocal")}
                </Tag>
                <button
                  type="button"
                  className="st-btn"
                  disabled={busy !== null}
                  onClick={() => onTest(conn.provider)}
                  data-testid={`bai-test-${conn.provider}`}
                >
                  {t("bai.local.testModel")}
                </button>
                <button
                  type="button"
                  className="st-btn"
                  disabled={busy !== null}
                  onClick={() => onRemove(conn.provider)}
                  data-testid={`bai-remove-${conn.provider}`}
                >
                  {t("bai.local.removeModel")}
                </button>
              </div>
            </div>
          </div>
        ))}

        {(["ollama", "lmstudio"] as const).map((provider) => {
          const note = notes?.[provider] ?? null;
          if (busy !== provider && !note) return null;
          return (
            <div
              key={`note-${provider}`}
              className={note?.kind === "error" ? "u11-panel u11-panel-bad" : "st-note"}
              role={note?.kind === "error" ? "alert" : "status"}
              data-testid={`bai-note-${provider}`}
              data-kind={busy === provider ? "busy" : note?.kind}
            >
              {busy === provider ? t("bai.testing") : note?.text}
            </div>
          );
        })}

        {scan?.servers.map((server) => {
          const meta = SERVER_META[server.provider];
          return (
            <div
              key={server.provider}
              data-testid={`bai-local-server-${server.provider}`}
              data-status={server.status}
            >
              <div className="st-row">
                <div className="st-k">
                  <b>{meta.name}</b>
                  <span>{meta.address}{server.version ? ` (v${server.version})` : ""}</span>
                </div>
                <Tag
                  tone={serverStatusTone(server.status)}
                  testId={`bai-local-status-${server.provider}`}
                >
                  {server.status === "ready" ? t("bai.h.on") : serverStatusLine(server)}
                </Tag>
              </div>

              {server.exposedOnNetwork && (
                <div
                  className="u11-panel u11-panel-warn"
                  role="alert"
                  data-testid={`bai-local-exposed-${server.provider}`}
                >
                  {t("bai.local.exposed", {
                    provider: meta.name,
                    address: server.exposedAddress ?? meta.address,
                  })}
                </div>
              )}

              {server.status === "old_version" && (
                <div className="u11-panel u11-panel-bad" role="alert" data-testid="bai-local-old-ollama">
                  {serverStatusLine(server)}
                </div>
              )}

              {server.status === "ready" && server.models.length === 0 && (
                <EmptyState
                  level={4}
                  title={meta.name}
                  line={t("bai.local.noModels", { provider: meta.name })}
                  testId={`bai-local-empty-${server.provider}`}
                />
              )}

              {server.status === "ready" &&
                server.models.map((model, idx) => {
                  const isActive =
                    connections[server.provider]?.kept &&
                    connections[server.provider]?.model === model.id;
                  const ctxLabel = model.contextTokens
                    ? t("bai.local.context", { k: String(Math.round(model.contextTokens / 1000)) })
                    : "";
                  return (
                    <div
                      key={`${server.provider}-${model.id}`}
                      className="st-row u11-actions"
                      data-testid={`bai-local-model-${server.provider}-${idx}`}
                      data-cloud={String(model.cloud)}
                    >
                      <div className="st-k">
                        <b>{model.id}</b>
                        {ctxLabel && <span>{ctxLabel}</span>}
                      </div>
                      <div className="u11-tags">
                        <Tag
                          tone={model.cloud ? "wait" : "ok"}
                          testId={model.cloud ? "bai-local-badge-cloud" : "bai-local-badge-local"}
                        >
                          {model.cloud ? t("bai.local.badgeCloud") : t("bai.local.badgeLocal")}
                        </Tag>
                        <button
                          type="button"
                          className="st-btn"
                          disabled={busy !== null || isActive}
                          onClick={() => pickModel(server.provider, model)}
                          data-testid={`bai-local-use-${server.provider}-${idx}`}
                        >
                          {isActive ? t("bai.local.activeTag") : t("bai.local.useModel")}
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          );
        })}

        {pendingCloud && (
          <div className="u11-panel u11-panel-warn u11-stack" role="region" data-testid="bai-local-cloud-consent">
            <div>{t("bai.local.cloudConsent")}</div>
            <div className="u11-actions">
              <button
                type="button"
                className="st-btn"
                disabled={busy !== null}
                onClick={() => {
                  const target = pendingCloud;
                  setPendingCloud(null);
                  onSaveLocal({
                    provider: target.provider,
                    model: target.model.id,
                    contextTokens: target.model.contextTokens,
                    cloudBacked: true,
                    consentWords: t("bai.local.cloudConsent"),
                  });
                }}
                data-testid="bai-local-cloud-agree"
              >
                {t("bai.local.agreeUseCloud")}
              </button>
              <button
                type="button"
                className="st-btn"
                onClick={() => setPendingCloud(null)}
                data-testid="bai-local-cloud-cancel"
              >
                {t("bai.guard.cancel")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
