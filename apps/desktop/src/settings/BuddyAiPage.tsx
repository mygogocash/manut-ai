// Settings › Manut's AI (items 304, 394; docs/buddy-ai.md): where Manut's answers come from, and the person's own AI key.
//
// The road: Automatic, your own key, or a coding agent on this computer; Manut AI's free allowance is shown as coming
// soon until the backend says it is on (`hostedOn`). In Connected the page asks the backend (`GET /v1/buddy/hosted`,
// item 304b) and, when it is on, says how much of this month's allowance is used, and this month's spend by feature
// (item 304f) and by team member (item 412), from the same read; a read that fails says it could not tell. The keys:
// one row per catalogue provider with a password field to paste a key, Save, Test and Remove. A pasted key goes to the
// shell once (`ownKeySave`), which keeps it in the keychain, and the field is emptied: the page never holds it after
// that and is never handed it back, only whether one is kept. All provider metadata (ids, names, prefix hints and
// key-creation URLs) comes from `@manut/model-catalog`, so adding a provider to the catalogue draws it here with no
// new branches.
//
// `BuddyAiView` draws a given state so a test can draw it; `BuddyAiPage` reads and changes it through the host.
import { useCallback, useEffect, useRef, useState } from "react";
import { CATALOG, findProvider, type Catalog, type ModelLevel } from "@manut/model-catalog";
import { Tag } from "@manut/ui-kit";
import { useStore } from "../state/store";
import { t, type Key } from "../i18n";
import { openExternal } from "../lib/openExternal";
import { Modes } from "../ui/Modes";
import { getHost } from "../sessions/host";
import {
  aiChoice,
  classifyKeyStatusError,
  compareMeterMembers,
  isExplicitFreeTier,
  validKeyStatus,
  type CompanyConsent,
  type ConnectionLimit,
  type ConnectionUsageView,
  type ConnectionView,
  type KeyStatusError,
  type KeyTier,
  failureSaid,
  keyPageOf,
  keysChanged,
  limitPageOf,
  onAiChoice,
  providerName,
  setAiChoice,
  METER_BEFORE_MEMBERS,
  METER_FEATURES,
  METER_NO_MEMBER,
  type AiChoice,
  type FeatureSpend,
  type KeyFailure,
  type KeyTest,
  type LocalScanResult,
  type MemberSpend,
  type MeterFeature,
  type MeterMember,
  type MeterRosterMember,
  type OwnKeyHost,
  type Provider,
  type Runtime,
} from "../runtime/ownKey";
import { useCharacterList } from "../runtime/characters";
import { KeyTryoutCard } from "./KeyTryoutCard";
import { LocalModelsSection } from "./LocalModelsSection";
import { OneKeyBox, type BoxStatus } from "./OneKeyBox";
import { OwnKeyLimits, usageBarPercent } from "./OwnKeyLimits";
import { Row } from "./DevRow";
import "./keysU11.css";
import { satangText } from "../pages/job";
import { runtimeKind, startedRuntime } from "../runtime";
import type { RuntimeSetting } from "../runtime/setting";
import { ownerLinkFor } from "../runtime/http";
import { hostedLink, type HostedRead } from "../runtime/http/hostedLink";

/** What a provider's row says under its buttons after the last thing done there. */
export type KeyNote = { kind: "ok" | "error"; text: string } | null;

export interface BuddyAiViewProps {
  /** Catalogue of providers to draw; defaults to the built-in catalogue. */
  catalog?: Catalog;
  choice: AiChoice;
  hostedOn: boolean;
  /** this month's allowance and spend, in whole satang, where the backend said it is on (Connected), and the spend by
   *  feature and by team member from the same read, or "unknown" when a part could not be read */
  hostedUse?: {
    allowanceSatang: number;
    spentSatang: number;
    byFeature: FeatureSpend[] | "unknown";
    byMember: MemberSpend[] | "unknown";
  } | null;
  /** kept display names for current team members and workspace characters, keyed by member id */
  memberNames?: Readonly<Record<string, string>>;
  /** true when the team character list could not be read, so unresolved character ids say so rather than "Former team member" */
  memberNamesUnread?: boolean;
  /** the backend's word on the allowance could not be read: the row says so, rather than that it is closed */
  hostedUnknown?: boolean;
  /** which providers have a key kept; null while it is read, "unavailable" where this computer keeps none */
  kept: Record<Provider, boolean> | null | KeyStatusError;
  /** Saved connection metadata keyed by provider (freeTier, untested, etc.). */
  connections?: Record<Provider, ConnectionView>;
  /** Recorded per-company data consents (S9). */
  consents?: readonly CompanyConsent[];
  /** Draft inside the single K4 paste box. */
  boxDraft?: string;
  /** Status of the single K4 paste box (idle, testing, saved, offline, refused, error). */
  boxStatus?: BoxStatus;
  drafts?: Record<Provider, string>;
  notes: Record<Provider, KeyNote>;
  busy: Provider | null;
  /** Whether Practice sample is offered as an explicit zero-provider road (Practice mode only). */
  sampleOn?: boolean;
  /** Whether Connected mode is active: shows a note that Connected chats currently use Manut AI's workspace service (PROV-03). */
  connectedNote?: boolean;
  /** Per-connection own-key usage & spending limits, keyed by provider id. Separate from `hostedUse`. */
  usage?: Record<Provider, ConnectionUsageView>;
  /** True when the shell could not read the usage ledger: never show zero for a failed read. */
  usageError?: boolean;
  /** On-demand local model scan result (Ollama / LM Studio, item 397). */
  localScan?: LocalScanResult | null;
  localScanning?: boolean;
  localError?: string | null;
  /** Provider(s) whose 5-check smoke test is currently running (item 398). */
  tryoutRunning?: Provider | ReadonlySet<Provider> | null;
  onRuntime: (runtime: Runtime) => void;
  onProvider: (provider: Provider) => void;
  onBoxDraft?: (value: string) => void;
  onBoxSubmit?: (args: { provider: Provider; freeTier: boolean; keyTier?: KeyTier; consentWords?: string }) => void;
  onDraft?: (provider: Provider, value: string) => void;
  onSave?: (provider: Provider) => void;
  onTest: (provider: Provider) => void;
  onRemove: (provider: Provider) => void;
  onGetKey: (provider: Provider) => void;
  onSaveLimit?: (provider: Provider, limit: ConnectionLimit) => void;
  onOpenLimitPage?: (provider: Provider) => void;
  onSetLevel?: (provider: Provider, level: ModelLevel) => void;
  onRunTryout?: (provider: Provider) => void;
  onLocalScan?: () => void;
  onLocalSave?: (args: {
    provider: "ollama" | "lmstudio";
    model: string;
    contextTokens?: number;
    cloudBacked: boolean;
    consentWords?: string;
  }) => void;
}

