# QA pass: the desktop app's redesign

Run the desktop app's Practice mode in its browser harness (`apps/desktop`'s Playwright setup and its dev server; read
`apps/desktop/README.md` and `playwright.config.ts`), first the whole desktop Playwright suite once (report any spec that
fails or flakes on alpha, with its output), then by hand: the sidebar, the chat column and the full box, Settings as one
window, My team and people, the code editor's lanes, web links, the console, first run. Compare with
`docs/design/redesign/flows/` step by step, at 1280 and 900 wide, light and dark.
