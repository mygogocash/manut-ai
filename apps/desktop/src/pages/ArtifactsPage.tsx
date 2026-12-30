import { RemovalIntent } from "../runtime/removalIntent";
import { MadeChanges, type ChangeNote, type ChangeState } from "./madeChanges";
import { saveText } from "./saveFile";
// Library, which was called Artifacts until item 381b and still is in the code (item 83): the shop's pages shared by a link anyone
// with it can open. "Share a file as a link" takes an HTML or Markdown file from this Mac; the person's links are listed newest
// first, each with Open, Copy link and Remove.
//
// A link is public, so every publish is asked first, and so is every removal, which cannot be undone (src/runtime/artifactAsks.ts):
// the ask shows exactly what will be published (the title, the kind, the size, and that anyone with the link can open it), is
// settled once through approval-core, and only a yes reaches the runtime, which then publishes that ask's own page and nothing else.
// While Settings › Library is off, in Practice, with nobody signed in, or while the API says publishing is off, Share says why in
// plain words and nothing is sent. `ArtifactsView` draws a given state so a test can draw each one; `ArtifactsPage` reads and acts.
//
// Share skills as a link (item 84) publishes a bundle of the person's own skills. They pick one or several from the skills Settings ›
// MCP and Skills lists; the shell reads each folder (src-tauri/src/skill_links.rs); a file that is a link, binary, or holds a key
// stops the publish and is named (a key never shown). Otherwise the ask shows every file with its size and each script marked, and
// its Yes is held back until every file was opened or "I have looked at every file" is ticked (runtime/fileReview.ts). While Settings
// › Library › Allow sharing skills by link is off, or the API does not publish skills, the picker says why and reads nothing.
//
// What the team made (item 237q, MadeList.tsx) is listed above the links: every post, page, sheet and file of the workspace shown,
// opened in a canvas beside the list. Its Share… opens the same publish ask with the item's own text, never a link by itself; in
// Practice the ask is shown with its Yes off, since Practice publishes nothing. Its read is dropped when the workspace changes.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import { artifactSettings, useArtifactSettings } from "../lib/artifactLinks";
import { openExternal } from "../lib/openExternal";
import { runtimeKind, startedRuntime } from "../runtime";
import { answerArtifactAsk, askToShare, shareSourceText, withdrawArtifactAsk } from "../runtime/artifactAsks";
import type { ArtifactLink, Publishing, RemovePlan, SharePlan } from "../runtime/artifacts";
import { useShowingCache, useSignIn } from "../runtime/link";
import { askToShareSkills, reviewOf } from "../runtime/artifactAsks";
import type { FileReview } from "../runtime/fileReview";
import { bundleWords, refusal } from "../runtime/http/artifacts";
import { memberName } from "../runtime/http/view";
import { copyText, sharePlanOf, type MadeItem, type PromoAudience, type PromoChannel } from "../runtime/made";
import { shareRefusal } from "../runtime/artifacts";
import { MadeLoader, type MadeChip, type MadeState } from "./made";
import { focusIfLost } from "../lib/focusLost";
import { madeFocusAfterDelete, madeFocusFallback, MadeView } from "./MadeList";
import { isResultUnread, jobResult, markResultRead, useUnreadVersion } from "./unreadResults";
import { helpedShop } from "../lib/shops";
import type { ResultRevisionNotice } from "./ResultRevisionCompare";
import {
  acceptRevision,
  applyRevisionResponse,
  formatMadePreview,
  hydrateRevisionThreadForItem,
  rememberRevisionThread,
  requestRevisionChange,
  resolveSourceEvidence,
  syncThreadAcceptanceToLinks,
  versionLabelOf,
  type ResultRevisionThread,
} from "./resultRevisions";
import type { ReadSkill, SkillsPlan } from "../runtime/skillBundle";
import { getHost } from "../sessions/host";
import { agentLabel } from "../sessions/agents";
import { SkillFiles } from "./SkillFiles";
import { getStore, selectSidebarBots, useStore, viewedShopName } from "../state/store";
import { MenuIcon } from "../sidebar/menuIcons";
import { intentAfterFailure, reloadThenReport } from "../settings/SharingPage";
import { blockedReason, kindText, madeText, ownSkillKey, ownSkills, planFromFile, planFromReads, sizeText, type ArtifactsState, type OwnSkill } from "./artifacts";
import {
  isNotFoundError,
  isTerminalApprovalError,
  isUnknownStopOutcome,
  linkPage,
  linksOf,
  linkWhenText,
  stopErrorText,
  withoutLinkId,
  type LinkNotice,
  type LinkStopState,
  type MadeLinksState,
} from "./madeLinks";
import { Empty, MenuPageFrame } from "./MenuPage";
import { DisputesSection } from "../disputes/DisputesSection";
import { disputeSessionPhase, onDisputeSessionChange } from "../disputes/host";
import { resolveSellerScope } from "../sellerPayout/host";
import {
  applySalesRefreshResult,
  createSyntheticSalesSnapshot,
  isSalesSummaryItem,
  readSalesSnapshot,
  rememberSalesSnapshot,
  type SalesReportSnapshot,
} from "./salesExplain";
import {
  acceptPrivateDraft,
  createInitialPromoState,
  decidePublishReview,
  isPromoCopyItem,
  openPublishReview,
  promoAuthorityOf,
  readPromoState,
  reconcilePublishOutcome,
  rememberPromoState,
  revisePrivateDraft,
  type PromoDraftState,
} from "./promoPublish";
import { composing } from "../lib/ime";
import { Icon } from "../ui/icons";
import { subscribeMoneyReceivedOpen } from "../sellerPayout/chatRoute";
import { MoneyReceivedSection, type MoneyHubSummary } from "../sellerPayout/MoneyReceivedSection";
import { ParcelsAttentionSection, type ParcelsHubSummary } from "../sellerPayout/ParcelsAttentionSection";
import {
  SellersOverview,
  type DisputesHubSnapshot,
  type SellersTab,
} from "../sellerPayout/SellersOverview";
import "./artifacts.css";
import "./libraryU6.css";
import "./libraryCards.css";

/** The ask on screen: to publish a page, or to remove a link. */
export type ArtifactAsk =
  | { kind: "share"; id: string; plan: SharePlan; practice?: boolean }
  | { kind: "remove"; id: string; plan: RemovePlan }
  | { kind: "skills"; id: string; plan: SkillsPlan };

/** Choosing skills to share: reading the list, why nothing can be chosen, the list with what is chosen, or why the chosen ones
 *  cannot be published, file by file. */
export type SkillPick =
  | { step: "reading" }
  | { step: "blocked"; why: string; settings: boolean }
  | { step: "choose"; skills: OwnSkill[]; chosen: string[] }
  | { step: "refused"; lines: string[]; leftOut: string[] };

/** What the bundle ask needs beside the ask: its record of files looked at, the file open, and the dot-files left out. */
interface SkillsReview {
  review: Pick<FileReview, "opened" | "lookedAtAll" | "done"> | null;
  shown: string | null;
  leftOut: string[];
  onView: (key: string) => void;
  onTick: (on: boolean) => void;
}

export interface ArtifactsViewProps {
  state: ArtifactsState;
  links: readonly ArtifactLink[];
  ask: ArtifactAsk | null;
  busy: boolean;
  error: string | null;
  notice: string | null;
  /** the id of the link whose Copy just worked */
  copied: string | null;
  /** true when another ask (such as an inline link Stop sharing ask) is open, preventing a second ask */
  held?: boolean;
  nowMs: number;
  onShare: () => void;
  onAnswer: (yes: boolean) => void;
  onOpen: (link: ArtifactLink) => void;
  onCopy: (link: ArtifactLink) => void;
  onRemove: (link: ArtifactLink) => void;
  onSettings: () => void;
  onRetry: () => void;
  /** unified "Find something" search query across Library (item 381c); absent omits the search bar */
  findQuery?: string;
  onFindChange?: (query: string) => void;
  /** what the team made (item 237q), drawn above the links; absent where a surface has none */
  made?: ReactNode;
  /** Online sellers overview hub (item U12), drawn above the three seller sections */
  sellersOverview?: ReactNode;
  /** active Online sellers tab controlling which seller sections stay visible (`all` by default) */
  sellersTab?: SellersTab;
  /** local money received per order (item 405, S3), drawn beside what the team made */
  sellerPayout?: ReactNode;
  /** local parcels that need attention (item 406), beside Money Received */
  parcels?: ReactNode;
  /** seller dispute cases and deadline clock (item 390, S4), beside the sales report in Library */
  disputes?: ReactNode;
  /** sharing skills (item 84); absent where a surface has none */
  picking?: SkillPick | null;
  skills?: SkillsReview;
  onShareSkills?: () => void;
  onPick?: (key: string) => void;
  onPickNext?: () => void;
  onPickCancel?: () => void;
}

