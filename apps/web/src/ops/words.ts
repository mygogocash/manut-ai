/// Operator console wording barrel, split by view under `./words/` (Perf Plan #10) so each view holds its own words
/// without a single 2,700-line file while preserving every existing import path (`OpsConsole`, `OneShop`, tests).
export { isAuthError, memberName, memberRole, moneyText, monthName, monthsBack } from "./words/helpers";
export { switchesWords } from "./words/switches";
export { errorText, switchesErrorText } from "./words/errors";
export {
  deleteAfterText,
  deletedText,
  deleteRefusalText,
  deleteWhatText,
  deletionLinkHelp,
  deletionRequestText,
  isWipeIncomplete,
  shopDataWords,
  unfinishedText,
} from "./words/shopData";
export { gateWords, paymentLinkErrorText, subscriptionErrorText } from "./words/gate";
export {
  auditActionsWithWords,
  auditActorText,
  auditNamesOf,
  auditOutcomeTag,
  auditReasonText,
  auditSentence,
  auditSubjectText,
  auditWords,
  peopleChangedBy,
  peopleChangesOf,
  type AuditNames,
} from "./words/audit";
export { alertsErrorText, callOutcomeTag, modelErrorText, modelSpendWords, percentUsed, spendLevel, type SpendLevel } from "./words/modelSpend";
export { canRetryCard, cardRetryErrorText, cardText, ownerLineErrorText, ownerLineWords } from "./words/ownerLine";
export { newShopErrorText, newShopWords } from "./words/newShop";
export { questionErrorText, questionsWords } from "./words/questions";
export { ownerAccountErrorText, peopleErrorText, peopleWords } from "./words/people";
export { confirmErrorText, factSourceText, forgetAskNotUsedText, memoryErrorText, memoryWords, notUsedText } from "./words/memory";
export { draftSendText, draftsErrorText, draftsWords, jobAboutText, jobEndingNote, jobEndingTag, jobKindText, jobReasonText } from "./words/drafts";
export {
  CONNECTIONS_MOVED_ON,
  connectionMemberName,
  connectionsErrorText,
  connectionsWords,
  outpostTag,
  signInTag,
} from "./words/connections";
export {
  MAKE_REFUSALS,
  makeErrorText,
  makeNextText,
  makeRoutineWords,
  nextRunText,
  noNextReasons,
  routineActionText,
  routineReasonText,
  ROUTINES_MOVED_ON,
  routinesErrorText,
  routinesWords,
  routineTag,
  runTag,
  runText,
  teamTag,
} from "./words/routines";
export { shopsWords } from "./words/shops";
export { lineConnectErrorText, lineConnectWords } from "./words/lineConnect";
export { reportsWords } from "./words/reports";
