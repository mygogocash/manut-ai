// Settings › Manut's AI (items 304, 394; docs/buddy-ai.md): where Manut's answers come from, and the person's own AI key.
//
// The road: Automatic, your own key, or a coding agent on this computer; Manut AI's free allowance is shown as coming
// soon until the backend says it is on (`hostedOn`). In Connected the page asks the backend (`GET /v1/buddy/hosted`,
// item 304b) and, when it is on, says how much of this month's allowance is used and this month's spend by feature
// (item 304f); a read that fails says it could not tell. The keys: one row per catalogue provider with a password field
// to paste a key, Save, Test and Remove. A pasted key goes to the shell once (`ownKeySave`), which keeps it in the
// keychain, and the field is emptied: the page never holds it after that and is never handed it back, only whether one
// is kept. All provider metadata (ids, names, prefix hints and key-creation URLs) comes from `@manut/model-catalog`,
// so adding a provider to the catalogue draws it here with no new branches.
//
// `BuddyAiView` draws a given state so a test can draw it; `BuddyAiPage` reads and changes it through the host.
import { useCallback, useEffect, useRef, useState } from "react";
import { CATALOG, type Catalog } from "@manut/model-catalog";
import { useStore } from "../state/store";
import { t, type Key } from "../i18n";
import { openExternal } from "../lib/openExternal";
import { Modes } from "../ui/Modes";
import { getHost } from "../sessions/host";
import {
  aiChoice,
  classifyKeyStatusError,
  validKeyStatus,
  type ConnectionLimit,
  type ConnectionUsageView,
  type KeyStatusError,
  failureSaid,
  keyPageOf,
  keysChanged,
  limitPageOf,
  onAiChoice,
  providerName,
  setAiChoice,
  METER_FEATURES,
  type AiChoice,
  type FeatureSpend,
  type KeyTest,
  type MeterFeature,
  type OwnKeyHost,
  type Provider,
  type Runtime,
} from "../runtime/ownKey";
import { OwnKeyLimits } from "./OwnKeyLimits";
import { Row } from "./DevRow";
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
   *  feature from the same read, or "unknown" when that part could not be read */
  hostedUse?: { allowanceSatang: number; spentSatang: number; byFeature: FeatureSpend[] | "unknown" } | null;
  /** the backend's word on the allowance could not be read: the row says so, rather than that it is closed */
  hostedUnknown?: boolean;
  /** which providers have a key kept; null while it is read, "unavailable" where this computer keeps none */
  kept: Record<Provider, boolean> | null | KeyStatusError;
  drafts: Record<Provider, string>;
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
  onRuntime: (runtime: Runtime) => void;
  onProvider: (provider: Provider) => void;
  onDraft: (provider: Provider, value: string) => void;
  onSave: (provider: Provider) => void;
  onTest: (provider: Provider) => void;
  onRemove: (provider: Provider) => void;
  onGetKey: (provider: Provider) => void;
  onSaveLimit?: (provider: Provider, limit: ConnectionLimit) => void;
  onOpenLimitPage?: (provider: Provider) => void;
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

/** This month's spend by feature, under the allowance's row: one line a feature in the API's order, or that nothing was
 *  spent, or that this part could not be read. Never a zero for a read that failed. */
