// Manut AI's free allowance over the connected runtime (item 304b; docs/pilot-api.md, "Buddy's hosted allowance (item 304)"):
// whether it is on for the workspace the switcher shows (`GET /v1/buddy/hosted`), and one message to it
// (`POST /v1/buddy/hosted/chat`), each with that workspace's own owner session, as every other request of the workspace goes.
//
// Rules this module keeps:
// - Owner only. The route spends the workspace's allowance, which is the owner's money, so a workspace the person helps at is
//   refused here with nothing sent (`owner_only`), as the API refuses a helper's session.
// - The workspace is the one shown when the message was sent. It is read once, before anything is sent, and the message goes
//   with that workspace's session even if the switcher moves while it is on its way.
// - Nothing is sent while only a kept read is shown (`live` throws), and a message is never sent again from here: a request
//   that went and got no answer is `unknown`, since the API may have made the call.
// - A read that fails is `unknown`, never "off": the Settings page says it could not tell, rather than that the allowance is
//   closed.
// - Streamed (item 304d): the message goes to `POST /v1/buddy/hosted/stream` through the shell's streaming command
//   (`streamingFetch`), sent by the session layer as every write of the workspace is, so a session opened first and the second
//   try after a 401 carry the same body and the same `requestId`. Each piece reaches `onText` as it comes, until Stop. How it
//   ended is said as what is known: the API's own end line when it came, this app's limit, or a stream broken part way.
import { isCharacterId } from "@manut/character-agents";
import { decodeHostedStatus, HOSTED_PATH, MAX_BY_MEMBER_ROWS, type HostedStatus } from "../ownKey";
import { HOSTED_CHAT_PATH, HOSTED_STREAM_PATH, HostedLines, type HostedChat, type HostedEnd, type HostedLink, type HostedReply } from "../hosted";
import type { OwnerLink } from "./connections";
import { shellStream, streamingFetch, type StreamHow, type StreamShell } from "./shell";
import type { ShopAnswer } from "./shops";

const TEAM_CHARACTERS_PATH = "/v1/team/characters";

/** What a read of the allowance found: its state (plus cloud character names when custom characters appear in `byMember`),
 *  or that it could not be told. */
export type HostedRead =
  | (Extract<HostedStatus, { on: true }> & {
      memberNames?: Readonly<Record<string, string>>;
      /** Set when `GET /v1/team/characters` failed or returned unreadable data, so unresolved custom character ids are not mislabeled as former members. */
      memberNamesUnread?: boolean;
    })
  | { on: false }
  | { on: "unknown" };

/** Extracts validated `{ characterId: displayName }` entries from `GET /v1/team/characters`, bounded by `MAX_BY_MEMBER_ROWS`.
 *  Returns `null` when the payload shape is invalid so callers can distinguish an empty character list from an unreadable response. */
function decodeTeamCharacterNames(json: unknown): Record<string, string> | null {
  if (!json || typeof json !== "object") return null;
  const raw = (json as { characters?: unknown }).characters;
  if (!Array.isArray(raw)) return null;
  const names: Record<string, string> = {};
  let count = 0;
  for (const one of raw) {
    if (count >= MAX_BY_MEMBER_ROWS) break;
    if (!one || typeof one !== "object") continue;
    const { id, name } = one as { id?: unknown; name?: unknown };
    if (!isCharacterId(id) || typeof name !== "string") continue;
    const trimmed = name.trim();
    if (!trimmed) continue;
    names[id] = trimmed;
    count += 1;
  }
  return names;
}

/** The workspace a request goes to: the one shown, which the person owns; or why there is none. */
async function ownedShop(link: OwnerLink): Promise<{ shop: string } | { kind: "not_sent" | "no_shop" | "owner_only" }> {
  try {
    link.live();
    const viewed = await link.viewed();
    if (!viewed) return { kind: "no_shop" };
    if (viewed.role !== "owner") return { kind: "owner_only" };
    // The read above may have fallen back to a kept copy: the live state is checked again after the wait, before anything is sent.
    link.live();
    return { shop: viewed.shop };
  } catch {
    // A kept read is shown, or the shop could not be read: nothing was sent.
    return { kind: "not_sent" };
  }
}

/** The answer of a request that went, as a reply. A workspace the person's place in ended is said by the host, and here as
 *  no workspace. */
function replyOf(link: OwnerLink, shop: string, answer: ShopAnswer): HostedReply {
  switch (answer.kind) {
    case "ok": {
      const text = (answer.json as { text?: unknown } | null)?.text;
      return typeof text === "string" ? { kind: "ok", text } : { kind: "unknown" };
    }
    case "refused":
      return { kind: "refused", status: answer.status, code: answer.code };
    case "left":
      link.departed(shop, answer.departure);
      return { kind: "no_shop" };
    case "signed_out":
      return { kind: "signed_out" };
    default:
      return { kind: "unknown" };
  }
}