function SkillsAskPanel({ ask, busy, onAnswer, r }: { ask: Extract<ArtifactAsk, { kind: "skills" }>; busy: boolean; onAnswer: (yes: boolean) => void; r: SkillsReview }) {
  const p = ask.plan;
  const files = p.skills.reduce((n, s) => n + s.files.length, 0);
  const shown = p.skills.map((s) => ({ name: s.name, files: s.files.map((f) => ({ ...f, exec: p.scripts.includes(`${s.name}/${f.path}`) })) }));
  return (
    <div className="art-ask" role="group" aria-label={t("skl.ask.share", { title: p.title })} data-testid="art-ask" data-kind="skills">
      <b>{t("skl.ask.share", { title: p.title })}</b>
      <dl>
        <dt>{t("skl.ask.skills")}</dt>
        <dd data-testid="art-ask-skills">{p.skills.length}</dd>
        <dt>{t("skl.ask.files")}</dt>
        <dd data-testid="art-ask-files">{files}</dd>
        <dt>{t("skl.ask.scripts")}</dt>
        <dd data-testid="art-ask-scripts">{p.scripts.length}</dd>
        <dt>{t("art.ask.size")}</dt>
        <dd data-testid="art-ask-size">{sizeText(p.bytes)}</dd>
      </dl>
      <p className="art-warn" data-testid="art-ask-public">
        {t("skl.ask.public")}
      </p>
      {r.leftOut.length > 0 && (
        <p className="art-warn" data-testid="skl-left-out">
          {t("skl.leftOut", { files: r.leftOut.join(", ") })}
        </p>
      )}
      <SkillFiles skills={shown} review={r.review} shown={r.shown} onView={r.onView} onTick={r.onTick} buttonClass="btn ghost" busy={busy} />
      <div className="art-btns">
        <button type="button" className="btn dark" disabled={busy || !r.review?.done} onClick={() => onAnswer(true)} data-testid="art-ask-yes">
          {t("art.ask.yes")}
        </button>
        <button type="button" className="btn" autoFocus disabled={busy} onClick={() => onAnswer(false)} data-testid="art-ask-no">
          {t("art.ask.no")}
        </button>
      </div>
    </div>
  );
}

