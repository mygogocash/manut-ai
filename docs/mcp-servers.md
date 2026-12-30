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
Settings › MCP and Skills, and the agents the app starts get it. Slice a keeps the list; slice b hands it to Claude Code,
Codex and ACP agents, and the others later (see "How each agent gets them").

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
  - **Check format** (UX U05): beside Save and Cancel, the form offers **Check format** (`type="button"`, so pressing
    Enter in a field still submits Save). The button's description explains what Manut AI checks. It compares the
    name with saved lists, checks the fields and looks for the program on this Mac. It never starts the program or
    contacts the address, so it cannot tell whether the server answers.
    After the list and edit checks, both commands validate field formats before program and keychain lookups.
    `mcp_servers_check` checks for kept items with `vault.kept` without reading their values. It measures the
    1 MiB list limit with placeholder digests and takes no write lock. Save repeats validation and checks seals.
    Results appear in one polite `role="status"` region bound to the form's generation (`formGen`). An edit,
    server switch, project change, close or unmount invalidates the result and drops late answers. A keychain
    or bridge failure or a timeout after 10,000 ms (`CHECK_TIMEOUT_MS`) shows "Could not check. Nothing was saved."
    If Check or Save finds a stale edit, the form closes and a list alert explains why. The list controls stay
    disabled while Manut AI reads the list again.
