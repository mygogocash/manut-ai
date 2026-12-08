/// The pairing link a page was opened with (`/app/#pair=...`), taken out of the address at once so the code's secret stays
/// in no history entry, and whether the page runs as the installed app. The web app reads it (apps/web/src/app/mac/setup.ts,
/// `takeOpenedLink`) and the Your Mac tab takes it as a prop, so the type lives beside the tab.
export type OpenedLink = { readonly link: string; readonly installed: boolean };

/// A Mac chat chosen outside the Your Mac tab (such as Search on `/app/`), opened once the Mac's list is ready and its
/// session is paired. `waiting` is true when the hit had an open ask.
export type MacChatTarget = { readonly host: string; readonly chat: string; readonly waiting: boolean };
