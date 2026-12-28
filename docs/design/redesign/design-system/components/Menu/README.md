# Menu

The "···" menu on a row, and the account menu.

- Arrives with a 4px Arrive (0.3s) and leaves with a 0.15s fade.
- Items are verbs. Anything that leaves the app or needs a choice ends in "…".
- Delete is last, in `aui-danger`, after a divider, and always asks before it deletes.
- Shortcuts sit right-aligned in the mono face.
- A menu that picks one of several ticks the one picked and opens on it. Its rows may carry a second, quieter line.
- A row that cannot be picked now keeps its place, greyed, with the reason in that line. The reason is never greyed.
- A list that can change while it is open, as a team can, gives each row a `key`. The row then keeps the keyboard through a new name or
  place, and when it goes, the row that took its place has it.
