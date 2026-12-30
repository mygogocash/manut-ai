// The desktop app's session host: every call goes through the Tauri shell. Split out of host.ts (item 125c); host.ts re-exports it.
import { readFiles, readFile, readSearch, readSaved } from "../code/fileRead";
import { type AgentId, type AgentInfo } from "./agents";
import { tauriTurnFiles, type TurnFilesHost } from "./turnFiles";
import { type CustomEntry, type CustomList, type CustomPreview } from "./custom";
import type { RegistryList } from "../settings/agents/acpRegistry";
import { t } from "../i18n";
import type { DiskState } from "../lib/disk";
import type { ImportApp, ImportProfile } from "./term/import";
import { readAdopted, readQuitAsk, readStatus, readStop, readSwitch, type DaemonQuit, type DaemonQuitAsk } from "./term/daemon";
import { readLaneFolder, readLaneReview } from "../code/laneFolder";
import { readLaneRemote } from "../code/laneRemote";
import { withLaneTeardown } from "../code/laneScripts";
import { savedKeys } from "../code/secrets";
import { readView } from "../code/moved";
import { readGitSettings } from "../code/command";
import { readCleaned, readKept, readMade, readReleased, readRemoved, type LaneLanded, type LaneRemoveAsk } from "../code/laneBranch";
import { readAgentConfig } from "../settings/mcp/agentConfig";
import { readInstallAsk, readInstallDone, readLinkRead, readSkillReads } from "../runtime/skillBundle";
import { readCloneProgress, readGithubRepoList, type CloneProgress } from "../code/cloneFrom";
import { readAsk, readDone, readDraft, readMadeProject, readPulled, readRepoAsk, readTools, type MergeMark, type MergeMethod } from "../code/source";
import { type ProviderPatch, type ProviderView, type SignIn } from "../settings/providers/model";
import { readFound } from "../importPast/offer";
import type { ChatInput, ChatEvent, CoreAnswer, CoreReceipt, HeldChat, HeldTaken, JournalRead, OutboxEffect, OutboxKind, OutboxReceipt, PastChat, ConvState, PastMsg, BuddyChatInput, BuddyHost, TitleRequest, TitleWords, SessionHost, LaneStart, QueueChoice, QueueHoldResult, QueuePickOutcome, SteerItem } from "./host";
import type {
  CompanyConsent,
  ConnectionLimit,
  ConnectionUsageView,
  ConnectionView,
  KeyEvent,
  KeyTest,
  KeyTier,
  OwnKeyHost,
  Provider,
  SaveBoxResult,
} from "../runtime/ownKey";
import type { ChatLogHost, LocalChatAppendInput, LocalChatListResult, LocalChatReadResult, LocalChatStorageStatus } from "../runtime/localChatLog";
import type { BuddyLine } from "../runtime/mock/buddy";

// ---- Tauri ----------------------------------------------------------------------------------