/** How a streamed answer that came with a 2xx ended: the reader's own end when it came to one (the API's end line, a limit,
 *  a line it could not read), else the shell's. Only the shell's limit reads as a limit; Stop, a silence and a break read as
 *  broken, since what the answer used could not be confirmed. */
export function streamEnd(lines: HostedLines, how: StreamHow | null): HostedEnd {
  if (lines.over) return { kind: lines.end() };
  return how === "limit" ? { kind: "limit" } : { kind: "broken" };
}

/** The allowance over `link`. Its answer streams through `streams` (the shell's command); with none, it answers whole. */
export function hostedLink(link: OwnerLink, streams: StreamShell | null = shellStream()): HostedLink & { status(): Promise<HostedRead> } {
  /** The workspace to send to, or the refusal that sent nothing. */
  const sendable = async (signal: AbortSignal): Promise<{ shop: string } | HostedReply> => {
    const at = await ownedShop(link);
    if (!("shop" in at)) {
      if (at.kind === "owner_only") return { kind: "refused", status: 403, code: "owner_only" };
      return at.kind === "no_shop" ? { kind: "no_shop" } : { kind: "refused", status: 0, code: "not_sent" };
    }
    // Stop came while the workspace was read: nothing is sent. The signal also goes down to the request, which checks it again
    // after any session open, the wait this check cannot see.
    if (signal.aborted) return { kind: "refused", status: 0, code: "not_sent" };
    return at;
  };
  const stream = streams
    ? async (body: HostedChat & { requestId: string }, signal: AbortSignal, onText: (text: string) => void): Promise<HostedEnd> => {
        const at = await sendable(signal);
        if (!("shop" in at)) return at as HostedEnd;
        const lines = new HostedLines(onText);
        let how: StreamHow | null = null;
        // The reader stopping (its end line, a limit, a line it cannot read) stops the request too: nothing more is wanted.
        const through = streamingFetch(streams, signal, (text) => lines.push(text), (h) => (how = h));
        const sent = { requestId: body.requestId, system: body.system, messages: body.messages.map((m) => ({ role: m.role, text: m.text })) };
        const answer = await link.writeVia(at.shop, HOSTED_STREAM_PATH, sent, through, signal);
        if (answer.kind !== "ok") return replyOf(link, at.shop, answer) as HostedEnd;
        return streamEnd(lines, how);
      }
    : undefined;
  return {
    ...(stream ? { stream } : {}),
    async chat(body: HostedChat, signal: AbortSignal): Promise<HostedReply> {
      const at = await sendable(signal);
      if (!("shop" in at)) return at;
      const answer = await link.write(at.shop, HOSTED_CHAT_PATH, { system: body.system, messages: body.messages.map((m) => ({ role: m.role, text: m.text })) }, signal);
      return replyOf(link, at.shop, answer);
    },

    async status(): Promise<HostedRead> {
      const at = await ownedShop(link);
      if (!("shop" in at)) return at.kind === "not_sent" ? { on: "unknown" } : { on: false };
      const answer = await link.read(at.shop, HOSTED_PATH);
      if (answer.kind === "left") {
        link.departed(at.shop, answer.departure);
        return { on: false };
      }
      // A helper's 403 while it is on: the allowance is not this person's to use.
      if (answer.kind === "refused" && answer.code === "owner_only") return { on: false };
      if (answer.kind !== "ok") return { on: "unknown" };
      const decoded = decodeHostedStatus(answer.json);
      if (!decoded) return { on: "unknown" };
      if (decoded.on === true && Array.isArray(decoded.byMember) && decoded.byMember.some((one) => isCharacterId(one.member))) {
        // Resolve active custom character names from the cloud workspace (same `at.shop`), failing soft if unavailable so
        // Settings distinguishes an unreadable character list from a removed character without breaking the spend read.
        try {
          const chars = await link.read(at.shop, TEAM_CHARACTERS_PATH);
          if (chars.kind === "ok") {
            const memberNames = decodeTeamCharacterNames(chars.json);
            if (memberNames !== null) {
              return Object.keys(memberNames).length > 0 ? { ...decoded, memberNames } : decoded;
            }
          }
          return { ...decoded, memberNamesUnread: true };
        } catch {
          return { ...decoded, memberNamesUnread: true };
        }
      }
      return decoded;
    },
  };
}
