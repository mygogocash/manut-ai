# QA pass: the web app's /app/ mobile shell in a browser

Run `/app/` with the mobile shell switch on (`pnpm --filter @manut/web dev`, then `/app/?shell=1`; or build with
`VITE_MOBILE_SHELL=1`) at the phone sizes the `web-phones` Playwright projects use (360 and 375 wide, an iPhone and a
Pixel), in WebKit and Chromium: the shell, the chat, first run, Needs you, Your Mac, Workspaces. Then compare what you saw
with `docs/design/redesign/flows/chat.md`, `account.md` and `approvals.md` step by step.
