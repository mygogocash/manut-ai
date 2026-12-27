// Settings › Buddy's AI (item 304, docs/buddy-ai.md): where Buddy's answers come from, and the person's own AI key.
//
// The road: Automatic, your own key, or a coding agent on this computer; Manut AI's free allowance is shown as coming soon
// until the backend says it is on (`hostedOn`). In Connected the page asks the backend (`GET /v1/buddy/hosted`, item 304b)
// and, when it is on, says how much of this month's allowance is used, and this month's spend by what made each call (item
// 304f) and by team member (item 412), from the same read; a read that fails says it could not tell. The keys: one row per provider, with a password field to paste a key, Save,
// Test and Remove. A pasted key goes to the shell once (`ownKeySave`), which keeps it in the keychain, and the field is
// emptied: the page never holds it after that and is never handed it back, only whether one is kept.
//
// `BuddyAiView` draws a given state so a test can draw it; `BuddyAiPage` reads and changes it through the host.
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import { t, type Key } from "../i18n";
import { openExternal } from "../lib/openExternal";
import { Modes } from "../ui/Modes";
import { getHost } from "../sessions/host";
import {
  aiChoice,
  classifyKeyStatusError,
  compareMeterMembers,
  validKeyStatus,
  type KeyStatusError,
  failureSaid,
  KEY_PAGE,
  keysChanged,
  onAiChoice,
  PROVIDER_NAME,
  PROVIDERS,
  setAiChoice,
  METER_BEFORE_MEMBERS,
  METER_FEATURES,
  METER_NO_MEMBER,
  type AiChoice,
  type FeatureSpend,
  type KeyTest,
  type MemberSpend,
  type MeterFeature,
  type MeterMember,
  type MeterRosterMember,
  type OwnKeyHost,
  type Provider,
  type Runtime,
} from "../runtime/ownKey";
import { useCharacterList } from "../runtime/characters";
import { Row } from "./DevRow";
import { satangText } from "../pages/job";
import { runtimeKind, startedRuntime } from "../runtime";
import type { RuntimeSetting } from "../runtime/setting";
import { ownerLinkFor } from "../runtime/http";
import { hostedLink, type HostedRead } from "../runtime/http/hostedLink";

const PREFIX: Record<Provider, string> = { openai: "sk-", anthropic: "sk-ant-" };

/** What a provider's row says under its buttons after the last thing done there. */
export type KeyNote = { kind: "ok" | "error"; text: string } | null;