/** Each feature's name on the page (item 304f). */
const FEATURE_NAME: Record<MeterFeature, Key> = {
  manut_chat: "bai.f.manutChat",
  team_work: "bai.f.teamWork",
  daily_summary: "bai.f.dailySummary",
  buddy_chat: "bai.f.buddyChat",
  buddy_stream: "bai.f.buddyStream",
  buddy_routine: "bai.f.buddyRoutine",
  before_features: "bai.f.before",
};

/** Built-in roster names kept even after a member has left the team (item 412). */
const ROSTER_MEMBER_NAME: Readonly<Record<MeterRosterMember, string>> = {
  manut: "Manut",
  nam: "Nam",
  pim: "Pim",
  ton: "Ton",
  kit: "Kit",
};

/** Display label for one member share: the kept name for active or roster members, an honest unread label when
 *  character names could not be read, or a neutral word for a removed custom character, never an empty row or raw id. */
export function memberSpendLabel(
  member: MeterMember,
  memberNames?: Readonly<Record<string, string>>,
  memberNamesUnread?: boolean,
): string {
  if (member === METER_BEFORE_MEMBERS) return t("bai.m.before");
  if (member === METER_NO_MEMBER) return t("bai.m.noMember");
  if (member === "manut") return ROSTER_MEMBER_NAME.manut;
  const raw = memberNames && Object.prototype.hasOwnProperty.call(memberNames, member) ? memberNames[member] : undefined;
  const kept = typeof raw === "string" ? raw.trim() : "";
  if (kept) return kept;
  if (Object.prototype.hasOwnProperty.call(ROSTER_MEMBER_NAME, member)) {
    return ROSTER_MEMBER_NAME[member as MeterRosterMember];
  }
  return memberNamesUnread ? t("bai.m.nameUnread") : t("bai.m.former");
}

export interface SpendBreakdownItem {
  readonly key: string;
  readonly label: string;
  readonly spentSatang: number;
  readonly dataAttr: Readonly<Record<string, string>>;
}

/** One month's spend breakdown under the allowance's row, shared by feature (item 304f) and by team member (item 412):
 *  one line per share, or that nothing was spent, or that this part could not be read. Never zero for a read that failed. */
