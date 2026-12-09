// How a chat's key reads (item 221b): split out of `chatRoutes.ts`, which also holds the one map of where each chat's answers go, so
// the reducer can read a key without reaching that map. The second window folds its lane's journal with the reducer
// (`windows/coreFeed.ts`), and `windows/secondary.test.ts` refuses the route map by name in everything it reaches.

/** Key of a folder chat's events. */
export const folderKey = (bot: string, session: string) => `fold:${bot}:${session}`;
/** True for a SESSIONS chat key (not a bot's main chat). */
export const isSessionChat = (key: string) => key.startsWith("fold:") || key.startsWith("agent:");
