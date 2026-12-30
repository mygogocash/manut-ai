// The shared mobile views (item 335b, Gate G3): the ask cards, the Mac pages' words and forms, and the MobileHost, for the
// iPhone app (apps/phone) and the owner's web app at `/app/` (apps/web/app/index.html). The phone's chat frame is the
// "./frame" entry (src/frame/index.ts). README.md says what lives here and the rules test/boundaries.test.ts holds.
export { MobileHostProvider, useMobileHost, type HostHaptics, type MobileHost, type ShellStart, type WorkspaceChat, type WorkspaceChats, type YourMacProps } from "./host";
export type { PinnedTab } from "./shell/model";
export { FRAME_WORD_KEYS, fill, shellWordsOf, type FrameWordKey, type FrameWords, type MobileStrings, type MobileWords } from "./strings/frame";
export { TEAM_HOME_LOCALES, TEAM_HOME_WORDS, teamHomeLangOf, teamHomeWordsFor, type TeamHomeLang, type TeamHomeWords } from "./strings/teamHome";
export { DESK_SHEET_LOCALES, DESK_SHEET_WORDS, deskSheetLangOf, deskSheetWordsFor, type DeskSheetLang, type DeskSheetWords } from "./strings/deskSheet";
export { LIVE_ANSWERS_LOCALES, LIVE_ANSWERS_WORDS, liveAnswersLangOf, liveAnswersWordsFor, stopReasonNoteFor, type LiveAnswersLang, type LiveAnswersWords } from "./strings/liveAnswers";
export { useEscape, type EscapeTier } from "./useEscape";
export { createStreamCoalescer, stabilizeStreamingMarkdown, STREAM_PAINT_MS, type StreamCoalescer } from "./chat/streamMarkdown";
export {
  FloatingQuoteButton, formatQuotedMessage, normalizeQuotedText, QUOTE_SELECTION_MAX_CHARS, QUOTE_TAP_MAX_CHARS, QuoteChip, quoteExcerptOf, QuoteReplyButton, selectedQuoteForReply, useSelectionQuote,
  type FloatingQuote, type QuotedReply,
} from "./chat/quote";
export {
  consumeChatNdjsonResponse, coordinateStreamStop, generateRequestId, isNdjsonResponse, parseChatStreamFrame, parseRetryAfterHeader, REQUEST_ID_HEADER, REQUEST_ID_RE, STOP_GRACE_MS, STREAM_ACCEPT_HEADER,
  type ChatSendStreamOutcome, type ChatStopResult, type ChatStreamCallbacks, type ChatStreamFrame, type ChatStreamOutcome,
} from "./cloud/chatStream";
export { attachEn, attachTh, editorWords, fileWords, machineManagementWords, macEn, plainWords, previewWords, simWords, type MacStrings, type PlainWords } from "./strings/mac";
export { answerOf, ApprovalCard, approvalWords, CommandBox, NoteBanner, PlainFiles, QuestionCard, SettledAsk } from "./asks/AskCards";
export { MachineActions, NewThread, OperationNote, Picture, SendMessage } from "./mac/MachineWork";
export { Notify } from "./mac/Notify";
// The Your Mac tab and its panels (item rfd2 moved them here from apps/web/src/app/mac, so the phone and the web app both
// draw the one copy), Practice mode's pretend Mac, and the QR scanner the tab takes as a prop.
export { MacTab } from "./mac/MacTab";
export { MachineManagement, MachineTelemetry, UpdateAll } from "./mac/Management";
export { MachinePreviewPanel, PreviewScreen } from "./mac/Preview";
export { MachineTerminalPanel, TerminalScreen } from "./mac/Terminal";
export { MachineSimulatorsPanel } from "./mac/Simulators";
export { MachineEditorPanel } from "./mac/Editor";
export { MachineDrafts, MachineFilesPanel, RemoteFileEditor, RemoteFileView } from "./mac/Files";
export { browserScanner, type Scanner } from "./mac/scan";
export type { MacChatTarget, OpenedLink } from "./mac/opened";
export { PRACTICE_DIGITS, PRACTICE_MAC_OFF, PRACTICE_REPORT, PRACTICE_TAKES_MS, practiceBackend, type PracticeBackend } from "./mac/practice";
// The whole table of the owner's web app and the phone (item rfd2 moved it from apps/web/src/app/strings.ts).
export { appStrings, detectMobileLang, en as appEn, MOBILE_LANG_NAMES, MOBILE_LANGS, th as appTh, type AppStrings, type MobileLang, type Who } from "./strings/app";
export { useMachines } from "./mac/useMachines";
export { SEARCH_DEBOUNCE_MS, SEARCH_QUERY_MAX, SEARCH_RESULT_LIMIT, type HostSettings, type SettingsPrefs, type TextSize, type Theme } from "./settings/model";
export { SEARCH_WORD_KEYS, SETTINGS_WORD_KEYS, settingsWordsOf, type SettingsWords } from "./settings/words";
export type { ControlsWords } from "./controls/words";
export type { DataWords, SitesWords } from "./controls/dataWords";
export {
  CLOUD_SHOP_ROUTES, chatLinkOf, cloudClient, shareAskOf, webTransport, workspacesOf,
  type CloudAnswer, type CloudChatLink, type CloudChatPublishing, type CloudShareAsk, type CloudShareDecision, type CloudClient, type CloudMethod, type CloudRefusal, type CloudReply, type CloudRequest, type CloudResult,
  type CloudSession, type CloudShopRoute, type CloudStreamReply, type CloudStreamRequest, type CloudTransport, type CloudWorkspace, type CodeSent,
} from "./cloud/client";
export {
  createCloudControlsFactory, EXPORT_NEEDS_TAP, forgetHeldCloudDeletion, hasHeldCloudDeletion, subscribeHeldCloudDeletion, cloudConsentUrl, cloudExportName,
  type CloudControlsBundle, type CloudControlsFactory, type CloudControlsFactoryOptions, type CloudControlsInput,
} from "./controls/cloudControls";
export { CloudAccount, CloudSessionProvider, codeFrom, normalizeEmail, useCloudAccount, useCloudSession, type CloudPhase, type CloudSessionValue } from "./cloud/CloudAccount";
export { givenMemberName, isGivenMessage, parseMessageJob, type MessageJob } from "./cloud/given";
export {
  clearCompanionDrafts, COMPANION_PAGE, finalCompanionRefusal, openCompanion, readCanSend, readOlder, RECONCILE_MS, reconcileDroppedCompanion, refusalOf, sanitizeModelName, sendToCompanion, sendToCompanionStream,
  type CompanionApi, type CompanionMessage, type CompanionRefusal, type Pager, type Read, type ReconcileDroppedResult, type Segment, type StreamSendResult, type WebAnswer,
} from "./cloud/companion";
export {
  answerable, askId, choicesOf, decodeApprovals, detailOf, isAsk, optionFor, outcomeSettles, parseAskId, readDecision, readListing, verifyAskFreshness,
  type AskDetail, type AskFreshness, type Left, type Listing, type Outcome, type PassedOn, type ShopApproval,
} from "./cloud/asks";
export {
  CloudOfflineError, cloudNeedsApi, decideAsk, decideAskWithRecheck, isOver, mayAnswer, readInFull, readNeeds, recheckAskBeforeAnswer, searchableAsks, whoDecided,
  type Ask, type NeedsApi, type NeedsRead, type RecheckOptions, type RecheckResult, type ShopProblem,
} from "./cloud/needs";
export {
  approvalChannelOf, canUsePairedMacAction, classifyMobileRoute,
  type ApprovalChannel, type MobileRouteClassification,
} from "./frame/model";
export { answeredWords, AskCard, askParts, langOf, NeedsNotices, outcomeWords, type Tone } from "./cloud/AskCard";
export {
  COMPANION_MESSAGE_MAX, companionShopOf, ManutThread, manutThreadApi, PASS_ON_MAX_CHARS, passable, timelineOf,
  type Answered, type ManutThreadApi, type ManutThreadProps,
} from "./cloud/ManutThread";
export { scopedAskKey, useCloudNeeds, type CloudAnswered, type CloudNeedsInput, type CloudNeedsState } from "./cloud/useCloudNeeds";
export { appStringsFrom, PhoneManutThread, type PhoneManutThreadProps } from "./cloud/PhoneManutThread";
export {
  companionApi, endsSession, FEED_KINDS, feedOf, feedSentence, readAnswer, replyToTask, replyToTaskStream, taskThreadsOf, threadPageOf, threadPresenceOf,
  type CloudMessage, type CloudThread, type FeedKind, type FeedPost, type FeedWords, type ReadOf, type TaskReply, type TaskReplyRefusal, type TaskReplyStream, type ThreadPage, type ThreadPresence,
} from "./cloud/reads";
export {
  CLOUD_SEARCH_MAX_HITS, CLOUD_SEARCH_MAX_SNIPPET, CLOUD_SEARCH_SCOPES, cloudSearchOf, readCloudSearch, readCloudSearchAnswer,
  type CloudSearchAnswer, type CloudSearchHit, type CloudSearchOpens, type CloudSearchOutcome, type CloudSearchScope,
} from "./cloud/search";
export {
  COMPANION_THREAD, FEED_MAX_PAGES, askKey, decideInCloud, mayAnswerHere, offlineReadOf, useWorkspaceReads, workspaceOf,
  type KeepWords, type Part, type WorkspaceReads, type WorkspaceReadsInput,
} from "./cloud/useWorkspaceReads";
export { CloudChatPage, CloudManutPage, FeedCard, ReadError } from "./cloud/CloudPages";
export {
  BRIEF_FRESH_MS, briefCardOf, briefsOf, dismissBrief, dismissedBriefs, threadWithBriefs,
  type Brief, type BriefSource, type BriefStorage, type ThreadEntry,
} from "./cloud/brief";
export { cloudReadsEn, type CloudReadsWords } from "./strings/cloudReads";
export { removeChatEn, type RemoveChatWords } from "./strings/removeChat";
export { shareChatEn, type ShareChatWords } from "./strings/shareChat";
export { cloudChatShare, SHARE_ASKS_HELD, type ChatShareApi, type ShareDone } from "./cloud/shareChat";
export {
  cloudChatRemoval,
  isTerminalRemovalCode,
  practiceChatRemoval,
  REMOVAL_ID_MAX_CHARS,
  REMOVAL_TITLE_MAX_CHARS,
  REMOVAL_TTL_MS,
  removalInputValid,
  type ChatRemovalApi,
  type ChatRemovalAsk,
  type ChatRemovalDone,
  type PracticeRemovalOptions,
  type RemovalChat,
} from "./cloud/removeChat";
export { cloudEn, type CloudWords } from "./strings/cloud";
export {
  clearScopedOffline, entriesOf, keepRead, offlineErasing, OFFLINE_MAX_BYTES, scopeOf, sizeText, viewOf,
  type OfflineClearScope, type OfflineEntry, type OfflineFeedItem, type OfflineMessage, type OfflineOpened, type OfflinePendingRemoval, type OfflineRead, type OfflineRefusal,
  type OfflineResult, type OfflineScope, type OfflineStatus, type OfflineStore, type OfflineThread, type OfflineView,
} from "./offline/model";
export { OfflineCopyView, OfflineStorage, useOfflineStorage } from "./offline/OfflineStorage";
export { offlineEn, type OfflineWords } from "./strings/offline";
export type { MobilePrefsStore } from "./prefsSchema";
// The words of the composer's + sheet (item 343), for a host's strings table.
export type { AttachWords } from "./chat/Attach";
