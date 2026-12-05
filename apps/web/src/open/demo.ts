/// What each practice link of the hand-off page stands for (item 331, docs/design/redesign/flows/weblinks.md, "Open in the web
/// app"). Anything else is a chat that is missing or not the visitor's, which look the same, so nothing leaks.
export const DEMO_OPEN_TOKENS = {
  chat: "demo-open",
  mac: "demo-open-mac",
  missing: "demo-open-missing",
} as const;

/// The chat the opening link names in the practice, shown in the tab's title only.
export const DEMO_CHAT = "December client update";
