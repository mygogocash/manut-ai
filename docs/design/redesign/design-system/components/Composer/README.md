# Composer

The one box, the same on the new-chat screen, in every chat and on a job canvas (#291, #443).

- **+** opens Files, Folder, Teammate (@), Skills ($) and Actions (/). Typed tokens still work.
- Chips in the bar: the approval level ("Asks first", `warnbg`), model and effort, the machine on a Make with Kit chat.
- Right side: microphone, then send. Send is disabled while empty; while a turn runs it becomes **Stop**, and new messages queue.
- Attached files sit above the text as file chips. A text file over 20,000 characters says so in one line and is not attached (#394).
- Width up to `size-askBoxMaxWidth` (696px), radius `rad-xl`, the only resting shadow besides menus.
- ⌘N opens a new chat with the cursor here; ↑ recalls the last prompt; ⌘S keeps a draft.