export class TauriHost implements SessionHost, BuddyHost, OwnKeyHost, ChatLogHost {
  readonly kind = "tauri" as const;
  readonly turnFiles: TurnFilesHost = tauriTurnFiles(async () => (await this.core()).invoke);
  /** The shell's command bridge (a test stands in for it by overriding this). */
  protected async core(): Promise<Pick<typeof import("@tauri-apps/api/core"), "invoke" | "Channel">> {
    return import("@tauri-apps/api/core");
  }
  async sessionLocalName(id: number) {
    const { invoke } = await this.core();
    // a shell from before item 214 has no such command, and then no terminal is kept by the app itself
    const name = await invoke<unknown>("session_local_name", { id }).catch(() => null);
    return typeof name === "string" ? name : null;
  }
  async reset(keep?: string[], terminals?: string[], previews?: string[]) {
    const { invoke } = await this.core();
    // Previews of open restored lanes are kept across a reload so this page can adopt them (item 269b, src-tauri/src/preview.rs);
    // every other preview is stopped so nothing runs unseen. A shell older than the preview has no such command, and that stops
    // nothing else. Likewise the window a remote client was looking at (src-tauri/src/preview_view.rs): the names of its views
    // were in this page's memory, which this load has just lost.
    // The chats this page takes up again (item 213) are named, and only when there are any, so every other load asks as before.
    const chats = keep?.length ? invoke("chat_close_all", { keep }) : invoke("chat_close_all");
    // The terminals of the app's own that this page takes up (item 214) are named the same way, and only when there are any.
    const terms = terminals?.length ? invoke("session_close_all", { keep: terminals }) : invoke("session_close_all");
    const prevs = (previews?.length ? invoke("preview_close_all", { keep: previews }) : invoke("preview_close_all")).catch(() => undefined);
    // Settle every cleanup before rejecting, so a failed chat cleanup cannot let the page adopt a terminal while its own cleanup still runs.
    const settled = await Promise.allSettled([terms, chats, prevs, invoke("preview_view_close_all").catch(() => undefined)]);
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  }
  async chatList() {
    const { invoke } = await this.core();
    // a shell from before item 213 has no such command, and then nothing is left to take up
    return invoke<HeldChat[]>("chat_list").catch(() => []);
  }
  async chatAdopt(id: number, session: string, onEvent: (ev: ChatEvent) => void) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<ChatEvent>();
    ch.onmessage = (ev) => onEvent(ev);
    return invoke<number>("chat_adopt", { id, session, onEvent: ch });
  }
  async outboxTake(session: string, again?: boolean) {
    const { invoke } = await this.core();
    return invoke<OutboxEffect[]>("core_outbox_take", again ? { session, again } : { session });
  }
  async outboxDone(ids: string[]) {
    const { invoke } = await this.core();
    await invoke("core_outbox_done", { ids });
  }
  async outboxPost(session: string, turn: number, kind: OutboxKind, outcome: string, payload?: unknown) {
    const { invoke } = await this.core();
    return invoke<string>("core_outbox_post", { session, turn, kind, outcome, payload: payload ?? null });
  }
  async outboxSettle(id: string, commandId: string, answer: string) {
    const { invoke } = await this.core();
    return invoke<OutboxReceipt>("core_outbox_settle", { id, commandId, answer });
  }
  async queueHold(session: string, id: string, text: string, images?: string[]) {
    const { invoke } = await this.core();
    return invoke<QueueHoldResult>("core_queue_hold", { session, id, text, ...(images?.length ? { images } : {}) });
  }
  async queuePick(chatId: number, session: string, id: string, choice: QueueChoice, steers: boolean) {
    const { invoke } = await this.core();
    return invoke<QueuePickOutcome>("core_queue_pick", { chatId, session, id, choice, steers });
  }
  async queueList(session: string) {
    const { invoke } = await this.core();
    return invoke<SteerItem[]>("core_queue_list", { session });
  }
  async queueClear() {
    const { invoke } = await this.core();
    await invoke("core_queue_clear");
  }
  async journalRead(session: string, before?: number) {
    const { invoke } = await this.core();
    return invoke<JournalRead>("journal_read", { session, ...(before !== undefined ? { before } : {}) });
  }
  async journalPrune(keep: string[]) {
    const { invoke } = await this.core();
    await invoke("journal_prune", { keep });
  }
  async chatNotice(id: number, seq: number) {
    const { invoke } = await this.core();
    return invoke<import("./turnNotice").TurnNotice | null>("chat_notice", { id, seq });
  }
  async coreAnswer(id: number, command: CoreAnswer) {
    const { invoke } = await this.core();
    return invoke<CoreReceipt>("core_answer", { id, command });
  }
  async askSays(session: string, requestId: string, askGen: number, says: readonly string[]) {
    const { invoke } = await this.core();
    return invoke<"kept" | "already" | "gone" | "empty">("core_ask_says", { session, requestId, askGen, says });
  }
  async laneTake(session: string, page: string) {
    const { invoke } = await this.core();
    return invoke<HeldTaken[]>("core_lane_take", { session, page });
  }
  async laneSettle(session: string, commandId: string, page: string, sent: boolean) {
    const { invoke } = await this.core();
    await invoke("core_lane_settle", { session, commandId, page, sent });
  }
  onLaneHeld(fn: (session: string) => void) {
    let stop: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<unknown>("lane-held", (e) => {
          if (typeof e.payload === "string") fn(e.payload);
        }),
      )
      .then((un) => (gone ? un() : (stop = un)))
      .catch(() => {});
    return () => {
      gone = true;
      stop?.();
    };
  }
  async daemonEnabled() {
    const { invoke } = await this.core();
    const status = await invoke<{ enabled?: boolean }>("daemon_status");
    return status?.enabled === true;
  }
  async agents() {
    const { invoke } = await this.core();
    return invoke<AgentInfo[]>("sessions_agents");
  }
  async home() {
    const { homeDir } = await import("@tauri-apps/api/path");
    return homeDir();
  }
  async scratchFolder() {
    const { invoke } = await this.core();
    return (await invoke<string | null>("sessions_scratch_folder")) ?? null;
  }
  async pickFolder(defaultPath: string) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    // canCreateDirectories: the dialog's own "New Folder" button (macOS); manut itself makes no folder
    const r = await open({ directory: true, multiple: false, canCreateDirectories: true, defaultPath, title: t("ss.pickFolder") });
    return typeof r === "string" ? r : null;
  }
  async start(agent: AgentId, cwd: string, cols: number, rows: number, onData: (d: Uint8Array) => void, onExit: (c: number | null) => void, resume?: string, account?: string, sessionId?: string, link?: string) {
    const { invoke, Channel } = await this.core();
    const data = new Channel<ArrayBuffer>();
    data.onmessage = (b) => onData(new Uint8Array(b));
    const exit = new Channel<number | null>();
    exit.onmessage = (c) => onExit(c);
    return invoke<number>("session_start", { agent, cwd, sessionId: sessionId ?? null, resume: resume ?? null, link: link ?? null, account: account ?? null, cols, rows, onData: data, onExit: exit });
  }
  async chatStart(agent: AgentId, cwd: string, onEvent: (ev: ChatEvent) => void, resume?: string, account?: string, session?: string, suggest?: boolean, mode?: string, fork?: boolean, adoptOnly?: boolean, kept?: boolean) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<ChatEvent>();
    ch.onmessage = (ev) => onEvent(ev);
    // `suggest`: the person turned on suggested next messages (lib/suggest.ts); the shell passes Claude Code its own flag for it.
    // `mode`: checked again in the shell against the agent's own list, and none means its careful one
    return invoke<number>("chat_start", { agent, cwd, resume: resume ?? null, account: account ?? null, session: session ?? null, suggest: suggest === true, mode: mode ?? null, fork: fork === true, ...(adoptOnly ? { adoptOnly: true } : {}), ...(kept ? { kept: true } : {}), onEvent: ch });
  }
  async chatInput(id: number, input: ChatInput) {
    const { invoke } = await this.core();
    await invoke("chat_input", { id, input });
  }
  async chatStopTurn(id: number, turn: number) {
    const { invoke } = await this.core();
    const said = await invoke<{ status: "stopped" } | { status: "refused"; code: string }>("chat_stop_turn", { id, turn });
    if (said.status === "stopped") return "stopped";
    if (said.code === "ended" || said.code === "not_running") return said.code;
    // the interrupt was refused by the chat (`not_taken`), or an answer this build does not know: not known to have stopped anything
    throw new Error(said.code);
  }
  async chatClose(id: number) {
    const { invoke } = await this.core();
    await invoke("chat_close", { id });
  }
  async buddyStart(agent: AgentId, prompt: string, onEvent: (ev: ChatEvent) => void, mode?: string, disallowedMcp?: readonly string[]) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<ChatEvent>();
    ch.onmessage = (ev) => onEvent(ev);
    // Optional fields are named only when set, so default starts call the shell exactly as before.
    return invoke<number>("buddy_start", {
      agent,
      prompt,
      ...(mode ? { mode } : {}),
      ...(disallowedMcp && disallowedMcp.length > 0 ? { disallowedMcp: [...disallowedMcp] } : {}),
      onEvent: ch,
    });
  }
  async buddyInput(id: number, input: BuddyChatInput) {
    const { invoke } = await this.core();
    await invoke("buddy_input", { id, input });
  }
  async buddyClose(id: number) {
    const { invoke } = await this.core();
    await invoke("buddy_close", { id });
  }
  async buddyCloseAll() {
    const { invoke } = await this.core();
    await invoke("buddy_close_all");
  }
  async buddySaveFile(name: string, data: Uint8Array) {
    const { invoke } = await this.core();
    // as a session's file: the bytes raw, the name in a header
    return invoke<string>("buddy_file_save", data, { headers: { "x-name": encodeURIComponent(name) } });
  }
  // ---- Buddy through the person's own key (own_key.rs): the key goes to the shell once, and never comes back ------
  async ownKeyStatus() {
    const { invoke } = await this.core();
    return invoke<Record<Provider, boolean>>("own_key_status");
  }
  async ownKeyConnections() {
    const { invoke } = await this.core();
    return invoke<ConnectionView[]>("own_key_connections");
  }
  async ownKeyConsents() {
    const { invoke } = await this.core();
    return invoke<CompanyConsent[]>("own_key_consents");
  }
  async ownKeySaveBox(provider: Provider, key: string, freeTier?: boolean, consentWords?: string, keyTier?: KeyTier) {
    const { invoke } = await this.core();
    return invoke<SaveBoxResult>("own_key_save_box", {
      provider,
      key,
      ...(freeTier !== undefined ? { freeTier } : {}),
      ...(keyTier !== undefined ? { keyTier } : {}),
      ...(consentWords !== undefined ? { consentWords } : {}),
    });
  }
  async ownKeyCancelSave(provider: Provider) {
    const { invoke } = await this.core();
    await invoke("own_key_cancel_save", { provider });
  }
  async ownKeySave(provider: Provider, key: string) {
    const { invoke } = await this.core();
    await invoke("own_key_save", { provider, key });
  }
  async ownKeyClear(provider: Provider) {
    const { invoke } = await this.core();
    await invoke("own_key_clear", { provider });
  }
  async ownKeyTest(provider: Provider) {
    const { invoke } = await this.core();
    return invoke<KeyTest>("own_key_test", { provider });
  }
  async ownKeyChat(provider: Provider, system: string, lines: BuddyLine[], onEvent: (ev: KeyEvent) => void, chatKey?: string) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<KeyEvent>();
    ch.onmessage = (ev) => onEvent(ev);
    return invoke<number>("own_key_chat", { provider, system, lines, ...(chatKey ? { chatKey } : {}), onEvent: ch });
  }
  async ownKeyStop(id: number) {
    const { invoke } = await this.core();
    await invoke("own_key_stop", { id });
  }
  async ownKeyUsage(refresh?: boolean) {
    const { invoke } = await this.core();
    return invoke<ConnectionUsageView[]>("own_key_usage", { ...(refresh !== undefined ? { refresh } : {}) });
  }
  async ownKeySetLimit(provider: Provider, limit: ConnectionLimit) {
    const { invoke } = await this.core();
    await invoke("own_key_set_limit", { provider, limit });
  }
  async ownKeyBumpToday(provider: Provider, extraSatang?: number, extraMessages?: number) {
    const { invoke } = await this.core();
    await invoke("own_key_bump_today", {
      provider,
      ...(extraSatang !== undefined ? { extraSatang } : {}),
      ...(extraMessages !== undefined ? { extraMessages } : {}),
    });
  }
  async ownKeyLocalScan() {
    const { invoke } = await this.core();
    return invoke<import("../runtime/ownKey").LocalScanResult>("own_key_local_scan");
  }
  async ownKeyLocalSave(
    provider: Provider,
    model: string,
    contextTokens?: number,
    cloudBacked?: boolean,
    consentWords?: string,
  ) {
    const { invoke } = await this.core();
    await invoke("own_key_local_save", {
      provider,
      model,
      ...(contextTokens !== undefined ? { contextTokens } : {}),
      ...(cloudBacked !== undefined ? { cloudBacked } : {}),
      ...(consentWords !== undefined ? { consentWords } : {}),
    });
  }
  async ownKeySetLevel(provider: Provider, level: import("@manut/model-catalog").ModelLevel) {
    const { invoke } = await this.core();
    await invoke("own_key_set_level", { provider, level });
  }
  async ownKeyTryout(provider: Provider) {
    const { invoke } = await this.core();
    return invoke<import("../runtime/ownKey").ConnectionTryout>("own_key_tryout", { provider });
  }
  // ---- Local chat log on this computer (chat_log.rs): sealed per-chat JSONL, key stays in Rust -------------------
  async chatLogStatus(): Promise<LocalChatStorageStatus> {
    const { invoke } = await this.core();
    return invoke<LocalChatStorageStatus>("chat_log_status");
  }
  async chatLogAppend(input: LocalChatAppendInput): Promise<unknown> {
    const { invoke } = await this.core();
    return invoke<unknown>("chat_log_append", { input });
  }
  async chatLogRead(chat: string, beforeSeq?: number, limit?: number): Promise<LocalChatReadResult> {
    const { invoke } = await this.core();
    return invoke<LocalChatReadResult>("chat_log_read", {
      chat,
      ...(beforeSeq !== undefined ? { beforeSeq } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }
  async chatLogList(): Promise<LocalChatListResult> {
    const { invoke } = await this.core();
    return invoke<LocalChatListResult>("chat_log_list");
  }
  async chatLogDelete(chat: string): Promise<void> {
    const { invoke } = await this.core();
    await invoke("chat_log_delete", { chat });
  }
  async chatLogDeleteAll(): Promise<void> {
    const { invoke } = await this.core();
    await invoke("chat_log_delete_all");
  }
  async saveFile(session: string, name: string, data: Uint8Array) {
    const { invoke } = await this.core();
    // the bytes go raw (no JSON array of numbers); the name rides in a header
    return invoke<string>("session_file_save", data, { headers: { "x-session": session, "x-name": encodeURIComponent(name) } });
  }
  async readFile(path: string) {
    const { invoke } = await this.core();
    return new Uint8Array(await invoke<ArrayBuffer>("session_file_read", { path }));
  }
  async removeFiles(session: string) {
    const { invoke } = await this.core();
    await invoke("session_files_remove", { session });
  }
  async historySave(key: string, text: string, since: number) {
    const { invoke } = await this.core();
    await invoke("term_history_save", { key, text, since });
  }
  async historyRead(key: string) {
    const { invoke } = await this.core();
    const got = await invoke<[string, number] | null>("term_history_read", { key });
    return got ? { text: got[0], at: got[1] } : null;
  }
  async historyRemove(key: string) {
    const { invoke } = await this.core();
    await invoke("term_history_remove", { key });
  }
  async historyPrune(keep: string[]) {
    const { invoke } = await this.core();
    await invoke("term_history_prune", { keep });
  }
  async historyClear() {
    const { invoke } = await this.core();
    await invoke("term_history_clear");
  }
  async termImportList() {
    const { invoke } = await this.core();
    return invoke<ImportApp[]>("term_import_list");
  }
  async termImportRead(app: ImportApp) {
    const { invoke } = await this.core();
    return invoke<ImportProfile[]>("term_import_read", { app });
  }

  // ---- the terminal helper (src-tauri/src/term_daemon/page.rs): names and numbers only, each answer read before it is trusted ----
  async daemonStatus() {
    const { invoke } = await this.core();
    try {
      return readStatus(await invoke<unknown>("daemon_status"));
    } catch {
      return null;
    }
  }
  async daemonAdopt(id: string, onData: (d: Uint8Array) => void, onExit: (c: number | null) => void) {
    const { invoke, Channel } = await this.core();
    const data = new Channel<ArrayBuffer>();
    data.onmessage = (b) => onData(new Uint8Array(b));
    const exit = new Channel<number | null>();
    exit.onmessage = (c) => onExit(c);
    return readAdopted(await invoke<ArrayBuffer>("daemon_adopt", { id, onData: data, onExit: exit }));
  }
  async daemonStopAll(expected: number) {
    const { invoke } = await this.core();
    // the one press that ends the helper's programs, Stop everything's and a degraded helper's Restart's alike (item 153i)
    const answer = readStop(await invoke<unknown>("daemon_stop", { count: expected }));
    if (!answer) throw new Error("daemon_stop: not an answer");
    return answer;
  }
  async daemonSet(patch: { on?: boolean; quit?: DaemonQuit }) {
    const { invoke } = await this.core();
    const answer = readSwitch(await invoke<unknown>("daemon_set", { on: patch.on ?? null, quit: patch.quit ?? null }));
    if (!answer) throw new Error("daemon_set: not an answer");
    return answer;
  }
  async daemonQuit(answer: "keep" | "stop" | "cancel", always?: boolean) {
    const { invoke } = await this.core();
    await invoke("daemon_quit", { answer, always: always === true });
  }
  onDaemonQuitAsk(fn: (ask: DaemonQuitAsk) => void) {
    let stop: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<unknown>("daemon-quit-ask", (e) => {
          const ask = readQuitAsk(e.payload);
          if (ask) fn(ask);
        }),
      )
      .then((un) => (gone ? un() : (stop = un)))
      .catch(() => {});
    return () => {
      gone = true;
      stop?.();
    };
  }
  async pruneFiles(keep: string[]) {
    const { invoke } = await this.core();
    await invoke("session_files_prune", { keep });
  }
  async branch(cwd: string) {
    const { invoke } = await this.core();
    return invoke<string>("session_branch", { cwd });
  }
  async gitSettings(cwd: string) {
    const { invoke } = await this.core();
    return readGitSettings(await invoke<unknown>("session_git", { cwd }));
  }
  async laneRootCheck(root: string) {
    const { invoke } = await this.core();
    return invoke<string>("lane_root_check", { root });
  }
  async agentConfig(cwd?: string) {
    const { invoke } = await this.core();
    return readAgentConfig(await invoke<unknown>("agent_config_list", { cwd: cwd || null }));
  }
  async skillBundleRead(agent: "claude" | "codex", folders: string[]) {
    const { invoke } = await this.core();
    const read = readSkillReads(await invoke<unknown>("skill_bundle_read", { agent, folders }));
    if (!read) throw new Error("unreadable");
    return read;
  }
  async skillLinkRead(link: string, origin: string) {
    const { invoke } = await this.core();
    const read = readLinkRead(await invoke<unknown>("skill_link_read", { link, origin }));
    if (!read) throw new Error("unreadable");
    return read;
  }
  async skillInstallAsk(read: string, names: string[], agent: "claude" | "codex") {
    const { invoke } = await this.core();
    const ask = readInstallAsk(await invoke<unknown>("skill_install_ask", { read, names, agent }));
    if (!ask) throw new Error("unreadable");
    return ask;
  }
  async skillInstallSettle(id: string, yes: boolean) {
    const { invoke } = await this.core();
    const done = readInstallDone(await invoke<unknown>("skill_install_settle", { id, yes }));
    if (!done) throw new Error("unreadable");
    return done;
  }
  async skillInstallWithdraw(id: string) {
    const { invoke } = await this.core();
    await invoke("skill_install_withdraw", { id });
  }
  async sourceTools(fresh = false) {
    const { invoke } = await this.core();
    return readTools(await invoke<unknown>("source_tools", { fresh }));
  }
  async sourcePull(cwd: string) {
    const { invoke } = await this.core();
    return readPulled(await invoke<unknown>("source_pull", { cwd }));
  }
  async titleRun(req: TitleRequest): Promise<TitleWords> {
    const { invoke } = await this.core();
    const v = await invoke<unknown>("title_run", { request: req });
    const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    return { title: typeof o.title === "string" ? o.title : "", body: typeof o.body === "string" ? o.body : "" };
  }
  async titleCancel(key: string) {
    const { invoke } = await this.core();
    await invoke<unknown>("title_cancel", { key });
  }
  async reviewDraft(worktree: string) {
    const { invoke } = await this.core();
    return readDraft(await invoke<unknown>("review_draft", { worktree }));
  }
  async reviewAsk(worktree: string, title: string, body: string) {
    const { invoke } = await this.core();
    const ask = readAsk(await invoke<unknown>("review_ask_open", { worktree, title, body }));
    if (!ask) throw new Error("unread");
    return ask;
  }
  async reviewMerge(worktree: string, number: number, method: MergeMethod, credits = false, mark?: MergeMark) {
    const { invoke } = await this.core();
    // the owner's view's mark goes only when there is one, with only its two fields, so the developer's merge is sent as before
    const sent = mark ? { mark: mark.updated === undefined ? { head: mark.head } : { head: mark.head, updated: mark.updated } } : {};
    const ask = readAsk(await invoke<unknown>("review_ask_merge", { worktree, number, method, credits, ...sent }));
    if (!ask || ask.kind !== "merge") throw new Error("unread");
    return ask;
  }
  async reviewMergePull(folder: string, source: "github" | "gitlab", repo: string, number: number, method: MergeMethod, credits = false) {
    const { invoke } = await this.core();
    const ask = readAsk(await invoke<unknown>("review_ask_merge_pull", { folder, source, repo, number, method, credits }));
    if (!ask || ask.kind !== "merge") throw new Error("unread");
    return ask;
  }
  async projectNew(path: string) {
    const { invoke } = await this.core();
    const made = readMadeProject(await invoke<unknown>("project_new", { path }));
    if (!made) throw new Error("unread");
    return made;
  }
  async projectClone(url: string, path: string, onProgress?: (progress: CloneProgress) => void) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<unknown>();
    ch.onmessage = (raw) => {
      if (!onProgress) return;
      const p = readCloneProgress(raw);
      if (p) onProgress(p);
    };
    const made = readMadeProject(await invoke<unknown>("project_clone", { url, path, onProgress: ch }));
    if (!made) throw new Error("unread");
    return made;
  }
  async projectGithubRepos() {
    const { invoke } = await this.core();
    const list = readGithubRepoList(await invoke<unknown>("project_github_repos"));
    if (!list) throw new Error("unread");
    return list;
  }
  async repoAsk(folder: string, name: string, isPublic: boolean) {
    const { invoke } = await this.core();
    const ask = readRepoAsk(await invoke<unknown>("review_ask_repo", { folder, name, public: isPublic }));
    if (!ask) throw new Error("unread");
    return ask;
  }
  async reviewSettle(id: string, yes: boolean) {
    const { invoke } = await this.core();
    const done = readDone(await invoke<unknown>("review_settle", { id, yes }));
    if (!done) throw new Error("unread");
    return done;
  }
  async reviewWithdraw(id: string) {
    const { invoke } = await this.core();
    await invoke("review_withdraw", { id });
  }
  async laneRelease(worktree: string) {
    const { invoke } = await this.core();
    return withLaneTeardown(worktree, async () => readReleased(await invoke<unknown>("lane_release", { worktree })));
  }
  async laneCleanMerged(cwd: string, held: string[]) {
    const { invoke } = await this.core();
    const got = readCleaned(await invoke<unknown>("lane_clean_merged", { cwd, held }));
    // A merged lane the clean-up kept for its teardown commands: ask their card now, one lane after another, and let the folder go
    // once it is answered. A lane whose commands still run, or whose answer did not settle, stays kept for its commands.
    if (got.kept.some((k) => k.why === "scripts")) {
      const lanes = await this.laneList(cwd);
      for (const kept of [...got.kept]) {
        const lane = kept.why === "scripts" ? lanes.find((l) => l.branch === kept.branch && !held.includes(l.worktree)) : null;
        if (!lane) continue;
        const result = await this.laneRelease(lane.worktree).catch(() => null);
        if (!result) continue;
        if (result.removed) { got.removed.push(kept.branch); got.kept = got.kept.filter((k) => k !== kept); }
        else kept.why = result.kept ?? "unread";
      }
    }
    return got;
  }
  async laneWorktree(cwd: string, names: string[], start?: LaneStart) {
    const { invoke } = await this.core();
    const made = readMade(await invoke<unknown>("lane_worktree", { cwd, names, start: start ?? null }));
    if (!made) throw new Error("no_folder");
    return made;
  }
  async laneForkWorktree(source: string, names: string[]) {
    const { invoke } = await this.core();
    const made = readMade(await invoke<unknown>("lane_fork_worktree", { source, names }));
    if (!made) throw new Error("no_folder");
    return made;
  }
  async laneBranches(cwd: string) {
    const { invoke } = await this.core();
    return invoke<import("../code/laneBranch").ProjectBranch[]>("lane_branches", { cwd });
  }
  async laneHelperWorktree(lead: string, job: string) {
    const { invoke } = await this.core();
    const made = readMade(await invoke<unknown>("lane_helper_worktree", { lead, job }));
    if (!made) throw new Error("no_folder");
    return made;
  }
  async laneLand(helper: string) {
    const { invoke } = await this.core();
    const landed = readLanded(await invoke<unknown>("lane_land", { helper }));
    if (!landed) throw new Error("unreadable");
    return landed;
  }
  async laneTakeBack(helper: string) {
    const { invoke } = await this.core();
    const r = (await invoke<unknown>("lane_take_back", { helper })) as { files?: unknown; files_total?: unknown } | null;
    const files = Array.isArray(r?.files) ? r.files.filter((f): f is string => typeof f === "string") : [];
    return { files, filesTotal: typeof r?.files_total === "number" ? r.files_total : files.length };
  }
  async machineMemory() {
    const { invoke } = await this.core();
    const n = await invoke<unknown>("machine_memory");
    return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
  }
  async laneList(cwd: string) {
    const { invoke } = await this.core();
    return readKept(await invoke<unknown>("lane_list", { cwd }));
  }
  async laneStatus(worktree: string) {
    const { invoke } = await this.core();
    const got = readKept([await invoke<unknown>("lane_status", { worktree })])[0];
    if (!got) throw new Error("unread");
    return got;
  }
  async laneProjects() {
    const { invoke } = await this.core();
    const got = await invoke<unknown>("lane_projects");
    return Array.isArray(got) ? got.filter((p): p is string => typeof p === "string" && p !== "") : [];
  }
  async laneRemove(worktree: string, ask: LaneRemoveAsk) {
    const { invoke } = await this.core();
    return withLaneTeardown(worktree, async () => readRemoved(await invoke<unknown>("lane_remove", { worktree, ask })));
  }
  async laneDiff(worktree: string) {
    const { invoke } = await this.core();
    return readLaneFolder(await invoke<unknown>("lane_diff", { worktree }));
  }
  async laneFiles(worktree: string) {
    const { invoke } = await this.core();
    return readFiles(await invoke("lane_files", { worktree }));
  }
  async laneFileSave(worktree: string, path: string, content: string, hash: string) {
    const { invoke } = await this.core();
    return readSaved(await invoke("lane_file_save", { worktree, path, content, hash }));
  }
  async laneFileNew(worktree: string, path: string) {
    const { invoke } = await this.core();
    await invoke("lane_file_create", { worktree, path });
  }
  async laneFileRename(worktree: string, path: string, to: string) {
    const { invoke } = await this.core();
    await invoke("lane_file_rename", { worktree, path, to });
  }
  async laneFileRemove(worktree: string, path: string, untracked: boolean) {
    const { invoke } = await this.core();
    await invoke("lane_file_remove", { worktree, path, untracked });
  }
  async laneFile(worktree: string, path: string) {
    const { invoke } = await this.core();
    return readFile(await invoke("lane_file", { worktree, path }));
  }
  async laneFindFiles(worktree: string, query: string) {
    const { invoke } = await this.core();
    return readSearch(await invoke("lane_find_files", { worktree, query }));
  }
  async laneFileEditor(worktree: string, path: string, editor: string, row?: number) {
    const { invoke } = await this.core();
    await invoke("lane_file_editor", { worktree, path, editor, row });
  }
  async laneReview(worktree: string) {
    const { invoke } = await this.core();
    return readLaneReview(await invoke<unknown>("lane_review", { worktree }));
  }
  async folderDiff(dir: string, since: number) {
    const { invoke } = await this.core();
    return readLaneFolder(await invoke<unknown>("folder_diff", { dir, since }));
  }
  async folderReview(dir: string, since: number) {
    const { invoke } = await this.core();
    return readLaneReview(await invoke<unknown>("folder_review", { dir, since }));
  }
  async laneRemote(worktree: string) {
    const { invoke } = await this.core();
    return readLaneRemote(await invoke<unknown>("lane_remote", { worktree }));
  }
  async laneKeys(worktree: string) {
    const { invoke } = await this.core();
    // with the commits a push would send (item 120)
    return savedKeys(await invoke<unknown>("lane_diff", { worktree, history: true }));
  }
  async mainMoved(cwd: string, o: { base?: string | null; branch?: string | null; show?: string[] } = {}) {
    const { invoke } = await this.core();
    return readView(await invoke<unknown>("session_main_moved", { cwd, base: o.base ?? null, branch: o.branch ?? null, show: o.show ?? [] }));
  }
  async projectIcon(cwd: string) {
    const { invoke } = await this.core();
    const got = await invoke<unknown>("project_icon", { cwd });
    return typeof got === "string" ? got : null;
  }
  async reveal(cwd: string) {
    const { invoke } = await this.core();
    await invoke("session_reveal", { cwd });
  }
  async openTerminal(cwd: string) {
    const { invoke } = await this.core();
    await invoke("session_open_terminal", { cwd });
  }
  async editors() {
    const { invoke } = await this.core();
    const list = await invoke<unknown>("editors_installed");
    // (id, label) pairs, as the shell sends them
    return Array.isArray(list) ? list.flatMap((p) => (Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "string" ? [{ id: p[0], label: p[1] }] : [])) : [];
  }
  async openInEditor(cwd: string, editor: string, at?: { path: string; row?: number; col?: number }) {
    const { invoke } = await this.core();
    await invoke("session_open_in_editor", { cwd, editor, file: at?.path ?? null, row: at?.row ?? null, col: at?.col ?? null });
  }
  async filesInFolder(cwd: string, paths: string[]) {
    const { invoke } = await this.core();
    const got = await invoke<unknown>("session_files_in_folder", { cwd, paths });
    // one answer for each path asked, a string or null
    return paths.map((_, i) => (Array.isArray(got) && typeof got[i] === "string" ? (got[i]) : null));
  }
  async saveCsv(name: string, text: string) {
    const { invoke } = await this.core();
    // the shell opens the save dialog itself; only a suggested name and the text cross, never a path
    const got = await invoke<unknown>("save_csv_file", { name, text });
    return got === "saved" ? "saved" : "cancelled";
  }
  async saveText(name: string, ext: string, text: string) {
    const { invoke } = await this.core();
    // As `saveCsv`: the shell opens the dialog itself and checks the kind; only a suggested name, the kind and the text cross.
    const got = await invoke<unknown>("save_text_file", { name, ext, text });
    return got === "saved" ? "saved" : "cancelled";
  }
  async saveJson(name: string, text: string) {
    const { invoke } = await this.core();
    const got = await invoke<unknown>("save_json_file", { name, text });
    return got === "saved" ? "saved" : "cancelled";
  }
  async pastChats(agent: "claude" | "codex", cwds: string[]) {
    const { invoke } = await this.core();
    return invoke<PastChat[]>("past_chats_list", { agent, cwds });
  }
  async pastMessages(agent: "claude" | "codex", id: string, cwd: string) {
    const { invoke } = await this.core();
    return invoke<PastMsg[]>("past_chat_messages", { agent, id, cwd });
  }
  async pastRecent(agent: "claude" | "codex", cwds: string[], max: number) {
    const { invoke } = await this.core();
    return invoke<PastChat[]>("past_chats_recent", { agent, cwds, max });
  }
  async importScan() {
    const { invoke } = await this.core();
    const found = readFound(await invoke<unknown>("import_past_scan"));
    if (!found) throw new Error("unread");
    return found;
  }
  async conversationState(agent: "claude" | "codex", id: string, account?: string) {
    const { invoke } = await this.core();
    return invoke<ConvState>("conversation_state", { agent, id, account: account ?? null });
  }
  async codexConversation(id: number) {
    const { invoke } = await this.core();
    return invoke<string | null>("codex_conversation", { id });
  }
  async terminalState(id: number) {
    const { invoke } = await this.core();
    return invoke<import("./terminalState").TerminalState | null>("terminal_state", { id });
  }
  async badge(count: number) {
    const { invoke } = await this.core();
    await invoke("asks_badge", { count });
  }
  async power(busy: boolean, now: boolean) {
    const { invoke } = await this.core();
    await invoke("power_busy", { busy, now });
  }
  async providers() {
    const { invoke } = await this.core();
    return invoke<ProviderView[]>("providers_list");
  }
  async providerSave(id: string, patch: ProviderPatch) {
    const { invoke } = await this.core();
    return invoke<ProviderView>("provider_save", { id, patch });
  }
  async providerVersion(id: string) {
    const { invoke } = await this.core();
    return invoke<string | null>("provider_version", { id });
  }
  async providerSignin(id: string) {
    const { invoke } = await this.core();
    return invoke<SignIn | null>("provider_signin", { id });
  }
  async agentSignIn(agent: string, account?: string) {
    const { invoke } = await this.core();
    return invoke<boolean>("agent_signin_start", { agent, account: account ?? null });
  }
  async customList() {
    const { invoke } = await this.core();
    return invoke<CustomList>("custom_agents_list");
  }
  async customPreview(label: string, program: string, args: string, install: string) {
    const { invoke } = await this.core();
    return invoke<CustomPreview>("custom_agent_preview", { label, program, args, install });
  }
  async customBotPreview(label: string, program: string, args: string[], install: string) {
    const { invoke } = await this.core();
    return invoke<CustomPreview>("custom_agent_bot_preview", { label, program, args, install });
  }
  async customConfirm(entry: CustomEntry) {
    const { invoke } = await this.core();
    await invoke("custom_agent_confirm", { entry });
  }
  async customRemove(id: string) {
    const { invoke } = await this.core();
    await invoke("custom_agent_remove", { id });
  }
  async acpRegistry() {
    const { invoke } = await this.core();
    return invoke<RegistryList>("acp_registry_list");
  }
  async acpRegistryPreview(id: string) {
    const { invoke } = await this.core();
    return invoke<CustomPreview>("acp_registry_preview", { id });
  }
  async acpEnvSave(entry: string, name: string, value: string) {
    const { invoke } = await this.core();
    try {
      await invoke("acp_env_save", { entry, name, value });
    } catch (e) {
      // the shell's refusal is one word; nothing of the value is in it
      throw new Error(typeof e === "string" ? e : "keychain", { cause: e });
    }
  }
  async acpEnvRemove(entry: string, name: string) {
    const { invoke } = await this.core();
    try {
      await invoke("acp_env_remove", { entry, name });
    } catch (e) {
      throw new Error(typeof e === "string" ? e : "keychain", { cause: e });
    }
  }
  async acpEnvKept(entry: string) {
    const { invoke } = await this.core();
    const got = await invoke<unknown>("acp_env_kept", { entry });
    if (!Array.isArray(got)) throw new Error("keychain");
    return got.filter((n): n is string => typeof n === "string");
  }
  async diskWatch(warnGb: number) {
    const { invoke } = await this.core();
    return invoke<DiskState>("disk_watch", { warnGb });
  }
  onDiskLevel(fn: (s: DiskState) => void) {
    let stop: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen<DiskState>("disk-level", (e) => fn(e.payload)))
      .then((un) => (gone ? un() : (stop = un)))
      .catch(() => {});
    return () => {
      gone = true;
      stop?.();
    };
  }
  async write(id: number, data: string) {
    const { invoke } = await this.core();
    await invoke("session_write", { id, data });
  }
  /** Drawn bytes not yet sent to the shell, by session. */
  private drawn = new Map<number, number>();
  /** A send of `drawn` is waiting for the end of this task. */
  private sending = false;
  /** One `session_ack` per session for everything drawn in the same task: xterm runs the callbacks of a whole
   *  slice of its write queue (up to 12 ms of messages) in one task, so a flood costs one call per slice instead
   *  of one per message. A call that fails is not lost credit: its bytes go back into `drawn` and ride on the next
   *  acknowledgement (any session's), so the shell's count of what the page has drawn stays whole. */
  ack(id: number, bytes: number) {
    this.drawn.set(id, (this.drawn.get(id) ?? 0) + bytes);
    if (this.sending) return;
    this.sending = true;
    queueMicrotask(() => {
      this.sending = false;
      const all = [...this.drawn];
      this.drawn.clear();
      const keep = (sid: number, n: number) => void this.drawn.set(sid, (this.drawn.get(sid) ?? 0) + n);
      void this.core().then(
        ({ invoke }) => {
          for (const [sid, n] of all) void invoke("session_ack", { id: sid, bytes: n }).catch(() => keep(sid, n));
        },
        () => all.forEach(([sid, n]) => keep(sid, n)),
      );
    });
  }
  async resize(id: number, cols: number, rows: number) {
    const { invoke } = await this.core();
    await invoke("session_resize", { id, cols, rows });
  }
  async close(id: number) {
    const { invoke } = await this.core();
    // Only the shell's exact true is an exit (item crfj); anything else, an older shell's null included, is not confirmed.
    return (await invoke<unknown>("session_close", { id })) === true;
  }
}

/** The shell's `Landed`, read field by field: anything not of the expected shape is left empty, and an outcome it does not know is
 *  none at all. */
function readLanded(v: unknown): LaneLanded | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  const outcome = r.outcome === "landed" || r.outcome === "nothing" || r.outcome === "kept" ? r.outcome : null;
  if (!outcome) return null;
  const why = r.why === "outside" || r.why === "bad_path" || r.why === "other_repo" || r.why === "would_not_apply" ? r.why : "";
  const files = strings(r.files);
  const cut = strings(r.cut);
  return {
    outcome,
    files,
    filesTotal: typeof r.files_total === "number" ? r.files_total : files.length,
    conflicts: strings(r.conflicts),
    cut,
    cutTotal: typeof r.cut_total === "number" ? r.cut_total : cut.length,
    keys: strings(r.keys),
    patch: typeof r.patch === "string" ? r.patch : "",
    why,
    outside: strings(r.outside),
    error: typeof r.error === "string" ? r.error : "",
  };
}
