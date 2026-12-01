
// Clicking a bot (its sidebar row or its dock tile) opens its chat and slides the BOTS region up so that bot's row
// sits at the region's top with its threads under it (owner, 2026-11-16: "사이드바 위로 스르르륵 올라가서 딱 봇 쪽
// 스레드 보이게"). Only the BOTS list scrolls; TERMINALS and the dock stay put. ~250 ms ease-out; with reduced
// motion it jumps. A region whose end is reached stops there (the last bots cannot rise past the bottom).

/** The scrollTop that puts `row` at the top of `list` (within what the list can scroll). */
export function topFor(listTop: number, rowTop: number, scrollTop: number, maxScroll: number, pad = 0): number {
  return Math.max(0, Math.min(maxScroll, Math.round(scrollTop + rowTop - listTop - pad)));
}