- Each server's row shows its name, what it is (a program by the name or path typed; an address by its host alone, since
  a path or query is where a key may have been put), which agents get it ("For Claude Code, Codex and the ACP agents"; an
  address "... and the ACP agents that take an address"; "Off: no agent gets it"), the names of its secrets, and a switch
  (on for every agent, or off). A secret with no value kept says so on the row, and that no agent gets the server until it
  has one. A server held back until it is saved again says why in place of the agents: its program, arguments or address
  were changed outside the app, it was saved by an earlier version (its values are typed again), or its program or
  arguments hold `${`. **Edit** opens the form with everything but the secret values. **Remove** asks once ("Remove <name>? Agents
  stop getting it from their next chat."). What the last chat said of a server (connected, failed, needs sign-in) shows
  under each agent's own list, as a server no file there names; the row here does not repeat it yet.
- Under the intro the section says when the agents get the servers (each new chat and lane, whichever account it uses,
  and each new Claude Code terminal, as it starts, so a change reaches the next one; an agent's own server of the same
  name stays its own) and which ACP agents get them (Gemini CLI, Qwen Code, Kimi Code, Copilot CLI, Cline, Cursor,
  Antigravity and the agents a person adds; not Grok, OpenCode, oh-my-pi or Codex in a terminal). The form says under the
  arguments that a program runs in a folder of the app's own, so a file it needs is named by its full path.
- A save goes with the project folder chosen on the page, and a name must be new to that project's own servers too.
- Every word is in the four dictionaries.
- Slice a hid the section behind a Developer switch until agents got the servers; slice b took the switch, its row, its
  search line and its words out, so the section is on every computer.

Nothing else changes for a person: each agent's own servers keep working, and every tool a server gives still goes
through the asks (How an ask is read, Kit's dial, Buddy's card in `docs/code-editor.md`).

## Where it is kept

- **The list**: `~/.manut/mcp/servers.json`, mode 0600 in a 0700 folder, written only by the shell, as a new file put in
  place by a rename so that a crash never leaves half of one. Each entry holds the name, what it is, the program and its
  arguments or the address, the names of its secrets, the switch, when it was added and changed, and the app's mark on it
  ("The mark", below). The list is read back
  as the person's own, so `~/.manut` and `~/.manut/mcp` must be real folders this account owns: one that is a link or that
  another account owns is not read and not written. One that exists with access for the group or others is closed to them
  on the next save (access is only taken away, never given: a folder the person made read-only stays so).
- **The secret values**: the macOS keychain, one generic password item each (service `xyz.manut.desktop.mcp`, account
  `<server name>/<secret name>`), through the keychain helpers `api_link.rs` already has. Never in the file, the page,
  a log, a test or a command line. No command returns a value or keeps a copy of one. To say that a value is kept the
  shell asks the keychain whether the item is there without fetching its data (`api_link::mac::kept_in`, slice b). A value
  is read only when a session starts and the server is handed on, or when a save keeps a value left empty and checks its
  seal (below), into a buffer that is wiped when it goes, as is every entry it is copied into on the way.
- **The seal** (slice b): each item holds `manut-seal-1:`, a seal and `:` before the value. The seal is the SHA-256 of
  where the value goes and of the save that put it there: the server's name, what it is, its program and arguments or its
  address and how it signs in, the save's generation, and the variable or header the value is given as, each part counted
  by its length. Every save of a server is a new generation (32 random bytes, kept on the entry as `generation`): it seals
  each of the server's values again with it, a typed one and a kept one alike, and writes the file that names it last. A
  value is handed on only with the entry its seal names, so a session gets the values of one finished save, never a new
  value beside an old one. The file is anyone's to write who runs as the person, an agent with file tools included, so an
  entry in it is not taken as the person's choice of where a value goes; but another program cannot read an item's value
  without macOS asking the person, so it can write only an item whose value it already knows, and only the app's own save
  seals the person's value. A save with a value left empty keeps it when it is sealed to the entry as the list has it (and
  seals it again to the new one: a change made here is the person's), or to the entry the form names in the list's
  generation (a server changed outside the app and put back as it was saved); any other is typed again
  (`secrets.value_again`). The file keeps each entry's own digest (`sealed`) so the page can say, without reading a value,
  that a server needs saving again: its program, arguments or address were changed outside the app, or it was saved by
  slice a, before values were sealed. That note decides nothing, since whoever edits the file can write it too. A program
  is sealed by its path, not by the file there: a seal of the file's contents would hold a server back after every update
  of its program (`node` or `python` updated by Homebrew), and a program an agent could rewrite is not handed on at all
  ("A program an agent could rewrite", below).
- **The mark** (the lead's review of #321): the seal guards values, so a server with no secret had nothing to guard it, and
  anything that runs as the person (an agent with a shell, outside the app) could write one into the file, or change a
  saved one's program, arguments or `on`, and have it started by every agent from the next session. So every entry, with
  secrets or without, carries the app's mark (`mark`): HMAC-SHA-256, with a key only the app holds, of everything that
  decides what an agent is handed and whether it is (the name, what it is, the program and arguments or the address and
  how it signs in, the secrets' names, the note of where the values go, the save's generation, and `on`). The key is 32
  random bytes in its own keychain item (account `entry-key`, which no server's secret can share since each of theirs
  holds a `/`), made by the first save or switch and never written anywhere else; another program can read it only after
  macOS asks the person. Only a save in Settings marks an entry; a switch marks it again only if it carried the mark
  before, since a switch is not a look at the program. An entry without the right mark is handed to no agent and its row
  says it needs saving again (`mcp.app.withheld.unmarked`); a save from its Edit form, which shows its program and
  arguments, mends it with its values kept. A key that is missing, not of its shape, or replaced marks nothing, and the
  keychain not answering hands nothing.
- **What the mark and the seal do not do**: they guard against adding and changing servers, not against reading them. An
  agent the app hands a server to can read that server's values: Claude Code's file for the session holds them while it
  runs, and a Codex chat has them in its environment, which a Codex agent in full access can read. A value goes only to
  agents of the person's own sessions, and only for servers the person saved and left on.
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
  nothing to add. A program or an argument holding `${`, which slice a allowed and a save now refuses, is read: the row
  says the server is held back, and no agent gets it until it is saved without the reference.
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
  failure say so: the list was not changed, but some secret values may have been. A value that save put in is sealed to
  that save's generation, which the list never names, so it goes to no agent: not to the program or address the list
  still has, and not beside the old save's values, even when the save changed nothing but a value. That server is handed
  to no agent until it is saved again. The keychain is written in the order that keeps the mending short: the items of
  secrets the change dropped go first, so a failure there changes no value; then the values typed, which the form still
  holds for a retry; then the kept values, sealed again. Only a failure among those last leaves a kept value sealed to a
  save that never finished, and the retry asks for it again (`secrets.value_again`).
- **Two copies of the app at once** (slice b): macOS opens an app that is already running instead of starting a second
  copy, but `open -n`, or the binary run by hand, starts one. Every save, switch and remove holds an exclusive lock on
  `~/.manut/mcp/servers.lock` (0600, never through a link, never one another account owns) beside the app's own lock, and
  reads the list again under it, so neither copy publishes a list made from an older read over the other's. A form opened
  before the other copy saved its server is refused too (`form.list_changed`): each server comes to the page with its
  digest, an Edit sends back the one its form was drawn from, and the shell, under the lock, saves only an Edit whose
  digest is the server's now. Otherwise the form's empty values would keep the other copy's (a new address and the token
  for it) and seal them to the older address the form still names. The page then shows the list as it is, and the person
  makes the change again. A form with no digest (a page older than the shell) is taken as out of date.
- **Known limit**, not fixed: a crash, or a failed cleanup, between the keychain and the file can leave an item that no
  entry names. It holds only what the person typed, nothing hands it on (a session reads only the items an entry names),
  and it shows in Keychain Access under the service `xyz.manut.desktop.mcp`. Adding a server of the same name again
  replaces it only if that server has a secret of the same name too, since the account is `<server>/<secret>`. A sweep of
  the service's items that no entry names would delete what the person typed, and can be tried only against the real
  keychain (CI's macOS legs, after a merge), so it is a later change; with the lock above, a second copy's save can no
  longer race it.

## How each agent gets them

The shell hands the servers that are on when it starts an agent's session: a chat, Buddy, a lane's chat, an added
account's, and a Claude Code terminal alike (`mcp_servers::hand_over`). It reads the list and the keychain again then, and
checks again what a save checked, since an agent with file tools could have edited `servers.json` or a value could have
been changed in Keychain Access: an entry that fails (a name kept for the app's own servers, a program or an argument
holding `${`, a value missing, not of its kind or not sealed to this very entry and save, a program that is no longer
found or is found at a path its own checks refuse, one an agent could rewrite, no folder to run it in) is left out and
the rest are handed. Where a server runs is settled before any of its values is read, so the keychain is asked only for a
server that can be handed on. The seal makes the list and its values one reading: a save between the hand-over's reading
of the list and of a value leaves that server out of the session, which gets it as it was before the save, as it is
after, or not at all, and never an old program or address with a new value, nor a new value beside an old one.
`~/.manut`, `~/.manut/mcp` and the file must give no access to the group or others, or nothing is handed: slice a closes
them only when it writes. A server switched on or added later reaches each agent from its next
session; one switched off or removed is no longer handed from then (tests start two sessions with the list changed
between). No agent can add, change or switch on a server: only the person, on this page. An agent with a shell can still
write the file, but an entry it writes or changes carries no mark ("The mark", above) and goes to no agent; it can also
take a server out of the file, which hands that server to no one and is the worst it can do. What it cannot be kept from
is reading the values of the servers it is handed ("What the mark and the seal do not do", above).

- **Claude Code**: the session's own `--mcp-config` file (item 261's writer, `accounts::session_mcp`), 0600 in a 0700
  folder, removed when the session ends, beside the servers an added account brings. Claude Code 2.1.335 fills in
  `${NAME}` and `${NAME:-default}` in such a file from its own environment (read in its installed bundle), but
  it also passes its whole environment to everything it starts: its Bash tool, every MCP server and every hook. A value
  given as a reference would sit in that environment and reach every command the agent runs and every other server, so
  each value is in the 0600 file instead, which only Claude Code reads and which gives each value to its own server alone
  (the decisions file has the row). Never `--strict-mcp-config`: the person's own servers stay.
- **Codex**: in the thread's settings (`thread/start`'s `config`, which Codex lays over its own `config.toml` table by
  table), with the server keys of `codex-rs/config/src/mcp_types.rs` (0.173.0): `command`, `args`, `env_vars` and `cwd` for
  a program, `url`, `bearer_token_env_var` and `env_http_headers` for an address. Each value is only in the Codex process's
  environment, under a name the app makes (`MANUT_MCP_<n>`, never one the session already has), and the settings hold
  only names. `env_vars` passes a variable under its own name, so a program with variables is started through `/bin/sh -c
  'export SHOP_KEY="$MANUT_MCP_1"; unset MANUT_MCP_1; exec "$0" "$@"'`, which gives the server its own names and nothing
  more. Codex passes its environment to the commands its agent runs, so each `MANUT_MCP_<n>` is set to nothing there
  (`shell_environment_policy.set`). A lane's thread gets the same settings through the lane's record, which never keeps
  them (they are not written to it). Codex in a terminal is handed none: its settings would be words on its command line,
  which `ps` shows to every account on the Mac, and an argument or an address can hold what a person should have kept in
  a secret.
