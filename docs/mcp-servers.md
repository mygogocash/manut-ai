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
Settings › MCP and Skills, and every agent the app starts gets it.

## What a person sees

Settings › MCP and Skills gets a section at the top, **Manut AI's servers**, above the agents' own lists.

- **Add server** opens a short form:
  - **Name**: letters, digits, `-` and `_`, up to 40 characters, used as the server's name for every agent. It must be new
    to this list, and new to every agent's own list on this Mac (item 72 and 261's readers), since two servers of one
    name would leave an agent to pick one. The form says which agent already has it.
  - **What it is**: *A program on this Mac* (the program, by an absolute path or a name found on `PATH`, and its
    arguments, one per line), or *An address* (an `https://` address; plain `http://` only for this Mac's own
    `localhost`).
  - **Secret values**: for a program, environment variables (a name and a value each); for an address, headers (a name
    and a value each) or one bearer token. The form says that a key belongs here, not in the arguments or the address.
    A saved value is never shown again: the field shows that one is kept, and typing a new one replaces it.
- Each server's row shows its name, what it is, a switch (on for every agent, or off), and what the last chat of each
  agent said of it (connected, failed, needs sign-in), as the agents' own lists already do. **Edit** opens the form with
  everything but the secret values. **Remove** asks once ("Remove <name>? Agents stop getting it from their next
  chat.").
- Every word is in the four dictionaries.

Nothing else changes for a person: each agent's own servers keep working, and every tool a server gives still goes
through the asks (How an ask is read, Kit's dial, Buddy's card in `docs/code-editor.md`).

## Where it is kept

- **The list**: `~/.manut/mcp/servers.json`, mode 0600 in a 0700 folder, written only by the shell, as a new file put in
  place by a rename so that a crash never leaves half of one. Each entry holds the name, what it is, the program and its
  arguments or the address, the names of its secrets, the switch, and when it was added and changed.
- **The secret values**: the macOS keychain, one generic password item each (service `xyz.manut.desktop.mcp`, account
  `<server name>/<secret name>`), through the keychain helpers `api_link.rs` already has. Never in the file, the page,
  a log, a test or a command line.
- **What the page gets**: the entries without any secret value, and for each secret only its name and that it is kept.
  The program, its arguments and the address go back to the page only for the person's own Edit form: they typed them,
  and the form says to keep keys out of them.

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

- **a. The list and its page**: in the shell, the file, the keychain items, the checks of each field, and the commands
  to list, add, change, switch and remove a server, the page getting no secret value; on the page, the section, the
  form, the rows, the four dictionaries, the unit tests and a browser spec against a stand-in list. A server added here
  is kept and shown, and the row says that agents get it from slice b.
- **b. Handing them on** (after item 261): Claude Code, Codex and ACP agents, each with tests that no secret value is
  ever on a command line, in a log or sent to the page.
