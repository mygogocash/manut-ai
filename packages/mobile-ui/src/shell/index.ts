// The mobile shell (item 336): the floating chrome, the three tabs and the pinned ones, the drawer of plain rows and the
// tablet's sidebar, for the iPhone app's frame and the web's `/app/` behind its switch. Its own entry, as the frame is, so a
// host that draws neither takes none of its stylesheets or faces. It brings the frame's stylesheet too, whose drawer and page
// classes it draws with.
import "../frame/frame.css";
export { MobileShell, PracticePill, type MobileShellProps, type PracticeNote, type ShellWords } from "./MobileShell";
export { ShellDrawer, type DrawerRow } from "./ShellDrawer";
export { MAX_PINNED, ROOT_TABS, canGoBack, pinTab, pinnedOf, popOff, pushOnto, rootOf, topOf, tucked, type PinnedTab, type RootTab, type Stack, type TabId } from "./model";
export { useKeyboardInset, useWide } from "../frame/hooks";
export { CallIcon, HomeIcon, MoreIcon, NeedsIcon, VoiceIcon } from "../frame/icons";
export { CharacterFace, MemberFace } from "../frame/Face";
export { lookOf } from "@manut/faces";
// Settings and Search (item 340), the sheet and the overlay the shell's hosts open.
export * from "../settings";
// The morning brief (item 350a): which summary Home shows, the thread's summaries among its messages, and this device's dismissals.
export { BRIEF_FRESH_MS, briefCardOf, briefsOf, dismissBrief, dismissedBriefs, threadWithBriefs, type Brief, type BriefSource, type BriefStorage, type ThreadEntry } from "../cloud/brief";
// The chat's floating title (item 338), which the web's `/app/` puts over its own chat with Manut, the companion.
export { ChatTitle } from "../chat/ChatTitle";
export { Composer, MESSAGE_MAX } from "../chat/Composer";
// Voice (item 346b): Call's flag and voice mode on a conversation, for the web's own chat with Manut.
export { useCall, type Call } from "../voiceui/useCall";
export { voiceWords } from "../voiceui/words";
export { MoreAction, MoreHub, MorePill, usePrefs, type Hue, type MoreCloudChats, type MoreTile } from "../more";
export { moreWordsOf, type MoreWords } from "../strings/frame";
export { CustomizeIcon, LockIcon, MacIcon, ScheduledIcon, SearchIcon, WorkspaceIcon } from "../frame/icons";
// Live More and Settings controls (item 344a).
export * from "../controls";
// The composer's + and its sheet (item 343): a text file or pasted text sent with a message to the workspace's chat with Manut.
export { AttachedChip, useAttach, type AttachWords } from "../chat/Attach";
export { attachFile, attachText, FILE_MAX_CHARS, type Attachment, type AttachRefusal } from "../chat/attachRules";
export {
  HOME_NEEDS_MAX,
  HomeComposer,
  HomeNeedsList,
  HomeNewsSentence,
  HomeScreen,
  NEWS_NAMED_MAX,
  NEWS_TITLE_MAX,
  THAI_SURFACE_LABELS,
  TeamChatList,
  briefCard,
  chatMemberId,
  clearMobileHomeContexts,
  clearMobileWorkspaceDrafts,
  clipNewsTitle,
  composerState,
  dropMobileWorkspaceDraft,
  faceIdForMember,
  formatNewsPart,
  formatPhoneTeamNews,
  greetName,
  hostHealthMap,
  keepMobileHomeContext,
  leadWith,
  memberDisplayName,
  mobileSafeExcerpt,
  mobileShopDisambiguator,
  partOfDay,
  phoneNeedsItems,
  phoneTeamNews,
  phoneTeamRows,
  readMobileHomeContext,
  readMobileWorkspaceDraft,
  resolveMobileHomeContext,
  safeFormatTime,
  safeLine,
  saveMobileWorkspaceDraft,
  type HomeCard,
  type HomeScreenProps,
  type HostHealth,
  type MobileDraftHold,
  type MobileHomeContext,
  type MobileHomeSignedReply,
  type PhoneNamed,
  type PhoneNeedsItem,
  type PhoneNeedsSurfaceData,
  type PhoneNewsInput,
  type PhoneNewsPart,
  type PhoneTeamInput,
  type PhoneTeamRow,
  type PhoneTeamStatus,
  type SourceReturnTarget,
  type SurfaceFreshness,
  type WorkCounts,
  type WorkspaceSurfaceScope,
} from "../screens/home";
export { TEAM_HOME_LOCALES, TEAM_HOME_WORDS, teamHomeLangOf, teamHomeWordsFor, type TeamHomeLang, type TeamHomeWords } from "../strings/teamHome";
export { DESK_SHEET_LOCALES, DESK_SHEET_WORDS, deskSheetLangOf, deskSheetWordsFor, type DeskSheetLang, type DeskSheetWords } from "../strings/deskSheet";
export { LIVE_ANSWERS_LOCALES, LIVE_ANSWERS_WORDS, liveAnswersLangOf, liveAnswersWordsFor, stopReasonNoteFor, type LiveAnswersLang, type LiveAnswersWords } from "../strings/liveAnswers";
export { useEscape, type EscapeTier } from "../useEscape";
export { createStreamCoalescer, stabilizeStreamingMarkdown, STREAM_PAINT_MS, type StreamCoalescer } from "../chat/streamMarkdown";
export {
  FloatingQuoteButton, formatQuotedMessage, normalizeQuotedText, QUOTE_SELECTION_MAX_CHARS, QUOTE_TAP_MAX_CHARS, QuoteChip, quoteExcerptOf, QuoteReplyButton, selectedQuoteForReply, useSelectionQuote,
  type FloatingQuote, type QuotedReply,
} from "../chat/quote";
export {
  DeskDoneLine,
  DeskSheet,
  LiveDeskLine,
  dedupePhoneDeskSteps,
  deskSnapshotFromChat,
  phoneDeskDoneSummary,
  phoneDeskHeadline,
  phoneDeskLiveLine,
  phoneDeskPageInHand,
  phoneDeskTypedNotice,
  type DeduplicatedPhoneStep,
  type DeskSheetProps,
  type PhoneDeskHeadlineView,
  type PhoneDeskPageMode,
  type PhoneDeskPageView,
  type PhoneDeskSnapshot,
  type PhoneDeskStage,
  type PhoneDeskStep,
  type PhoneDeskTypedPhase,
  type PhoneLiveLineView,
} from "../desk";
export { givenMemberName, isGivenMessage, parseMessageJob, type MessageJob } from "../cloud/given";
// The shared lifelong Manut thread and inline approval cards (item 342c).
export {
  COMPANION_MESSAGE_MAX, companionShopOf, ManutThread, manutThreadApi, PASS_ON_MAX_CHARS, passable, timelineOf,
  type Answered, type ManutThreadApi, type ManutThreadProps,
} from "../cloud/ManutThread";
export {
  CHARACTER_WORDS_EN,
  CHARACTER_WORDS_TH,
  CharacterPicker,
  CharacterSheet,
  type CharacterPickerProps,
  type CharacterSheetProps,
  type CharacterWords,
} from "../characters";