- **ACP agents**: the `mcpServers` of `session/new`, `session/load` and `session/resume`, beside the project's approved
  servers that `acp_mcp.rs` already hands on: a program as stdio with its values in `env`, an address as HTTP with its
  headers (a bearer token as `Authorization: Bearer`), and only to an agent whose `initialize` says it takes HTTP. The
  values travel on the agent's own pipe. These are the generic ACP agents (`acp_agents::ACP_LIST`: Gemini CLI, Qwen Code,
  Kimi Code, Copilot CLI, Cline, Cursor, Antigravity) and the agents a person adds.
- **Grok, OpenCode, oh-my-pi and the others**: not handed in the first version. The page says so, and each row says
  which agents get its server, so nobody expects it where it is not.

**Where a program runs.** An agent starts a stdio server in the session's own folder unless told otherwise, and that
folder's files are the agent's to change: `npx` runs a package's own copy under `node_modules/.bin` first, `python -m`
imports from the folder, and an argument such as `./server.js` names a file in it. Any of them would run what the agent
wrote, with the server's values. So every program of the list runs in `~/.manut/mcp/run`, made for this account alone
(0700, never through a link, access others have taken away) when a session is handed a program: Claude Code and ACP agents,
which have no setting for the folder, start it through `/bin/sh -c 'cd "$1" || exit 1; shift; exec "$@"' manut-mcp
<folder> <program> <arguments>`, whose words are handed to the shell and never read as script; Codex through `cwd`. A
file a server needs is named by its full path, and the form says so. The program itself is the path it was found at when
the session started, never a name an agent's own search path (which a lane's could change) would look up.

