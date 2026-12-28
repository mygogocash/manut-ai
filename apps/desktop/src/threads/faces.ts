// Who is in an open chat's header faces (item 383c4d): the chat's owner (usually Manut) first, then each team member
// he gave work to in this chat (`given` rows), deduplicated in the order they first appeared. Past four faces, the
// rest move into a "+N" overflow popover so a busy chat never crowds the header at 900x600.
import { givenName } from "../chat/given/useGiven";
import type { Bot } from "../lib/protocol";
import type { TimelineItem } from "../state/store";

/** Maximum individual faces drawn directly in the header before extra members fold into a "+N" button. */
export const MAX_HEADER_FACES = 4;

export interface ChatParticipant {
  readonly id: string;
  readonly name: string;
  /** True for the member whose chat this is (leads back to their main chat); false for members given work here. */
  readonly owner: boolean;
  /** Newest job id given to this member in this chat, carried onto `openSpecialistPath` when present. */
  readonly jobId: string | null;
}

export interface ChatHeaderFaces {
  readonly shown: readonly ChatParticipant[];
  readonly overflow: readonly ChatParticipant[];
}

/** Collects the header's faces: the chat's own member first, then each distinct member named on a `given` row. */
export function chatParticipants(
  bot: Pick<Bot, "name" | "display_name">,
  items: readonly TimelineItem[] | undefined,
  bots: readonly Pick<Bot, "name" | "display_name">[],
): ChatHeaderFaces {
  const all: ChatParticipant[] = [{ id: bot.name, name: bot.display_name, owner: true, jobId: null }];
  const indexByMember = new Map<string, number>();

  for (const item of items ?? []) {
    if (item.kind !== "given") continue;
    const member = item.member.trim();
    if (!member || member === bot.name) continue;
    const existing = indexByMember.get(member);
    if (existing !== undefined) {
      all[existing] = { ...all[existing], jobId: item.job.id };
      continue;
    }
    indexByMember.set(member, all.length);
    all.push({
      id: member,
      name: givenName(bots, member),
      owner: false,
      jobId: item.job.id,
    });
  }

  return {
    shown: all.slice(0, MAX_HEADER_FACES),
    overflow: all.slice(MAX_HEADER_FACES),
  };
}
