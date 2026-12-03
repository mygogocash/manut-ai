# Manut AI's own MCP servers

The owner, 3 Dec 2026: "how can we support multiple MCP?", then "ok let's build it". This is the design of the second of
two items; the first is item 261.

## Why

An MCP server is a program, or an address, that gives an agent more tools. Since item 72, every server a person already
has works wherever an agent runs here: Claude Code and Codex load their own, ACP agents are handed the project's approved
ones (`acp_mcp.rs`), and Settings › MCP and Skills lists them. Item 261 lists the other agents' servers and carries
Claude Code's into added accounts.

What is still missing is a way to add a server from the app. Today each agent has its own command (`claude mcp add`,
`codex mcp add`, `gemini mcp add`), its own file and its own format, so a server added for one agent is missing in the
next. A shop owner will not type any of them. This item gives the app one list of its own: a server is added once, on
Settings › MCP and Skills, and the agents the app starts get it. Slice a keeps the list and hands it to no agent; slice b
hands it to Claude Code, Codex and ACP agents, and the others later (see "How each agent gets them").

## What a person sees

Settings › MCP and Skills gets a section at the top, **Manut AI's servers**, above the agents' own lists.

- **Add server** opens a short form:
  - **Name**: letters, digits, `-` and `_`, up to 40 characters, used as the server's name for every agent. It must be new
    to this list, and new to every agent's own list on this Mac (read through `agent_config::read`, so the agents item
    261 adds are covered when it lands), since two servers of one name would leave an agent to pick one. Two names count
    as one when they differ only by case, `-`, `_` or any other character (`my-db`, `My_DB` and `my.db`), because an
    agent names a server's tools after it; `manut-threads`, item 103's own server, is kept. The form says which agent
    already has it. A name, and what the server is, cannot be changed afterwards (the name is the key of its keychain
    items): to change either, add a new server and remove the old one.
  - **What it is**: *A program on this Mac* (the program, by an absolute path or a name found on `PATH`, and its
    arguments, one per line), or *An address* (an `https://` address; plain `http://` only for this Mac's own
    `localhost`; a square bracket only as an IPv6 address has one, around the whole host). A name is looked for in
    absolute `PATH` folders only: an entry such as `.` is read against whichever folder the app was started in, so a
    program found through it would be a relative path in disguise.
  - **Secret values**: for a program, environment variables (a name and a value each); for an address, headers (a name
    and a value each) or one bearer token. The form says that a key belongs here, not in the arguments or the address.
    A saved value is never shown again: the field shows that one is kept, and typing a new one replaces it. The name
    `bearer` is the one secret of a bearer token (its keychain account is `<server>/bearer`), so a header may not take
    it, and a header and a token can never share an item.