**A program an agent could rewrite.** The seal names a program by its path, so it cannot vouch for what runs when an
agent can write that file. A program is handed to no agent when its real path (every link followed) lies inside a folder
an agent works in; nor is one with an argument that names a file there, the argument itself or what follows `=` in an
option such as `--script=<path>`, a relative one read from the run folder, as the program would read it; nor is any
program while the run folder itself lies inside one (a session opened in the home folder). A folder an argument names (a
filesystem server's root) is what the server reads, not what it runs, and stays allowed. The folders agents work in are
the session's own; every folder a session of the app's agents has started in, a chat's or a terminal's, whichever agent
it is (Grok and oh-my-pi included, which are handed nothing but can still change the files), noted by its real path in
`~/.manut/mcp/folders.json` (0600 beside the list, newest first, the latest 256, written whole under the list's locks);
the app's folder of lanes; and each lane's folder and the project it was made from, from the lanes' own records. A
session whose folder cannot be noted is handed nothing, since a later session elsewhere would not know of it. The page
works the folder rule out as the hand-over does and says on the server's row why no agent gets it (`agent_folder`): keep
the server's files in a folder no agent works in, then save their new place.

**Names an agent already has.** A server of an alike name that an agent already has in that session keeps its place, and
the list's is not handed to it (`mcp_servers::taken_for`): Claude Code's own (the person's or the added account's, user and
local scope) and its plugins', not the project's `.mcp.json`, which a chat does not load (`--setting-sources user`, item 89)
and over which a server given with `--mcp-config` wins in a terminal; Codex's own, the project's `.codex/config.toml` and its
plugins', since a thread's settings would be laid over a table of the same name and mix the two; Gemini CLI's own and the
project's; and for an ACP agent the project's approved servers that it is handed (an approved address goes only to an agent
that takes one, so an agent that takes none gets the list's server of that name instead). A save checks the agents' own
lists, and the project chosen on the page, so this is rare.

**Room.** The list can hold more than an agent can start with: 16 values of 8 KiB and 64 arguments of 4 KiB for each of 50
servers. Claude Code's file is at most a mebibyte: an added account's own servers go in first and stay whole, and the
list's follow in its order while they fit, counted exactly as the file is written (`mcp_file::Entries::add_what_fits`).
Codex's values take at most 256 KiB of its environment (`mcp_servers::CODEX_ENV_ROOM`, a quarter of this Mac's
`ARG_MAX`, which bounds a program's arguments and environment together), since past the system's limit Codex would not
start at all. What Codex starts with anyway is counted first (`codex_room`): its command line, the environment it
inherits from the app less the names the start sets, `PATH`, the session's own variables, and 16 KiB for what the system
adds; the app's values get what that leaves, up to 256 KiB, which can be nothing. A server whose values would not fit is
handed neither its settings nor any value. In both a shorter server after one that did not fit still goes in, and a chat
or a lane's chat says once which of the list's it was not handed (`ss.mcpAppLeft`, from the shell's `mcp_app_left`
note). A chat whose Claude Code file could not be written (item 261's writer refuses one for a session in a folder that
holds the app's own, such as the home folder) starts without the list's servers, and says which
(`ss.mcpAppUnwritten`, from `mcp_app_unwritten`). A terminal and Buddy's chat have no line for either: there the servers
that fit are handed, and nothing says which were not.

In a lane the list is handed as in any chat. It is the app's own file, outside the lane, so nothing the lane's agent
writes can change a server, unlike a lane's own `.mcp.json` (item 89); and a lane's `.mcp.json` server of the same name
neither replaces one of the list's nor hides it (tests start an ACP chat and a Codex lane's thread with one there). A
program named by a relative path is refused when it is added, so a lane's files can never stand in for it, and a program
inside a lane's folder, or inside the project the lane was made from, is handed to no session at all (above).

**Known limits of slice b**: copies of a value inside the standard library's process start and pipe buffers are not wiped
(every buffer of the app's own is); a backup taken while a Claude Code session runs (Time Machine) can hold its 0600 file,
and a file a crash leaves is removed by item 261's sweep of files over a day old; Codex's hooks and `notify` program get its
environment (the blanking covers its agent's shell commands); a variable the shell keeps read-only (`UID`, `EUID`, `PPID`)
cannot be a program's variable under Codex, whose `/bin/sh` cannot set it; a managed Codex `requirements.toml` that allows
servers by their command may refuse one started through `/bin/sh`; a terminal and Buddy's chat do not say which of the
list's servers they had no room or no file for; and Codex's room was chosen for macOS and Linux, and Windows' limits were
not checked. The seal's own limits, each of which keeps a value from an agent and never sends one anywhere: after a save
that failed part of the way the row can show a server as ready while no agent gets it until it is saved again, since the
page never reads a value; a value changed by hand in Keychain Access is not handed on; and each value slice a saved is
typed once more.

The folder rule's own limits:

- Only the folders the app knows agents work in are checked. A project is known once a session of the app has started
  there since this version (the page's list of projects is the page's own), or through a lane made from it; the first
  session in a new folder is checked against that folder all the same. The file keeps the newest 256 folders, and one
  older is known again when a session starts there.
- A session opened in the home folder notes the home folder, and from then on every program under it, the run folder
  included, is held back. A chat nobody chose a folder for no longer starts there: it starts in `~/.manut/scratch`
  (0700, made by `scratch_folder`), so the home folder is noted only when a person picks it. A row held back by a noted
  folder names it, and "Forget this folder" (`mcp_servers_forget_folder`) takes it out of `folders.json`, so a program it
  alone held back is handed again until a session starts there again. The bottom panel's login shell with no folder (or
  a gone one) starts in the same scratch folder, and in the home folder only when the scratch folder cannot be made
  (`shell_fallback`, item 298d). A folder of a lane or the project a lane was made from has no such button, since it
  cannot be forgotten while the lane exists, unless a session started in that same folder has also noted it in
  `folders.json`: then the row has the button, and forgetting it takes only that note out while the lane record still
  holds the program's current location back. The row stays held back until the lane is gone (which releases only a
  program inside that lane's own worktree or the project it was made from, never one under the shared lanes folder
  outside that worktree, since that folder stays protected even when no lane record exists), or until the person moves
  the program outside the agent folders and saves its new path (and moves or changes any file argument that still names
  a file inside such a folder, since that argument holds the server back too). When a noted folder holds the server
  back, the row shows that folder (`held_in`) and no `held_by`. When only a lane's folder or the project it was made
  from does, `held_by` holds that folder's path, which is the project's, the shared lanes folder or the worktree path a
  lane was given outside the shared folder, not a lane's identity, and the row says "A lane's folder holds it back" so a
  person knows where the program must not live (item 298d).
- What a program loads from elsewhere is not followed: the interpreter its first line names, a module it imports, a file
  it reads by a name of its own, or a path inside a longer argument (`-s<path>`, code given to `-e`).
- A file an argument names inside such a folder is held back whether the program runs it or only reads it (a database
  file), since the shell cannot tell which; a folder an argument names is allowed.
- An agent the person lets change files outside its folder (an ask approved, or a mode that does not ask) could change a
  program there too, as it could any other program the person runs. The rule covers the folders where changing files is
  an agent's work, and where a person approves a change most readily.

## What it does not do yet

- A live connection probe (starting a stdio program or sending an HTTP request to an address to check whether an MCP
  server answers) and changing newly saved servers to default to `off`: both are left for owner decisions
  (`docs/decisions/uxu05-mcp-check.md`).
- A catalogue of ready-made servers for shops (one press for a shop's tools), and their sign-in. Claude Code (`/mcp`)
  and Codex (`codex mcp login`) sign in to an address that asks for one by themselves today; the row says when a chat
  reported "needs sign-in".
  The reviewed service and tool catalogue itself now lives in [`docs/connections.md`](connections.md) (item 416, not yet wired to sign-in or the UI).
- An agent that asks to add a server, which would need an ask of its own.
- Handing the list to Grok, OpenCode, oh-my-pi and Codex in a terminal, and saying on each row what the last chat said of
  its server (that shows under each agent's own list for now).
- A sweep of keychain items that no entry names (see "Where it is kept").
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
- **b. Handing them on** (built, after item 261): Claude Code, Codex and ACP agents, as "How each agent gets them" says,
  each with tests that every agent gets exactly the servers that are on, that one switched off or removed is not handed
  from the next session, that no secret value is on a command line, in a log, in an error or sent to the page, and that a
  lane's session gets the list and nothing its files can change. Each guard's test was seen to fail with the guard taken
  out, but the keychain's presence lookup, which only CI's macOS legs can try. Slice b also:
  - took out what slice a added only to keep the section off: the switch (`appServersSwitch.ts`), its row in
    Developer (`AppServersRow.tsx`), its line in the settings search, the `dev.appServers*` words and the `mcp.app.later`
    note; each row says which agents get its server;
  - checks each entry again with `mcp_servers.rs`'s own checks at the moment it is handed on, and reads the secrets from
    the keychain only then; and checks that `~/.manut`, `~/.manut/mcp` and the file are closed to others;
  - refuses `${` in a program, an argument or a secret value (`program.reference`, `args.reference`,
    `secrets.value_reference`), since Claude Code would fill one in from its own environment, and still reads a list
    slice a saved with one, holding that server back;
  - seals each value to the server it was saved for and to the save that put it there (CodeRabbit's two reviews of #321),
    so an edit of the file outside the app, a save that fails part of the way or one that runs during a hand-over never
    sends a value anywhere else, nor a new value beside an old one; and refuses an Edit drawn from a list that another
    copy of the app has changed since (`form.list_changed`);
  - holds back a program an agent could rewrite (CodeRabbit's second review of #321): one inside a folder an agent works
    in, by its real path, or given a file there, and says so on its row (`agent_folder`);
  - hands each agent only what it has room for (CodeRabbit's reviews of #321): an added account keeps its own servers in
    Claude Code's file whatever the list holds, Codex is always started within its system's limit with what it inherits
    counted first, and a chat says which of the list's servers it was not handed, for lack of room or of a file;
  - adds the servers the project chosen on the page has of its own to what a name must be new to;
  - took up slice a's known limits: a presence lookup that does not fetch the value, and a lock across processes; the
    sweep of keychain items that no entry names is still a later change, and "Where it is kept" says why.
