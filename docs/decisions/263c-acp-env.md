# Item 263c: an ACP registry agent that needs environment variables gets a card, kept in the keychain

Row 263's first part (GitHub issue #237). Item 263 left registry entries that name environment variables listed and not
offered, until row 293 said where a developer's secrets live. The owner decided on 6 Dec 2026 that they live in this
Mac's keychain, never a file (`293-owner-calls.md`).

## Design

- **What the registry names.** An entry's launch may carry an `env` object: names and the values the registry would set.
  In the pinned copy every one is a switch (`AUGMENT_DISABLE_AUTO_UPDATE=1`, `MUSE_EXPERIMENTAL_ACP=on`), not a key, but a
  later pin may name a key, and a switch can just as well turn an agent's asks off. So no value of the registry's ever
  reaches an agent by itself: the person types each value on the card, and the registry's own value is shown beside the
  field as its suggestion (public text from the compiled-in copy, at most 64 bytes, and only when it is printable).
- **Where a value lives.** One generic password item per registry entry and variable: service
  `xyz.manut.desktop.acp-env`, account `<registry id>/<NAME>` (`src-tauri/src/acp_env.rs`, `account`). Per entry, so a
  key given to one agent never reaches another, even when both read a variable of the same name; per name, so each is
  replaced or removed on its own. Keyed by the registry's id and not the added agent's, because the card comes before
  Add (the agent is not in `custom-agents.json` yet), and a value outlives taking the agent away and adding it again.
  Neither part can hold a `/` (a registry id is `[a-z0-9._-]`, a name `[A-Za-z0-9_]`), so no hash is needed. Written and
  read only through `api_link::mac`'s one reader and writer, as the preview's secrets and the MCP servers' are.
- **When it is read.** In the shell, just before the agent's process starts (`acp_env::for_start`, called from
  `start_custom_in`, as `preview_secrets::for_start` is for a preview), into `Zeroizing` buffers that go into the
  child's environment and nowhere else. The terminal helper, when it keeps the lane, receives the environment over its
  local socket only to start the process; it keeps none of it in a record (`term_daemon/records.rs`).
- **What the page learns.** Only which of an entry's declared names are kept (`acp_env_kept`, a keychain search that asks
  for no data). No command hands a value back.
- **Which agent gets them.** Only an agent added from a registry entry's card: Add writes the entry's id as the agent's
  `registry` field, and at each start the shell reads the pinned entry for that id again and fills exactly the names it
  declares, and only while the agent still runs the entry's program with its arguments. A hand-added agent has no
  `registry` field and gets none; Change… on the card opens the form, which makes a hand-added agent.
- **Replacing and removing.** The card shows each declared name as kept or not. Save on a kept name replaces its value;
  Remove deletes the item. Taking the agent away leaves its values (they belong to the entry), and the card still lists
  them with Remove.
- **Refusals.** A start with a declared name that has no kept value is not started, and says which name. A keychain that
  cannot be read refuses the start with a retry, never an empty value. Add… is refused (`why:env`) until every declared
  name is kept, and the row shows Variables… instead of Add… until then.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | Signing out of Manut AI leaves these values in the keychain, as it leaves a preview's secrets (item 293) and the person's own agents file | They are this Mac's developer's, for agents on this Mac, and belong to no Manut AI account; the card's Remove takes each away | Claude | Clear service `xyz.manut.desktop.acp-env` in the sign-out cleanup |
| 9 Dec 2026 | A start refused for a missing or unreadable value says so in the shell's English, as every other start refusal does (`providers::may_start`, `custom_agents::launch`); the card, which is where the person fixes it, is in all four languages | Start refusals reach the chat as the shell's sentence today; a code of their own for this one would be the only translated start refusal | Claude | `acp_env::missing_text` and `unread_text` |
| 9 Dec 2026 | The registry's own value is shown as a suggestion, never filled in or applied | The person decides every value an agent receives, which matters when the value is a switch that could turn asks off; showing the registry's value keeps the card usable for the pinned entries, whose values are switches | Claude | `suggested` in `acp_registry::EnvVar` |
| 9 Dec 2026 | An agent whose program or arguments no longer match its registry entry (its file edited, or a newer pin changed the entry) is refused at start, with a sentence to add it again | Filling the values into a program the entry does not name would hand a key to an agent the person did not give it to; starting without them would start an agent the entry says needs them | Claude | `acp_env::declared_for` |
| 9 Dec 2026 | Limits: a name at most 128 bytes (the registry reader's own limit), a value at most 4096 bytes (the preview's), at most 32 names per entry (the reader's); the limit plus one is refused | Rule 6; the same numbers the code already holds for the same kinds of thing | Claude | `NAME_MAX`, `VALUE_MAX` in `acp_env.rs` |
| 9 Dec 2026 | Each of the three commands (`acp_env_save`, `acp_env_remove`, `acp_env_kept`) answers the main window only, checked in its handler | Settings is a page of the main window; the second window, the outpost and a preview have no reason to reach a key | Claude | `main_window_only` in `lib.rs` |
| 9 Dec 2026 | A registry entry that declares variables, and passes every other check, is listed as offered with its names; the page shows Variables… until all are kept, then Add… beside it. `State::Env` now means an entry that names a variable manut never sets for an agent (`PATH`, `HOME`, `TERM`, a locale, `DYLD_*`, `LD_*`, an account's home variable), which is not offered. Replaces the 5 Dec row in `263-acp-rest.md` and the 27 Nov env row in `101c-acp-registry.md` | The other checks decide whether it can run at all; the variables only decide whether it is ready. An account's home variable would widen the chat's sandbox (`seatbelt::fence_for` reads it as a folder) and the loader's variables change what runs | Claude | `offer` in `acp_registry.rs`; `name_ok` in `acp_env.rs` |
| 9 Dec 2026 | The button is "Variables…", not "Keys…" | Every variable in the pinned copy is a switch, not a key; "Variables" is true of both, and the card's note still says the agent receives the value | Claude | `acpreg.keys` in the four dictionaries |
| 9 Dec 2026 | The `registry` field is written only for an entry that names variables; Add refuses it for any other entry, or for an agent that does not run exactly the entry's program and arguments | A tie to an entry is only needed to fill values; tying every registry agent would refuse its start whenever a newer pin changed its arguments, for nothing | Claude | `preview_in` in `acp_registry.rs`; `confirm_add_with` in `custom_agents.rs` |
| 9 Dec 2026 | A save that answers after the card closed still marks the row's name as kept; the card's own field and message are left alone | The keychain holds the value by then, so the row saying "needs a value" would be wrong; the card is gone, so nothing of it is shown | Claude | `save` in `RegistryEnv.tsx` |
