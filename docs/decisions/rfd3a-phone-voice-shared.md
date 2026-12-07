# Item rfd3a: the phone uses the shared voice engine

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Stopped at the measurement: no code changed. `apps/phone/src/voice.ts` already builds on `@manut/voice` (item 346a, #512) and keeps only the phone's `manut-voice` plugin bridge (`phoneEars`, `phoneMouth`, `codeOf`). | The 6 Dec baseline's D3 voice row (47 cloned lines, `desktop/src/voice/engine.ts` against `phone/src/voice.ts`) no longer describes a copy of `packages/voice`. What is left is a 23-line Tauri channel bridge (`tauriEars` and `phoneEars`) that the desktop and the phone each write against their own plugin. | Claude | Not applicable |
| 7 Dec 2026 | Left the Tauri `listen` bridge in the two apps instead of moving it into `packages/voice`. | The package is dependency-free by design (its `package.json`), and the bridge would need `@tauri-apps/api` there. The two copies also differ where the person's microphone is concerned: the desktop imports Tauri lazily and rethrows the shell's error as it came, the phone calls the plugin at once (so a cancel stops the microphone in the same turn as the ask) and rethrows only the error's code. Merging them would touch when the microphone is asked for and what a refusal says, which this refactor must not change. A shared factory taking `invoke`, `Channel`, the command names and the error mapper is possible, but it is a design call and wants its own item and the owner's eye on the ask rule. | Claude | Not applicable |

Measured on this branch (made from alpha on 7 Dec 2026):

- Clones: `npx --yes jscpd apps/desktop/src/voice apps/phone/src packages/voice/src --format "typescript,tsx" --min-lines 8 --min-tokens 60 --ignore "**/node_modules/**,**/*.test.*" --reporters console --silent` finds 2 clones, 34 lines (1.22%), over the three folders. There is no clone between the phone and `packages/voice`.
- The phone's production build (`pnpm --config.verify-deps-before-run=false build` in `apps/phone`): main chunk `index-*.js` 659.62 kB, 206.65 kB gzip. Nothing was changed, so the after is the same.