export interface BuddyAiViewProps {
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
  onRuntime: (runtime: Runtime) => void;
  onProvider: (provider: Provider) => void;
  onDraft: (provider: Provider, value: string) => void;
  onSave: (provider: Provider) => void;
  onTest: (provider: Provider) => void;
  onRemove: (provider: Provider) => void;
  onGetKey: (provider: Provider) => void;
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

/** Display label for one member share: the kept name for active or roster members, or a neutral word for a removed
 *  custom character, never an empty row or a raw internal id. */
export function memberSpendLabel(member: MeterMember, memberNames?: Readonly<Record<string, string>>): string {
  if (member === METER_BEFORE_MEMBERS) return t("bai.m.before");
  if (member === METER_NO_MEMBER) return t("bai.m.noMember");
  if (member === "manut") return ROSTER_MEMBER_NAME.manut;
  const raw = memberNames && Object.prototype.hasOwnProperty.call(memberNames, member) ? memberNames[member] : undefined;
  const kept = typeof raw === "string" ? raw.trim() : "";
  if (kept) return kept;
  if (Object.prototype.hasOwnProperty.call(ROSTER_MEMBER_NAME, member)) {
    return ROSTER_MEMBER_NAME[member as MeterRosterMember];
  }
  return t("bai.m.former");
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
}: {
  byMember: MemberSpend[] | "unknown";
  memberNames?: Readonly<Record<string, string>>;
}) {
  const items: SpendBreakdownItem[] | "unknown" =
    byMember === "unknown"
      ? "unknown"
      : [...byMember]
          .sort((a, b) => compareMeterMembers(a.member, b.member))
          .map((one) => ({
            key: one.member,
            label: memberSpendLabel(one.member, memberNames),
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
            <div className="st-spend-grid" data-testid="bai-spend-breakdowns">
              <FeatureSpendList byFeature={p.hostedUse.byFeature} />
              <MemberSpendList byMember={p.hostedUse.byMember} memberNames={p.memberNames} />
            </div>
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
          {p.hostedUse ? t(hostedLiveKey(p.hostedUse), { spent: satangText(p.hostedUse.spentSatang), allowance: satangText(p.hostedUse.allowanceSatang) }) : p.hostedUnknown ? t("bai.h.unread") : ""}
        </div>
        <Row title={t("bai.provider")}>
          <Modes
            label={t("bai.provider")}
            value={p.choice.provider}
            onChange={(v) => p.onProvider(v as Provider)}
            options={PROVIDERS.map((x) => ({ value: x, label: PROVIDER_NAME[x] }))}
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
          {PROVIDERS.map((x) => {
            const name = PROVIDER_NAME[x];
            const has = !!kept?.[x];
            const note = p.notes[x];
            return (
              <div key={x} data-testid={`bai-key-${x}`} data-kept={String(has)}>
                {/* The provider's name heads its part, not a row: a name is no setting to search for (search/entries.ts). */}
                <div className="st-row">
                  <div className="st-k">
                    <b>{name}</b>
                    <span>{t("bai.keyHint", { prefix: PREFIX[x], provider: name })}</span>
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
                    value={p.drafts[x]}
                    placeholder={t("bai.paste", { provider: name })}
                    aria-label={t("bai.paste", { provider: name })}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={512}
                    onChange={(e) => p.onDraft(x, e.target.value)}
                    data-testid={`bai-draft-${x}`}
                  />
                  <button type="button" className="st-btn" disabled={!p.drafts[x].trim() || p.busy !== null} onClick={() => p.onSave(x)} data-testid={`bai-save-${x}`}>
                    {t("bai.save")}
                  </button>
                  <button type="button" className="st-btn" disabled={!has || p.busy !== null} onClick={() => p.onTest(x)} data-testid={`bai-test-${x}`}>
                    {t("bai.test")}
                  </button>
                  <button type="button" className="st-btn" disabled={!has || p.busy !== null} onClick={() => p.onRemove(x)} data-testid={`bai-remove-${x}`}>
                    {t("bai.remove")}
                  </button>
                  <button type="button" className="st-btn" onClick={() => p.onGetKey(x)} data-testid={`bai-get-${x}`}>
                    {t("bai.getKey", { provider: name })}
                  </button>
                </div>
                {(p.busy === x || note) && (
                  <div className="st-note" role="status" data-testid={`bai-note-${x}`} data-kind={p.busy === x ? "busy" : note?.kind}>
                    {p.busy === x ? t("bai.testing") : note?.text}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const none: Record<Provider, string> = { openai: "", anthropic: "" };
const noNotes: Record<Provider, KeyNote> = { openai: null, anthropic: null };

/** The words for what the shell answered a Save, a Test or a Remove with. */
export function noteOf(provider: Provider, found: KeyTest | "saved" | "removed" | "refused"): KeyNote {
  if (found === "ok") return { kind: "ok", text: t("bai.ok", { provider: PROVIDER_NAME[provider] }) };
  if (found === "saved") return { kind: "ok", text: t("bai.saved") };
  if (found === "removed") return { kind: "ok", text: t("bai.removed") };
  return { kind: "error", text: failureSaid(found, provider) };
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
export function BuddyAiPage({ host = getHost(), hostedOn = false, hosted = connectedHosted() }: { host?: OwnKeyHost; hostedOn?: boolean; hosted?: (() => Promise<HostedRead>) | null }) {
  const [choice, setChoice] = useState<AiChoice>(() => aiChoice());
  // Key the resolved read by the workspace it was loaded for so a workspace switch never paints the previous shop's
  // spend on the render frame before the effect resets it. `hostedRoadOn` stays up for that frame only so the effect can
  // move focus off the static "hosted" radio before removing it.
  const [readState, setReadState] = useState<{ shop: string | null; read: HostedRead } | null>(null);
  const [hostedRoadOn, setHostedRoadOn] = useState(false);
  // The workspace shown, which the allowance is read for: a switch drops what is shown and reads again for the new one.
  const store = useStore();
  const shop = store.shops.current;
  const { characters } = useCharacterList(shop ?? "");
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
  const [drafts, setDrafts] = useState(none);
  const [notes, setNotes] = useState(noNotes);
  const [busy, setBusy] = useState<Provider | null>(null);
  useEffect(() => onAiChoice(() => setChoice(aiChoice())), []);
  const generation = useRef(0);
  const read = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const result = await host.ownKeyStatus();
      if (mine === generation.current) setKept(validKeyStatus(result) ? result : "unknown");
    } catch (error) {
      if (mine === generation.current) setKept(classifyKeyStatusError(error));
    }
  }, [host]);
  useEffect(() => {
    void read();
    const invalidate = () => { generation.current += 1; };
    return invalidate;
  }, [read]);
  const note = (x: Provider, n: KeyNote) => setNotes((all) => ({ ...all, [x]: n }));
  const run = async (x: Provider, work: () => Promise<KeyTest | "saved" | "removed">) => {
    setBusy(x);
    note(x, null);
    try {
      note(x, noteOf(x, await work()));
    } catch (e) {
      const word = String(e instanceof Error ? e.message : e);
      // a keychain this computer lacks shows as the keys' own note once `read` below finds it
      note(x, noteOf(x, word === "refused" ? "refused" : "failed"));
    } finally {
      setBusy(null);
      await read();
      keysChanged();
    }
  };
  return (
    <BuddyAiView
      choice={choice}
      hostedOn={hostedOn || hostedRoadOn || !!hostedUse}
      hostedUse={hostedUse}
      memberNames={memberNames}
      hostedUnknown={read0?.on === "unknown"}
      sampleOn={!hosted && runtimeKind() === "mock"}
      connectedNote={!!hosted || runtimeKind() === "http"}
      kept={kept}
      drafts={drafts}
      notes={notes}
      busy={busy}
      onRuntime={(runtime) => setAiChoice({ ...choice, runtime })}
      onProvider={(provider) => setAiChoice({ ...choice, provider })}
      onDraft={(x, value) => setDrafts((all) => ({ ...all, [x]: value }))}
      onSave={(x) => {
        const key = drafts[x].trim();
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
      onGetKey={(x) => void openExternal(KEY_PAGE[x])}
    />
  );
}
