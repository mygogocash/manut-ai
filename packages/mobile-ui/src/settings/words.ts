// The words of the Settings sheet and the Search overlay (item 340), by key.
//
// As the frame's words are (src/strings/frame.ts), they stay in the desktop app's four dictionaries, in the `phone` area
// (apps/desktop/src/i18n/<lang>/phone.ts), under `phone.set.*` and `phone.find.*`, and the host hands them over: this
// package may not import the desktop app (test/boundaries.test.ts). The web's `/app/` writes the same keys in its own table
// (apps/web/src/app/strings.ts), in the words of a workspace and never a shop (the owner, 4 Dec 2026).
export const SETTINGS_WORD_KEYS = [
  "phone.set.title",
  "phone.set.close",
  "phone.set.about",
  "phone.set.version",
  "phone.set.you",
  "phone.set.workspace",
  "phone.set.switchWorkspace",
  "phone.set.general",
  "phone.set.theme",
  "phone.set.themeLight",
  "phone.set.themeDark",
  "phone.set.themeSystem",
  "phone.set.oled",
  "phone.set.textSize",
  "phone.set.textSmall",
  "phone.set.textNormal",
  "phone.set.textLarge",
  "phone.set.textLargest",
  "phone.set.language",
  "phone.set.budget",
  "phone.set.budgetUsed",
  "phone.set.budgetLimit",
  "phone.set.budgetFreeLimit",
  "phone.set.notifications",
  "phone.set.on",
  "phone.set.off",
  "phone.set.security",
  "phone.set.pairedMacs",
  "phone.set.noMacs",
  "phone.set.faceId",
  "phone.set.faceIdBody",
  "phone.set.code",
  "phone.set.codeLive",
  "phone.set.codeAway",
  "phone.set.storage",
  "phone.set.storageBody",
  "phone.set.signOut",
  "phone.set.signingOut",
  "phone.set.exitPractice",
] as const;

export const SEARCH_WORD_KEYS = [
  "phone.find.search",
  "phone.find.close",
  "phone.find.empty",
  "phone.find.none",
  "phone.find.waiting",
  "phone.find.chats",
  "phone.find.projects",
  "phone.find.results",
  "phone.find.scope",
  "phone.find.scopeAll",
  "phone.find.scopeWaiting",
  "phone.find.routines",
  "phone.find.memory",
  "phone.find.searching",
  "phone.find.partial",
  "phone.find.offline",
  "phone.find.failed",
  "phone.find.rateLimited",
  "phone.find.ownerOnly",
  "phone.find.signedOut",
  "phone.find.tooLong",
  "phone.find.retry",
  "phone.find.inCloud",
] as const;

export type SettingsWordKey = (typeof SETTINGS_WORD_KEYS)[number];
export type SearchWordKey = (typeof SEARCH_WORD_KEYS)[number];

/** Every word the two screens read, by the dictionaries' keys. */
export type SettingsWords = Readonly<Record<SettingsWordKey | SearchWordKey, string>>;

/** The two screens' words out of a dictionary that holds them (the phone's `phone` area), so a dictionary that lost a key
 *  fails the host's type check where it hands them over. */
export function settingsWordsOf(dictionary: SettingsWords): SettingsWords {
  const out: Partial<Record<SettingsWordKey | SearchWordKey, string>> = {};
  for (const key of [...SETTINGS_WORD_KEYS, ...SEARCH_WORD_KEYS]) out[key] = dictionary[key];
  return out as SettingsWords;
}
