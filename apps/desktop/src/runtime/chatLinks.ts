// What a runtime answers about chat links (docs/pilot-api.md, "Chat links"; docs/decisions/gap-share-chat.md): a read-only copy of
// one of Buddy's conversations, which anyone with the link can read for seven days. Like the artifact ops (artifacts.ts), the
// shapes live here beside the runtime, and `OpMap` in lib/protocol.ts extends them, so a runtime that does not answer one does not
// compile.
//
// A link is public, so `chatLinks.create` takes nothing to share from its caller: only the id of an ask the person settled through
// approval-core (artifactAsks.ts, `askToShareChat`), whose plan names the conversation and whether details are included. The API
// makes the copy from the conversation it keeps, so nothing the desktop holds can end up in a link. There is no other op that makes
// one: the chat's Share… and anything else in this app have one way to a chat link, the ask.

/** How long a link opens, in seconds: seven days (the API's `CHAT_LINK_MS`). */
export const CHAT_LINK_SECONDS = 7 * 24 * 60 * 60;

/** Whether making a link is open now, as the API says it: on, switched off by the operator, or with no web address for links. */
export type ChatPublishing = "on" | "feature_disabled" | "web_origin_not_configured";

/** One open chat link of the shop, its times in seconds. The link itself is shown once, when it is made, and never listed. */
export interface ChatLink {
  id: string;
  /** the API's id of the conversation it copies */
  thread: string;
  title: string;
  includeDetails: boolean;
  createdAt: number;
  expiresAt: number;
  opens: number;
  messages: number;
}

/** A conversation as Share… shows it before anything is asked: the shop it is of, its title and how many messages it holds now. */
/** How many of a chat's newest messages a link copies: apps/api's `SNAPSHOT_MESSAGES`, which the dialog says before the person agrees. */
export const SHARE_MESSAGES = 200;

export interface ChatShareTarget {
  shop: string;
  title: string;
  messages: number;
}

/** What one ask to share a chat shows, and all a yes allows: this conversation, as it is when the link is made, with or without
 *  details. `bot` and `thread` are the app's names for it; the runtime finds the API's own. */
export interface ChatSharePlan extends ChatShareTarget {
  bot: string;
  thread: string;
  includeDetails: boolean;
}

export interface ChatLinkOps {
  /** The conversation `thread` of `bot`, as a link of it would be made now. Refused `not_shareable` for one the API does not keep
   *  (any chat but Buddy's conversations, or one whose first message has not been sent), `not_yours` for a shop the person helps at. */
  "chatLinks.target": { params: { bot: string; thread: string }; result: ChatShareTarget };
  /** The open links of the shop the switcher shows, newest first, and whether making one is open now. */
  "chatLinks.list": { params: Record<string, never>; result: { shop: string; publishing: ChatPublishing; links: ChatLink[] } };
  /** Makes the link ask `ask` showed, once that ask was settled with a yes. Refused `not_settled` for any other ask and one used. */
  "chatLinks.create": { params: { ask: string }; result: { link: ChatLink; url: string } };
  /** Stops link `id` of `shop`: it says "This link was switched off" from then on. */
  "chatLinks.stop": { params: { shop: string; id: string }; result: { id: string } };
}
