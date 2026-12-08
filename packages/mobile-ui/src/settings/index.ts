// Settings and Search (items 340 and 348c), exported from the shell's entry (src/shell/index.ts).
export { SettingsSheet, type SettingsSheetProps } from "./SettingsSheet";
export { SearchOverlay, type SearchOverlayProps } from "./SearchOverlay";
export {
  SEARCH_DEBOUNCE_MS,
  SEARCH_GROUPS,
  SEARCH_QUERY_MAX,
  SEARCH_RESULT_LIMIT,
  SEARCH_SCOPES,
  TEXT_SIZES,
  THEMES,
  availableScopes,
  cloudScopeFor,
  isDark,
  macScopeFor,
  macWanted,
  mergeSearchResults,
  queryTooLong,
  searchOf,
  type CloudSearchSource,
  type HostSettings,
  type LiveSearchSources,
  type MacSearchSource,
  type MergeSearchInput,
  type SearchGroup,
  type SearchHit,
  type SearchItem,
  type SearchScope,
  type SearchSources,
  type SettingsPrefs,
  type TextSize,
  type Theme,
} from "./model";
export { SEARCH_WORD_KEYS, SETTINGS_WORD_KEYS, settingsWordsOf, type SearchWordKey, type SettingsWordKey, type SettingsWords } from "./words";
export { AppliedLook, useSettingsPrefs } from "./useLook";
