// Which chats' boxes name the model that the whole team's chats are answered with (item 238ib): Manut's, on Connected, for the person who
// owns the workspace. The choice is the workspace's and not one chat's, so his main chat and each chat of his own show the same menu, and a
// pick in any of them is a pick for all.
import { BUDDY } from "../../lib/lead";
import type { ShopRow } from "../../lib/protocol";
import { canPickTeamModel } from "../../lib/shops";
import { runtimeKind } from "../../runtime";

export const picksTeamModel = (bot: string, shops: { list: readonly ShopRow[]; current: string | null }): boolean =>
  bot === BUDDY && canPickTeamModel(shops, runtimeKind() === "http");
