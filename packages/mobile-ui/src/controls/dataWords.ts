// The words of Sites and Data controls (item 344b), by key, handed over by the host as `ControlsWords` are: the web writes them in
// English in its own table (apps/web/src/app/strings.ts, `sites` and `data`), and never says "shop" (the owner, 4 Dec 2026). The
// phone draws neither page until it can sign in to the cloud, so the four desktop dictionaries get these keys then.

export interface SitesWords {
  sites: string;
  sitesHint: string;
  loading: string;
  loadFailed: string;
  retry: string;
  changeFailed: string;
  cancel: string;
  save: string;
  /** Saved sign-ins. */
  signIns: string;
  signInsEmpty: string;
  /** `{name}`: a member's id is shown as its name. */
  memberNames: Readonly<Record<string, string>>;
  /** `{names}`: who may use a sign-in. */
  usedBy: string;
  /** `{when}`: when its password was set. The password itself is never shown. */
  passwordSet: string;
  broken: string;
  addSignIn: string;
  siteLabel: string;
  originsLabel: string;
  originsHelp: string;
  usernameLabel: string;
  passwordLabel: string;
  /** For a change: leave the password empty when only taking addresses away. */
  passwordChangeHelp: string;
  membersLabel: string;
  add: string;
  newPassword: string;
  whoMayUse: string;
  rename: string;
  changeAccount: string;
  remove: string;
  /** `{site}`: the sign-in's name in a button's name for a screen reader. */
  newPasswordNamed: string;
  whoMayUseNamed: string;
  renameNamed: string;
  changeAccountNamed: string;
  removeNamed: string;
  /** `{site}` and `{username}`: what Remove takes away, asked once. */
  removeSignInAsk: string;
  removeYes: string;
  keep: string;
  saved: string;
  /** Outposts. */
  outposts: string;
  outpostsHint: string;
  outpostsEmpty: string;
  thisMac: string;
  cloud: string;
  online: string;
  asleep: string;
  outpostNameLabel: string;
  renameOutpostNamed: string;
  removeOutpostNamed: string;
  /** `{name}`. */
  removeOutpostAsk: string;
  /** Google. */
  google: string;
  googleHint: string;
  googleConnected: string;
  googleNotConnected: string;
  /** `{title}`: the sheet the books go to. */
  googleSheet: string;
  openSheet: string;
  connect: string;
  /** Shown with the link to Google's page once the API answered it. */
  connectOpen: string;
  connectLink: string;
  disconnect: string;
  disconnectAsk: string;
  disconnectYes: string;
  disconnected: string;
  monthLabel: string;
  sendBooks: string;
  booksAsked: string;
  booksDraft: string;
  /** Refusals the API sends, in words. */
  refusal: Readonly<Record<string, string>>;
}

export interface DataWords {
  data: string;
  dataHint: string;
  loading: string;
  loadFailed: string;
  retry: string;
  changeFailed: string;
  keep: string;
  exportTitle: string;
  exportHint: string;
  exportButton: string;
  /** The second tap that hands over a file already prepared, when the system needs a fresh tap to share it. */
  shareExportButton: string;
  /** `{name}`: the file that was saved. */
  exported: string;
  chatsTitle: string;
  chatsHint: string;
  chatsEmpty: string;
  /** `{count}`. */
  messages: string;
  deleteChat: string;
  /** `{title}`. */
  deleteChatNamed: string;
  /** `{title}`: the exact chat the question names. */
  deleteChatAsk: string;
  deleteChatYes: string;
  chatDeleted: string;
  accountTitle: string;
  accountHint: string;
  /** `{name}`: the label of one workspace's name field. */
  typeName: string;
  deleteAccount: string;
  /** After `deletion_incomplete`: the same confirmation goes again. */
  deletionIncomplete: string;
  finishDeleting: string;
  /** Signed out in the middle of finishing: sign in, open Data controls, press Finish deleting. */
  deletionSignIn: string;
  refusal: Readonly<Record<string, string>>;
}
