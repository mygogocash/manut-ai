# SidebarRow

A row in the left list: a destination, or a chat.

- Order, top to bottom: New chat, Manut, Search, Needs you, My team, then chats grouped by day, then More, Code and the account row at the foot.
- Current row: `hov` fill and weight 500. Hover: the same fill, fading in 0.15s.
- A count (`.cnt`, `warnbg`) only on Needs you. A blue live dot only on a chat where someone is working now.
- A chat row shows "···" on hover; it opens the row Menu (Rename, Pin, Share, Delete).
- Height 34px; text 13.5px, truncated with an ellipsis, full title in a tooltip.
