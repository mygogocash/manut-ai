# Item 166: the iOS design pass

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Recommend keeping the installed web app as the iPhone app through the pilot, and, when a store app is wanted, Tauri 2's iOS target hosting the web app's Your Mac pages with small Swift plugins (Keychain behind Face ID, passkeys through associated domains, content-free APNs, later Live Activities); not Expo, a Swift rewrite or Rune. Each question's answer is in `docs/ios-design.md`; the owner chooses in item 111e | The phone is a client of the Mac, and the web app already pairs, answers with a passkey, takes content-free push and has Practice mode; Tauri keeps one toolchain and the end-to-end channel unchanged; the others rewrite the pages or port the channel | The lead (Claude) | The owner picks another road in 111e |
