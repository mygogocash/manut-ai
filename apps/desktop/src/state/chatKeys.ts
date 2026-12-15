// How a chat's key reads (item 221b): split out of `chatRoutes.ts`, which also holds the one map of where each chat's answers go, so
// the reducer can read a key without reaching that map. The second window folds its lane's journal with the reducer
// (`windows/coreFeed.ts`), and `windows/secondary.test.ts` refuses the route map by name in everything it reaches.

/** Key of a folder chat's events. */
export const folderKey = (bot: string, session: string) => `fold:${bot}:${session}`;
/** True for a SESSIONS chat key (not a bot's main chat). */
export const isSessionChat = (key: string) => key.startsWith("fold:") || key.startsWith("agent:");
/** Whether `key` is a coding chat's (`agent:<id>`, and the panels that borrow the prefix, such as `agent:next-step`). The editor runs it on
 *  this computer, so it belongs to no workspace, as chat/box/scope.ts says of its chips: its words are the same whichever workspace is open
 *  (item 361). Here, and not in app/draftScope.ts which re-exports it, because the reducer asks it and the second window reaches the reducer
 *  without that module's store. */
export const isCodingKey = (key: string): boolean => key.startsWith("agent:");
