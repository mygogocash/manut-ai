// The dock at the bottom of the sidebar holds BOTS ONLY, and only while BOTS is scrolled (owner, 2026-11-16: "스크롤을
// 하면 저 하단에 있는 게 상단에 보이게" / "클로드랑 덱스는 빼고"): its tiles are exactly the bots whose rows scrolled out
// of view at the top of BOTS, in list order, at most six. With every bot row in view (scrollTop 0) there is no dock.
// Nothing is pinned or stored: the tiles follow the scroll.

/** The bots whose own row (face and name, not its threads) is wholly above the list's top edge, in list order. */
export function botsAbove(listTop: number, rows: readonly { name: string; bottom: number }[]): string[] {
  return rows.filter((r) => r.bottom <= listTop + 1).map((r) => r.name);
}