export function FeatureSpendList({ byFeature }: { byFeature: FeatureSpend[] | "unknown" }) {
  const shown = byFeature === "unknown" ? null : [...byFeature].sort((a, b) => METER_FEATURES.indexOf(a.feature) - METER_FEATURES.indexOf(b.feature));
  return (
    <div className="st-note" data-testid="bai-by-feature" data-state={shown === null ? "unknown" : shown.length === 0 ? "none" : "read"}>
      <b>{t("bai.f.title")}</b>
      {shown === null ? (
        <div>{t("bai.f.unread")}</div>
      ) : shown.length === 0 ? (
        <div>{t("bai.f.none")}</div>
      ) : (
        <ul aria-label={t("bai.f.title")}>
          {shown.map((one) => (
            <li key={one.feature} data-feature={one.feature}>
              {t("bai.f.line", { feature: t(FEATURE_NAME[one.feature]), spent: satangText(one.spentSatang) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const HIDDEN = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;

export function BuddyAiView(p: BuddyAiViewProps) {
  const catalog = p.catalog ?? CATALOG;
  const providers = catalog.providers;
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
  const kept = typeof p.kept === "object" ? p.kept : null;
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
              <span className="st-tag" data-testid="bai-hosted-on">
                {t("bai.h.on")}
              </span>
            </Row>
            <FeatureSpendList byFeature={p.hostedUse.byFeature} />
          </>
        ) : !p.hostedOn ? (
          // A read that failed says it could not tell and shows no badge: "Coming soon" would say the allowance is closed.
          <Row title={t("bai.hosted")} hint={p.hostedUnknown ? t("bai.h.unread") : t("bai.hostedHint")} testId="bai-hosted">
            {p.hostedUnknown ? null : (
              <span className="st-tag" data-testid="bai-hosted-soon">
                {t("bai.soon")}
              </span>
            )}
          </Row>
        ) : null}
        {/* One polite live region, mounted before the read ends, says each resolved status once (hidden for the eye: the row shows it). */}
        <div role="status" aria-live="polite" style={HIDDEN} data-testid="bai-hosted-live">
          {p.hostedUse ? t(p.hostedUse.byFeature === "unknown" ? "bai.h.useUnread" : "bai.h.use", { spent: satangText(p.hostedUse.spentSatang), allowance: satangText(p.hostedUse.allowanceSatang) }) : p.hostedUnknown ? t("bai.h.unread") : ""}
        </div>
        <Row title={t("bai.provider")}>
          <Modes
            label={t("bai.provider")}
            value={p.choice.provider}
            onChange={(v) => p.onProvider(v)}
            options={providers.map((spec) => ({ value: spec.id, label: spec.name }))}
            testId="bai-provider"
          />
        </Row>
      </div>
      <div className="st-gh">{t("bai.keys")}</div>
      {typeof p.kept === "string" ? (
        <div className="st-note" data-testid="bai-unavailable">
          {p.kept === "unavailable" ? t("bai.unavailable") : p.kept === "locked" ? t("bai.err.keychainLocked") : t("chat.route.state.unknown")}
        </div>
      ) : (
        <div className="st-grp">
          {providers.map((spec) => {
            const x = spec.id;
            const name = spec.name;
            const has = !!kept?.[x];
            const draft = p.drafts[x] ?? "";
            const note = p.notes[x] ?? null;
            return (
              <div key={x} data-testid={`bai-key-${x}`} data-kept={String(has)}>
                {/* The provider's name heads its part, not a row: a name is no setting to search for (search/entries.ts). */}
                <div className="st-row">
                  <div className="st-k">
                    <b>{name}</b>
                    <span>{t("bai.keyHint", { prefix: spec.keyHintPrefix, provider: name })}</span>
                  </div>
                  <span className="st-tag" style={{ whiteSpace: "nowrap" }} data-testid={`bai-kept-${x}`}>
                    {kept === null ? "" : has ? t("bai.kept") : t("bai.notKept")}
                  </span>
                </div>
                <div className="st-row">
                  {/* A password field: the key is not on the screen, and it is emptied once the shell has it. */}
                  <input
                    type="password"
                    className="dev-in"
                    value={draft}
                    placeholder={t("bai.paste", { provider: name })}
                    aria-label={t("bai.paste", { provider: name })}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={512}
                    onChange={(e) => p.onDraft(x, e.target.value)}
                    data-testid={`bai-draft-${x}`}
                  />
                  <button type="button" className="st-btn" disabled={!draft.trim() || p.busy !== null} onClick={() => p.onSave(x)} data-testid={`bai-save-${x}`}>
                    {t("bai.save")}
                  </button>
                  <button type="button" className="st-btn" disabled={!has || p.busy !== null} onClick={() => p.onTest(x)} data-testid={`bai-test-${x}`}>
                    {t("bai.test")}
                  </button>
                  <button type="button" className="st-btn" disabled={!has || p.busy !== null} onClick={() => p.onRemove(x)} data-testid={`bai-remove-${x}`}>
                    {t("bai.remove")}
                  </button>
                  {spec.keyPage && (
                    <button type="button" className="st-btn" onClick={() => p.onGetKey(x)} data-testid={`bai-get-${x}`}>
                      {t("bai.getKey", { provider: name })}
                    </button>
                  )}
                </div>
                {(p.busy === x || note) && (
                  <div className="st-note" role="status" data-testid={`bai-note-${x}`} data-kind={p.busy === x ? "busy" : note?.kind}>
                    {p.busy === x ? t("bai.testing") : note?.text}
                  </div>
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
      )}
    </div>
  );
}

/** The words for what the shell answered a Save, a Test, a Limit change or a Remove with. */
export function noteOf(
  provider: Provider,
  found: KeyTest | "saved" | "limit_saved" | "invalid_limit" | "removed" | "refused",
  catalog: Catalog = CATALOG,
): KeyNote {
  if (found === "ok") return { kind: "ok", text: t("bai.ok", { provider: providerName(provider, catalog) }) };
  if (found === "saved") return { kind: "ok", text: t("bai.saved") };
  if (found === "limit_saved") return { kind: "ok", text: t("bai.lim.saved") };
  if (found === "invalid_limit") return { kind: "error", text: t("bai.lim.invalid") };
  if (found === "removed") return { kind: "ok", text: t("bai.removed") };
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
  const [read0, setRead0] = useState<HostedRead | null>(null);
  // The workspace shown, which the allowance is read for: a switch drops what is shown and reads again for the new one.
  const shop = useStore().shops.current;
  useEffect(() => {
    if (!hosted) return;
    // The reset removes the hosted road from the group when the page does not show it otherwise, so focus leaves it first.
    if (!hostedOn) {
      const radios = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="bai-road"] [role="radio"]')];
      const at = radios.findIndex((b) => b === document.activeElement && b.textContent?.startsWith(t("bai.hosted")));
      if (at >= 0) (radios[0] === radios[at] ? radios[1] : radios[0])?.focus();
    }
    setRead0(null);
    // A read that finishes after the page closed or the workspace moved (the cleanup runs on both) is dropped, so it never
    // draws on a page that is gone or another workspace's usage in this one.
    let live = true;
    hosted().then(
      (r) => live && setRead0(r),
      () => live && setRead0({ on: "unknown" }),
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a switch of workspace or runtime starts a read; the prop is read once at that moment
  }, [hosted, shop]);
  const hostedUse = read0 && read0.on === true ? { allowanceSatang: read0.allowanceSatang, spentSatang: read0.spentSatang, byFeature: read0.byFeature } : null;
  const [kept, setKept] = useState<Record<Provider, boolean> | null | KeyStatusError>(null);
  const [usage, setUsage] = useState<Record<Provider, ConnectionUsageView>>({});
  const [usageError, setUsageError] = useState(false);
  const [drafts, setDrafts] = useState<Record<Provider, string>>({});
  const [notes, setNotes] = useState<Record<Provider, KeyNote>>({});
  const [busy, setBusy] = useState<Provider | null>(null);
  useEffect(() => onAiChoice(() => setChoice(aiChoice(catalog))), [catalog]);
  const generation = useRef(0);
  const read = useCallback(
    async (refreshLimits = false) => {
      const mine = ++generation.current;
      try {
        const result = await host.ownKeyStatus();
        if (mine !== generation.current) return;
        const ok = validKeyStatus(result, catalog);
        setKept(ok ? result : "unknown");
        if (ok && host.ownKeyUsage) {
          try {
            const list = await host.ownKeyUsage(refreshLimits);
            if (mine === generation.current) {
              if (Array.isArray(list)) {
                const byProvider: Record<Provider, ConnectionUsageView> = {};
                for (const row of list) {
                  if (!byProvider[row.provider]) byProvider[row.provider] = row;
                }
                setUsage(byProvider);
                setUsageError(false);
              } else {
                setUsageError(true);
              }
            }
          } catch {
            if (mine === generation.current) setUsageError(true);
          }
        }
      } catch (error) {
        if (mine === generation.current) setKept(classifyKeyStatusError(error));
      }
    },
    [host, catalog],
  );
  useEffect(() => {
    // Refresh provider limits when Settings opens (rate-limited to at most once a minute in the shell).
    void read(true);
    const invalidate = () => {
      generation.current += 1;
    };
    return invalidate;
  }, [read]);
  const note = (x: Provider, n: KeyNote) => setNotes((all) => ({ ...all, [x]: n }));
  const run = async (x: Provider, work: () => Promise<KeyTest | "saved" | "limit_saved" | "removed">) => {
    setBusy(x);
    note(x, null);
    try {
      note(x, noteOf(x, await work(), catalog));
    } catch (e) {
      const word = String(e instanceof Error ? e.message : e);
      // a keychain this computer lacks shows as the keys' own note once `read` below finds it
      const mapped = word === "refused" ? "refused" : word === "invalid_limit" ? "invalid_limit" : "failed";
      note(x, noteOf(x, mapped, catalog));
    } finally {
      setBusy(null);
      await read();
      keysChanged();
    }
  };
  return (
    <BuddyAiView
      catalog={catalog}
      choice={choice}
      hostedOn={hostedOn || !!hostedUse}
      hostedUse={hostedUse}
      hostedUnknown={read0?.on === "unknown"}
      sampleOn={!hosted && runtimeKind() === "mock"}
      connectedNote={!!hosted || runtimeKind() === "http"}
      kept={kept}
      usage={usage}
      usageError={usageError}
      drafts={drafts}
      notes={notes}
      busy={busy}
      onRuntime={(runtime) => setAiChoice({ ...choice, runtime })}
      onProvider={(provider) => setAiChoice({ runtime: choice.runtime, provider })}
      onDraft={(x, value) => setDrafts((all) => ({ ...all, [x]: value }))}
      onSave={(x) => {
        const key = (drafts[x] ?? "").trim();
        // the field is emptied at once: the page keeps no copy of the key once it is on its way to the keychain
        setDrafts((all) => ({ ...all, [x]: "" }));
        void run(x, async () => {
          await host.ownKeySave(x, key);
          // a saved key is tested at once, so a wrong one is found here and not at Buddy's next answer
          const found = await host.ownKeyTest(x);
          return found === "ok" ? "saved" : found;
        });
      }}
      onTest={(x) => void run(x, () => host.ownKeyTest(x))}
      onRemove={(x) =>
        void run(x, async () => {
          await host.ownKeyClear(x);
          return "removed";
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
