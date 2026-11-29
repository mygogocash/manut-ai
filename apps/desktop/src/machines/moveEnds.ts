// This Mac's own part of a move it makes out of one of its projects (item 108i, docs/multi-machine.md, part 10): the desktop reads its
// project directly, through the same `MachineMoves` the machine's side uses, so every rule of what may be read holds here too, and the
// shared client carries the chunks to a machine as it would from another. No passkey is made for this side: the person's press of Move
// at this window is this Mac's approval, as for every ask on the Mac that does the work. The other side asks for its own.
import type { MoveSource } from "@manut/machine-client";
import type { MachineMoves } from "../remote/moves";

/** The name this Mac's moves go under in `MachineMoves`, which keeps a move for the device and channel that opened it. */
export const THIS_MAC = "this-mac";

/** This Mac as the source of a move, for the window (`session`) that began it. */
export function localSource(moves: MachineMoves, session: string): MoveSource {
  const may = () => null;
  return {
    road: "local",
    list: (project, branches) => moves.list(project, branches ? [...branches] : undefined, may),
    open: (project, branches, digest) => moves.openOut(THIS_MAC, session, project, [...branches], digest, "local", may),
    read: (move, part, index, offset) => moves.readOut(THIS_MAC, session, move, part, index, offset, may),
    end: async (move) => moves.end(THIS_MAC, session, move, "out"),
  };
}