- Each server's row shows its name, what it is (a program by the name or path typed; an address by its host alone, since
  a path or query is where a key may have been put), the names of its secrets, a switch (on for every agent, or off), and
  what the last chat of each agent said of it (connected, failed, needs sign-in), as the agents' own lists already do
  (slice b: until agents get the servers there is nothing yet to say). A secret with no value kept says so on the row.
  **Edit** opens the form with everything but the secret values. **Remove** asks once ("Remove <name>? Agents stop
  getting it from their next chat.").
- Every word is in the four dictionaries.
- Until slice b the section is hidden unless a switch in Settings › Under the hood › Developer ("Manut AI's own MCP
  servers", off by default, kept on this computer only) is on, and it says that agents do not get these servers yet. A
  person who has not turned it on sees no change from this item at all.

Nothing else changes for a person: each agent's own servers keep working, and every tool a server gives still goes
through the asks (How an ask is read, Kit's dial, Buddy's card in `docs/code-editor.md`).

## Where it is kept

- **The list**: `~/.manut/mcp/servers.json`, mode 0600 in a 0700 folder, written only by the shell, as a new file put in
  place by a rename so that a crash never leaves half of one. Each entry holds the name, what it is, the program and its
  arguments or the address, the names of its secrets, the switch, and when it was added and changed. The list is read back
  as the person's own, so `~/.manut` and `~/.manut/mcp` must be real folders this account owns: one that is a link or that
  another account owns is not read and not written. One that exists with access for the group or others is closed to them
  on the next save (access is only taken away, never given: a folder the person made read-only stays so).
- **The secret values**: the macOS keychain, one generic password item each (service `xyz.manut.desktop.mcp`, account
  `<server name>/<secret name>`), through the keychain helpers `api_link.rs` already has. Never in the file, the page,
  a log, a test or a command line. Slice a returns no value from any command and keeps no copy of one. To say that a
  value is kept it asks the keychain for the item through `api_link.rs`'s one reader, which decodes the value into a buffer
  that is wiped when dropped and returns only whether there was one; a lookup that never fetches the value would answer
  the same with less handling, and is a later change (slice b reads values to hand them on, and so reads them anyway).
- **What the page gets**: the entries without any secret value, and for each secret only its name and that it is kept.
  The program, its arguments and the address come with the list, for the person's own Edit form: they typed them, and
  the form says to keep keys out of them; a row draws an address by its host alone.
- **What a refusal says**: the part of the form it is about, a short code the page has words for in every language, and
  what it names (an agent, or the number of a secret's row); never text the person typed, since a key typed into the
  wrong field must not come back in an error.
- **A file that cannot be trusted**: one that is a link, owned by another account, in a folder that is a link or that
  another account owns, over 1 MiB, of another version, or holding an entry that fails the shell's checks
  (`mcp_servers.rs`) is unreadable, and nothing writes it: an older app must not lose what a newer one wrote, and an
  entry put there by hand must not be dropped by the next save or handed on unchecked. The page says so and offers
  nothing to add.
- **Limits**: 50 servers; a name up to 40, a program up to 1024 and an address up to 2048 characters; up to 64 arguments
  of up to 4096 characters each; up to 16 secrets, each name up to 64 characters and each value up to 8 KiB. The file
  itself may not pass 1 MiB. Each field is within its own limit, so only many large entries together can reach it. No
  command writes a list over the limit: a save that would is refused before anything is changed (the list as it would be
  kept is made first), and so is a switch that would (`off` is a byte longer than `on`), by the same check in the one
  place the file is written. A list written and then found too big to read would stop every later change.
- **A save that fails part of the way**: the keychain is written first and the file last, so the list is never changed by
  a save that fails, but a secret value that replaced another cannot be put back (the shell keeps no copy of a value), and
  the item of a secret the change dropped is already gone, so the old entry may name a secret whose item is missing (the
  page shows it as not kept, and a value typed again or the secret removed mends it). The words for a keychain or file
  failure say so: the list was not changed, but some secret values may have been.
- **Known limits of slice a**, not fixed here:
  - A crash, or a failed cleanup, between the keychain and the file can leave an item that no entry names. It holds only
    what the person typed, nothing reads it, and it shows in Keychain Access under the service `xyz.manut.desktop.mcp`.
    Adding a server of the same name again replaces it only if that server has a secret of the same name too, since the
    account is `<server>/<secret>`; otherwise it stays. Listing and Remove visit only the items an entry names, so a sweep
    of the service's items that no entry names is a later change (it needs a keychain query by service, which the app has
    none of yet).
  - The write lock is the app's own, in one process. macOS opens an app that is already running instead of starting a
    second copy, so two copies at once need a launch that skips that (`open -n`, or the binary run by hand). Then each
    could publish a list made from an older snapshot over the other's, so a server the first saved could be missing from
    the list (its keychain items would stay, as in the first limit), or one the first removed could come back. A lock on
    the folder, taken by both, is a later change.

## How each agent gets them

The shell adds the servers that are on when it starts an agent's session: a chat, Buddy, a lane, and an added account
alike. A server switched on or added later reaches each agent from its next session; one switched off or removed is no
longer handed from then. No agent can add, change or remove a server: only the person, on this page.

- **Claude Code**: `--mcp-config <file>` (`claude --help`; the writer item 261 adds for added accounts). The file is
  0600, in the session's own folder that only this user can open, and is removed when the session ends. Where Claude
  Code expands `${NAME}` in such a file, as it does in a project's `.mcp.json`, each secret is written as a reference
  to a variable that only Claude Code's environment holds; where it does not, the value is in the 0600 file. Slice b
  checks which, and says so.
- **Codex**: the same server keys Codex reads from its own `config.toml` (`codex-rs/config/src/mcp_types.rs`), given
  through the settings `codex app-server` takes when a thread starts: `command`, `args` and `env_vars` (the names of
  variables to pass on) for a program, and `url`, `bearer_token_env_var` and `env_http_headers` for an address. The
  secret values are only in Codex's environment. Codex reads no `${NAME}` in these fields, and its `env_vars` and
  `env_http_headers` are exactly the names-only form a secret needs.
- **ACP agents**: the `mcpServers` of `session/new`, `session/load` and `session/resume`, beside the project's approved
  servers that `acp_mcp.rs` already hands on. The values travel on the agent's own pipe.
- **Grok, OpenCode, oh-my-pi and the others**: not handed in the first version. The row says which agents get the
  server, so nobody expects it where it is not.

In a lane the list is handed as in any chat. It is the app's own file, outside the lane, so nothing the lane's agent
writes can change a server, unlike a lane's own `.mcp.json` (item 89). A program named by a relative path is refused
when it is added, so a lane's files can never stand in for it.

## What it does not do yet

- A catalogue of ready-made servers for shops (one press for a shop's tools), and their sign-in. Claude Code (`/mcp`)
  and Codex (`codex mcp login`) sign in to an address that asks for one by themselves today; the row says when a chat
  reported "needs sign-in".
- An agent that asks to add a server, which would need an ask of its own.
- Windows, whose keychain counterpart is not built (row 190), and the team in the cloud (Connected), which does not run on
  this Mac.

## Slices

Each slice is its own pull request, with its tests.

- **a. The list and its page** (built): in the shell, the file, the keychain items, the checks of each field, and the
  commands to list, add, change, switch and remove a server, the page getting no secret value; on the page, the section,
  the form, the rows, the four dictionaries, the unit tests and a browser spec against a stand-in list. A server added
  here is kept and shown, and the section says that agents get it from slice b. The section is hidden behind the
  Developer switch until then. The real keychain is tested only in CI's macOS legs (the test named `keychain`), which run
  on the push to alpha, after the merge; everything else about the keychain is tested against an in-memory vault.
- **b. Handing them on** (after item 261): Claude Code, Codex and ACP agents, each with tests that no secret value is
  ever on a command line, in a log or sent to the page. Slice b also:
  - takes out what slice a added only to keep the section off: the switch (`appServersSwitch.ts`), its row in
    Developer (`AppServersRow.tsx`), its line in the settings search, the `dev.appServers*` words and the `mcp.app.later`
    note;
  - checks each entry again with `mcp_servers.rs`'s own checks at the moment it is handed on, since an agent with file
    tools could have edited `servers.json`, and reads the secrets from the keychain only then. It also checks that
    `~/.manut`, `~/.manut/mcp` and the file are closed to others, since slice a closes a folder only when it writes (a
    person who never saves again keeps a folder as it was). Slice a already refuses a folder or file that another account
    owns, whenever it reads;
  - adds the servers a project has of its own (its `.mcp.json`) to what a name must be new to: slice a reads no project,
    so its name check does not know them;
  - takes up the known limits under "Where it is kept" (a sweep of keychain items that no entry names, a lock on the
    folder across processes, and a presence lookup that does not fetch the value), or says why not.