function PickPanel({ pick, onPick, onNext, onCancel, onSettings }: { pick: SkillPick; onPick: (key: string) => void; onNext: () => void; onCancel: () => void; onSettings: () => void }) {
  const agents = pick.step === "choose" ? [...new Set(pick.skills.map((s) => s.agent))] : [];
  return (
    <div className="art-ask" role="group" aria-label={t("skl.pick.title")} data-testid="skl-pick" data-step={pick.step}>
      <b>{t("skl.pick.title")}</b>
      {pick.step === "reading" && <p className="art-warn">{t("skl.pick.reading")}</p>}
      {pick.step === "blocked" && (
        <p className="art-warn" data-testid="skl-pick-why">
          {pick.why}
        </p>
      )}
      {pick.step === "choose" && pick.skills.length === 0 && <p className="art-warn">{t("skl.pick.none")}</p>}
      {pick.step === "choose" &&
        agents.map((agent) => (
          <section key={agent} aria-label={agentLabel(agent, null)}>
            <div className="skl-skill">{agentLabel(agent, null)}</div>
            {pick.skills
              .filter((s) => s.agent === agent)
              .map((s) => (
                <label key={ownSkillKey(s)} className="skl-tick skl-pick-row">
                  <input type="checkbox" checked={pick.chosen.includes(ownSkillKey(s))} onChange={() => onPick(ownSkillKey(s))} data-testid="skl-pick-skill" data-key={ownSkillKey(s)} />
                  <span>{s.name}</span>
                </label>
              ))}
          </section>
        ))}
      {pick.step === "refused" && (
        <div role="alert" data-testid="skl-pick-refused">
          <p className="art-msg err">{t("skl.pick.refused")}</p>
          <ul className="skl-lines">
            {pick.lines.map((line) => (
              <li key={line} className="art-msg err">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="art-btns">
        {pick.step === "choose" && (
          <button type="button" className="btn dark" disabled={pick.chosen.length === 0} onClick={onNext} data-testid="skl-pick-next">
            {t("skl.pick.next")}
          </button>
        )}
        {pick.step === "blocked" && pick.settings && (
          <button type="button" className="btn dark" onClick={onSettings} data-testid="skl-pick-settings">
            {t("art.why.openSettings")}
          </button>
        )}
        <button type="button" className="btn" onClick={onCancel} data-testid="skl-pick-cancel">
          {t("skl.pick.cancel")}
        </button>
      </div>
    </div>
  );
}

function AskPanel({ ask, busy, nowMs, onAnswer, skills }: { ask: ArtifactAsk; busy: boolean; nowMs: number; onAnswer: (yes: boolean) => void; skills?: SkillsReview }) {
  if (ask.kind === "skills") {
    return skills ? <SkillsAskPanel ask={ask} busy={busy} onAnswer={onAnswer} r={skills} /> : null;
  }
  if (ask.kind === "share") {
    const p = ask.plan;
    const source = shareSourceText(p, nowMs);
    return (
      <div className="art-ask" role="group" aria-label={t("art.ask.share", { title: p.title })} data-testid="art-ask" data-kind="share">
        <b>{t("art.ask.share", { title: p.title })}</b>
        {source && (
          <p className="art-source" data-testid="art-ask-source">
            {source}
          </p>
        )}
        <dl>
          <dt>{t("art.ask.kind")}</dt>
          <dd data-testid="art-ask-kind">{kindText(p.kind)}</dd>
          <dt>{t("art.ask.size")}</dt>
          <dd data-testid="art-ask-size">{sizeText(p.bytes)}</dd>
        </dl>
        <p className="art-warn" data-testid="art-ask-public">
          {t("art.ask.public")}
        </p>
        {ask.practice && (
          <p className="art-warn" data-testid="art-ask-practice">
            {t("made.practiceAsk")}
          </p>
        )}
        <div className="art-btns">
          <button type="button" className="btn dark" disabled={busy || ask.practice === true} onClick={() => onAnswer(true)} data-testid="art-ask-yes">
            {t("art.ask.yes")}
          </button>
          <button type="button" className="btn" autoFocus disabled={busy} onClick={() => onAnswer(false)} data-testid="art-ask-no">
            {t("art.ask.no")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="art-ask" role="group" aria-label={t("art.ask.remove", { title: ask.plan.title })} data-testid="art-ask" data-kind="remove">
      <b>{t("art.ask.remove", { title: ask.plan.title })}</b>
      <p className="art-warn">{t("art.ask.removeKept")}</p>
      <div className="art-btns">
        <button type="button" className="btn dark" disabled={busy} onClick={() => onAnswer(true)} data-testid="art-ask-yes">
          {t("art.ask.removeYes")}
        </button>
        <button type="button" className="btn" autoFocus disabled={busy} onClick={() => onAnswer(false)} data-testid="art-ask-no">
          {t("art.ask.removeNo")}
        </button>
      </div>
    </div>
  );
}

export function ArtifactsView(p: ArtifactsViewProps) {
  const why = blockedReason(p.state);
  const ready = p.state.kind === "ready";
  const canShare = why === null && !p.busy && p.ask === null && !p.picking && !p.held;
  const findInputRef = useRef<HTMLInputElement>(null);
  const findComposingRef = useRef(false);
  const findCompEndAtRef = useRef(0);
  const trimmedQuery = (p.findQuery ?? "").trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const visibleLinks = normalizedQuery
    ? p.links.filter(
        (link) =>
          link.title.toLowerCase().includes(normalizedQuery) ||
          (link.url ?? "").toLowerCase().includes(normalizedQuery) ||
          kindText(link.kind).toLowerCase().includes(normalizedQuery),
      )
    : p.links;
  const activeSellersTab: SellersTab = p.sellersTab ?? "all";
  return (
    <MenuPageFrame
      page="artifacts"
      title={t("menu.artifacts")}
      acts={
        <>
          {p.onShareSkills && (
            <button type="button" className="btn" disabled={!canShare} onClick={p.onShareSkills} data-testid="art-share-skills">
              {t("skl.share")}
            </button>
          )}
          <button type="button" className="btn dark" disabled={!canShare} onClick={p.onShare} data-testid="art-share">
            {t("art.share")}
          </button>
        </>
      }
    >
      <div className="col art">
        {p.onFindChange && (
          <div className="lib-find-wrap" role="search" data-testid="library-find-box">
            <Icon name="search" size={16} />
            <input
              ref={findInputRef}
              type="search"
              className="lib-find-input"
              value={p.findQuery ?? ""}
              placeholder={t("libui.find.placeholder")}
              aria-label={t("libui.find.label")}
              data-testid="library-find"
              onChange={(e) => p.onFindChange?.(e.target.value)}
              onCompositionStart={() => {
                findComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                findComposingRef.current = false;
                findCompEndAtRef.current = Date.now();
              }}
              onKeyDown={(e) => {
                if (composing(e) || findComposingRef.current) return;
                // Guard WebKit/Safari quirk where cancelling an IME composition with Escape fires compositionend just before keydown.
                if (e.key === "Escape" && Date.now() - findCompEndAtRef.current < 80) return;
                if (e.key === "Escape" && (p.findQuery ?? "").length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  p.onFindChange?.("");
                }
              }}
            />
            {(p.findQuery ?? "").length > 0 && (
              <button
                type="button"
                className="lib-find-clear"
                aria-label={t("libui.find.clear")}
                data-testid="library-find-clear"
                onClick={() => {
                  p.onFindChange?.("");
                  findInputRef.current?.focus();
                }}
              >
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        )}
        {why !== null && (
          <div className="art-why" role="note" data-testid="art-why" data-state={p.state.kind}>
            <span>{why}</span>
            {p.state.kind === "switched_off" && (
              <button type="button" className="btn ghost" onClick={p.onSettings} data-testid="art-open-settings">
                {t("art.why.openSettings")}
              </button>
            )}
            {p.state.kind === "failed" && (
              <button type="button" className="btn ghost" onClick={p.onRetry} data-testid="art-retry">
                {t("art.retry")}
              </button>
            )}
          </div>
        )}
        {p.picking && (
          <PickPanel pick={p.picking} onPick={p.onPick ?? (() => {})} onNext={p.onPickNext ?? (() => {})} onCancel={p.onPickCancel ?? (() => {})} onSettings={p.onSettings} />
        )}
        {p.ask && <AskPanel ask={p.ask} busy={p.busy} nowMs={p.nowMs} onAnswer={p.onAnswer} skills={p.skills} />}
        {p.error && (
          <p className="art-msg err" role="alert" data-testid="art-error">
            {p.error}
          </p>
        )}
        {p.notice && (
          <p className="art-msg ok" role="status" data-testid="art-notice">
            {p.notice}
          </p>
        )}
        {p.made}
        {p.sellersOverview}
        {(p.sellerPayout || p.parcels || p.disputes) && (
          <div
            className="sellers-tabpanel"
            {...(p.sellersOverview
              ? {
                  id: "sellers-tabpanel",
                  role: "tabpanel" as const,
                  "aria-labelledby": `sellers-tab-${activeSellersTab}`,
                  "data-testid": "sellers-tabpanel",
                }
              : {})}
          >
            {p.sellerPayout && (
              <div hidden={activeSellersTab !== "all" && activeSellersTab !== "money"}>{p.sellerPayout}</div>
            )}
            {p.parcels && (
              <div hidden={activeSellersTab !== "all" && activeSellersTab !== "parcels"}>{p.parcels}</div>
            )}
            {p.disputes && (
              <div hidden={activeSellersTab !== "all" && activeSellersTab !== "disputes"}>{p.disputes}</div>
            )}
          </div>
        )}
        {ready && p.links.length === 0 && (
          <Empty
            icon={<MenuIcon row="artifacts" />}
            title={t("art.none")}
            text={t("art.noneText")}
            testId="artifacts-empty"
            action={
              <button type="button" className="btn dark" disabled={!canShare} onClick={p.onShare} data-testid="art-empty-share">
                {t("art.share")}
              </button>
            }
          />
        )}
        {ready && p.links.length > 0 && (
          <section aria-labelledby="art-links-h">
            <div className="band" id="art-links-h">
              {t("art.links")}
            </div>
            {visibleLinks.length === 0 && trimmedQuery ? (
              <p className="art-warn" role="status" data-testid="art-links-nomatch">
                {t("libui.find.noLinks", { query: trimmedQuery })}
              </p>
            ) : (
            <ul className="rows" data-testid="art-links" data-arrive="artifacts" data-arrive-rows=":scope > li">
              {visibleLinks.map((link) => (
                <li key={link.id} className="rowl" data-testid="art-link" data-id={link.id}>
                  <span className="grow">
                    <span className="l1">{link.title}</span>
                    <span className="l2">
                      {[kindText(link.kind), sizeText(link.bytes), madeText(link.createdAt, p.nowMs)].join(" · ")}
                    </span>
                    <span className="l2 art-url" data-testid="art-link-url">
                      {link.url ?? t("art.noUrl")}
                    </span>
                  </span>
                  {link.url && (
                    <>
                      <button type="button" className="btn ghost" disabled={p.busy} onClick={() => p.onOpen(link)} aria-label={`${t("art.open")}: ${link.title}`} data-testid="art-open">
                        {t("art.open")}
                      </button>
                      <button type="button" className="btn ghost" disabled={p.busy} onClick={() => p.onCopy(link)} aria-label={`${t("art.copy")}: ${link.title}`} data-testid="art-copy">
                        {p.copied === link.id ? t("art.copied") : t("art.copy")}
                      </button>
                    </>
                  )}
                  <button type="button" className="btn ghost" disabled={p.busy || p.ask !== null || p.held === true} onClick={() => p.onRemove(link)} aria-label={`${t("art.remove")}: ${link.title}`} data-testid="art-remove">
                    {t("art.remove")}
                  </button>
                </li>
              ))}
            </ul>
            )}
          </section>
        )}
      </div>
    </MenuPageFrame>
  );
}

/** How long "Copied" shows on a row. */
const COPIED_MS = 2000;

/** Where the page stands before anything is sent: the Settings switch first, then the runtime, then the sign-in, which is
 *  `reading` while the keychain has not said yet, so nobody is told to sign in who is signed in. */
export function gate(publish: boolean, practice: boolean, signIn: { kind: string } | null): ArtifactsState | null {
  if (!publish) return { kind: "switched_off" };
  if (practice) return { kind: "practice" };
  if (signIn === null || signIn.kind === "loading" || signIn.kind === "signing_in") return { kind: "reading" };
  if (signIn.kind !== "signed_in") return { kind: "signed_out" };
  return null;
}

export function ArtifactsPage() {
  const settings = useArtifactSettings();
  // The shop the switcher shows: its links are the ones listed, read again when it changes.
  const viewing = useStore().shops.current;
  useUnreadVersion();
  const unreadShopId = viewing ?? "local";
  const setting = startedRuntime();
  const kind = runtimeKind(setting);
  const origin = kind === "http" && setting.mode === "connected" ? setting.origin : null;
  const signIn = useSignIn(origin);
  const offline = useShowingCache();
  // Links are made only through the API: Practice, and the WebSocket bridge used in development, have none to make.
  const before = gate(settings.publish, kind !== "http" || origin === null, signIn);
  const blocked = before?.kind ?? null;
  const [state, setState] = useState<ArtifactsState>({ kind: "reading" });
  const [links, setLinks] = useState<ArtifactLink[]>([]);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [ask, setAsk] = useState<ArtifactAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [picking, setPicking] = useState<SkillPick | null>(null);
  const [shownFile, setShownFile] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState<string[]>([]);
  // Inline Stop sharing state for links on made items (item 1132b), keyed by workspace and guarded by scope generation.
  const [linkStop, setLinkStop] = useState<LinkStopState | null>(null);
  const [linkNotice, setLinkNotice] = useState<LinkNotice>(null);
  // The review record is outside React; this counts its changes so the page draws them.
  const [, setReviewed] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const removalIntent = useRef<RemovalIntent | null>(null);
  const stopIntent = useRef<RemovalIntent | null>(null);
  const stopNeedsFresh = useRef(false);
  const loadGen = useRef(0);
  const scopeGen = useRef(0);
  // Last-known links per workspace so offline mode keeps marks honest and workspace switches never cross-contaminate.
  const linksByShop = useRef(
    new Map<string, { shop: string; publishing: Publishing; skillPublishing?: Publishing; links: ArtifactLink[] }>(),
  );
  const askRef = useRef<ArtifactAsk | null>(null);
  askRef.current = ask;
  const linkStopRef = useRef<LinkStopState | null>(null);
  linkStopRef.current = linkStop;
  const storeState = useStore();
  const bots = storeState.bots;
  const shops = storeState.shops;
  const revisionAuthorized = shops?.list ? !helpedShop(shops) : true;
  const reviewerName = shops?.list?.find((s) => s.id === viewing)?.owner ?? "";
  // What the team made (item 237q): read for the workspace shown, again when it changes; a read for the one before is dropped.
  const [made, setMade] = useState<MadeState>({ kind: "reading" });
  const [chip, setChip] = useState<MadeChip>("all");
  // whose work the list shows (item 381b); the workspace's, like the kind above, so both start afresh with another one
  const [who, setWho] = useState<string | null>(null);
  // unified "Find something" search query across Library (item 381c), reset on workspace change or sign-out
  const [findQuery, setFindQuery] = useState("");
  // Online sellers hub state (item U12): section view tab + live workspace-keyed owner-only summaries
  const [sellersTab, setSellersTab] = useState<SellersTab>("all");
  const [moneySummary, setMoneySummary] = useState<MoneyHubSummary | null>(null);
  const [parcelsSummary, setParcelsSummary] = useState<ParcelsHubSummary | null>(null);
  const [disputeSnapshot, setDisputeSnapshot] = useState<DisputesHubSnapshot | null>(null);
  const [openDisputeReq, setOpenDisputeReq] = useState<{ readonly id: string; readonly seq: number } | null>(null);
  const [sellersNowMs, setSellersNowMs] = useState(() => Date.now());
  const disputePhase = useSyncExternalStore(onDisputeSessionChange, disputeSessionPhase, disputeSessionPhase);
  const sellerScope = resolveSellerScope(shops, kind === "http");
  const sellersHubOwner = disputePhase === "active" && !sellerScope.pending && sellerScope.owner;
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [madeCopied, setMadeCopied] = useState(false);
  const [madeNote, setMadeNote] = useState<string | null>(null);
  const [revThreads, setRevThreads] = useState<Record<string, ResultRevisionThread>>({});
  const [revNotice, setRevNotice] = useState<ResultRevisionNotice | null>(null);
  const [revCompare, setRevCompare] = useState<{ readonly itemId: string; readonly leftRev: number; readonly rightRev: number } | null>(null);
  const [salesSnapshots, setSalesSnapshots] = useState<Record<string, SalesReportSnapshot>>({});
  const [promoStates, setPromoStates] = useState<Record<string, PromoDraftState>>({});
  const loader = useRef<MadeLoader | null>(null);
  // The newest Copy: its feedback is applied only while it is still the one, and a new selection, a filter, a reload or leaving the page
  // makes it stale, so "Copied" is never shown on an item the clipboard does not hold (CodeRabbit on #863). A reload the list starts by
  // itself (a Show more that met another collection) is one too: the item under the same id may now hold another draft (#915).
  const copyGen = useRef(0);
  loader.current ??= new MadeLoader((after) => getStore().actions.madeList(after), setMade, () => {
    copyGen.current += 1;
    setMadeCopied(false);
    setMadeNote(null);
  });
  // An item's Rename, Download and Delete (item 237q2): each change is the controller's, dropped on a workspace switch or unmount.
  const [change, setChange] = useState<{ state: ChangeState; note: ChangeNote }>({ state: { kind: "idle" }, note: null });
  const changes = useRef<MadeChanges | null>(null);
  changes.current ??= new MadeChanges({
    rename: (p) => getStore().actions.madeRename(p),
    removal: (p) => getStore().actions.madeRemoval(p),
    decide: (approval, approve) => getStore().actions.madeRemovalDecision(approval, approve),
    remove: (ask) => getStore().actions.madeRemove(ask),
    save: (name, ext, text) => saveText(name, ext, text),
    renamed: (shop, id, name) => loader.current?.renamed(shop, id, name),
    removed: (shop, id) => {
      loader.current?.removed(shop, id);
      // If an inline link Stop sharing ask was open for the deleted item, withdraw it so it cannot linger without a Keep button.
      if (linkStopRef.current && linkStopRef.current.madeId === id) {
        const held = stopIntent.current;
        stopIntent.current = null;
        stopNeedsFresh.current = false;
        setLinkStop(null);
        if (held) void held.cancel().catch(() => undefined);
      }
      // The canvas goes with the deleted item, so focus goes to the list's row that takes focus, never lost to the page.
      setOpenItem((open) => (open === id ? null : open));
      requestAnimationFrame(() => madeFocusAfterDelete()?.focus());
    },
    reload: () => void loader.current?.reload(),
    onChange: (state, note) => setChange({ state, note }),
  });
  // The workspace a Share… began for, read again after its ask is opened; and where focus goes back when its ask closes.
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  const shareOpener = useRef<HTMLElement | null>(null);
  const madeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const l = loader.current;
    if (!l) return;
    setChip("all");
    setWho(null);
    setFindQuery("");
    setOpenItem(null);
    setMadeNote(null);
    setMadeCopied(false);
    copyGen.current += 1;
    void l.reload();
    const c = changes.current;
    return () => {
      copyGen.current += 1;
      l.drop();
      // A rename or a removal ask of the workspace shown before is dropped with it, the ask settled no.
      c?.reset();
    };
    // Read again for another workspace, and when the sign-in or the switch changes, so nothing read before a sign-out stays shown.
  }, [viewing, blocked]);

  // Clear stale seller hub state from a previous workspace or on sign-out without wiping a fresh snapshot
  // emitted for the active workspace in the same commit (child effects run before parent effects).
  useEffect(() => {
    setSellersTab("all");
    setOpenDisputeReq(null);
    if (disputePhase !== "active") {
      setMoneySummary(null);
      setParcelsSummary(null);
      setDisputeSnapshot(null);
      return;
    }
    const ws = sellerScope.workspace;
    setMoneySummary((prev) => (prev && prev.workspace === ws ? prev : null));
    setParcelsSummary((prev) => (prev && prev.workspace === ws ? prev : null));
    setDisputeSnapshot((prev) => (prev && prev.workspace === ws ? prev : null));
  }, [sellerScope.workspace, disputePhase]);

  // Keep the Online sellers urgent banner and countdown summary fresh every minute while visible.
  useEffect(() => {
    if (!sellersHubOwner) return;
    setSellersNowMs(Date.now());
    const id = setInterval(() => setSellersNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [sellersHubOwner]);

  // If team chat routes the user to Money Received, ensure the Money Received section is visible.
  useEffect(() => subscribeMoneyReceivedOpen(() => setSellersTab("all")), []);

  // Focus goes back to the Share… that opened an ask once the ask closes, whichever way it closed.
  useEffect(() => {
    if (ask !== null || !shareOpener.current) return;
    const el = shareOpener.current;
    shareOpener.current = null;
    if (el.isConnected) el.focus();
    // The opener went with the canvas it was on (closed while the ask was open), and a closed ask removed the control that held the focus:
    // a row of the list, else the chosen filter chip, takes it unless the person already moved on (CodeRabbit on #863).
    else focusIfLost(madeFocusFallback());
  }, [ask]);

  const load = useCallback(async (): Promise<{ ok: true; shop: string; links: ArtifactLink[] } | { ok: false; code: string }> => {
    // Read again at the moment of sending: the switch may have gone off since the page drew.
    if (!artifactSettings().publish) return { ok: false, code: "switched_off" };
    const gen = ++loadGen.current;
    const scope = scopeGen.current;
    const at = viewingRef.current;
    try {
      const r = await getStore().actions.artifactsList();
      if (gen !== loadGen.current || scope !== scopeGen.current || viewingRef.current !== at) {
        return { ok: false, code: "stale" };
      }
      const page = linkPage(r.links);
      if (at !== null) {
        linksByShop.current.set(at, {
          shop: r.shop,
          publishing: r.publishing,
          skillPublishing: r.skillPublishing,
          links: page,
        });
      }
      setLinks(page);
      setRefreshFailed(false);
      setState({ kind: "ready", shop: r.shop, publishing: r.publishing, skillPublishing: r.skillPublishing });
      // If a non-busy inline removal ask points to a link the fresh list no longer holds, withdraw it so the ask never orphans.
      if (linkStopRef.current && linkStopRef.current.phase !== "busy" && !page.some((l) => l.id === linkStopRef.current!.link.id)) {
        void stopIntent.current?.cancel().catch(() => undefined);
        stopIntent.current = null;
        stopNeedsFresh.current = false;
        setLinkStop(null);
      }
      return { ok: true, shop: r.shop, links: page };
    } catch (e) {
      if (gen !== loadGen.current || scope !== scopeGen.current || viewingRef.current !== at) {
        return { ok: false, code: "stale" };
      }
      const err = e as { code?: string; message?: string };
      const code = err.code ?? "unavailable";
      if (code === "owner_only") {
        if (at !== null) linksByShop.current.delete(at);
        setLinks([]);
        setRefreshFailed(false);
        setState({ kind: "failed", code: "owner_only", message: err.message || t("art.err.ownerOnly") });
        return { ok: false, code };
      }
      const cached = at !== null ? linksByShop.current.get(at) : undefined;
      if (cached) {
        // Keep the last-known links for this workspace rather than wiping a good list on a failed refresh.
        setLinks(cached.links);
        setRefreshFailed(true);
        setState((cur) =>
          cur.kind === "ready"
            ? cur
            : { kind: "ready", shop: cached.shop, publishing: cached.publishing, skillPublishing: cached.skillPublishing },
        );
      } else {
        setLinks([]);
        setRefreshFailed(false);
        setState({ kind: "failed", code, message: err.message || t("art.err.unavailable") });
      }
      return { ok: false, code };
    }
  }, []);

  useEffect(() => {
    // Another shop, or the switch or sign-in gone: invalidate pending reads and withdraw any open ask so it settles nothing.
    scopeGen.current += 1;
    loadGen.current += 1;
    const open = askRef.current;
    if (open) {
      if (open.kind === "remove") {
        void removalIntent.current?.cancel().catch(() => undefined);
        removalIntent.current = null;
      } else void withdrawArtifactAsk(open.id);
      setAsk(null);
      setBusy(false);
    }
    if (stopIntent.current) {
      void stopIntent.current.cancel().catch(() => undefined);
      stopIntent.current = null;
    }
    stopNeedsFresh.current = false;
    setLinkStop(null);
    setLinkNotice(null);
    setRefreshFailed(false);
    setPicking(null);
    setError(null);
    setNotice(null);
    setRevThreads({});
    setRevNotice(null);
    setRevCompare(null);
    setSalesSnapshots({});
    if (blocked !== null) {
      if (blocked === "signed_out" || blocked === "switched_off" || blocked === "practice") {
        linksByShop.current.clear();
      }
      setLinks([]);
      return;
    }
    setLinks([]);
    setState({ kind: "reading" });
    void load();
  }, [blocked, viewing, load]);

  // Refresh the current workspace's links when the connection comes back after offline mode.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && blocked === null) void load();
    wasOffline.current = offline;
  }, [offline, blocked, load]);

  // An ask left open when the page goes away is taken back, so no later answer settles it.
  useEffect(() => () => {
    scopeGen.current += 1;
    loadGen.current += 1;
    if (askRef.current?.kind === "remove") void removalIntent.current?.cancel().catch(() => undefined);
    else if (askRef.current) void withdrawArtifactAsk(askRef.current.id);
    removalIntent.current = null;
    if (stopIntent.current) void stopIntent.current.cancel().catch(() => undefined);
    stopIntent.current = null;
    if (timer.current) clearTimeout(timer.current);
    if (madeTimer.current) clearTimeout(madeTimer.current);
  }, []);

  const shown: ArtifactsState = before ?? state;
  const shop = shown.kind === "ready" ? shown.shop : null;

  const madeLinksState: MadeLinksState = (() => {
    if (before !== null) return { kind: "none" };
    if (shown.kind === "reading") return { kind: "reading" };
    if (shown.kind === "failed") {
      return shown.code === "owner_only" ? { kind: "owner_only" } : { kind: "failed" };
    }
    if (shown.kind === "ready") {
      return {
        kind: "ready",
        shop: shown.shop,
        links,
        lastKnown: offline || refreshFailed,
        ...(refreshFailed && !offline ? { checkFailed: true } : {}),
      };
    }
    return { kind: "none" };
  })();

  const openLinkRemoval = (targetShop: string, link: ArtifactLink) => {
    const plan: RemovePlan = { shop: targetShop, id: link.id, title: link.title, url: link.url };
    const actions = getStore().actions;
    return new RemovalIntent({
      open: () => actions.artifactsRemoval(plan),
      decide: (approval, approve) => actions.artifactsRemovalDecision(approval, approve).then(() => undefined),
    });
  };

  const forgetLink = (at: string | null, linkId: string) => {
    setLinks((cur) => withoutLinkId(cur, linkId));
    if (at !== null) {
      const cached = linksByShop.current.get(at);
      if (cached) linksByShop.current.set(at, { ...cached, links: withoutLinkId(cached.links, linkId) });
    }
  };

  const startLinkStop = (item: MadeItem, link: ArtifactLink) => {
    if (offline || ask || busy || picking || linkStopRef.current || changes.current?.state.kind !== "idle" || madeLinksState.kind !== "ready") return;
    setLinkNotice(null);
    setError(null);
    setNotice(null);
    stopNeedsFresh.current = false;
    stopIntent.current = openLinkRemoval(madeLinksState.shop, link);
    setLinkStop({
      shop: madeLinksState.shop,
      madeId: item.id,
      madeTitle: item.title,
      link,
      phase: "confirm",
      error: null,
      errorCount: 0,
    });
  };

  const cancelLinkStop = () => {
    const cur = linkStopRef.current;
    if (!cur || cur.phase === "busy") return;
    const held = stopIntent.current;
    stopIntent.current = null;
    stopNeedsFresh.current = false;
    setLinkStop(null);
    if (held) void held.cancel().catch(() => undefined);
  };

  const confirmLinkStop = async () => {
    const cur = linkStopRef.current;
    if (!cur || !stopIntent.current || cur.phase === "busy" || offline) return;
    // Clear any prior notice before sending so a repeated identical failure announces again in the polite live region.
    setLinkNotice(null);
    const held = stopNeedsFresh.current
      ? openLinkRemoval(cur.shop, cur.link)
      : intentAfterFailure(stopIntent.current, () => openLinkRemoval(cur.shop, cur.link));
    stopIntent.current = held;
    stopNeedsFresh.current = false;
    const scope = scopeGen.current;
    const at = viewingRef.current;
    const linkId = cur.link.id;
    const madeId = cur.madeId;
    const madeTitle = cur.madeTitle;
    const linkCreatedAt = cur.link.createdAt;
    setLinkStop((s) => (s && s.link.id === linkId ? { ...s, phase: "busy", error: null } : s));
    try {
      const done = await held.perform(
        () => stopIntent.current === held && scopeGen.current === scope && viewingRef.current === at,
        (approval) => getStore().actions.artifactsRemove(approval.id),
      );
      if (!done) {
        if (held.consumed && scopeGen.current === scope && viewingRef.current === at) await load();
        return;
      }
      if (scopeGen.current !== scope || viewingRef.current !== at) return;
      stopIntent.current = null;
      stopNeedsFresh.current = false;
      setLinkStop(null);
      const before = at !== null ? (linksByShop.current.get(at)?.links ?? links) : links;
      const othersRemain = linksOf(withoutLinkId(before, linkId), madeId).length > 0;
      forgetLink(at, linkId);
      setLinkNotice({
        kind: "ok",
        text: othersRemain
          ? t("made.links.stoppedOne", { title: madeTitle, when: linkWhenText(linkCreatedAt, Date.now()) })
          : t("shr.stopped", { title: madeTitle }),
      });
      await load();
    } catch (e) {
      if (stopIntent.current !== held || scopeGen.current !== scope || viewingRef.current !== at) return;
      if (isNotFoundError(e)) {
        // `not_found` can also mean the workspace is no longer one of the person's (`target()` in http/artifacts.ts),
        // so re-read first and drop the link / say "already stopped elsewhere" only if the fresh list confirms it is gone.
        let reread: Awaited<ReturnType<typeof load>> = { ok: false, code: "unavailable" };
        await reloadThenReport(
          async () => {
            reread = await load();
          },
          () => {
            if (stopIntent.current !== held || scopeGen.current !== scope || viewingRef.current !== at) return;
            if (reread.ok && !reread.links.some((l) => l.id === linkId)) {
              stopIntent.current = null;
              stopNeedsFresh.current = false;
              setLinkStop(null);
              forgetLink(at, linkId);
              setLinkNotice({ kind: "ok", text: t("made.links.alreadyStopped") });
              return;
            }
            stopNeedsFresh.current = true;
            const msg = stopErrorText(e);
            setLinkStop((s) =>
              s && s.link.id === linkId ? { ...s, phase: "error", error: msg, errorCount: s.errorCount + 1 } : s,
            );
            setLinkNotice({ kind: "err", text: msg });
          },
          e,
        );
        return;
      }
      if (isUnknownStopOutcome(e) || held.consumed) {
        let reread: Awaited<ReturnType<typeof load>> = { ok: false, code: "unavailable" };
        await reloadThenReport(
          async () => {
            reread = await load();
          },
          () => {
            if (stopIntent.current !== held || scopeGen.current !== scope || viewingRef.current !== at) return;
            if (reread.ok && !reread.links.some((l) => l.id === linkId)) {
              stopIntent.current = null;
              stopNeedsFresh.current = false;
              setLinkStop(null);
              setLinkNotice({ kind: "ok", text: t("made.links.confirmedStopped") });
              return;
            }
            const msg = t("made.links.errUnknown");
            setLinkStop((s) =>
              s && s.link.id === linkId ? { ...s, phase: "error", error: msg, errorCount: s.errorCount + 1 } : s,
            );
            setLinkNotice({ kind: "err", text: msg });
          },
          e,
        );
        return;
      }
      if (isTerminalApprovalError(e)) stopNeedsFresh.current = true;
      const msg = stopErrorText(e);
      setLinkStop((s) =>
        s && s.link.id === linkId ? { ...s, phase: "error", error: msg, errorCount: s.errorCount + 1 } : s,
      );
      setLinkNotice({ kind: "err", text: msg });
    }
  };

  const picked = async (chosen: File | undefined) => {
    if (!chosen || shop === null || blockedReason(shown) !== null || ask || linkStopRef.current) return;
    setError(null);
    setNotice(null);
    const made = await planFromFile(chosen, shop);
    if (!made.ok) {
      setError(made.message);
      return;
    }
    setAsk({ kind: "share", id: await askToShare(made.plan), plan: made.plan });
  };

  /** Share skills as a link: why nothing can be chosen yet, or the person's own skills to choose from. Reads only this Mac. */
  const shareSkills = async () => {
    if (shop === null || ask || busy || picking || linkStopRef.current) return;
    setError(null);
    setNotice(null);
    const host = getHost();
    const skillPublishing = shown.kind === "ready" ? (shown.skillPublishing ?? "feature_disabled") : "feature_disabled";
    if (!artifactSettings().skills) return setPicking({ step: "blocked", why: t("skl.why.switchedOff"), settings: true });
    if (skillPublishing !== "on") {
      return setPicking({ step: "blocked", why: skillPublishing === "artifact_origin_not_configured" ? t("art.why.noOrigin") : t("skl.why.featureOff"), settings: false });
    }
    if (!host.agentConfig || !host.skillBundleRead) return setPicking({ step: "blocked", why: t("skl.why.noShell"), settings: false });
    setPicking({ step: "reading" });
    const configs = await host.agentConfig().catch(() => null);
    setPicking({ step: "choose", skills: ownSkills(configs ?? []), chosen: [] });
  };

  /** The chosen skills read by the shell, then the ask, or every reason they cannot be published. */
  const pickNext = async () => {
    const host = getHost();
    if (picking?.step !== "choose" || shop === null || !host.skillBundleRead) return;
    const chosen = picking.skills.filter((s) => picking.chosen.includes(ownSkillKey(s)));
    setPicking({ step: "reading" });
    const reads: ReadSkill[] = [];
    const lines: string[] = [];
    for (const agent of ["claude", "codex"] as const) {
      const folders = chosen.filter((s) => s.agent === agent).map((s) => s.folder);
      if (!folders.length) continue;
      try {
        reads.push(...(await host.skillBundleRead(agent, folders)));
      } catch (e) {
        const [why, folder] = String(e instanceof Error ? e.message : e).split(":");
        lines.push(bundleWords({ reason: why ?? "", skill: folder }));
      }
    }
    if (artifactSettings().skills === false) return setPicking(null);
    const made = lines.length ? { ok: false as const, lines, leftOut: [] } : planFromReads(reads, shop);
    if (!made.ok) return setPicking({ step: "refused", lines: made.lines, leftOut: made.leftOut });
    const id = await askToShareSkills(made.plan);
    setPicking(null);
    setShownFile(null);
    setLeftOut(made.leftOut);
    setAsk({ kind: "skills", id, plan: made.plan });
  };

  const review = ask?.kind === "skills" ? reviewOf(ask.id) : null;

  /** Share… on something the team made: the publish ask, showing exactly the page it would be, or why it cannot be asked now.
   *  In Practice the ask is shown with its Yes off. Nothing is published here: only a yes to the ask reaches the runtime. */
  const shareMade = async (item: MadeItem) => {
    if (ask || busy || picking || linkStopRef.current || made.kind !== "ready") return;
    setMadeNote(null);
    setError(null);
    setNotice(null);
    const practice = shown.kind === "practice";
    const why = blockedReason(shown);
    if (why !== null && !practice) return setMadeNote(why);
    // The links and the list must be the same workspace's: a page of one is never published as the other's.
    const target = practice ? made.shop : shop;
    if (target === null || (made.shop !== null && made.shop !== target)) return setMadeNote(t("made.err.moved"));
    const plan = sharePlanOf(item, target);
    if (!plan) return;
    const refused = shareRefusal(plan);
    if (refused) return setMadeNote(refusal(refused).message);
    const at = viewingRef.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const id = await askToShare(plan);
    // The workspace changed, or another ask opened, while this one was opened: it is taken back, so it can settle nothing.
    if (viewingRef.current !== at || askRef.current !== null) {
      void withdrawArtifactAsk(id);
      return;
    }
    shareOpener.current = opener;
    setAsk({ kind: "share", id, plan, ...(practice ? { practice: true } : {}) });
  };

  const copyMade = (item: MadeItem) => {
    const text = copyText(item);
    if (text === null) return;
    setMadeNote(null);
    const at = viewingRef.current;
    const mine = ++copyGen.current;
    const done = (ok: boolean) => {
      if (viewingRef.current !== at || copyGen.current !== mine) return;
      if (!ok) return setMadeNote(t("made.copyFailed"));
      setMadeCopied(true);
      if (madeTimer.current) clearTimeout(madeTimer.current);
      madeTimer.current = setTimeout(() => setMadeCopied(false), COPIED_MS);
    };
    const clip = navigator.clipboard;
    if (!clip) return done(false);
    void clip.writeText(text).then(() => done(true), () => done(false));
  };

  const answer = async (yes: boolean) => {
    if (!ask || busy) return;
    setBusy(true);
    setError(null);
    if (ask.kind === "remove") {
      const intent = removalIntent.current;
      try {
        if (!intent) throw new Error(t("art.err.askRefused"));
        if (yes) {
          const done = await intent.perform(() => removalIntent.current === intent,
            approval => getStore().actions.artifactsRemove(approval.id));
          if (!done) return;
          forgetLink(viewingRef.current, ask.plan.id);
          setNotice(t("art.removed"));
        } else {
          await intent.cancel();
          if (removalIntent.current !== intent) return;
        }
        removalIntent.current = null;
        setAsk(null);
        setBusy(false);
        if (yes) await load();
        return;
      } catch (e) {
        if (removalIntent.current !== intent) return;
        setError((e as Error).message || t("rt.change.refused"));
      }
      setBusy(false);
      return;
    }
    const settled = await answerArtifactAsk(ask.id, yes);
    if (!settled.ok && settled.refused === "not_reviewed") {
      // The ask stays open: every file still has to be looked at first.
      setBusy(false);
      setError(t("skl.err.notReviewed"));
      return;
    }
    if (!settled.ok) {
      setAsk(null);
      setBusy(false);
      setError(t("art.err.askRefused"));
      return;
    }
    if (!yes) {
      setAsk(null);
      setBusy(false);
      return;
    }
    try {
      if (ask.kind === "share") {
        await getStore().actions.artifactsPublish(ask.id);
        setNotice(t("art.published"));
      } else if (ask.kind === "skills") {
        await getStore().actions.artifactsPublishSkills(ask.id);
        setNotice(t("skl.published"));
      }
    } catch (e) {
      setError((e as Error).message || t("rt.change.refused"));
    }
    setAsk(null);
    setBusy(false);
    await load();
  };

  const memberLabel = useCallback(
    (bot: string) => bots.find((b) => b.name === bot)?.display_name || memberName(bot),
    [bots],
  );

  // Hydrate workspace-scoped revision metadata for loaded items and sync accepted versions back to result links.
  useEffect(() => {
    if (made.kind !== "ready") return;
    const next: Record<string, ResultRevisionThread> = {};
    for (const item of made.items) {
      const hydrated = hydrateRevisionThreadForItem(unreadShopId, item, memberLabel(item.who), {
        authorized: revisionAuthorized,
      });
      next[item.id] = hydrated;
      if (hydrated.acceptedRev !== null && hydrated.revisions.length > 1) {
        syncThreadAcceptanceToLinks(hydrated);
      }
    }
    setRevThreads(next);
  }, [made, unreadShopId, memberLabel, revisionAuthorized]);

  const threadForItem = (item: MadeItem): ResultRevisionThread =>
    revThreads[item.id] ??
    hydrateRevisionThreadForItem(unreadShopId, item, memberLabel(item.who), { authorized: revisionAuthorized });

  const openChatForItem = (item: MadeItem) => {
    const c = item.chat;
    if (!c) return;
    const store = getStore();
    const at = store.getState().shops.current;
    // The job opens beside the chat only if the workspace it belongs to is still the one shown once the chat loaded.
    const chat = store.actions.selectBot(c.bot);
    // selectBot changes the view before it awaits its reads. What the canvas and the chat show right after that is this press's
    // own view; if the person opened another job or chat while the reads waited, this one no longer applies and opens nothing
    // over it (CodeRabbit on #863).
    const own = store.getState();
    void chat.then(() => {
      const now = store.getState();
      if (c.job && now.shops.current === at && now.selectedBot === own.selectedBot && now.ui.canvas === own.ui.canvas) store.actions.openJob(c.job);
    });
  };

  const requestItemRevision = (item: MadeItem, note: string) => {
    if (!revisionAuthorized) return;
    const now = Date.now();
    const cur = threadForItem(item);
    const req = requestRevisionChange(cur, { note, actor: reviewerName, at: now });
    if (!req.ok) return;
    const baseText = cur.revisions[cur.revisions.length - 1]?.previewText ?? formatMadePreview(item.body) ?? item.title;
    const applied = applyRevisionResponse(req.state, {
      shopId: unreadShopId,
      rev: req.nextRev,
      summary: req.cleanNote,
      previewText: baseText ? `${baseText}\n\n${req.cleanNote}` : req.cleanNote,
      author: memberLabel(item.who),
      requestNote: req.cleanNote,
      at: now + 1,
    });
    const updated = applied.state;
    rememberRevisionThread(unreadShopId, updated);
    setRevThreads((prev) => ({ ...prev, [item.id]: updated }));
    if (applied.applied) {
      setRevCompare({ itemId: item.id, leftRev: cur.acceptedRev ?? cur.latestUsableRev, rightRev: applied.revision.rev });
      setRevNotice({ itemId: item.id, kind: "ok", text: t("made.rev.notice.created", { v: applied.revision.label }) });
    }
  };

  const acceptItemRevision = (item: MadeItem, targetRev: number, seenLatestRev: number) => {
    if (!revisionAuthorized) return;
    const cur = threadForItem(item);
    const outcome = acceptRevision(cur, {
      shopId: unreadShopId,
      targetRev,
      seenLatestRev,
      reviewer: reviewerName,
      at: Date.now(),
    });
    rememberRevisionThread(unreadShopId, outcome.state);
    setRevThreads((prev) => ({ ...prev, [item.id]: outcome.state }));
    if (outcome.ok) {
      syncThreadAcceptanceToLinks(outcome.state);
      const label = versionLabelOf(outcome.acceptedRev);
      setRevNotice({
        itemId: item.id,
        kind: "ok",
        text: outcome.status === "already_accepted"
          ? t("made.rev.notice.alreadyAccepted", { v: label })
          : t("made.rev.notice.accepted", { v: label }),
      });
      return;
    }
    if (outcome.status === "stale_decision") {
      setRevCompare({ itemId: item.id, ...outcome.openCompare });
      setRevNotice({
        itemId: item.id,
        kind: "warn",
        text: t("made.rev.notice.staleDecision", { latest: versionLabelOf(outcome.state.latestRev) }),
      });
    }
  };

  const returnSourceForItem = (item: MadeItem) => {
    const cur = threadForItem(item);
    const ev = resolveSourceEvidence(cur, { shopId: unreadShopId, authorized: revisionAuthorized });
    if (!ev.canReturn) return;
    openChatForItem(item);
  };

  const activeShopName =
    (shops?.list && storeState.ui?.shop ? viewedShopName(storeState).trim() : "") || t("shops.aShop");

  const salesReportForItem = (item: MadeItem): SalesReportSnapshot | null => {
    if (!isSalesSummaryItem(item)) return null;
    const cached = salesSnapshots[item.id] ?? readSalesSnapshot(unreadShopId, item.id);
    if (cached && cached.shopId === unreadShopId) {
      return { ...cached, authorized: revisionAuthorized, offline: cached.offline || offline };
    }
    const seeded = createSyntheticSalesSnapshot(unreadShopId, activeShopName, item.id, {
      authorized: revisionAuthorized,
      offline,
    });
    return seeded;
  };

  const refreshSalesReport = (item: MadeItem) => {
    if (!isSalesSummaryItem(item)) return;
    const prev = salesSnapshots[item.id] ?? readSalesSnapshot(unreadShopId, item.id) ?? salesReportForItem(item);
    const base = createSyntheticSalesSnapshot(unreadShopId, activeShopName, item.id, {
      authorized: revisionAuthorized,
    });
    const isOfflineNow = offline || (typeof navigator !== "undefined" && navigator.onLine === false);
    const next = isOfflineNow
      ? applySalesRefreshResult(prev, base, { ok: false, offline: true, reason: "offline" })
      : applySalesRefreshResult(prev, base, {
          ok: true,
          sources: base.sources,
          receipts: base.receipts,
          at: Date.now(),
          authorized: revisionAuthorized,
        });
    rememberSalesSnapshot(next);
    setSalesSnapshots((cur) => ({ ...cur, [item.id]: next }));
  };

  const initialPromoAuth = promoAuthorityOf(shops, unreadShopId, offline);
  const promoRole = initialPromoAuth.role;
  const promoAuthorized = initialPromoAuth.authorized;

  const promoStateForItem = (item: MadeItem): PromoDraftState | null => {
    if (!isPromoCopyItem(item)) return null;
    const cached = promoStates[item.id] ?? readPromoState(unreadShopId, item.id);
    if (cached && cached.shopId === unreadShopId) return cached;
    return createInitialPromoState(unreadShopId, item);
  };

  const commitPromoState = (next: PromoDraftState) => {
    rememberPromoState(next);
    setPromoStates((cur) => ({ ...cur, [next.madeId]: next }));
  };

  const livePromoAuthority = () => {
    const liveShops = getStore().getState().shops;
    const isOfflineNow = offline || (typeof navigator !== "undefined" && navigator.onLine === false);
    return promoAuthorityOf(liveShops, unreadShopId, isOfflineNow);
  };

  const acceptPromoDraft = (item: MadeItem) => {
    const cur = promoStateForItem(item);
    if (!cur) return;
    const { role, authorized } = livePromoAuthority();
    const out = acceptPrivateDraft(cur, { authorized, role, now: Date.now() });
    commitPromoState(out.state);
  };

  const revisePromoDraft = (item: MadeItem, text: string, imageVersion: string) => {
    const cur = promoStateForItem(item);
    if (!cur) return;
    const { role, authorized } = livePromoAuthority();
    const out = revisePrivateDraft(cur, { authorized, role, text, imageVersion, now: Date.now() });
    commitPromoState(out.state);
    if (out.ok && made.kind === "ready" && made.shop !== null) {
      loader.current?.updatedDraftText(made.shop, item.id, out.state.text);
    }
  };

  const openPromoPublish = (item: MadeItem, channel: PromoChannel, audience: PromoAudience) => {
    const cur = promoStateForItem(item);
    if (!cur) return;
    const { role, authorized } = livePromoAuthority();
    const out = openPublishReview(cur, { role, authorized, channel, audience, now: Date.now() });
    commitPromoState(out.state);
  };

  const confirmPromoPublish = (
    item: MadeItem,
    seen: { readonly seenRevision: number; readonly seenDraftRevision: number; readonly seenText: string; readonly seenImageVersion: string },
  ) => {
    const cur = promoStateForItem(item);
    if (!cur) return;
    const { role, authorized } = livePromoAuthority();
    const out = decidePublishReview(cur, {
      role,
      authorized,
      approve: true,
      seenRevision: seen.seenRevision,
      seenDraftRevision: seen.seenDraftRevision,
      seenText: seen.seenText,
      seenImageVersion: seen.seenImageVersion,
      decidedBy: reviewerName || "owner",
      now: Date.now(),
    });
    commitPromoState(out.state);
  };

  const declinePromoPublish = (
    item: MadeItem,
    seen: { readonly seenRevision: number; readonly seenDraftRevision: number; readonly seenText: string; readonly seenImageVersion: string },
  ) => {
    const cur = promoStateForItem(item);
    if (!cur) return;
    const { role, authorized } = livePromoAuthority();
    const out = decidePublishReview(cur, {
      role,
      authorized,
      approve: false,
      seenRevision: seen.seenRevision,
      seenDraftRevision: seen.seenDraftRevision,
      seenText: seen.seenText,
      seenImageVersion: seen.seenImageVersion,
      decidedBy: reviewerName || "owner",
      now: Date.now(),
    });
    commitPromoState(out.state);
  };

  const reconcilePromoPublish = (item: MadeItem, opId: string) => {
    const cur = promoStateForItem(item);
    if (!cur || !cur.review || cur.review.opId !== opId) return;
    const out = reconcilePublishOutcome(cur, {
      opId,
      approval: cur.review.approvalId,
      madeId: item.id,
      revision: cur.review.revision,
      draftRevision: cur.review.draftRevision,
      channel: cur.review.channel,
      audience: cur.review.audience,
      imageVersion: cur.review.imageVersion,
      status: cur.dispatchCount > 0 ? "published_simulated" : "pending",
      publishedAt: cur.review.publishedAt,
      dispatchCount: cur.dispatchCount,
      standingGrant: false,
    });
    commitPromoState(out.state);
  };

  return (
    <>
      <input
        ref={file}
        type="file"
        accept=".html,.htm,.md,.markdown,text/html,text/markdown"
        hidden
        onChange={(e) => {
          const chosen = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          void picked(chosen);
        }}
        data-testid="art-file"
      />
      <ArtifactsView
        state={shown}
        links={before ? [] : links}
        ask={ask}
        busy={busy}
        error={error}
        notice={notice}
        copied={copied}
        held={linkStop !== null}
        nowMs={Date.now()}
        onShare={() => file.current?.click()}
        onAnswer={(yes) => void answer(yes)}
        onOpen={(link) => {
          if (link.url) void openExternal(link.url);
        }}
        onCopy={(link) => {
          if (!link.url) return;
          void navigator.clipboard?.writeText(link.url).then(
            () => {
              setCopied(link.id);
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => setCopied(null), COPIED_MS);
            },
            () => undefined,
          );
        }}
        onRemove={(link) => {
          if (shop === null || ask || busy || linkStopRef.current) return;
          setError(null);
          setNotice(null);
          const plan: RemovePlan = { shop, id: link.id, title: link.title, url: link.url };
          const actions = getStore().actions;
          removalIntent.current = new RemovalIntent({
            open: () => actions.artifactsRemoval(plan),
            decide: (approval, approve) => actions.artifactsRemovalDecision(approval, approve).then(() => undefined),
          });
          setAsk({ kind: "remove", id: "", plan });
        }}
        onSettings={() => getStore().actions.openSettings("artifacts")}
        picking={picking}
        onShareSkills={() => void shareSkills()}
        onPick={(key) =>
          setPicking((p) => (p?.step === "choose" ? { ...p, chosen: p.chosen.includes(key) ? p.chosen.filter((k) => k !== key) : [...p.chosen, key] } : p))
        }
        onPickNext={() => void pickNext()}
        onPickCancel={() => setPicking(null)}
        skills={{
          review,
          shown: shownFile,
          leftOut,
          onView: (key) => {
            review?.open(key);
            setReviewed((n) => n + 1);
            setShownFile((open) => (open === key ? null : key));
          },
          onTick: (on) => {
            review?.tick(on);
            setReviewed((n) => n + 1);
          },
        }}
        onRetry={() => {
          setState({ kind: "reading" });
          void load();
        }}
        findQuery={findQuery}
        onFindChange={(q) => {
          copyGen.current += 1;
          setFindQuery(q);
        }}
        sellersTab={sellersTab}
        sellersOverview={
          sellersHubOwner ? (
            <SellersOverview
              owner={sellersHubOwner}
              activeTab={sellersTab}
              nowMs={sellersNowMs}
              money={moneySummary && moneySummary.workspace === sellerScope.workspace ? moneySummary : null}
              parcels={parcelsSummary && parcelsSummary.workspace === sellerScope.workspace ? parcelsSummary : null}
              disputes={disputeSnapshot && disputeSnapshot.workspace === sellerScope.workspace ? disputeSnapshot : null}
              onSelectTab={(tab) => setSellersTab(tab)}
              onOpenUrgentCase={(caseId) => {
                setSellersTab("all");
                setOpenDisputeReq((prev) => ({ id: caseId, seq: (prev?.seq ?? 0) + 1 }));
              }}
            />
          ) : undefined
        }
        disputes={
          <DisputesSection
            searchQuery={findQuery}
            openCaseRequest={openDisputeReq}
            onCasesSnapshot={setDisputeSnapshot}
          />
        }
        made={
          <MadeView
            state={made}
            chip={chip}
            who={who}
            team={selectSidebarBots(storeState).map((b) => b.name)}
            open={openItem}
            query={findQuery}
            nowMs={Date.now()}
            copied={madeCopied}
            note={madeNote}
            canShare={ask === null && !busy && !picking && linkStop === null}
            nameOf={(bot) => bots.find((b) => b.name === bot)?.display_name || memberName(bot)}
            onChip={(c) => {
              copyGen.current += 1;
              setChip(c);
            }}
            onWho={(w) => {
              copyGen.current += 1;
              setWho(w);
            }}
            onShowAll={() => {
              copyGen.current += 1;
              setChip("all");
              setWho(null);
              setFindQuery("");
            }}
            onOpen={(id) => {
              copyGen.current += 1;
              // Opening a result clears its unread marker only (UX C01, #1155), never mutating job or decision counts.
              if (id) markResultRead(unreadShopId, id);
              // The job it came from counts as opened with it (item 382a), unless the item is still being made.
              const item = made.kind === "ready" ? made.items.find((i) => i.id === id) : undefined;
              if (item?.chat?.job && item.status !== "making") markResultRead(unreadShopId, jobResult(item.chat.job));
              // Opening another item closes a rename form or a removal ask of the one before, which changes nothing.
              const open = changes.current?.state;
              if (open && open.kind !== "idle" && open.id !== id) void changes.current?.cancel();
              if (linkStopRef.current && linkStopRef.current.madeId !== id && linkStopRef.current.phase !== "busy") cancelLinkStop();
              setOpenItem(id);
              setMadeCopied(false);
              setMadeNote(null);
            }}
            unreadIds={
              made.kind === "ready"
                ? new Set(made.items.filter((i) => isResultUnread(unreadShopId, i.id)).map((i) => i.id))
                : undefined
            }
            onRetry={() => void loader.current?.reload()}
            onMore={() => void loader.current?.more()}
            onChat={openChatForItem}
            revisions={{
              threadFor: threadForItem,
              notice: revNotice,
              comparePair: revCompare,
              authorized: revisionAuthorized,
              onRequestChange: requestItemRevision,
              onAccept: acceptItemRevision,
              onCompare: (item, leftRev, rightRev) => setRevCompare({ itemId: item.id, leftRev, rightRev }),
              onCloseCompare: () => setRevCompare(null),
              onReturnSource: returnSourceForItem,
            }}
            salesReport={{
              reportFor: salesReportForItem,
              onRefresh: refreshSalesReport,
            }}
            promo={{
              role: promoRole,
              authorized: promoAuthorized,
              stateFor: promoStateForItem,
              onAcceptPrivate: acceptPromoDraft,
              onReviseDraft: revisePromoDraft,
              onOpenPublish: openPromoPublish,
              onConfirmPublish: confirmPromoPublish,
              onDeclinePublish: declinePromoPublish,
              onReconcileUncertain: reconcilePromoPublish,
            }}
            onCopy={copyMade}
            onShare={(item) => void shareMade(item)}
            onAsk={() => void getStore().actions.selectBot("buddy")}
            practice={kind !== "http" || origin === null}
            changes={{
              state: change.state,
              note: change.note,
              onRename: (item) => {
                if (linkStopRef.current) return;
                changes.current?.startRename(made.kind === "ready" ? made.shop : null, item);
              },
              onType: (text) => changes.current?.type(text),
              onSave: () => void changes.current?.saveRename(),
              onCancel: () => void changes.current?.cancel(),
              onDownload: (item) => void changes.current?.download(item),
              onDelete: (item) => {
                if (linkStopRef.current) return;
                changes.current?.startDelete(made.kind === "ready" ? made.shop : null, item);
              },
              onConfirm: () => void changes.current?.confirm(),
            }}
            links={{
              state: madeLinksState,
              offline,
              otherAskOpen: ask !== null || busy || picking !== null || change.state.kind !== "idle",
              stop: linkStop,
              copiedLink: copied,
              notice: linkNotice,
              onRetryLinks: () => {
                if (blocked !== null) return;
                if (state.kind === "failed") setState({ kind: "reading" });
                void load();
              },
              onOpenSharing: () => getStore().actions.openSettings("sharing"),
              onOpenLink: (link) => {
                if (link.url) void openExternal(link.url);
              },
              onCopyLink: (link) => {
                if (!link.url) return;
                void navigator.clipboard?.writeText(link.url).then(
                  () => {
                    setCopied(link.id);
                    if (timer.current) clearTimeout(timer.current);
                    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
                  },
                  () => undefined,
                );
              },
              onStartStop: startLinkStop,
              onConfirmStop: () => void confirmLinkStop(),
              onCancelStop: cancelLinkStop,
            }}
          />
        }
        sellerPayout={<MoneyReceivedSection searchQuery={findQuery} onSummaryChange={setMoneySummary} />}
        parcels={<ParcelsAttentionSection searchQuery={findQuery} onSummaryChange={setParcelsSummary} />}
      />
    </>
  );
}
