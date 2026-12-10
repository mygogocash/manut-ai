// The app's one masker now lives in the workspace package @manut/mask-secrets (packages/mask-secrets: its code, its patterns in
// secrets.json and its shared table of cases), so the desktop and the API's Worker share one file and neither imports from the
// other's source (item 102l-1). This module re-exports every name it used to define, so the desktop's importers stay as they
// are. The shell's twin (src-tauri/src/mask.rs) reads the same secrets.json from the package, as JavaScript reads it (item
// 205), and masks a lane's file views and found lines before they reach the page, which shows them as they arrive.
export { keyBlockBegin, keyBlockEnd, MASK, maskCommand, maskSecrets, type MaskSpan, maskSpans, revealHidden, showCommand } from "@manut/mask-secrets";
