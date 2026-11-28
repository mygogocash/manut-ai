# Rune reviewed for Manut AI (the owner's ask of 28 Nov 2026)

The owner asked whether Rune (`anomalyco/rune`, MIT, by Anomaly, the makers of OpenCode) has benefits for Manut AI. Rune
is a GPU-rendered native UI framework in Rust for macOS, Windows, Linux, iOS and the web, with its own renderer (wgpu and a
native Metal backend), text (Parley), layout, spring motion and AccessKit accessibility; every app can run headless,
render to PNG and dump its element tree for an agent to check. It is pre-release (created 22 Oct 2026): it is pinned to a
git revision and patches `winit`, `wgpu-hal`, `naga` and AccessKit crates at the workspace root. On iOS it renders into a
`CAMetalLayer` a host app supplies (`LayerHost`), so a Swift shell still owns the app.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 28 Nov 2026 | Rune is not adopted for the Mac desktop | Manut AI's interface is a React page in Tauri's web view, held by about 7,300 unit tests and every Playwright spec; Rune would be a rewrite of that whole layer, not a lift. It is pre-release, its root crate patches would sit beside Tauri's own window and accessibility crates, and a new dependency is the owner's yes. Nothing in the code mode's plan is slowed by the web view today | Claude | Revisit if the web view becomes the limit |
| 28 Nov 2026 | Rune is one of the candidates the iOS design pass (row 166) weighs, beside Tauri 2's iOS target, a Swift app and Expo as Paradev's: native Rust UI shared with the shell, headless checks, but a Swift shell for the app's life, passkeys and push all the same, the phone's end-to-end channel (`packages/remote-channel`, Web Crypto) ported to Rust, and a framework a month old | Each road has a real cost; a design pass decides with the owner (111e), and a spike comes only if it favours Rune | Claude | Drop it from row 166 |
| 28 Nov 2026 | What may be learned from Rune without a dependency: its spring motion and its components (`rune-kit`, among them a split diff and a chat) as references beside Paradev's for the code mode's look and feel, under its MIT licence | The owner's ask of 28 Nov is to align the code mode with the best interaction practice; Rune's demo is a coding agent's app | Claude | None needed |
