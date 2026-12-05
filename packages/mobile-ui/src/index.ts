// The shared mobile views (item 335b, Gate G3): the ask cards, the Mac pages' words and forms, and the MobileHost, for the
// iPhone app (apps/phone) and the owner's web app at `/app/` (apps/web/app/index.html). The phone's chat frame is the
// "./frame" entry (src/frame/index.ts). README.md says what lives here and the rules test/boundaries.test.ts holds.
export { MobileHostProvider, useMobileHost, type MobileHost, type ShellStart, type YourMacProps } from "./host";
export type { PinnedTab } from "./shell/model";
export { FRAME_WORD_KEYS, fill, shellWordsOf, type FrameWordKey, type FrameWords, type MobileStrings, type MobileWords } from "./strings/frame";
export { fileWords, machineManagementWords, macEn, previewWords, simWords, type MacStrings } from "./strings/mac";
export { answerOf, ApprovalCard, CommandBox, NoteBanner, QuestionCard, SettledAsk } from "./asks/AskCards";
export { MachineActions, NewThread, OperationNote, Picture, SendMessage } from "./mac/MachineWork";
export { Notify } from "./mac/Notify";
export { useMachines } from "./mac/useMachines";
export type { HostSettings, SettingsPrefs, TextSize, Theme } from "./settings/model";
export { SEARCH_WORD_KEYS, SETTINGS_WORD_KEYS, settingsWordsOf, type SettingsWords } from "./settings/words";
export type { ControlsWords } from "./controls/words";
export type { DataWords, SitesWords } from "./controls/dataWords";
export type { MobilePrefsStore } from "./prefsSchema";
