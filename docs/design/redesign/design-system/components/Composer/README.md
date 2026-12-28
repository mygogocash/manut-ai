# Composer

The one box, the same on the new-chat screen, in every chat and on a job canvas (#291, #443).

- **+** opens Files, Folder, Teammate (@), Skills ($) and Actions (/). Typed tokens still work.
- Chips in the bar, quiet words with no ground of their own: who gets it, on the new-chat screen alone ("To Manut", with their face; item
  382b), and the approval level ("Ask"). Only a level that asks nothing (Bypass, Full access) stands on `warnbg` (item 382d).
- Right side: which AI answers ("Any AI" until the person picks one, no maker's mark; a coding chat has its model and effort at the start of the
  bar instead, with the mark), microphone, then send. Send is disabled while empty; while a turn runs it becomes **Stop**, and new messages
  queue.
- Attached files sit above the text as file chips. A text file over 20,000 characters says so in one line and is not attached (#394).
- Width up to `size-askBoxMaxWidth` (696px), radius `rad-xl`, the only resting shadow besides menus.
- ⌘N opens a new chat with the cursor here; ↑ recalls the last prompt; ⌘S keeps a draft.