export function SpendBreakdownList({
  testId,
  title,
  noneText,
  unreadText,
  items,
  formatLine,
}: {
  testId: string;
  title: string;
  noneText: string;
  unreadText: string;
  items: readonly SpendBreakdownItem[] | "unknown";
  formatLine: (label: string, spent: string) => string;
}) {
  const shown = items === "unknown" ? null : items;
  return (
    <div className="st-note" data-testid={testId} data-state={shown === null ? "unknown" : shown.length === 0 ? "none" : "read"}>
      <b>{title}</b>
      {shown === null ? (
        <div>{unreadText}</div>
      ) : shown.length === 0 ? (
        <div>{noneText}</div>
      ) : (
        <ul aria-label={title}>
          {shown.map((one) => (
            <li key={one.key} {...one.dataAttr}>
              {formatLine(one.label, satangText(one.spentSatang))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** This month's spend by feature, under the allowance's row: one line a feature in the API's order, or that nothing was
 *  spent, or that this part could not be read. Never a zero for a read that failed. */
export function FeatureSpendList({ byFeature }: { byFeature: FeatureSpend[] | "unknown" }) {
  const items: SpendBreakdownItem[] | "unknown" =
    byFeature === "unknown"
      ? "unknown"
      : [...byFeature]
          .sort((a, b) => METER_FEATURES.indexOf(a.feature) - METER_FEATURES.indexOf(b.feature))
          .map((one) => ({
            key: one.feature,
            label: t(FEATURE_NAME[one.feature]),
            spentSatang: one.spentSatang,
            dataAttr: { "data-feature": one.feature },
          }));
  return (
    <SpendBreakdownList
      testId="bai-by-feature"
      title={t("bai.f.title")}
      noneText={t("bai.f.none")}
      unreadText={t("bai.f.unread")}
      items={items}
      formatLine={(feature, spent) => t("bai.f.line", { feature, spent })}
    />
  );
}

/** This month's spend by team member, beside the spend by feature, using the same component (item 412). */
export function MemberSpendList({
  byMember,
  memberNames,
  memberNamesUnread,
}: {
  byMember: MemberSpend[] | "unknown";
  memberNames?: Readonly<Record<string, string>>;
  memberNamesUnread?: boolean;
}) {
  const items: SpendBreakdownItem[] | "unknown" =
    byMember === "unknown"
      ? "unknown"
      : [...byMember]
          .sort((a, b) => compareMeterMembers(a.member, b.member))
          .map((one) => ({
            key: one.member,
            label: memberSpendLabel(one.member, memberNames, memberNamesUnread),
            spentSatang: one.spentSatang,
            dataAttr: { "data-member": one.member },
          }));
  return (
    <SpendBreakdownList
      testId="bai-by-member"
      title={t("bai.m.title")}
      noneText={t("bai.m.none")}
      unreadText={t("bai.m.unread")}
      items={items}
      formatLine={(member, spent) => t("bai.m.line", { member, spent })}
    />
  );
}

/** Own-key spend counted per key on this computer (U11): shown strictly beside — and NEVER added to —
 *  Manut AI's service-paid allowance or per-member shares. Never displays zero when the ledger read failed. */
export function OwnKeySpendList({
  catalog = CATALOG,
  kept,
  usage,
  usageError = false,
}: {
  catalog?: Catalog;
  kept: Record<Provider, boolean> | null;
  usage?: Record<Provider, ConnectionUsageView>;
  usageError?: boolean;
}) {
  const rows = catalog.providers
    .filter((spec) => !spec.local && (!!kept?.[spec.id] || !!usage?.[spec.id]))
    .map((spec) => ({ spec, row: usage?.[spec.id] ?? null }))
    .filter((entry): entry is { spec: (typeof catalog.providers)[number]; row: ConnectionUsageView } => entry.row !== null);
  const state = usageError ? "unknown" : rows.length === 0 ? "none" : "read";
  return (
    <div className="st-grp u11-spend-card" data-testid="bai-spend-by-key" data-state={state}>
      <b>{t("bai.spend.byKeyTitle")}</b>
      {usageError ? (
        <div className="st-note">{t("bai.spend.byKeyUnread")}</div>
      ) : rows.length === 0 ? (
        <div className="st-note">{t("bai.spend.byKeyNone")}</div>
      ) : (
        <ul className="u11-spend-list" aria-label={t("bai.spend.byKeyTitle")}>
          {rows.map(({ spec, row }) => {
            const explicitFree = isExplicitFreeTier(row);
            const cap = !explicitFree ? row.effectiveDailyCapSatang : null;
            const tone = row.atLimit ? "bad" : row.nearLimit ? "wait" : "ok";
            const safeDayMessages =
              Number.isSafeInteger(row.dayMessages) && row.dayMessages >= 0 ? row.dayMessages : 0;
            const safeDaySpentSatang =
              Number.isSafeInteger(row.daySpentSatang) && row.daySpentSatang >= 0 ? row.daySpentSatang : 0;
            const safeMonthSpentSatang =
              Number.isSafeInteger(row.monthSpentSatang) && row.monthSpentSatang >= 0 ? row.monthSpentSatang : 0;
            return (
              <li key={spec.id} className="u11-spend-row" data-provider={spec.id}>
                <span>
                  {explicitFree
                    ? t("bai.spend.byKeyFreeLine", {
                        provider: spec.name,
                        count: String(safeDayMessages),
                      })
                    : t("bai.spend.byKeyLine", {
                        provider: spec.name,
                        month: satangText(safeMonthSpentSatang),
                        today: satangText(safeDaySpentSatang),
                      })}
                </span>
                {cap !== null && cap > 0 && (
                  <div className="u11-bar" data-tone={tone} aria-hidden="true">
                    <i style={{ width: `${usageBarPercent(safeDaySpentSatang, cap)}%` }} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="u11-spend-separate">{t("bai.lim.honest")}</div>
      <div className="u11-spend-separate" data-testid="bai-spend-separate-note">
        {t("bai.spend.separateNote")}
      </div>
    </div>
  );
}

function hostedLiveKey(hostedUse: NonNullable<BuddyAiViewProps["hostedUse"]>): Key {
  const fUnread = hostedUse.byFeature === "unknown";
  const mUnread = hostedUse.byMember === "unknown";
  if (fUnread && mUnread) return "bai.h.useBreakdownsUnread";
  if (fUnread) return "bai.h.useUnread";
  if (mUnread) return "bai.h.useMemberUnread";
  return "bai.h.use";
}

const HIDDEN = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;

export function BuddyAiView(p: BuddyAiViewProps) {
  const catalog = p.catalog ?? CATALOG;
  const providers = catalog.providers;
  const cloudProviders = providers.filter((spec) => !spec.local);
  const kept = typeof p.kept === "object" ? p.kept : null;
  const isTryoutRunning = (x: Provider) =>
    typeof p.tryoutRunning === "string" ? p.tryoutRunning === x : !!p.tryoutRunning?.has(x);
  const selectableProviders = providers.filter(
    (spec) => !spec.local || !!kept?.[spec.id] || !!p.connections?.[spec.id]?.kept || p.choice.provider === spec.id,
  );
  const roads: { value: Runtime; label: string }[] = [
    { value: "auto", label: t("bai.auto") },
    ...(p.hostedOn ? [{ value: "hosted" as const, label: t("bai.hosted") }] : []),
    { value: "own", label: t("bai.own") },
    { value: "agent", label: t("bai.agent") },
    ...(p.sampleOn || p.choice.runtime === "sample" ? [{ value: "sample" as const, label: t("bai.sample") }] : []),
  ];
  const hint: Record<Runtime, string> = {
    auto: t("bai.autoHint"),
    hosted: t("bai.hostedHint"),
    own: t("bai.ownHint"),
    agent: t("bai.agentHint"),
    sample: t("bai.sampleHint"),
  };
  const hasOwnKeySpendBlock =
    kept !== null &&
    (Boolean(p.usageError) ||
      cloudProviders.some((spec) => !!kept[spec.id] || !!p.usage?.[spec.id]));
  return (
    <div className="st-page" data-testid="buddy-ai-page">
      <div className="st-gh st-gh0 st-gh-title">{t("bai.page")}</div>
      <div className="st-note">{t("bai.intro")}</div>
      {p.connectedNote && (
        <div className="st-note" data-testid="bai-connected-note">
          {t("bai.connectedNote")}
        </div>
      )}
      <div className="st-grp">
        <Row title={t("bai.road")} hint={p.choice.runtime === "sample" && p.connectedNote ? "" : hint[p.choice.runtime]}>
          <Modes label={t("bai.road")} value={p.choice.runtime} onChange={(v) => p.onRuntime(v as Runtime)} options={roads} testId="bai-road" />
        </Row>
        {p.hostedOn && p.hostedUse ? (
          <>
            <Row title={t("bai.hosted")} hint={t("bai.h.use", { spent: satangText(p.hostedUse.spentSatang), allowance: satangText(p.hostedUse.allowanceSatang) })} testId="bai-hosted">
              <Tag tone="ok" testId="bai-hosted-on">
                {t("bai.h.on")}
              </Tag>
            </Row>
            <div className="st-spend-grid" data-testid="bai-spend-breakdowns">
              <FeatureSpendList byFeature={p.hostedUse.byFeature} />
              <MemberSpendList byMember={p.hostedUse.byMember} memberNames={p.memberNames} memberNamesUnread={p.memberNamesUnread} />
            </div>
          </>
        ) : !p.hostedOn ? (
          // A read that failed says it could not tell and shows no badge: "Coming soon" would say the allowance is closed.
          <Row title={t("bai.hosted")} hint={p.hostedUnknown ? t("bai.h.unread") : t("bai.hostedHint")} testId="bai-hosted">
            {p.hostedUnknown ? null : (
              <Tag tone="idle" testId="bai-hosted-soon">
                {t("bai.soon")}
              </Tag>
            )}
          </Row>
        ) : null}
        {/* One polite live region, mounted before the read ends, says each resolved status once (hidden for the eye: the row shows it). */}
        <div role="status" aria-live="polite" style={HIDDEN} data-testid="bai-hosted-live">
          {p.hostedUse ? t(hostedLiveKey(p.hostedUse), { spent: satangText(p.hostedUse.spentSatang), allowance: satangText(p.hostedUse.allowanceSatang) }) : p.hostedUnknown ? t("bai.h.unread") : ""}
        </div>
        <Row title={t("bai.provider")}>
          <Modes
            label={t("bai.provider")}
            value={p.choice.provider}
            onChange={(v) => p.onProvider(v)}
            options={selectableProviders.map((spec) => ({ value: spec.id, label: spec.name }))}
            testId="bai-provider"
          />
        </Row>
      </div>
      <div className="st-gh">{t("bai.keys")}</div>
      {typeof p.kept === "string" ? (
        <div className="st-note" role="alert" data-testid="bai-unavailable">
          {p.kept === "unavailable" ? t("bai.unavailable") : p.kept === "locked" ? t("bai.err.keychainLocked") : t("chat.route.state.unknown")}
        </div>
      ) : (
        <>
          <OneKeyBox
            catalog={catalog}
            draft={p.boxDraft ?? ""}
            consents={p.consents ?? []}
            status={p.boxStatus ?? { kind: "idle" }}
            disabled={p.busy !== null}
            autoTryoutNotice={Boolean(p.onRunTryout)}
            onDraft={(v) => p.onBoxDraft?.(v)}
            onSubmit={(args) => p.onBoxSubmit?.(args)}
          />
          <div className="st-grp" data-testid="bai-saved-keys">
            {cloudProviders.map((spec) => {
              const x = spec.id;
              const name = spec.name;
              const has = !!kept?.[x];
              const conn = p.connections?.[x];
              const note = p.notes[x] ?? null;
              const testWillAutoTryout = has && !spec.local && Boolean(p.onRunTryout) && (!conn?.tryout || !!conn?.untested);
              return (
                <div key={x} data-testid={`bai-key-${x}`} data-kept={String(has)}>
                  <div className="st-row">
                    <div className="st-k">
                      <b>{name}</b>
                      <span>{t("bai.keyHint", { prefix: spec.keyHintPrefix, provider: name })}</span>
                    </div>
                    <div className="u11-tags">
                      {has && isExplicitFreeTier(conn) && (
                        <Tag tone="idle" testId={`bai-free-${x}`}>
                          {t("bai.box.freeTag")}
                        </Tag>
                      )}
                      {has && conn?.keyTier === "not_sure" && (
                        <Tag tone="wait" testId={`bai-unsure-${x}`}>
                          {t("bai.box.unsureTag")}
                        </Tag>
                      )}
                      {has && conn?.untested && (
                        <Tag tone="wait" testId={`bai-untested-${x}`}>
                          {t("bai.box.untestedTag")}
                        </Tag>
                      )}
                      <Tag tone={has ? "ok" : "idle"} testId={`bai-kept-${x}`}>
                        {kept === null ? "" : has ? t("bai.kept") : t("bai.notKept")}
                      </Tag>
                    </div>
                  </div>
                  <div className="st-row u11-actions">
                    <button
                      type="button"
                      className="st-btn"
                      disabled={!has || p.busy !== null || isTryoutRunning(x)}
                      aria-describedby={testWillAutoTryout ? `bai-test-tryout-notice-${x}` : undefined}
                      onClick={() => p.onTest(x)}
                      data-testid={`bai-test-${x}`}
                    >
                      {t("bai.test")}
                    </button>
                    <button type="button" className="st-btn" disabled={!has || p.busy !== null || isTryoutRunning(x)} onClick={() => p.onRemove(x)} data-testid={`bai-remove-${x}`}>
                      {t("bai.remove")}
                    </button>
                    {spec.keyPage && (
                      <button type="button" className="st-btn" onClick={() => p.onGetKey(x)} data-testid={`bai-get-${x}`}>
                        {t("bai.getKey", { provider: name })}
                      </button>
                    )}
                  </div>
                  {testWillAutoTryout && (
                    <div id={`bai-test-tryout-notice-${x}`} className="st-note" data-testid={`bai-test-tryout-notice-${x}`}>
                      {t("bai.try.autoNotice")}
                    </div>
                  )}
                  {(p.busy === x || note) && (
                    <div className="st-note" role={note?.kind === "error" ? "alert" : "status"} data-testid={`bai-note-${x}`} data-kind={p.busy === x ? "busy" : note?.kind}>
                      {p.busy === x ? t("bai.testing") : note?.text}
                    </div>
                  )}
                  {has && (p.onSetLevel || p.onRunTryout) && (
                    <KeyTryoutCard
                      spec={spec}
                      level={conn?.level ?? "recommended"}
                      tryout={conn?.tryout ?? null}
                      running={isTryoutRunning(x)}
                      busy={p.busy !== null}
                      onSetLevel={p.onSetLevel ? (level) => p.onSetLevel?.(x, level) : undefined}
                      onRunTryout={p.onRunTryout ? () => p.onRunTryout?.(x) : undefined}
                    />
                  )}
                  {has && p.onSaveLimit && (
                    <OwnKeyLimits
                      spec={spec}
                      usage={p.usage?.[x] ?? null}
                      usageError={p.usageError}
                      busy={p.busy !== null}
                      onSaveLimit={(limit) => p.onSaveLimit?.(x, limit)}
                      onOpenLimitPage={spec.limitPage && p.onOpenLimitPage ? () => p.onOpenLimitPage?.(x) : undefined}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {hasOwnKeySpendBlock && (
        <div className="u11-spend-section" data-testid="bai-spend-section">
          <div className="st-gh">{t("bai.spend.section")}</div>
          <OwnKeySpendList catalog={catalog} kept={kept} usage={p.usage} usageError={p.usageError} />
        </div>
      )}
      {p.onLocalScan && p.onLocalSave && (
        <LocalModelsSection
          scan={p.localScan ?? null}
          scanning={p.localScanning ?? false}
          scanError={p.localError ?? null}
          connections={p.connections ?? {}}
          consents={p.consents ?? []}
          notes={p.notes}
          busy={p.busy}
          onScan={p.onLocalScan}
          onSaveLocal={p.onLocalSave}
          onTest={p.onTest}
          onRemove={p.onRemove}
        />
      )}
      <div className="u11-info-note" data-testid="bai-keychain-note">
        {t("bai.box.keychainNote")}
      </div>
    </div>
  );
}

/** The words for what the shell answered a Save, a Test, a Limit change or a Remove with. */
export function noteOf(
  provider: Provider,
  found:
    | KeyTest
    | "saved"
    | "level_saved"
    | "local_saved"
    | "limit_saved"
    | "invalid_limit"
    | "removed"
    | "local_removed"
    | "refused"
    | "consent_required",
  catalog: Catalog = CATALOG,
  freeTier = false,
): KeyNote {
  if (found === "ok") return { kind: "ok", text: t("bai.ok", { provider: providerName(provider, catalog) }) };
  if (found === "saved") return { kind: "ok", text: t("bai.saved") };
  if (found === "level_saved") return { kind: "ok", text: t("bai.lvl.saved") };
  if (found === "local_saved") return { kind: "ok", text: t("bai.local.saved") };
  if (found === "limit_saved") return { kind: "ok", text: t("bai.lim.saved") };
  if (found === "invalid_limit") return { kind: "error", text: t(freeTier ? "bai.lim.invalid" : "bai.lim.invalidBaht") };
  if (found === "removed") return { kind: "ok", text: t("bai.removed") };
  if (found === "local_removed") return { kind: "ok", text: t("bai.local.removed") };
  return { kind: "error", text: failureSaid(found, provider, catalog) };
}

/** The read of the allowance for the runtime this page started with: Connected reads it with the shown workspace's owner session
 *  (runtime/http/hostedLink.ts); Practice has no backend, so none (the allowance stays "coming soon"). One function per origin,
 *  so the page's effect does not read again at every draw. */
const hostedReads = new Map<string, () => Promise<HostedRead>>();
export function connectedHosted(setting: RuntimeSetting = startedRuntime()): (() => Promise<HostedRead>) | null {
  if (setting.mode !== "connected" || runtimeKind(setting) !== "http") return null;
  let read = hostedReads.get(setting.origin);
  if (!read) {
    const link = hostedLink(ownerLinkFor(setting.origin));
    hostedReads.set(setting.origin, (read = () => link.status()));
  }
  return read;
}

/** The page, over `host` (the shell in the app, the stand-in in a browser). */
export function BuddyAiPage({
  host = getHost(),
  catalog = CATALOG,
  hostedOn = false,
  hosted = connectedHosted(),
}: {
  host?: OwnKeyHost;
  catalog?: Catalog;
  hostedOn?: boolean;
  hosted?: (() => Promise<HostedRead>) | null;
}) {
  const [choice, setChoice] = useState<AiChoice>(() => aiChoice(catalog));
  // Key the resolved read by the workspace it was loaded for so a workspace switch never paints the previous shop's
  // spend on the render frame before the effect resets it. `hostedRoadOn` stays up for that frame only so the effect can
  // move focus off the static "hosted" radio before removing it.
  const [readState, setReadState] = useState<{ shop: string | null; read: HostedRead } | null>(null);
  const [hostedRoadOn, setHostedRoadOn] = useState(false);
  // The workspace shown, which the allowance is read for: a switch drops what is shown and reads again for the new one.
  const store = useStore();
  const shop = store.shops.current;
  const { characters, failed: charactersFailed } = useCharacterList(shop ?? "");
  const read0 = readState && readState.shop === shop ? readState.read : null;
  const memberNames: Record<string, string> = {};
  for (const bot of store.bots) {
    if (bot.name !== "buddy" && bot.display_name.trim()) memberNames[bot.name] = bot.display_name.trim();
  }
  for (const character of characters) {
    if (character.name.trim()) memberNames[character.id] = character.name.trim();
  }
  if (read0 && read0.on === true && read0.memberNames) {
    for (const [id, name] of Object.entries(read0.memberNames)) {
      if (name.trim()) memberNames[id] = name.trim();
    }
  }
  const memberNamesUnread = Boolean(read0 && read0.on === true && (read0.memberNamesUnread || (charactersFailed && !read0.memberNames)));
  useEffect(() => {
    if (!hosted) return;
    // The reset removes the hosted road from the group when the page does not show it otherwise, so focus leaves it first.
    if (!hostedOn) {
      const radios = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="bai-road"] [role="radio"]')];
      const at = radios.findIndex((b) => b === document.activeElement && b.textContent?.startsWith(t("bai.hosted")));
      if (at >= 0) (radios[0] === radios[at] ? radios[1] : radios[0])?.focus();
    }
    setHostedRoadOn(false);
    setReadState(null);
    // A read that finishes after the page closed or the workspace moved (the cleanup runs on both) is dropped, so it never
    // draws on a page that is gone or another workspace's usage in this one.
    let live = true;
    hosted().then(
      (r) => {
        if (!live) return;
        setReadState({ shop, read: r });
        setHostedRoadOn(r.on === true);
      },
      () => {
        if (!live) return;
        setReadState({ shop, read: { on: "unknown" } });
        setHostedRoadOn(false);
      },
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a switch of workspace or runtime starts a read; the prop is read once at that moment
  }, [hosted, shop]);
  const hostedUse =
    read0 && read0.on === true
      ? { allowanceSatang: read0.allowanceSatang, spentSatang: read0.spentSatang, byFeature: read0.byFeature, byMember: read0.byMember }
      : null;
  const [kept, setKept] = useState<Record<Provider, boolean> | null | KeyStatusError>(null);
  const [connections, setConnections] = useState<Record<Provider, ConnectionView>>({});
  const [consents, setConsents] = useState<CompanyConsent[]>([]);
  const [usage, setUsage] = useState<Record<Provider, ConnectionUsageView>>({});
  const [usageError, setUsageError] = useState(false);
  const [boxDraft, setBoxDraft] = useState("");
  const [boxStatus, setBoxStatus] = useState<BoxStatus>({ kind: "idle" });
  const [notes, setNotes] = useState<Record<Provider, KeyNote>>({});
  const [busy, setBusy] = useState<Provider | null>(null);
  const [tryoutRunning, setTryoutRunning] = useState<ReadonlySet<Provider>>(() => new Set());
  const [localScan, setLocalScan] = useState<LocalScanResult | null>(null);
  const [localScanning, setLocalScanning] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const scanGen = useRef(0);
  const runLocalScan = useCallback(async () => {
    if (!host.ownKeyLocalScan) return;
    const mine = ++scanGen.current;
    setLocalScanning(true);
    setLocalError(null);
    try {
      const res = await host.ownKeyLocalScan();
      if (mine === scanGen.current) setLocalScan(res);
    } catch {
      if (mine === scanGen.current) setLocalError(t("bai.local.error", { provider: "Ollama / LM Studio", address: "127.0.0.1" }));
    } finally {
      if (mine === scanGen.current) setLocalScanning(false);
    }
  }, [host]);
  useEffect(() => {
    // Look for local models only when the person opens this page (or clicks "Find a model on this computer").
    void runLocalScan();
    return () => {
      scanGen.current += 1;
    };
  }, [runLocalScan]);
  useEffect(() => onAiChoice(() => setChoice(aiChoice(catalog))), [catalog]);
  const generation = useRef(0);
  const read = useCallback(
    async (refreshLimits = false) => {
      const mine = ++generation.current;
      let statusOk = false;
      try {
        const result = await host.ownKeyStatus();
        if (mine !== generation.current) return;
        statusOk = validKeyStatus(result, catalog);
        setKept(statusOk ? result : "unknown");
      } catch (error) {
        if (mine !== generation.current) return;
        setKept(classifyKeyStatusError(error));
      }
      // Always read connections and consents even when the OS keychain is locked or unavailable so saved
      // keyless local models (Ollama / LM Studio) stay visible and usable.
      let usageFailed = false;
      const [connList, consentList, usageList] = await Promise.all([
        host.ownKeyConnections ? host.ownKeyConnections().catch(() => null) : Promise.resolve(null),
        host.ownKeyConsents ? host.ownKeyConsents().catch(() => null) : Promise.resolve(null),
        statusOk && host.ownKeyUsage
          ? host.ownKeyUsage(refreshLimits).catch(() => {
              usageFailed = true;
              return null;
            })
          : Promise.resolve(null),
      ]);
      if (mine !== generation.current) return;
      if (Array.isArray(connList)) {
        const byProvider: Record<Provider, ConnectionView> = {};
        for (const row of connList) {
          if (!byProvider[row.provider]) byProvider[row.provider] = row;
        }
        setConnections(byProvider);
      }
      if (Array.isArray(consentList)) setConsents(consentList);
      if (statusOk && host.ownKeyUsage) {
        if (!usageFailed && Array.isArray(usageList)) {
          const byProvider: Record<Provider, ConnectionUsageView> = {};
          for (const row of usageList) {
            if (!byProvider[row.provider]) byProvider[row.provider] = row;
          }
          setUsage(byProvider);
          setUsageError(false);
        } else {
          setUsage({});
          setUsageError(true);
        }
      }
    },
    [host, catalog],
  );
  const inFlightSave = useRef<Provider | null>(null);
  useEffect(() => {
    // Refresh provider limits when Settings opens (rate-limited to at most once a minute in the shell).
    void read(true);
    const invalidate = () => {
      generation.current += 1;
      const active = inFlightSave.current;
      if (active && host.ownKeyCancelSave) {
        inFlightSave.current = null;
        void host.ownKeyCancelSave(active).catch(() => {});
      }
    };
    return invalidate;
  }, [read, host]);
  const note = (x: Provider, n: KeyNote) => setNotes((all) => ({ ...all, [x]: n }));
  const run = async (
    x: Provider,
    work: () => Promise<KeyTest | "saved" | "level_saved" | "local_saved" | "limit_saved" | "removed" | "local_removed">,
  ) => {
    setBusy(x);
    note(x, null);
    try {
      note(x, noteOf(x, await work(), catalog));
    } catch (e) {
      const word = String(e instanceof Error ? e.message : e);
      // a keychain this computer lacks shows as the keys' own note once `read` below finds it
      const mapped =
        word === "refused" ||
        word === "invalid_limit" ||
        word === "old_version" ||
        word === "offline" ||
        word === "consent_required" ||
        word === "prompt_too_long" ||
        word === "model"
          ? word
          : "failed";
      note(x, noteOf(x, mapped, catalog, isExplicitFreeTier(connections[x])));
    } finally {
      setBusy(null);
      await read();
      keysChanged();
    }
  };
  const runTryout = useCallback(
    async (x: Provider) => {
      if (!host.ownKeyTryout) return;
      setTryoutRunning((cur) => {
        const next = new Set(cur);
        next.add(x);
        return next;
      });
      try {
        await host.ownKeyTryout(x);
      } catch (e) {
        const word = String(e instanceof Error ? e.message : e);
        if (word !== "cancelled") {
          const mapped =
            word === "offline" ||
            word === "bad_key" ||
            word === "no_credit" ||
            word === "busy" ||
            word === "cap_reached" ||
            word === "rate_brake" ||
            word === "chat_busy" ||
            word === "consent_required" ||
            word === "old_version" ||
            word === "prompt_too_long" ||
            word === "refused" ||
            word === "model"
              ? word
              : "failed";
          note(x, noteOf(x, mapped, catalog));
        }
      } finally {
        setTryoutRunning((cur) => {
          if (!cur.has(x)) return cur;
          const next = new Set(cur);
          next.delete(x);
          return next;
        });
        await read();
      }
    },
    [host, read, catalog],
  );
  const submitBox = async ({
    provider,
    freeTier,
    keyTier,
    consentWords,
  }: {
    provider: Provider;
    freeTier: boolean;
    keyTier?: KeyTier;
    consentWords?: string;
  }) => {
    const gen = generation.current;
    const key = boxDraft.trim();
    const startChoice = aiChoice(catalog);
    // Empty the field immediately so the page keeps no copy once the key is on its way to the shell (S3).
    setBoxDraft("");
    note(provider, null);
    setBusy(provider);
    inFlightSave.current = provider;
    setBoxStatus({ kind: "testing", provider });
    let shouldTryout = false;
    const switchIfUnchanged = () => {
      const cur = aiChoice(catalog);
      if (cur.runtime === startChoice.runtime && cur.provider === startChoice.provider) {
        setAiChoice({ runtime: "own", provider });
      }
    };
    try {
      if (host.ownKeySaveBox) {
        const res = await host.ownKeySaveBox(provider, key, freeTier, consentWords, keyTier);
        if (generation.current !== gen) return;
        if (res.test === "cancelled") return;
        if (res.kept && res.untested) {
          setBoxStatus({ kind: "offline", provider });
          switchIfUnchanged();
        } else if (res.kept) {
          setBoxStatus({ kind: "saved", provider });
          switchIfUnchanged();
          shouldTryout = true;
        } else if (res.test === "bad_key" || res.test === "refused") {
          setBoxStatus({
            kind: "refused",
            provider,
            text: t("bai.box.refusedNotKept", { provider: providerName(provider, catalog) }),
          });
        } else {
          setBoxStatus({
            kind: "error",
            provider,
            text: failureSaid(res.test as KeyFailure, provider, catalog),
          });
        }
      } else {
        await host.ownKeySave(provider, key);
        const found = await host.ownKeyTest(provider);
        if (generation.current !== gen) return;
        if (found === "ok") {
          setBoxStatus({ kind: "saved", provider });
          switchIfUnchanged();
          shouldTryout = true;
        } else {
          setBoxStatus({ kind: "error", provider, text: failureSaid(found, provider, catalog) });
        }
      }
    } catch (e) {
      if (generation.current !== gen) return;
      const err = classifyKeyStatusError(e);
      const word = String(e instanceof Error ? e.message : e);
      if (err === "locked" || err === "unavailable") {
        setBoxStatus({ kind: "error", provider, text: failureSaid(err, provider, catalog) });
      } else if (word === "refused" || word === "consent_required") {
        setBoxStatus({
          kind: "refused",
          provider,
          text: t("bai.box.refusedNotKept", { provider: providerName(provider, catalog) }),
        });
      } else {
        setBoxStatus({
          kind: "error",
          provider,
          text: failureSaid("failed", provider, catalog),
        });
      }
    } finally {
      if (inFlightSave.current === provider) inFlightSave.current = null;
      if (generation.current === gen) {
        setBusy(null);
        await read();
        keysChanged();
      }
    }
    if (shouldTryout) void runTryout(provider);
  };
  return (
    <BuddyAiView
      catalog={catalog}
      choice={choice}
      hostedOn={hostedOn || hostedRoadOn || !!hostedUse}
      hostedUse={hostedUse}
      memberNames={memberNames}
      memberNamesUnread={memberNamesUnread}
      hostedUnknown={read0?.on === "unknown"}
      sampleOn={!hosted && runtimeKind() === "mock"}
      connectedNote={!!hosted || runtimeKind() === "http"}
      kept={kept}
      connections={connections}
      consents={consents}
      boxDraft={boxDraft}
      boxStatus={boxStatus}
      usage={usage}
      usageError={usageError}
      localScan={localScan}
      localScanning={localScanning}
      localError={localError}
      tryoutRunning={tryoutRunning}
      notes={notes}
      busy={busy}
      onSetLevel={
        host.ownKeySetLevel
          ? (x, level) => {
              void run(x, async () => {
                await host.ownKeySetLevel?.(x, level);
                return "level_saved";
              });
            }
          : undefined
      }
      onRunTryout={host.ownKeyTryout ? (x) => void runTryout(x) : undefined}
      onLocalScan={host.ownKeyLocalScan ? () => void runLocalScan() : undefined}
      onLocalSave={
        host.ownKeyLocalSave
          ? ({ provider, model, contextTokens, cloudBacked, consentWords }) => {
              void run(provider, async () => {
                await host.ownKeyLocalSave?.(provider, model, contextTokens, cloudBacked, consentWords);
                setAiChoice({ runtime: "own", provider });
                return "local_saved";
              });
            }
          : undefined
      }
      onRuntime={(runtime) => setAiChoice({ ...choice, runtime })}
      onProvider={(provider) => setAiChoice({ runtime: choice.runtime, provider })}
      onBoxDraft={(v) => {
        setBoxDraft(v);
        if (boxStatus.kind !== "idle") setBoxStatus({ kind: "idle" });
      }}
      onBoxSubmit={(args) => void submitBox(args)}
      onTest={(x) => {
        const shouldAutoTryout =
          !findProvider(x, catalog)?.local && (!connections[x]?.tryout || !!connections[x]?.untested);
        void (async () => {
          let passed = false;
          await run(x, async () => {
            const res = await host.ownKeyTest(x);
            passed = res === "ok";
            return res;
          });
          if (passed && shouldAutoTryout) void runTryout(x);
        })();
      }}
      onRemove={(x) =>
        void run(x, async () => {
          await host.ownKeyClear(x);
          return findProvider(x, catalog)?.local ? "local_removed" : "removed";
        })
      }
      onGetKey={(x) => {
        const page = keyPageOf(x, catalog);
        if (page) void openExternal(page);
      }}
      onSaveLimit={
        host.ownKeySetLimit
          ? (x, limit) => {
              void run(x, async () => {
                await host.ownKeySetLimit?.(x, limit);
                return "limit_saved";
              });
            }
          : undefined
      }
      onOpenLimitPage={(x) => {
        const page = limitPageOf(x, catalog);
        if (page) void openExternal(page);
      }}
    />
  );
}
