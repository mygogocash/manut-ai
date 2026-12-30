mod accounts;
mod acp_agents;
mod api_link;
mod api_stream;
mod acp_chat;
mod acp_mcp;
mod acp_env;
mod acp_registry;
mod agent_chat;
mod agent_signin;
mod agent_config;
mod app_menu;
mod app_store;
mod appimage;
mod ask_tool;
mod buddy_chat;
mod chat_log;
mod characters;
mod claude_usage;
mod terminal_status;
mod credits;
mod csv_save;
mod computer;
mod connections;
mod custom_agents;
mod disk;
mod dispute_evidence;
mod disputes;
mod design_mode;
mod dsh_chat;
mod fg;
mod frame_hook;
mod folder_open;
mod folder_read;
mod photo_read_grant;
mod gh_me;
mod git_branch;
mod git_moved;
mod git_pull;
mod git_settings;
mod lane;
mod lane_clean;
mod lane_config;
mod lane_diff;
mod lane_files;
mod lane_helper;
mod lane_land;
mod lane_remote;
mod lane_scripts;
mod lane_source;
mod lock;
mod machine;
mod machine_keys;
#[cfg(any(target_os = "macos", test))]
mod machine_passkey;
mod machine_project;
mod mask;
mod mcp_file;
mod mcp_servers;
mod move_project;
mod omp_asks;
mod outside_use;
mod own_key;
mod past_chats;
mod zst;
mod import_past;
mod new_project;
mod repo_clone;
mod project_icon;
mod project_files;
mod project_notes;
mod platform;
mod outpost;
mod power;
mod run_as_machine;
mod review;
mod preview;
mod preview_secrets;
mod secret_move;
mod preview_view;
mod pulls;
mod pull_review;
mod pull_replies;
mod pull_stacks;
mod pulls_other;
mod providers;
mod remote_door;
mod local_door;
mod local_socket;
mod remote_keys;
mod remote_channel;
mod remote_relay;
mod remote_streams;
mod remote_door_link;
mod remote_gate;
mod remote_passkey;
mod remote_pairing;
mod remote_sim_acts;
mod remote_reads;
mod remote_chat_acts;
mod remote_live;
mod remote_rows;
#[cfg(all(test, unix))]
mod pty_bench;
mod pty_open;
mod running;
mod session_core;
mod session_files;
mod sessions;
mod seatbelt;
mod terminal_scripts;
mod measures;
mod report_system;
mod source_tools;
mod shop_cache;
mod shop_cache_key;
mod simulators;
mod skill_links;
mod tailscale;
mod tailscale_serve;
mod tasks;
// Programs the tests write and then run, written so Linux never finds one busy (item 110a).
#[cfg(all(test, unix))]
mod test_programs;
mod title_run;
mod term_history;
pub mod term_daemon;
mod term_import;
mod term_link;
// manut://chat/<workspace>/<chat> links: open a chat of the workspace this Mac is signed in to (item 331b)
mod chat_link;
mod term_share;
mod this_host;
mod threads_mcp;
mod tray;
mod turn_files;
mod update_channel;
mod voice;
mod windows;
mod workflows;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use agent_chat::{ChatOut, ChatSessions};
use platform::Os;
use sessions::{AgentInfo, Output, Sessions};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use zeroize::Zeroizing;

/// What the commands share. Oh My Hermes also kept its Python bridge and its SSH links to other computers' bridges
/// here; Manut AI's runtime lives in the page behind `src/runtime`, so the shell owns only local processes.
struct Shell {
    logins: Arc<accounts::Logins>,
    sessions: Arc<Sessions>,
    chats: Arc<ChatSessions>,
    /// Buddy's chats through the person's own coding agent (buddy_chat.rs), kept apart from the coding sessions' so a
    /// coding session's reset never stops one and the page can send them only what a conversation needs.
    buddy: Arc<ChatSessions>,
    /// Buddy's answers through the person's own AI key (own_key), so Stop can end one.
    own_key: Arc<own_key::Chats>,
    /// Per-key usage meter and runaway brake (item 395), behind one lock before `curl` starts.
    own_key_meter: Arc<own_key::limits::KeyMeter>,
    /// The allowance's streamed answers (api_stream.rs), so Stop can end one. A registry of its own, so an id of the key's
    /// road can never stop one of these.
    hosted_streams: Arc<own_key::Chats>,
    /// The lanes' previews (preview.rs): each a project's dev server, started by the page in a lane's own folder.
    previews: Arc<preview::Previews>,
    /// Every event of each SESSIONS chat, kept with its place and a cursor, in memory and on disk (item 217,
    /// `session_core/journal.rs`).
    journal: Arc<session_core::journal::Journal>,
    /// The SESSIONS list, held and saved by the core and read from its file at start (item 218, `session_core/table.rs`).
    table: Arc<session_core::table::Table>,
    /// The page's work at each turn's end, raised by the core and taken by one page, each once (item 219,
    /// `session_core/outbox.rs`).
    outbox: Arc<session_core::outbox::Outbox>,
}

/// Open a link the person clicked: a thread in its own app (Slack / Discord / Telegram), a plan node's GitHub
/// pull request, or a message's http(s) link (a link chip) in the default browser. The system opener (`open`
/// on macOS, the shell's URL handler on Windows, `xdg-open` on Linux) hands it to the person's own Slack /
/// Discord / browser. Nothing else: no file, `javascript:` or other scheme, no address with a user name or
/// password in it.
#[tauri::command]
async fn open_external(url: String) -> Result<(), String> {
    if !allowed_external(&url) {
        return Err("not a thread or web link".into());
    }
    // A Discord web link opens the Discord app when it is installed, the browser otherwise.
    if let Some(app_url) = discord_app_url(&url) {
        if discord_app_installed() && system_open_url(&app_url).is_ok() {
            return Ok(());
        }
    }
    system_open_url(&url)
}

/// The system opener for an address. On Linux it goes through `appimage::open`, which hands a link to
/// `xdg-open` without the AppImage's bundled-library environment (a plain install is unaffected).
fn system_open_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        appimage::open(url)
    }
    #[cfg(not(target_os = "linux"))]
    {
        tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
    }
}

/// `https://discord.com/channels/G/C` -> `discord://discord.com/channels/G/C` (the form the Discord app
/// routes to that exact channel or thread).
pub(crate) fn discord_app_url(url: &str) -> Option<String> {
    url.strip_prefix("https://discord.com/channels/")
        .map(|rest| format!("discord://discord.com/channels/{rest}"))
}

/// Whether the Discord desktop app is there to take `discord://`. macOS and Linux report a missing handler as
/// an open error (`xdg-open` exits non-zero, so the browser fallback runs); Windows would show an "find an app" dialog instead, so there
/// we look for the app first.
fn discord_app_installed() -> bool {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .map(|d| {
                let d = PathBuf::from(d);
                ["Discord", "DiscordPTB", "DiscordCanary"].iter().any(|n| d.join(n).join("Update.exe").is_file())
            })
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        true
    }
}

pub(crate) fn allowed_external(url: &str) -> bool {
    const PREFIXES: [&str; 5] = [
        "slack://channel?",
        "https://app.slack.com/",
        "https://discord.com/channels/",
        "discord://discord.com/channels/",
        "https://t.me/",
    ];
    !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && (PREFIXES.iter().any(|p| url.starts_with(p)) || github_pr_url(url) || web_link(url))
}

/// `https://github.com/<owner>/<repo>/pull/<n>` and nothing after it: the pull request a plan node opened (the
/// Plans graph's `#2746`), shown in the browser when the person clicks it.
pub(crate) fn github_pr_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://github.com/") else { return false };
    let parts: Vec<&str> = rest.split('/').collect();
    let name = |s: &str, first: bool| {
        !s.is_empty()
            && s.len() <= 100
            && s != "."
            && s != ".."
            && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || (!first && (c == '_' || c == '.')))
    };
    parts.len() == 4
        && name(parts[0], true)
        && name(parts[1], false)
        && parts[2] == "pull"
        && !parts[3].is_empty()
        && parts[3].len() <= 7
        && parts[3].bytes().all(|b| b.is_ascii_digit())
}

/// An `http(s)://host/...` address with no user name or password before the host (`https://github.com@evil.io/`
/// reads as GitHub but goes to evil.io), as a link chip carries it.
pub(crate) fn web_link(url: &str) -> bool {
    let rest = match url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) {
        Some(r) => r,
        None => return false,
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    !host.is_empty() && !host.contains('@') && !host.contains('\\')
}

/// The person's home folder. In the Mac App Store edition it is the password database's, never the sandbox's container
/// (app_store.rs, which also points `HOME` there for every other reader and every child before the app starts).
fn user_home() -> Result<PathBuf, String> {
    let env = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let passwd = if app_store::APP_STORE { app_store::passwd_home() } else { None };
    app_store::resolve_home(app_store::APP_STORE, env.as_deref(), passwd).ok_or_else(|| "no home folder".to_string())
}

/// The env a new session of `cli` starts with to use manut account `id` (`default` = the CLI's own home).
/// SESSIONS calls this when it starts an agent with the account picked for new sessions.
#[tauri::command]
async fn account_env(cli: String, id: String) -> Result<Vec<(String, String)>, String> {
    accounts::account_env(&user_home()?, &cli, &id)
}

/// Which coding CLIs are on this computer (PATH and the install folders a Dock-started app does not see).
#[tauri::command]
async fn account_clis() -> Result<Vec<(&'static str, bool)>, String> {
    tauri::async_runtime::spawn_blocking(accounts::clis_on_this_computer).await.map_err(|e| e.to_string())
}

/// The CLI's own login status for account `id`, through its fixed status command (Claude Code, Codex). Only
/// signed in / email / plan / method come back; `null` for CLIs that have no status command.
#[tauri::command]
async fn account_status(cli: String, id: String) -> Result<Option<accounts::LoginStatus>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::status(&home, &cli, &id)).await.map_err(|e| e.to_string())?
}

/// The CLI's version through its fixed `--version` (Claude Code, Codex); only the version token comes back,
/// `null` for other CLIs or output with no version in it.
#[tauri::command]
async fn account_version(cli: String) -> Result<Option<String>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::version(&home, &cli)).await.map_err(|e| e.to_string())?
}

/// Start the CLI's own sign-in (`claude auth login`, `codex login`) with manut account `id` as its home. The
/// browser part happens in the CLI; its plain output lines and then its exit arrive on `on_event`.
#[tauri::command]
async fn account_login_start(
    shell: State<'_, Shell>,
    cli: String,
    id: String,
    on_event: tauri::ipc::Channel<accounts::LoginEvent>,
) -> Result<u32, String> {
    shell.logins.start(&user_home()?, &cli, &id, move |ev| {
        let _ = on_event.send(ev);
    })
}

/// A session's one-press sign-in (item 260b): Claude Code's or Codex's own login for the account the session ran as,
/// with fixed arguments and every stream closed, then its status. Only whether it is now signed in comes back
/// (`agent_signin.rs` says why that is all).
#[tauri::command]
async fn agent_signin_start(agent: String, account: Option<String>) -> Result<bool, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || agent_signin::sign_in(&home, &agent, account.as_deref(), agent_signin::SIGNIN_LIMIT))
        .await
        .map_err(|e| e.to_string())?
}

/// Cancel a sign-in started by `account_login_start`. Its exit still arrives on its channel.
#[tauri::command]
async fn account_login_cancel(shell: State<'_, Shell>, login: u32) -> Result<(), String> {
    shell.logins.cancel(login);
    Ok(())
}

/// Settings › Providers › Accounts: the accounts of Claude Code and Codex on this computer, read by the shell in every
/// mode (item 74: the Hermes bridge used to list them, so Practice and Connected had none). Never a token.
#[tauri::command]
async fn accounts_list() -> Result<Vec<accounts::Group>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::list_here(&home)).await.map_err(|e| e.to_string())
}

/// A new empty home folder for `cli` named from `label` (the page then runs the CLI's own sign-in with it).
#[tauri::command]
async fn accounts_add(cli: String, label: String) -> Result<serde_json::Value, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::add(&home, &cli, &label).map(|(id, dir)| serde_json::json!({"id": id, "dir": dir})))
        .await
        .map_err(|e| e.to_string())?
}

/// The account new sessions of `cli` start with. Running sessions are untouched.
#[tauri::command]
async fn accounts_set_active(cli: String, account: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::set_active(&home, &cli, &account)).await.map_err(|e| e.to_string())?
}

/// The person's own name for a row ("" clears it).
#[tauri::command]
async fn accounts_label(cli: String, account: String, label: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::set_label(&home, &cli, &account, &label)).await.map_err(|e| e.to_string())?
}

/// Deletes `~/.manut/accounts/<cli>/<account>/` and nothing else.
#[tauri::command]
async fn accounts_remove(cli: String, account: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::remove(&home, &cli, &account)).await.map_err(|e| e.to_string())?
}

/// A cancelled sign-in's folder, removed; refused when the CLI did sign in there.
#[tauri::command]
async fn accounts_discard(cli: String, account: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || accounts::discard(&home, &cli, &account)).await.map_err(|e| e.to_string())?
}

/// Settings › Providers: every agent the app knows, with what the person set for it, as the shell read it now. Variables
/// come as names only: a value never leaves the shell once saved (`providers::View`).
#[tauri::command]
async fn providers_list() -> Result<Vec<providers::View>, String> {
    tauri::async_runtime::spawn_blocking(providers::list_here).await.map_err(|e| e.to_string())
}

/// One change to agent `id`'s settings, checked by the shell and saved in its own file; the answer is the agent's new view.
/// A refusal is `why:<code>` or `why:<code>:<option or variable name>`, never a value.
#[tauri::command]
async fn provider_save(id: String, patch: providers::Patch) -> Result<providers::View, String> {
    tauri::async_runtime::spawn_blocking(move || providers::save_here(&id, patch)).await.map_err(|e| e.to_string())?
}

/// The version agent `id`'s program prints with `--version` (the token only), for the agents whose flag was read here.
#[tauri::command]
async fn provider_version(id: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || providers::version_here(&id)).await.map_err(|e| e.to_string())?
}

/// Agent `id`'s sign-in as its own fixed status command says it (Cursor, Antigravity: `providers::SIGNIN_AGENTS`), or
/// null when it says nothing; never a token, an email at most.
#[tauri::command]
async fn provider_signin(id: String) -> Result<Option<accounts::LoginStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || providers::signin_here(&id)).await.map_err(|e| e.to_string())?
}

/// The allow-listed agent programs (claude, codex, omo, dsh, omh, pi, omp, grok), how each opens and where each
/// was found, if anywhere.
/// One row of the agent look-up: an allow-listed agent, or one the person added on Settings › Agents.
#[derive(serde::Serialize)]
#[serde(untagged)]
enum AnyAgent {
    Listed(AgentInfo),
    Custom(custom_agents::CustomInfo),
}

#[tauri::command]
async fn sessions_agents() -> Result<Vec<AnyAgent>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        // what Settings › Providers says of each (turned off, a display name, a program path), read once for the list
        let cfg = providers::load_here();
        let mut all: Vec<AnyAgent> = sessions::agents_on_this_machine_with(&cfg).into_iter().map(AnyAgent::Listed).collect();
        // then the person's own agents, each checked as the file is read now (a broken entry is not listed here)
        all.extend(custom_agents::list_here().agents.into_iter().map(|mut c| {
            c.off = cfg.get(&c.id).off;
            AnyAgent::Custom(c)
        }));
        all
    })
    .await
    .map_err(|e| e.to_string())
}

/// Settings › Agents: the person's own agents (where each program is now) and the entries of the file that are
/// broken (skipped, never run). Reads manut's own file only.
#[tauri::command]
async fn custom_agents_list() -> Result<custom_agents::CustomList, String> {
    tauri::async_runtime::spawn_blocking(custom_agents::list_here).await.map_err(|e| e.to_string())
}

/// The confirm card for the Add agent form: the entry the four fields make, checked, and the exact command manut
/// would run (the program as found now, then the arguments; none when it is not found). Writes nothing. A refusal is
/// `why:<code>`.
#[tauri::command]
async fn custom_agent_preview(label: String, program: String, args: String, install: String) -> Result<custom_agents::Preview, String> {
    tauri::async_runtime::spawn_blocking(move || custom_agents::preview_here(&label, &program, &args, &install).map_err(|w| format!("why:{}", w.code())))
        .await
        .map_err(|e| e.to_string())?
}

/// The card's Add, the only way an entry is written: `entry` is checked again and added to manut's own file.
#[tauri::command]
async fn custom_agent_confirm(entry: custom_agents::CustomAgent) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = custom_agents::home().ok_or("no home folder")?;
        custom_agents::confirm_add(&home, &entry, Os::current(), sessions::is_program_file).map_err(|w| format!("why:{}", w.code()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The confirm card for a bot's draft (an `manut-agent` block in its reply, read by the UI): the same check as the
/// form's preview and stricter (no shell, interpreter or built-in program), the arguments as the draft's own list.
/// Writes nothing; only the card's Add (`custom_agent_confirm`) does. A refusal is `why:<code>`.
#[tauri::command]
async fn custom_agent_bot_preview(label: String, program: String, args: Vec<String>, install: String) -> Result<custom_agents::Preview, String> {
    tauri::async_runtime::spawn_blocking(move || custom_agents::bot_preview_here(&label, &program, &args, &install).map_err(|w| format!("why:{}", w.code())))
        .await
        .map_err(|e| e.to_string())?
}

/// Settings › Providers › From the ACP registry (item 101c): the pinned registry's agents, each offered, already there,
/// the person's own, or not offered with its reason. Reads the compiled-in copy and manut's own agents file; fetches
/// nothing.
#[tauri::command]
async fn acp_registry_list() -> Result<acp_registry::RegistryList, String> {
    tauri::async_runtime::spawn_blocking(acp_registry::list_here).await.map_err(|e| e.to_string())
}

/// The confirm card for registry entry `id`: drafted as a bot's draft is (the custom-agent checks, no shell, interpreter
/// or built-in program) with the exact command and where it comes from. Writes nothing; only the card's Add
/// (`custom_agent_confirm`) does. A refusal is `why:<code>`.
#[tauri::command]
async fn acp_registry_preview(id: String) -> Result<acp_registry::RegistryPreview, String> {
    tauri::async_runtime::spawn_blocking(move || acp_registry::preview_here(&id)).await.map_err(|e| e.to_string())?
}

/// Only the main window hosts Settings and owner photo-read approvals. Guard ACP registry keys, MCP draft Save and Check,
/// and photo-read grant commands in their handlers.
pub(crate) fn main_window_only(label: &str) -> Result<(), String> {
    if label == MAIN { Ok(()) } else { Err("main_only".into()) }
}

/// Keep `value` in the macOS keychain as variable `name` of ACP registry entry `entry` (acp_env.rs): only a name the
/// pinned entry declares. The value is never handed back. Refusals: `main_only`, `bad_entry`, `bad_name`, `bad_value`,
/// `keychain`, `unavailable`.
#[tauri::command]
async fn acp_env_save(webview: tauri::Webview, entry: String, name: String, value: String) -> Result<(), String> {
    let value = zeroize::Zeroizing::new(value);
    main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || acp_env::exclusive(|| acp_env::save(&entry, &name, &value))).await.map_err(|e| e.to_string())?
}

/// Remove variable `name` of ACP registry entry `entry` from the keychain.
#[tauri::command]
async fn acp_env_remove(webview: tauri::Webview, entry: String, name: String) -> Result<(), String> {
    main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || acp_env::exclusive(|| acp_env::remove(&entry, &name))).await.map_err(|e| e.to_string())?
}

/// Which of ACP registry entry `entry`'s declared names have a kept value: names only, never a value.
#[tauri::command]
async fn acp_env_kept(webview: tauri::Webview, entry: String) -> Result<Vec<String>, String> {
    main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || acp_env::kept(&entry)).await.map_err(|e| e.to_string())?
}

/// The remove confirm: agent `id` leaves manut's own file (a broken entry too).
#[tauri::command]
async fn custom_agent_remove(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = custom_agents::home().ok_or("no home folder")?;
        custom_agents::confirm_remove(&home, &id).map_err(|w| format!("why:{}", w.code()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Start allow-listed agent `agent` in folder `cwd` in a new pseudo-terminal (its own terminal UI). Only an
/// agent id crosses from the UI: no program path, command line or argument; `session_id` is a new Claude Code
/// conversation id the page made, `resume` a Claude Code or Codex conversation id to continue, each checked to be a
/// UUID (`sessions::terminal_args`); `link` is an oh-my-hermes row's link id, which that terminal gets as
/// `MANUT_TERMINAL_LINK` (`sessions::terminal_env`: `omh` only, 10 lowercase base32 characters); `account` is the
/// account a session restarted after an app restart ran with (checked by `accounts::session_env_for`). Terminal output
/// goes to `on_data` as raw bytes, the exit code (null after a signal) once to `on_exit`.
#[tauri::command]
async fn session_start(
    app: AppHandle,
    shell: State<'_, Shell>,
    agent: String,
    cwd: String,
    session_id: Option<String>,
    resume: Option<String>,
    link: Option<String>,
    account: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
    on_exit: Channel<Option<u32>>,
) -> Result<u32, String> {
    let sessions = shell.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // The account Settings › Accounts picked for new sessions of this agent's CLI (or, for a session started
        // again after a restart, the one it ran with): its home variable, or nothing ("This computer").
        // chat_start passes the same. An added account gets the person's MCP servers, skills and settings first, never
        // their sign-in (`accounts::share`).
        let account_env = user_home().map(|h| accounts::session_env_for(&h, &agent, account.as_deref())).unwrap_or_default();
        if let Ok(h) = user_home() {
            accounts::prepare(&h, &agent, &account_env);
        }
        sessions.start_agent(&agent, std::path::Path::new(&cwd), session_id.as_deref(), resume.as_deref(), link.as_deref(), &account_env, cols, rows, move |ev| match ev {
            Output::Data(b) => {
                let _ = on_data.send(InvokeResponseBody::Raw(b));
            }
            Output::Exit(code) => {
                let _ = on_exit.send(code);
            }
        })
        .inspect(|id| watch_foreground(&sessions, &app, *id))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The bottom terminal panel's shell: the person's own login shell (`sessions::shell_argv`, decided by the shell,
/// never by the page) in `cwd` when that is an existing folder, else the app's scratch folder (home only if that cannot be
/// made, `sessions::shell_fallback`). An optional saved script checks the whole
/// list before starting and refuses a missing folder instead of falling back. The session then uses the existing
/// `session_*` writer, output credit, resize and close paths. `kept` is a TERMINALS Shell row's (helper when on, else
/// local keep); `keep_local` is the bottom panel's ordinary shell (kept across a page load in this process only, never
/// in the terminal helper, item 214b). One-shot scripts always use `ShellKeep::None` so they end with the page.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn shell_start(
    app: AppHandle,
    shell: State<'_, Shell>,
    cwd: Option<String>,
    shell_id: Option<String>,
    script: Option<terminal_scripts::Launch>,
    kept: Option<bool>,
    keep_local: Option<bool>,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
    on_exit: Channel<Option<u32>>,
) -> Result<ShellStarted, String> {
    let sessions = shell.sessions.clone();
    let keep = if kept.unwrap_or(false) {
        sessions::ShellKeep::Helper
    } else if keep_local.unwrap_or(false) {
        sessions::ShellKeep::Local
    } else {
        sessions::ShellKeep::None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home()?;
        let sink = move |ev| match ev {
            Output::Data(b) => { let _ = on_data.send(InvokeResponseBody::Raw(b)); }
            Output::Exit(code) => { let _ = on_exit.send(code); }
        };
        // With no folder (or a gone one) the shell starts in the app's scratch folder, not the home folder (item 298d). A script
        // never falls back: it refuses a missing folder below, before this is used.
        // It is asked for only at the final directory check, so a folder removed after an earlier check still reaches scratch.
        let fallback = || sessions::shell_fallback(None, || mcp_servers::scratch_folder(&mcp_servers::Context::system(home.clone())), &home);
        let (id, at, missing) = if let Some(script) = script {
            terminal_scripts::start_with(&script, |typed| {
                // A script must never silently run in home when its chosen folder has disappeared, and never outlives its page.
                let folder = cwd.as_deref().ok_or("terminal_script_folder")?;
                if !std::path::Path::new(folder).is_absolute() || !std::path::Path::new(folder).is_dir() {
                    return Err("terminal_script_folder".into());
                }
                let started = sessions.start_shell_with(Some(folder), shell_id.as_deref(), fallback, cols, rows, sessions::ShellKeep::None, sink)?;
                if let Err(e) = sessions.write(started.0, typed.as_bytes()) {
                    sessions.close(started.0);
                    return Err(e);
                }
                Ok(started)
            })?
        } else {
            sessions.start_shell_with(cwd.as_deref(), shell_id.as_deref(), fallback, cols, rows, keep, sink)?
        };
        watch_foreground(&sessions, &app, id);
        Ok(ShellStarted { id, cwd: at.to_string_lossy().into_owned(), missing })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Save and Run use the same refusal as the shell start. No commands or argument values are returned in an error.
#[tauri::command]
fn terminal_script_check(commands: Vec<String>, mode: terminal_scripts::Mode) -> Result<(), String> {
    terminal_scripts::check(&commands, mode)
}

/// The shells a TERMINALS Shell row may run (`sessions::shells_available`: fixed candidates whose files exist, the
/// default first). The page shows them and sends back an id only (`shell_start`'s `shell_id`).
#[tauri::command]
async fn shells_available(shell: State<'_, Shell>) -> Result<Vec<sessions::ShellEntry>, String> {
    let sessions = shell.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || sessions.shells()).await.map_err(|e| e.to_string())
}

/// How often the foreground watcher wakes: a terminal session that had output or input since its foreground program
/// was last looked at is looked at on the next wake, an idle one every `sessions::FG_IDLE_TICKS` wakes (5 s).
const FOREGROUND_EVERY: Duration = Duration::from_secs(1);

/// The page hears `session-fg` `{id, agent}` when the agent CLI in the foreground of terminal session `id` changes:
/// its id (`claude`, `codex`, … the ids of src/ui/AgentIcon.tsx) or null (a shell or any other program). Nothing is
/// sent while it stays the same; a session starts at null, and one that ends goes back to null (`fg.rs`).
fn watch_foreground(sessions: &Arc<Sessions>, app: &AppHandle, id: u32) {
    let app = app.clone();
    let noted = Arc::downgrade(sessions);
    sessions.watch_foreground(id, FOREGROUND_EVERY, move |agent| {
        // kept for a page that takes the terminal up later, which would otherwise never hear what already runs in it
        if let Some(s) = noted.upgrade() {
            s.note_foreground(id, agent);
        }
        let _ = app.emit("session-fg", SessionFg { id, agent });
    });
}

/// The `session-fg` event's payload.
#[derive(Clone, serde::Serialize)]
struct SessionFg {
    id: u32,
    agent: Option<&'static str>,
}

/// A started terminal-panel shell: its session id and the folder it started in.
#[derive(serde::Serialize)]
struct ShellStarted {
    id: u32,
    cwd: String,
    /// the shell asked for was not on this machine's list: its name (the default shell started instead)
    #[serde(skip_serializing_if = "Option::is_none")]
    missing: Option<String>,
}

/// What keeps running (running.rs, the page's src/running/): every command that this app's terminals and chats started
/// and that still runs, and every lane's preview, with its arguments, when it started and the ports it listens on. Only
/// processes under a session or a preview this app started are looked at, and the page sends nothing. `unsupported` where
/// the shell has no reader (Windows).
#[tauri::command]
async fn running_list(shell: State<'_, Shell>) -> Result<Vec<running::Row>, String> {
    let roots = running::roots_of(&shell.sessions, &shell.chats, &shell.previews);
    tauri::async_runtime::spawn_blocking(move || running::list(&roots)).await.map_err(|e| e.to_string())?
}

/// The page sends no pid, port or folder. Every listener comes from a shell-owned session tree.
#[tauri::command]
async fn lane_ports(shell: State<'_, Shell>) -> Result<Vec<running::PortRow>, String> {
    let home = user_home()?;
    let roots = running::roots_of(&shell.sessions, &shell.chats, &shell.previews);
    tauri::async_runtime::spawn_blocking(move || running::lane_ports(&home, &roots)).await.map_err(|e| e.to_string())?
}

/// An on-demand reading only. The shell chooses its own session roots; the page cannot supply a pid to inspect.
#[tauri::command]
async fn running_resources(shell: State<'_, Shell>, meter: State<'_, Arc<std::sync::Mutex<running::ResourceMeter>>>, reset: bool) -> Result<running::ResourceSnapshot, String> {
    let roots = running::roots_of(&shell.sessions, &shell.chats, &shell.previews);
    let meter = meter.inner().clone();
    tauri::async_runtime::spawn_blocking(move || meter.lock().map_err(|_| "resource meter is locked".to_string())?.read(&roots, reset)).await.map_err(|e| e.to_string())?
}

/// Stop one command of those and everything it started: `stopping` once each is told to end (what still runs a few
/// seconds later is killed), `gone` when it is not there to stop. The page names the command by its session, its process
/// id and when it started, never by words; the shell finds it under that session again, so nothing else can be reached.
/// A preview is stopped as its own Stop stops it (its process group), so its pane says that it was stopped.
#[tauri::command]
async fn running_stop(shell: State<'_, Shell>, kind: String, session: u32, pid: u32, started: Option<u64>) -> Result<&'static str, String> {
    let kind = running::Kind::parse(&kind).ok_or("not a kind of session")?;
    if kind == running::Kind::Preview {
        return Ok(if shell.previews.is(session, pid) { shell.previews.stop(session) } else { "gone" });
    }
    let roots = running::roots_of(&shell.sessions, &shell.chats, &shell.previews);
    tauri::async_runtime::spawn_blocking(move || running::stop(&roots, &running::Target { kind, session, pid, started })).await.map_err(|e| e.to_string())?
}

/// This computer's name (empty when the system gives none), asked once when the page starts: the page uses it only to
/// accept a terminal's OSC 7 folder from this computer.
#[tauri::command]
fn host_name() -> String {
    this_host::name()
}

/// The connected runtime's one way to reach apps/api (api_link.rs): the page names the address, the method, the
/// session token and the body, and gets back the status and the body, or `unsent` / `offline` / `failed` (`LinkError`).
/// The shell checks the address itself (https, or plain http on this computer; `/v1/` paths only), whatever the page sends.
#[tauri::command]
async fn api_request(url: String, method: String, bearer: Option<String>, body: Option<String>) -> Result<api_link::ApiAnswer, String> {
    let bearer = bearer.map(Zeroizing::new);
    tauri::async_runtime::spawn_blocking(move || api_link::request(&url, &method, bearer.as_ref().map(|b| b.as_str()), body.as_deref()))
        .await
        .map_err(|_| "failed".to_string())?
        .map_err(api_link::LinkError::wire)
}

/// The allowance's answer streamed as it is written (api_stream.rs): the page names the address, the owner session's token
/// and the body, as for `api_request`, and gets back an id for Stop at once. Events come on `on_event`: a status, the body's
/// pieces, and one end. The shell reaches only `POST /v1/buddy/hosted/stream`, whatever the page sends, and the page only
/// ever learns `failed` if it is refused.
#[tauri::command]
async fn api_stream(shell: State<'_, Shell>, url: String, bearer: String, body: String, on_event: Channel<serde_json::Value>) -> Result<u32, String> {
    let streams = shell.hosted_streams.clone();
    let bearer = Zeroizing::new(bearer);
    tauri::async_runtime::spawn_blocking(move || api_stream::start(&streams, &url, &bearer, &body, move |event| {
        let _ = on_event.send(event.wire());
    }))
    .await
    .map_err(|_| "failed".to_string())?
}

/// Stop the allowance's answer `id`: curl is killed and its stream ends `stopped`. One that already ended is not an error.
#[tauri::command]
async fn api_stream_stop(shell: State<'_, Shell>, id: u32) -> Result<(), String> {
    shell.hosted_streams.stop(id);
    Ok(())
}

/// The API session the keychain holds for the connected runtime, or none (api_link.rs). Off the main thread: a locked
/// keychain asks the person first.
#[tauri::command]
async fn api_session_read() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(api_link::session_read).await.map_err(|_| "keychain".to_string())?
}

/// Replaces the API session the keychain holds.
#[tauri::command]
async fn api_session_write(value: String) -> Result<(), String> {
    let value = Zeroizing::new(value);
    tauri::async_runtime::spawn_blocking(move || api_link::session_write(&value)).await.map_err(|_| "keychain".to_string())?
}

/// Removes the API session from the keychain (signing out, or a session the API ended).
#[tauri::command]
async fn api_session_clear() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(api_link::session_clear).await.map_err(|_| "keychain".to_string())?
}

/// The connected runtime's last good read of the shop, kept for when the API cannot be reached (shop_cache.rs,
/// src/runtime/http/cache.ts): `~/.manut/shop-cache/<key>.json`, owner-only, written through a temporary file and renamed,
/// and only ever one shop's. `key` is the 64 hex digits the page makes of the shop; the shell takes no path. `text` comes
/// sealed (src/runtime/http/seal.ts), with the key `shop_cache_seal_key` gives.
#[tauri::command]
async fn shop_cache_write(key: String, text: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || shop_cache::write(&home, &key, &text)).await.map_err(|e| e.to_string())?
}

/// What the saved read of shop `key` holds, or null when none is kept.
#[tauri::command]
async fn shop_cache_read(key: String) -> Result<Option<String>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || shop_cache::read(&home, &key)).await.map_err(|e| e.to_string())?
}

/// Removes the saved read of the shop (signing out, a session the API ended, switching to Practice or to another origin).
#[tauri::command]
async fn shop_cache_clear() -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || shop_cache::clear(&home)).await.map_err(|e| e.to_string())?
}

/// The key the saved read is sealed with, as 64 hex digits, from the keychain (shop_cache_key.rs): made and kept first when
/// `make` is set and none is held, else null when none is held. `unavailable` on a computer with no keychain support, where
/// the page keeps no copy. Off the main thread: a locked keychain asks the person first.
#[tauri::command]
async fn shop_cache_seal_key(make: bool) -> Result<Option<String>, String> {
    let key = tauri::async_runtime::spawn_blocking(move || shop_cache_key::get(make)).await.map_err(|_| "keychain".to_string())??;
    Ok(key.map(|k| k.as_str().to_owned()))
}

/// Deletes the key the saved read is sealed with, as the page forgets the read, so a copy of the file that outlived the
/// forgetting can never be opened.
#[tauri::command]
async fn shop_cache_seal_key_clear() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(shop_cache_key::clear).await.map_err(|_| "keychain".to_string())?
}

/// Whether sealed local chat storage (`~/.manut/chats`) is available on this computer (`ready`, `unavailable`, or `locked`).
/// Off the main thread because probing the macOS login keychain can block.
#[tauri::command]
async fn chat_log_status(webview: tauri::Webview) -> Result<chat_log::StorageStatus, String> {
    remote_relay::main_only(&webview)?;
    tauri::async_runtime::spawn_blocking(|| chat_log::status(&chat_log::KeychainStore))
        .await
        .map_err(|e| e.to_string())
}

/// Appends one `HistoryEntryV1` to `~/.manut/chats/<chat>.jsonl`, masking secrets before AES-256-GCM sealing.
/// The sealing key never leaves Rust.
#[tauri::command]
async fn chat_log_append(webview: tauri::Webview, input: chat_log::AppendInput) -> Result<serde_json::Value, String> {
    remote_relay::main_only(&webview)?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || chat_log::append(&home, &chat_log::KeychainStore, input))
        .await
        .map_err(|e| e.to_string())?
}

/// Reads one page of `~/.manut/chats/<chat>.jsonl` oldest first (newest page when `before_seq` is omitted).
#[tauri::command]
async fn chat_log_read(
    webview: tauri::Webview,
    chat: String,
    before_seq: Option<u64>,
    limit: Option<usize>,
) -> Result<chat_log::ReadResult, String> {
    remote_relay::main_only(&webview)?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || chat_log::read_page(&home, &chat_log::KeychainStore, &chat, before_seq, limit))
        .await
        .map_err(|e| e.to_string())?
}

/// Lists saved chats in `~/.manut/chats` (first and last line of each file only).
#[tauri::command]
async fn chat_log_list(webview: tauri::Webview) -> Result<chat_log::ListResult, String> {
    remote_relay::main_only(&webview)?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || chat_log::list_chats(&home, &chat_log::KeychainStore))
        .await
        .map_err(|e| e.to_string())?
}

/// Deletes one saved chat file (`~/.manut/chats/<chat>.jsonl`).
#[tauri::command]
async fn chat_log_delete(webview: tauri::Webview, chat: String) -> Result<(), String> {
    remote_relay::main_only(&webview)?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || chat_log::delete_chat(&home, &chat))
        .await
        .map_err(|e| e.to_string())?
}

/// Deletes every saved chat file in `~/.manut/chats` and deletes the sealing key from the keychain.
#[tauri::command]
async fn chat_log_delete_all(webview: tauri::Webview) -> Result<(), String> {
    remote_relay::main_only(&webview)?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || chat_log::delete_all(&home, &chat_log::KeychainStore))
        .await
        .map_err(|e| e.to_string())?
}

/// What the keychain keeps for reaching this Mac from a phone (remote_keys.rs), as the page is given it: the relay key's
/// public half (never its private half) and the paired phones, each with K only while the shell's switch is on; null when
/// none is kept. `unavailable` on a computer with no keychain support, where the page keeps nothing. Reading makes nothing.
#[tauri::command]
async fn remote_keys_read() -> Result<Option<String>, String> {
    let text = tauri::async_runtime::spawn_blocking(remote_keys::read).await.map_err(|_| "keychain".to_string())??;
    Ok(text.map(|t| t.as_str().to_owned()))
}

/// The shell's own record of "Reach this Mac from your phone": the page turns it on after the person's consent and off
/// with the switch. Off, the shell gives no K, signs nothing, adds no phone and keeps no relay socket. Turned on, it keeps
/// `origin` as the one API origin the relay's socket and the passkey check bind to (item 206d, remote_relay.rs), until it
/// turns off; an origin the relay does not live at is refused (`invalid`) and the switch stays as it was. A different
/// origin while on ends everything bound to the old one, as turning off and on again would.
#[tauri::command]
fn remote_switch(webview: tauri::Webview, on: bool, origin: Option<String>) -> Result<(), String> {
    remote_relay::main_only(&webview)?;
    if on {
        let origin = origin.ok_or_else(|| remote_channel::word::INVALID.to_string())?;
        if remote_relay::keep_origin(&origin)? {
            end_remote_sessions();
        }
        remote_keys::gate().set_switch(true);
        return Ok(());
    }
    remote_keys::gate().set_switch(false);
    remote_relay::forget_origin();
    end_remote_sessions();
    Ok(())
}

/// Everything a switch's turning off ends: Work's grace (item 206, remote_gate.rs), every session (item 206c) and the
/// relay's socket with its sessions (item 206d), and every phone's stream on the doors (item 206g). Turned on again,
/// every channel asks anew and every phone says its hello anew.
fn end_remote_sessions() {
    remote_relay::stop();
    remote_gate::reset();
    remote_channel::reset();
    // Item 206g: the doors stay (the page turns each off), but every phone's stream on them ends now, after the session
    // table, so a stream this cannot reach while a road change holds a door is refused at its next frame all the same.
    remote_door::end_sessions();
    local_door::end_sessions();
    // Item 206h: the pairing ends with the switch, and a phone it kept before the page's last word is forgotten.
    remote_pairing::end_now();
}

/// Makes the Mac's relay key in the shell and keeps it, once the person turned the switch on; its private half never
/// leaves the shell. Refused (`exists`) when one is kept, and (`off`) with the switch off.
#[tauri::command]
async fn remote_host_make() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(remote_keys::make_host).await.map_err(|_| "keychain".to_string())?
}

/// The relay's challenge signed with the relay key (a raw P-256 signature, base64url). Refused for any other message
/// (`not_a_challenge`) and with the switch off.
#[tauri::command]
async fn remote_host_sign(message: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || remote_keys::sign_host(&message)).await.map_err(|_| "keychain".to_string())?
}

/// Notes when a phone was last seen and its passkey's counter, which may not go down (`counter`); only while the switch
/// is on (`off`).
#[tauri::command]
async fn remote_keys_touch_device(id: String, last_seen: u64, sign_count: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || remote_keys::touch_device(&id, last_seen, sign_count))
        .await
        .map_err(|_| "keychain".to_string())?
}

/// Sets what a paired phone may do from afar (item 108b), from Settings, switch on or off. A level this build does not
/// know does not deserialize, and Terminal or Manage without Work is refused (`invalid`), so nothing is widened by a
/// value the page sent; refused (`not_found`) for a phone not kept.
#[tauri::command]
async fn remote_keys_set_level(id: String, level: remote_keys::Level, terminal: bool, manage: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || remote_keys::set_level(&id, level, terminal, manage))
        .await
        .map_err(|_| "keychain".to_string())?
}

/// Forgets a phone at Unpair, its K and passkey with it, and a phone a failed pairing kept pending (item 206k).
#[tauri::command]
async fn remote_keys_remove_device(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || remote_keys::remove_device(&id))
        .await
        .map_err(|_| "keychain".to_string())?
}

/// What the keychain keeps for reaching other machines (machine_keys.rs), as the page is given it: each machine's ids, door
/// token and K, and never the passkey's private half; null when none is kept. `unavailable` on a computer with no keychain
/// support, where the page keeps nothing. Reading makes nothing.
#[tauri::command]
async fn machine_keys_read() -> Result<Option<String>, String> {
    let text = tauri::async_runtime::spawn_blocking(machine_keys::read).await.map_err(|_| "keychain".to_string())??;
    Ok(text.map(|t| t.as_str().to_owned()))
}

/// Opens (for at most five minutes) or closes the shell's window for pairing one machine, while the page shows a pairing.
#[tauri::command]
fn machine_pairing(open: bool) {
    machine_keys::set_pairing(open);
}

/// Makes a key for the machine being paired, after the person's own unlock (Touch ID or the login password), and answers
/// as a passkey's creation does. Refused (`no_pairing`) outside an open window; `cancelled` when the sheet was closed.
#[tauri::command]
async fn machine_passkey_make(request: machine_keys::MakeRequest) -> Result<machine_keys::Registration, String> {
    tauri::async_runtime::spawn_blocking(move || machine_keys::make_passkey(&request)).await.map_err(|_| "keychain".to_string())?
}

/// Keeps a machine the page says is paired, with the key the shell made for it, spending the open window. Refused
/// (`no_pairing`) with no window or another key, `invalid` for a malformed record, `exists` or `credential_taken` for one held.
#[tauri::command]
async fn machine_keys_add(machine: machine_keys::MachineIn) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || machine_keys::add_machine(machine)).await.map_err(|_| "keychain".to_string())?
}

/// Signs one 32-byte challenge with a machine's key, after the person's own unlock, and answers as a passkey's answer does.
/// Refused for a credential not kept (`not_found`) and another relying party (`wrong_rp`); `cancelled` when the sheet was closed.
#[tauri::command]
async fn machine_passkey_sign(request: machine_keys::SignRequest) -> Result<machine_keys::Assertion, String> {
    tauri::async_runtime::spawn_blocking(move || machine_keys::sign_passkey(&request)).await.map_err(|_| "keychain".to_string())?
}

/// Keeps a machine's tailnet door, or drops it with null; only the door's one port under a plain `ts.net` name.
#[tauri::command]
async fn machine_keys_road(host: String, road: Option<machine_keys::Road>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || machine_keys::change(|doc| machine_keys::with_road(doc, &host, road)))
        .await
        .map_err(|_| "keychain".to_string())?
}

/// Forgets a machine, K and the passkey's key with it.
#[tauri::command]
async fn machine_keys_remove(host: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || machine_keys::change(|doc| Ok(machine_keys::without_machine(doc, &host))))
        .await
        .map_err(|_| "keychain".to_string())?
}

/// Marks a pairing code's door as started on this desktop, and says whether it was new.
#[tauri::command]
async fn machine_keys_spend(door: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || machine_keys::spend(&door)).await.map_err(|_| "keychain".to_string())?
}

/// Keystrokes (and pastes) from the terminal view into session `id`.
#[tauri::command]
async fn session_write(shell: State<'_, Shell>, id: u32, data: String) -> Result<(), String> {
    shell.sessions.write(id, data.as_bytes())
}

/// The terminal view has drawn `bytes` more of session `id`'s output. The session's reader stops reading its
/// program while the page is behind and reads again as this credit comes back (`FLOW_HIGH` / `FLOW_LOW` in
/// sessions.rs). Two numbers only; nothing is read or written.
#[tauri::command]
async fn session_ack(shell: State<'_, Shell>, id: u32, bytes: u64) -> Result<(), String> {
    shell.sessions.ack(id, bytes);
    Ok(())
}

#[tauri::command]
async fn session_resize(shell: State<'_, Shell>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    shell.sessions.resize(id, cols, rows)
}

/// Stop the session's program and forget the session, and answer whether the program is known to have exited (item crfj): true
/// only once its wait returned, within [`sessions::CLOSE_EXIT_LIMIT`]. False is "not confirmed", never "still running": the stop
/// carries on in the background. The wait runs off the async runtime, as `session_close_all`'s does.
#[tauri::command]
async fn session_close(shell: State<'_, Shell>, id: u32) -> Result<bool, String> {
    let sessions = shell.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || sessions.close_waiting(id, crate::sessions::CLOSE_EXIT_LIMIT)).await.map_err(|e| e.to_string())
}

/// Stop every session the helper does not keep. The page calls this once per page load, before any UI renders, so a
/// reloaded window leaves nothing running unseen. The terminals the helper keeps (item 153, behind its switch) are let go
/// of and never ended: the new page adopts them (`daemon_adopt`). With the switch off nothing is kept, so this stops every
/// session, as it always did.
/// `keep` (item 214) names the terminals of the app's own the new page will take up (`session_local_name`'s names, through
/// `daemon_adopt`): they are let go of and run on, with what they printed kept. Every other ends, and a call with no `keep`
/// ends them all, as before.
#[tauri::command]
async fn session_close_all(shell: State<'_, Shell>, keep: Option<Vec<String>>) -> Result<(), String> {
    let sessions = shell.sessions.clone();
    let keep = keep.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || sessions.close_unkept_keeping(&keep)).await.map_err(|e| e.to_string())
}

/// The name under which a page that loads later can take up terminal `id` (`daemon_adopt`), or null when the app does not keep
/// it across a page load. The name is good for this run of the app only.
#[tauri::command]
async fn session_local_name(shell: State<'_, Shell>, id: u32) -> Result<Option<String>, String> {
    Ok(shell.sessions.local_name(id))
}

// ---- the terminal helper, page-facing (item 153f). These `daemon_*` commands are the only ones that reach it, and each
// ---- answers with names and numbers: no path, key, frame or descriptor of the helper (rule S12, pinned in
// ---- `term_daemon/page.rs`). Everything they decide is decided there.

/// Where the helper stands, read only: the saved switch and quit answer, the helper's state and version from its own files,
/// what it said of its own health (item 153i) and, when the switch is on and a helper already runs, what it keeps. Never
/// starts a helper.
#[tauri::command]
async fn daemon_status(shell: State<'_, Shell>) -> Result<term_daemon::settings::Status, String> {
    let sessions = shell.sessions.clone();
    let home = user_home().unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || term_daemon::page::status(&home, &sessions)).await.map_err(|e| e.to_string())
}

/// Take up a terminal the helper keeps (named by an id `daemon_status` listed) for a new page. The answer is the
/// terminal's replay and modes (`term_daemon::page`), and only the output after them reaches `on_data`, the exit `on_exit`.
/// The terminal is then used through the existing `session_*` commands. `gone` when the helper no longer has it.
#[tauri::command]
async fn daemon_adopt(app: AppHandle, shell: State<'_, Shell>, id: String, on_data: Channel<InvokeResponseBody>, on_exit: Channel<Option<u32>>) -> Result<tauri::ipc::Response, String> {
    // a terminal the app itself kept through the page load (item 214), on every platform: its foreground watch has run since it
    // started, so none is added here
    if term_daemon::page::is_local_name(&id) {
        let sessions = shell.sessions.clone();
        // read now, as the page's request arrives and before the worker runs: a page load that begins while this waits for a worker
        // has released the terminal for its own page, and this older request must then be refused
        let began = sessions.resets();
        return tauri::async_runtime::spawn_blocking(move || {
            let (_, bytes) = term_daemon::page::adopt_local(&sessions, &id, began, move |ev| match ev {
                Output::Data(b) => {
                    let _ = on_data.send(InvokeResponseBody::Raw(b));
                }
                Output::Exit(code) => {
                    let _ = on_exit.send(code);
                }
            })?;
            Ok(tauri::ipc::Response::new(bytes))
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let sessions = shell.sessions.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let (local, bytes) = term_daemon::page::adopt(&sessions, &id, move |ev| match ev {
                Output::Data(b) => {
                    let _ = on_data.send(InvokeResponseBody::Raw(b));
                }
                Output::Exit(code) => {
                    let _ = on_exit.send(code);
                }
            })?;
            watch_foreground(&sessions, &app, local);
            Ok(tauri::ipc::Response::new(bytes))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, shell, id, on_data, on_exit);
        Err("unavailable".to_string())
    }
}

/// The one press that ends the helper's programs on purpose (rule S9): Settings' Stop everything (item 153f) and a degraded
/// helper's Restart (item 153i) both come here, behind a card that names how many run. `count` is the number the card
/// showed; the shell ends exactly that many or none, and says which (`count_changed` carries the number that runs now).
#[tauri::command]
async fn daemon_stop(shell: State<'_, Shell>, count: usize) -> Result<term_daemon::page::StopResult, String> {
    let sessions = shell.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || term_daemon::page::stop(&sessions, count)).await.map_err(|e| e.to_string())
}

/// Settings, Terminal: the saved switch and the quit answer (`ask`, `keep` or `stop`). Ends nothing.
#[tauri::command]
fn daemon_set(app: AppHandle, on: Option<bool>, quit: Option<String>) -> Result<term_daemon::page::Switch, String> {
    let switch = term_daemon::page::set(&user_home()?, on, quit.as_deref())?;
    // The machine's consent sheet gains the helper's line while the switch is on, so a yes given to it without the line stops
    // counting now: the keep-awake and the tray hear whether this Mac still runs as a machine (item 153i, train 18).
    if on.is_some() {
        machine_apply(&app);
    }
    Ok(switch)
}

/// The quit card's answer (`keep`, `stop` or `cancel`; `always` saves it). Taken only after the shell asked.
#[tauri::command]
fn daemon_quit(app: AppHandle, answer: String, always: Option<bool>) -> Result<(), String> {
    term_daemon::page::answer(&app, &answer, always.unwrap_or(false))
}

#[tauri::command]
async fn terminal_state(shell: State<'_, Shell>, id: u32) -> Result<Option<terminal_status::Record>, String> {
    let home = user_home()?;
    Ok(shell.sessions.terminal_state(id, &home))
}

/// Start allow-listed agent `agent` in folder `cwd` as a chat: its structured mode (the fixed arguments in
/// the allow-list), with events for the chat view on `on_event` and, once, `{event:"exit", code, error}`.
/// Only an agent id, a folder, optionally a Claude Code session id or Codex thread id, optionally the account a
/// restarted session ran with, the SESSIONS id (`s<digits>`, whose attachment folder a Claude Code chat may
/// read) and the permission mode the chat starts in (one the agent offers, `agent_chat::start_mode`; none: its careful
/// one) cross from the UI.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn chat_start(webview: tauri::Webview, shell: State<'_, Shell>, agent: String, cwd: String, resume: Option<String>, account: Option<String>, session: Option<String>, suggest: Option<bool>, mode: Option<String>, fork: Option<bool>, adopt_only: Option<bool>, kept: Option<bool>, on_event: Channel<serde_json::Value>) -> Result<u32, String> {
    // Item 355: a mode that skips every ask is the main window's alone, checked here in the handler and not only in its page
    skip_from_main(&webview, &agent, mode.as_deref())?;
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // The same account as a terminal session of this agent: its home variable, or nothing ("This computer"), with the
        // person's configuration shared into an added account's home first.
        let account_env = user_home().map(|h| accounts::session_env_for(&h, &agent, account.as_deref())).unwrap_or_default();
        if let Ok(h) = user_home() {
            accounts::prepare(&h, &agent, &account_env);
        }
        // Claude Code: the session's attachment folder (`s<digits>` under ~/.manut/session-files), made now so its
        // copies are readable without a card; no folder (a bad id, a link) only means a card per read
        let files = match (agent.as_str(), session.as_deref()) {
            ("claude", Some(s)) => user_home().and_then(|h| session_files::session_dir(&h, s)).ok(),
            _ => None,
        };
        chats.start_lane_with(&agent, std::path::Path::new(&cwd), resume.as_deref(), &account_env, files.as_deref(), suggest.unwrap_or(false), mode.as_deref(), fork.unwrap_or(false), session.as_deref(), adopt_only.unwrap_or(false), kept.unwrap_or(false), move |out| {
            let _ = on_event.send(match out {
                ChatOut::Event(e) => e,
                ChatOut::Exit(code, error) => serde_json::json!({"event": "exit", "code": code, "error": error}),
            });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What the person did in chat `id`: `{kind:"send", text, images, id}`, `{kind:"interrupt"}`,
/// `{kind:"approve", request_id, choice}`, `{kind:"clarify", request_id, answer}`, `{kind:"model", model}`,
/// `{kind:"mode", mode}` (one of `agent_chat::modes_for`), `{kind:"effort", effort}`.
#[tauri::command]
async fn chat_input(webview: tauri::Webview, shell: State<'_, Shell>, id: u32, input: agent_chat::Input) -> Result<(), String> {
    // Item 355: a mode that skips every ask is set from the main window's own approval menu alone. The name is checked as either
    // lane agent's, so no page word about which agent runs the chat decides it; the chat's own adapter then refuses a mode its
    // agent does not offer (and Claude Code's Bypass, which starts the lane again instead).
    if let agent_chat::Input::Mode { mode } = &input {
        skip_from_main(&webview, "", Some(mode))?;
    }
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut input = input;
        // attached pictures: only files manut saved under its own session folder are read
        input.resolve(&user_home()?)?;
        chats.input(id, input)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Save one file the person attached in SESSIONS chat (or dropped on its terminal) `x-session` as
/// `~/.manut/session-files/<session>/<n>-<name>` and return that path. The body is the file's bytes; the name
/// comes percent-encoded in `x-name`. Nothing else is written.
#[tauri::command]
async fn session_file_save(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_string).unwrap_or_default();
    let (session, name) = (header("x-session"), session_files::percent_decode(&header("x-name")));
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("expected the file's bytes".into()) };
    let data = data.clone();
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || session_files::save(&home, &session, &name, &data).map(|p| p.to_string_lossy().into_owned()))
        .await
        .map_err(|e| e.to_string())?
}

/// The bytes of a file saved by `session_file_save` (a sent bubble's picture after manut restarted). Any other
/// path is refused.
#[tauri::command]
async fn session_file_read(path: String) -> Result<tauri::ipc::Response, String> {
    let home = user_home()?;
    let real = session_files::check(&home, &path)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(real)).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Tasks: whether `source`'s CLI (`gh` / `glab`) is on this computer and signed in, by `auth status`'s exit code
/// only (rule 33). `fresh` asks again instead of the last minute's answer.
#[tauri::command]
async fn tasks_status(tasks: State<'_, Arc<tasks::Tasks>>, source: String, fresh: Option<bool>) -> Result<tasks::Status, String> {
    let src = tasks::Source::parse(&source)?;
    let t = Arc::clone(&tasks);
    tauri::async_runtime::spawn_blocking(move || t.status(src, fresh.unwrap_or(false))).await.map_err(|e| e.to_string())
}

/// Tasks: one page of open issues or pull / merge requests of `repo`, through the person's own CLI with a fixed,
/// read-only argv (rule 33). The page sends only these words and numbers.
/// `account` (GitHub only): a GitHub account chosen in manut (`<login>@<host>`, a github.com one: `Me::repo_list`),
/// read as through gh_me.rs; none: gh's own active account.
#[tauri::command]
async fn tasks_list(
    tasks: State<'_, Arc<tasks::Tasks>>,
    me: State<'_, Arc<gh_me::Me>>,
    source: String,
    repo: String,
    kind: String,
    filter: String,
    page: u32,
    account: Option<String>,
) -> Result<tasks::Page, String> {
    let (src, kind, filter) = (tasks::Source::parse(&source)?, tasks::Kind::parse(&kind)?, tasks::Filter::parse(&filter)?);
    let (t, m) = (Arc::clone(&tasks), Arc::clone(&me));
    tauri::async_runtime::spawn_blocking(move || match account.filter(|_| src == tasks::Source::Github) {
        Some(acc) => m.repo_list(&t, kind, &repo, filter, page, &acc),
        None => t.list(src, kind, &repo, filter, page),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Tasks: one item's description, comments and checks, read-only (rule 33). `account`: a chosen account, on any
/// host it is on (a "나" row read as a GitHub Enterprise account is read there: `Me::view`).
#[tauri::command]
async fn tasks_view(
    tasks: State<'_, Arc<tasks::Tasks>>,
    me: State<'_, Arc<gh_me::Me>>,
    source: String,
    repo: String,
    kind: String,
    number: u64,
    account: Option<String>,
) -> Result<tasks::Detail, String> {
    let (src, kind) = (tasks::Source::parse(&source)?, tasks::Kind::parse(&kind)?);
    let (t, m) = (Arc::clone(&tasks), Arc::clone(&me));
    tauri::async_runtime::spawn_blocking(move || match account.filter(|_| src == tasks::Source::Github) {
        Some(acc) => m.view(&t, kind, &repo, number, &acc),
        None => t.view(src, kind, &repo, number),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Settings › Accounts › GitHub and Tasks › 나: the GitHub accounts gh is signed in to, from `gh auth status --json
/// hosts` (host, login, active, state and scopes only; rules 18 and 33). `fresh` asks again.
#[tauri::command]
async fn gh_accounts(me: State<'_, Arc<gh_me::Me>>, fresh: Option<bool>) -> Result<gh_me::GhAccounts, String> {
    let m = Arc::clone(&me);
    tauri::async_runtime::spawn_blocking(move || m.accounts(fresh.unwrap_or(false))).await.map_err(|e| e.to_string())
}

/// Tasks › 나: one page of `section` (`review`, `authored`, `assigned`, `mentions`) across every repository, as GitHub
/// account `account` (rule 33). The page sends only these words and the page number; the argv is gh_me.rs's own.
#[tauri::command]
async fn tasks_me(me: State<'_, Arc<gh_me::Me>>, account: String, section: String, page: u32, fresh: Option<bool>) -> Result<gh_me::MePage, gh_me::MeError> {
    let sec = gh_me::Section::parse(&section).map_err(|e| gh_me::MeError::new("other", e))?;
    let m = Arc::clone(&me);
    tauri::async_runtime::spawn_blocking(move || m.list(&account, sec, page, fresh.unwrap_or(false))).await.map_err(|e| gh_me::MeError::new("other", e.to_string()))?
}

/// Settings › Source control (item 75): git, gh and glab, each on this computer or not, its version, and for the two CLIs
/// whether it is signed in and as whom (names only), read through the runners Tasks already uses (source_tools.rs). `fresh`
/// asks the CLIs again. Only reads.
#[tauri::command]
async fn source_tools(tasks: State<'_, Arc<tasks::Tasks>>, me: State<'_, Arc<gh_me::Me>>, fresh: Option<bool>) -> Result<source_tools::Tools, String> {
    let (t, m) = (Arc::clone(&tasks), Arc::clone(&me));
    tauri::async_runtime::spawn_blocking(move || source_tools::read(&t, &m, fresh.unwrap_or(false))).await.map_err(|e| e.to_string())
}

/// Settings › Report a problem (item 105): Manut AI's version, the macOS version and the chip (report_system.rs). Only reads.
#[tauri::command]
async fn report_system() -> Result<report_system::SystemFacts, String> {
    tauri::async_runtime::spawn_blocking(report_system::facts).await.map_err(|e| e.to_string())
}

/// Settings › Accounts › GitHub: gh's own sign-in for one more account in a terminal-panel tab (`gh auth login`, or
/// `--hostname <host>` for GitHub Enterprise; rule 18). The page sends only the host (checked) and a size.
#[tauri::command]
async fn gh_login_start(
    shell: State<'_, Shell>,
    host: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
    on_exit: Channel<Option<u32>>,
) -> Result<ShellStarted, String> {
    let sessions = shell.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home()?;
        let args = gh_me::login_argv(host.as_deref())?;
        let gh = tasks::find("gh").ok_or("gh is not installed")?;
        let id = sessions.start_gh_login(&gh, args, &home, cols, rows, move |ev| match ev {
            Output::Data(b) => {
                let _ = on_data.send(InvokeResponseBody::Raw(b));
            }
            Output::Exit(code) => {
                let _ = on_exit.send(code);
            }
        })?;
        Ok(ShellStarted { id, cwd: home.to_string_lossy().into_owned(), missing: None })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Tasks: the GitHub / GitLab repository folder `cwd` is in, from its `.git/config` (no program runs); null when none.
#[tauri::command]
async fn tasks_remote(cwd: String) -> Result<Option<tasks::Remote>, String> {
    Ok(tasks::folder_remote(std::path::Path::new(&cwd)))
}

/// Pull requests (item 100): `repo`'s open pull / merge requests with their checks, review and conflict, for the page to sort by
/// how ready each is to merge (pulls.rs). Only reads, through the person's own `gh` or `glab`.
#[tauri::command]
async fn pulls_board(boards: State<'_, Arc<pulls::Boards>>, source: String, repo: String) -> Result<pulls::Board, String> {
    let src = tasks::Source::parse(&source)?;
    let b = Arc::clone(&boards);
    tauri::async_runtime::spawn_blocking(move || b.board(src, &repo)).await.map_err(|e| e.to_string())?
}

/// Pull requests: one request opened in the app, its description, checks and changed files with their counts. Only reads.
#[tauri::command]
async fn pulls_view(boards: State<'_, Arc<pulls::Boards>>, source: String, repo: String, number: u64) -> Result<pulls::PullDetail, String> {
    let src = tasks::Source::parse(&source)?;
    let b = Arc::clone(&boards);
    tauri::async_runtime::spawn_blocking(move || b.detail(src, &repo, number)).await.map_err(|e| e.to_string())?
}

/// Pull requests (item 251g): what the host says of one request by number, as it says it: its state, head commit, update time,
/// mergeability, review decision and checks, each unknown when the answer lacks it (pulls.rs). Only reads, and never of the list.
#[tauri::command]
async fn pulls_ready(boards: State<'_, Arc<pulls::Boards>>, source: String, repo: String, number: u64) -> Result<pulls::Ready, String> {
    let src = tasks::Source::parse(&source)?;
    let b = Arc::clone(&boards);
    tauri::async_runtime::spawn_blocking(move || b.ready(src, &repo, number)).await.map_err(|e| e.to_string())?
}

/// Item 151 reads a GitHub diff or review query only. The typed number never becomes CLI text unchecked.
#[tauri::command]
async fn pulls_diff(request: pull_review::Request) -> Result<pull_review::Diff, String> {
    tauri::async_runtime::spawn_blocking(move || pull_review::diff(request)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pull_stack_read(asks: State<'_, Arc<pull_stacks::Ledger>>, repo: String) -> Result<pull_stacks::Snapshot, String> {
    let asks = asks.inner().clone();
    tauri::async_runtime::spawn_blocking(move || asks.read(&repo)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn pull_stack_ask(asks: State<'_, Arc<pull_stacks::Ledger>>, request: pull_stacks::Request) -> Result<pull_stacks::Ask, String> {
    let asks = asks.inner().clone();
    tauri::async_runtime::spawn_blocking(move || asks.ask(request)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn pull_stack_settle(asks: State<'_, Arc<pull_stacks::Ledger>>, approval: serde_json::Value) -> Result<pull_stacks::Done, String> {
    let asks = asks.inner().clone();
    tauri::async_runtime::spawn_blocking(move || asks.settle(approval)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn pull_stack_withdraw(asks: State<'_, Arc<pull_stacks::Ledger>>, id: String) -> Result<(), String> { asks.withdraw(&id); Ok(()) }

#[tauri::command]
async fn pull_action_ask(asks: State<'_, Arc<pull_replies::Ledger>>, request: pull_replies::Request) -> Result<pull_replies::Ask, String> {
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.ask(request)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pull_action_settle(asks: State<'_, Arc<pull_replies::Ledger>>, approval: serde_json::Value) -> Result<pull_replies::Done, String> {
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.settle(approval)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pull_action_withdraw(asks: State<'_, Arc<pull_replies::Ledger>>, id: String) -> Result<(), String> {
    asks.withdraw(&id);
    Ok(())
}

#[tauri::command]
async fn pulls_comments(request: pull_review::Request) -> Result<pull_review::Comments, String> {
    tauri::async_runtime::spawn_blocking(move || pull_review::comments(request)).await.map_err(|e| e.to_string())?
}

/// Pull requests: the merge methods `repo` allows (GitHub's answer; all three otherwise). Only reads.
#[tauri::command]
async fn pulls_methods(boards: State<'_, Arc<pulls::Boards>>, source: String, repo: String) -> Result<pulls::Methods, String> {
    let src = tasks::Source::parse(&source)?;
    let b = Arc::clone(&boards);
    tauri::async_runtime::spawn_blocking(move || b.methods(src, &repo)).await.map_err(|e| e.to_string())?
}

/// Pull requests on other hosts (item 100b, pulls_other.rs): the Azure DevOps, Gitea or Forgejo repository the project at `cwd` is
/// in, read from its git config, when that host's CLI is installed (and, for Gitea, signed in to the server); null otherwise.
#[tauri::command]
async fn pulls_other_remote(others: State<'_, Arc<pulls_other::Others>>, cwd: String) -> Result<Option<pulls_other::OtherRemote>, String> {
    let o = Arc::clone(&others);
    tauri::async_runtime::spawn_blocking(move || o.found(&cwd).map(|f| f.remote())).await.map_err(|e| e.to_string())
}

/// Pull requests on other hosts: the project at `cwd`'s open requests there, through that host's own CLI; null when it is on none
/// of them or the CLI is not here. Only reads: no merge, no write.
#[tauri::command]
async fn pulls_other_board(others: State<'_, Arc<pulls_other::Others>>, cwd: String) -> Result<Option<pulls_other::OtherBoard>, String> {
    let o = Arc::clone(&others);
    tauri::async_runtime::spawn_blocking(move || o.board(&cwd)).await.map_err(|e| e.to_string())?
}

/// A project's own icon (item 100b, project_icon.rs): the picture its folder keeps in one of a few known places, as a `data:`
/// address of an image's type, or null. Only reads; never through a link, never outside the folder, at most 64 KiB.
#[tauri::command]
async fn project_icon(icons: State<'_, Arc<project_icon::Icons>>, cwd: String) -> Result<Option<String>, String> {
    let i = Arc::clone(&icons);
    tauri::async_runtime::spawn_blocking(move || i.icon(&cwd)).await.map_err(|e| e.to_string())
}

/// The git branch of a session's folder, from its `.git/HEAD` only (no program runs); "" outside a repository.
#[tauri::command]
async fn session_branch(cwd: String) -> Result<String, String> {
    Ok(git_branch::branch(std::path::Path::new(&cwd)))
}

/// What the person's git settings make a git step in `cwd` do, for Kit's dial (item 234b, git_settings.rs): the names of
/// remotes, branches and formats, and yes or no, never a value that could hold a key; null when git could not list them.
#[tauri::command]
async fn session_git(cwd: String) -> Result<Option<git_settings::GitSettings>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || git_settings::read(&home, std::path::Path::new(&cwd))).await.map_err(|e| e.to_string())
}

/// A lane's own working folder (src/code/laneBranch.ts): a git worktree under `~/.manut/lanes`, on the first of `names` that no
/// branch has, made from the commit the folder `cwd` is on. The developer's folder is not touched (its branch, index, stash
/// and HEAD stay as they are), and nothing is pushed or merged. The page sends only names of the form `kit/<words>`; a
/// refusal is a short code (`not_a_repository`, `no_commit`, `not_committed`, `busy`, `taken`, `bad_name`, `git_missing`,
/// `no_folder`) or git's own last line.
#[tauri::command]
async fn lane_worktree(cwd: String, names: Vec<String>, start: Option<lane::Start>) -> Result<lane::Made, String> {
    let home = user_home()?;
    let start = start.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || lane::make_with(&home, std::path::Path::new(&cwd), &names, &start)).await.map_err(|e| e.to_string())?
}

/// An independent lane from the source lane's current files, using item 102f's snapshot. No agent starts here.
#[tauri::command]
async fn lane_fork_worktree(source: String, names: Vec<String>) -> Result<lane::Made, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_helper::fork(&home, &source, &names)).await.map_err(|e| e.to_string())?
}

/// Local and remote branches already known to this project. This reads refs and never fetches.
#[tauri::command]
async fn lane_branches(cwd: String) -> Result<Vec<lane_source::Branch>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_source::branches(&home, std::path::Path::new(&cwd))).await.map_err(|e| e.to_string())?
}

/// A helper lane's own working folder (item 102f, lane_helper.rs; docs/several-agents.md R8): a snapshot of the lead lane's
/// folder `lead` as it is now (its files staged or not and its new files git does not ignore, taken with an index file of the
/// shell's own, so the lead's index, HEAD, branch, stash and files never change), kept under the app's own ref and checked out
/// in a new worktree beside the lead's, on a branch named from the lead's (`kit/<words>-help-1`), its record naming job `job`
/// and the lead. The page names only a lane the app made and a job's id: the folder, the branch and the ref are the shell's.
/// Nothing is pushed, and no agent starts. A refusal is a short code (`bad_job`, `not_a_lane`, `lead_is_helper`, `busy`,
/// `no_commit`, `taken`, `no_folder`, `git_missing`, a chosen folder's own) or git's own last line, with nothing made.
#[tauri::command]
async fn lane_helper_worktree(lead: String, job: String) -> Result<lane::Made, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_helper::make(&home, &lead, &job)).await.map_err(|e| e.to_string())?
}

/// Lands the work of the helper lane whose folder is `helper` in its lead lane's folder (item 102g, lane_land.rs;
/// docs/several-agents.md R8): the helper lane's change since its snapshot, committed or not, build output cut and keys named,
/// applied three ways into the lead's working tree only, one landing at a time per lead folder, with what was there kept first
/// for Take back. A patch that will not apply, or names a file outside the lead's project, is kept at
/// `~/.manut/patches/<job>/<folder>.patch` (0600) and the lead's folder is not written. The page names only a helper lane the
/// app made: its lead, job and snapshot come from its record. Nothing is committed or pushed, and no agent starts. A refusal is
/// a short code (`not_a_lane`, `not_a_helper`, `no_lead`, `landed`, `busy`, `no_snapshot`, `no_commit`, `config:<setting>`,
/// `git_missing`) or git's own line.
#[tauri::command]
async fn lane_land(helper: String) -> Result<lane_land::Landed, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_land::land(&home, &helper)).await.map_err(|e| e.to_string())?
}

/// Take back this landing (item 102g, lane_land.rs): the files the landing of the helper lane `helper` wrote in its lead's folder
/// go back as they were, byte for byte, only while nothing there changed since. A refusal is a short code (`not_a_lane`,
/// `not_a_helper`, `no_lead`, `not_landed`, `changed`, `no_commit`, `git_missing`) or the system's own words.
#[tauri::command]
async fn lane_take_back(helper: String) -> Result<lane_land::TakenBack, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_land::take_back(&home, &helper)).await.map_err(|e| e.to_string())?
}

/// How much memory this computer has, in bytes (item 102h, machine.rs; docs/several-agents.md R7): read once from the kernel
/// (`hw.memsize` on macOS), with no program run, so the page can tell how many helper lanes run at once. Null when it could not
/// be read, which the page counts as the smallest Mac the app runs on.
#[tauri::command]
fn machine_memory() -> Option<u64> {
    machine::memory_bytes()
}

/// Settings › MCP and Skills: the MCP servers and skills Claude Code and Codex have, by name and where each comes from, read
/// from their own files for the person's own home and, when given, the project folder `cwd` (agent_config.rs). Only reads,
/// and names only: never a command, an argument, an environment value, a header or an address.
#[tauri::command]
async fn agent_config_list(cwd: Option<String>) -> Result<Vec<agent_config::AgentConfig>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        let project = cwd.map(PathBuf::from).filter(|p| p.is_absolute());
        agent_config::read(&home, project.as_deref(), &|k| std::env::var(k).ok())
    })
    .await
    .map_err(|e| e.to_string())
}

/// Sharing skills by a link (item 84, skill_links.rs): the person's own skill folders `folders` of `agent` (`claude` or `codex`,
/// by folder name as Settings › MCP and Skills lists them), read so the page can show every file before anything is asked. Only
/// reads, and nothing is followed through a link. Rejects `bad_agent`, `no_skills`, or `<why>:<folder>`.
#[tauri::command]
async fn skill_bundle_read(agent: String, folders: Vec<String>) -> Result<Vec<skill_links::ReadSkill>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        let roots = agent_config::home_skill_roots(&home, &agent, &|k| std::env::var(k).ok());
        if roots.is_empty() {
            return Err("bad_agent".to_string());
        }
        if folders.is_empty() || folders.len() > skill_links::MAX_SKILLS {
            return Err("no_skills".to_string());
        }
        folders.iter().map(|f| skill_links::read_skill(&roots, f).map_err(|e| format!("{e}:{f}"))).collect()
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Installing skills from a link (skill_links.rs): the bundle at `link`, fetched only when it is on `origin`, the artifact origin
/// the API named (`other_host` before anything is fetched otherwise), held to the bundle rules again and kept here by id.
#[tauri::command]
async fn skill_link_read(installs: State<'_, Arc<skill_links::Installs>>, link: String, origin: String) -> Result<skill_links::LinkRead, String> {
    let l = Arc::clone(&installs);
    tauri::async_runtime::spawn_blocking(move || {
        let bundle = skill_links::read_link(&link, &origin, &api_link::fetch_link)?;
        let read = l.keep_read(bundle.clone());
        Ok(skill_links::LinkRead { read, title: bundle.title, skills: bundle.skills })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The ask to install skills `names` of kept bundle `read` for `agent`, into that agent's own skills folder. Writes nothing;
/// rejects `exists:<name>` for a skill it has, `link_root`, `bad_bundle:<why>`, `acts_alone:<why>:<skill>/<path>[:<field>]` for a
/// skill an agent would act on by itself (skill_links.rs `file_acts_alone`), `not_found` or `expired`.
#[tauri::command]
async fn skill_install_ask(installs: State<'_, Arc<skill_links::Installs>>, read: String, names: Vec<String>, agent: String) -> Result<skill_links::InstallAsk, String> {
    let home = user_home()?;
    let l = Arc::clone(&installs);
    tauri::async_runtime::spawn_blocking(move || {
        let root = agent_config::install_root(&home, &agent, &|k| std::env::var(k).ok()).ok_or("bad_agent")?;
        l.ask(&home, &agent, &root, &read, &names)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The person's answer to install ask `id`, once approval-core settled it on the page: a No writes nothing, a Yes writes what the
/// ask named, once, with no executable bit, running nothing. Only the id and the answer cross.
#[tauri::command]
async fn skill_install_settle(installs: State<'_, Arc<skill_links::Installs>>, id: String, yes: bool) -> Result<skill_links::InstallDone, String> {
    let l = Arc::clone(&installs);
    tauri::async_runtime::spawn_blocking(move || l.settle(&id, yes)).await.map_err(|e| e.to_string())?
}

/// Takes a waiting install ask back, so a later answer to it writes nothing.
#[tauri::command]
async fn skill_install_withdraw(installs: State<'_, Arc<skill_links::Installs>>, id: String) -> Result<(), String> {
    installs.withdraw(&id);
    Ok(())
}

/// Settings › MCP and Skills, "Manut AI's servers" (mcp_servers.rs, slice a of docs/mcp-servers.md): the app's own list of MCP
/// servers, each secret by name and by whether the keychain holds a value, never the value. Reads `~/.manut/mcp/servers.json` and
/// asks the keychain whether an item is there; it runs no program. Each session reads the list again as it starts
/// (`mcp_servers::hand_over`, slice b).
#[tauri::command]
async fn mcp_servers_list() -> Result<mcp_servers::Listing, mcp_servers::Refusal> {
    let home = user_home().map_err(|_| mcp_servers::Refusal::failed())?;
    tauri::async_runtime::spawn_blocking(move || mcp_servers::list(&mcp_servers::Context::system(home))).await.map_err(|_| mcp_servers::Refusal::failed())
}

/// Adds a server to the list or changes one (`adding` says which) after the shell's own checks. A refusal names the part of the
/// form and a code, never a word of what was typed. Secret values go straight to the keychain and are written to no file, log or
/// answer. The draft arrives as bare JSON so that one that does not read is refused by `read_draft` with no echo: serde's own error
/// names the value that did not fit, and a key can be typed into the wrong box. `cwd` is the project folder the page has chosen,
/// whose own servers a new name must be new to as well.
#[tauri::command]
async fn mcp_servers_save(webview: tauri::Webview, draft: serde_json::Value, cwd: Option<String>) -> Result<mcp_servers::Listing, mcp_servers::Refusal> {
    main_window_only(webview.label()).map_err(|_| mcp_servers::Refusal::failed())?;
    let draft = mcp_servers::read_draft(draft)?;
    let home = user_home().map_err(|_| mcp_servers::Refusal::failed())?;
    let cx = move || mcp_servers::Context::system(home).in_project(cwd.map(PathBuf::from));
    tauri::async_runtime::spawn_blocking(move || mcp_servers::save(&cx(), &draft)).await.map_err(|_| mcp_servers::Refusal::failed())?
}

/// Checks a draft server's format and name rules without locking, reading secret values, writing files, starting any program,
/// or changing the list (UX U05). Seal checks belong to Save. Refusals never echo user-typed text.
#[tauri::command]
async fn mcp_servers_check(webview: tauri::Webview, draft: serde_json::Value, cwd: Option<String>) -> Result<(), mcp_servers::Refusal> {
    main_window_only(webview.label()).map_err(|_| mcp_servers::Refusal::failed())?;
    let draft = mcp_servers::read_draft(draft)?;
    let home = user_home().map_err(|_| mcp_servers::Refusal::failed())?;
    let cx = move || mcp_servers::Context::system(home).in_project(cwd.map(PathBuf::from));
    tauri::async_runtime::spawn_blocking(move || mcp_servers::check(&cx(), &draft)).await.map_err(|_| mcp_servers::Refusal::failed())?
}

/// Switches server `name` of the app's own list on or off for every agent. The keychain is not asked.
#[tauri::command]
async fn mcp_servers_switch(name: String, on: bool) -> Result<mcp_servers::Listing, mcp_servers::Refusal> {
    let home = user_home().map_err(|_| mcp_servers::Refusal::failed())?;
    tauri::async_runtime::spawn_blocking(move || mcp_servers::switch(&mcp_servers::Context::system(home), &name, on)).await.map_err(|_| mcp_servers::Refusal::failed())?
}

/// Removes server `name` from the app's own list, and every keychain item of its secrets first.
#[tauri::command]
async fn mcp_servers_remove(name: String) -> Result<mcp_servers::Listing, mcp_servers::Refusal> {
    let home = user_home().map_err(|_| mcp_servers::Refusal::failed())?;
    tauri::async_runtime::spawn_blocking(move || mcp_servers::remove(&mcp_servers::Context::system(home), &name)).await.map_err(|_| mcp_servers::Refusal::failed())?
}

/// Settings › MCP and Skills: the person trusts folder `folder` again (item 298c), one of the folders the list's own file notes
/// (`Shown::held_in` names it). A server held back only by it is handed again until a session starts there again.
#[tauri::command]
async fn mcp_servers_forget_folder(folder: String) -> Result<mcp_servers::Listing, mcp_servers::Refusal> {
    let home = user_home().map_err(|_| mcp_servers::Refusal::failed())?;
    tauri::async_runtime::spawn_blocking(move || mcp_servers::forget_folder(&mcp_servers::Context::system(home), &folder)).await.map_err(|_| mcp_servers::Refusal::failed())?
}

/// The folder a chat with no recent folder starts in (item 298c): `~/.manut/scratch`, made for this account alone. None when it
/// cannot be made, and then the page starts nothing in the home folder instead.
#[tauri::command]
async fn sessions_scratch_folder() -> Option<String> {
    let home = user_home().ok()?;
    tauri::async_runtime::spawn_blocking(move || mcp_servers::scratch_folder(&mcp_servers::Context::system(home))).await.ok().flatten()
}

/// Settings › Workflows (item 77b): the workflow files in `~/.manut/workflows/`, read now (workflows.rs). Only reads: a file
/// the shell cannot read is listed with why, never changed.
#[tauri::command]
async fn workflows_read() -> Result<workflows::Folder, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::read(&home)).await.map_err(|e| e.to_string())
}

/// Settings › Workflows' Show folder: the folder made when it is not there yet (never through a link), and its path.
#[tauri::command]
async fn workflows_folder() -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::make(&home).map(|p| p.to_string_lossy().into_owned())).await.map_err(|e| e.to_string())?
}

/// Settings › Workflows' form (item 271): writes a NEW workflow file in the folder (workflows.rs `write_new`) and answers its path,
/// or a short code (`name`, `too_big`, `link`, `exists`, `unwritable`). Never replaces a file.
#[tauri::command]
async fn workflows_write(name: String, text: String) -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::write_new(&home, &name, &text).map(|p| p.to_string_lossy().into_owned()).map_err(str::to_string))
        .await
        .map_err(|e| e.to_string())?
}

/// Settings › Workflows' form, editing (item 271b): replaces a workflow file with new text, only while the file is still the text
/// whose SHA-256 is `was` (workflows.rs `replace`), and answers its path, or a short code (`name`, `too_big`, `link`, `missing`,
/// `changed`, `unwritable`). The new text is not allowed to run: the person allows it again on its card.
#[tauri::command]
async fn workflows_replace(name: String, text: String, was: String) -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::replace(&home, &name, &text, &was).map(|p| p.to_string_lossy().into_owned()).map_err(str::to_string))
        .await
        .map_err(|e| e.to_string())?
}

/// Settings › Workflows' Delete (item 271c): removes a workflow file only while it is still the text whose SHA-256 is `was`
/// (workflows.rs `remove`), with its allowance. A short code on a refusal (`name`, `link`, `missing`, `changed`, `unwritable`).
#[tauri::command]
async fn workflows_remove(name: String, was: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::remove(&home, &name, &was).map_err(str::to_string)).await.map_err(|e| e.to_string())?
}

/// Settings › Workflows' Rename (item 271c): moves a workflow file to a new name, only while it is still the text whose SHA-256
/// is `was`, and never onto a name that is taken (workflows.rs `rename`). Answers the new path, or a short code (`name`,
/// `exists`, `link`, `missing`, `changed`, `unwritable`). The new name is not allowed to run: the person allows it again.
#[tauri::command]
async fn workflows_rename(from: String, to: String, was: String) -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::rename(&home, &from, &to, &was).map(|p| p.to_string_lossy().into_owned()).map_err(str::to_string))
        .await
        .map_err(|e| e.to_string())?
}

/// Settings › Workflows (item 91): whether a workflow's project is a folder a run may start in (workflows.rs `project`): its real
/// path, or a short code (`missing`, `link`, `too_broad`, `app_folder`, `not_repo`, `no_git`). Asked when the person allows a
/// workflow and again before every run. Only reads, and asks git nothing but where its top folder is.
#[tauri::command]
async fn workflows_project(project: String) -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::project(&home, &project).map_err(str::to_string)).await.map_err(|e| e.to_string())?
}

/// Settings › Workflows (item 235): what the person allowed, as the shell keeps it in its own file (workflows.rs `allowances`),
/// by file name. Refuses `allow_store` when the record cannot be read, which allows nothing.
#[tauri::command]
async fn workflows_allowed() -> Result<std::collections::BTreeMap<String, workflows::Allowance>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::allowances(&home).map_err(str::to_string)).await.map_err(|e| e.to_string())?
}

/// "Allow this workflow to run" (item 235): the shell reads `file` again and keeps its allowance only while its exact text has the
/// digest `digest` the card drew, and only for the real path of `project` that its own check finds (workflows.rs `allow`).
/// Refuses `changed`, a project's own code, or `allow_store`. The page never writes an allowance itself.
#[tauri::command]
async fn workflows_allow(file: String, digest: String, project: String) -> Result<workflows::Allowance, String> {
    let home = user_home()?;
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || workflows::allow(&home, &file, &digest, &project, at).map_err(str::to_string)).await.map_err(|e| e.to_string())?
}

/// "Stop allowing" (item 235): `file`'s allowance goes from the shell's record (workflows.rs `disallow`).
#[tauri::command]
async fn workflows_disallow(file: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || workflows::disallow(&home, &file).map_err(str::to_string)).await.map_err(|e| e.to_string())?
}

/// Settings › Worktrees: the folder the person chose for lanes' folders, checked and made (lane.rs `check_lanes_root`): its real
/// path, or a short code (`bad_root`, `root_too_broad`, `root_in_checkout`, `root_unwritable`).
#[tauri::command]
async fn lane_root_check(root: String) -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane::check_lanes_root(&home, &root).map(|p| p.to_string_lossy().into_owned())).await.map_err(|e| e.to_string())?
}

/// A clean-up removes a lane's folder (a deleted chat's) only when nothing in it is changed or new, git is not partway through
/// something there and every commit on its branch is on a remote (lane.rs `release`); the branch stays.
#[tauri::command]
async fn lane_release(worktree: String) -> Result<lane::Released, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane::release(&home, &worktree, true)).await.map_err(|e| e.to_string())?
}

/// A clean-up of the lanes whose pull request merged, for the repository `cwd` is in (lane_clean.rs): reads pull requests
/// through the person's own `gh` or `glab`, and removes only folders with nothing of their own in them. `held`: the folders a
/// session still works in, which are left alone.
#[tauri::command]
async fn lane_clean_merged(tasks: State<'_, Arc<tasks::Tasks>>, cwd: String, held: Vec<String>) -> Result<lane_clean::Cleaned, String> {
    let home = user_home()?;
    let tasks = tasks.inner().clone();
    tauri::async_runtime::spawn_blocking(move || lane_clean::merged(&home, std::path::Path::new(&cwd), &held, &tasks)).await.map_err(|e| e.to_string())?
}

/// Settings › Source control › Automatically pull (item 75): bring the default branch checked out in the project folder `cwd`
/// up to date with its remote, only when nothing in it is changed, new, unpushed or in progress and only by a fast-forward
/// (git_pull.rs). Never a lane's folder. The answer says what happened or why nothing was done.
#[tauri::command]
async fn source_pull(cwd: String) -> Result<git_pull::Pulled, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || git_pull::pull(&home, std::path::Path::new(&cwd))).await.map_err(|e| e.to_string())
}

/// One short run of the person's own coding agent that writes a chat's title or a pull request's words (title_run.rs, item 96):
/// no tools, no project, the person's own settings only, bounded (one at a time, a time limit, a count a minute). The page asks
/// only when the person turned it on. Returns the cleaned words; nothing is written, committed or opened.
#[tauri::command]
async fn title_run(request: title_run::Request) -> Result<title_run::Written, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home()?;
        let account_env = accounts::session_env_for(&home, &request.agent, None);
        accounts::prepare(&home, &request.agent, &account_env);
        title_run::run(&home, &account_env, &request)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stops the title run made for `key` (a chat's id), when it is the one running.
#[tauri::command]
fn title_cancel(key: String) {
    title_run::shared().cancel(&key);
}

/// A lane put up for review (item 75): what it would go up with, its branch, base and commits' subjects (review.rs `draft`).
/// Only reads.
#[tauri::command]
async fn review_draft(asks: State<'_, Arc<review::Ledger>>, worktree: String) -> Result<review::Draft, String> {
    let home = user_home()?;
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.draft(&home, &worktree)).await.map_err(|e| e.to_string())?
}

/// The ask to push the lane at `worktree` and open its pull request with `title` and `body` (review.rs `ask_open`): the exact
/// repository, branch, base, title and body, or why it cannot go up. Writes nothing.
#[tauri::command]
async fn review_ask_open(asks: State<'_, Arc<review::Ledger>>, worktree: String, title: String, body: String) -> Result<review::Ask, String> {
    let home = user_home()?;
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.ask_open(&home, &worktree, &title, &body)).await.map_err(|e| e.to_string())?
}

/// The ask to merge pull request `number`, made from the lane at `worktree`, with `method` (`merge`, `squash` or `rebase`;
/// review.rs `ask_merge_with`): asked only when it can merge now, naming the method and exactly the message that will be sent, with
/// the recognised agent credit lines taken out when `credits` (Settings › Source control). `mark` is the owner's view's (item
/// 251h): the head commit it judged ready and, when it judged on an empty list of checks, the request's update time, kept with the
/// ask so the shell applies the owner's rule at the ask and again at the Yes. Without it the ask is read as before. Writes nothing.
#[tauri::command]
async fn review_ask_merge(asks: State<'_, Arc<review::Ledger>>, worktree: String, number: u64, method: String, credits: Option<bool>, mark: Option<review::Mark>) -> Result<review::Ask, String> {
    let home = user_home()?;
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.ask_merge_with(&home, &worktree, number, &method, credits.unwrap_or(false), mark.as_ref())).await.map_err(|e| e.to_string())?
}

/// The ask to merge request `number` of `repo` from the Pull requests list (item 100; review.rs `ask_merge_pull`): `folder` is
/// the project it was listed for, whose remote must name `repo`. A lane's request is asked as the lane's own Merge; any other the
/// same way, naming its repository and branch. Writes nothing.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn review_ask_merge_pull(asks: State<'_, Arc<review::Ledger>>, folder: String, source: String, repo: String, number: u64, method: String, credits: Option<bool>) -> Result<review::Ask, String> {
    let home = user_home()?;
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.ask_merge_pull(&home, &folder, &source, &repo, number, &method, credits.unwrap_or(false))).await.map_err(|e| e.to_string())?
}

/// A new project (item 100b, new_project.rs): the folder at `path` in the person's home, made when it is not there (refused when it
/// is there with anything in it), with git started in it by the app's own git (no hook, no template). Writes only on this Mac.
#[tauri::command]
async fn project_new(path: String) -> Result<new_project::Made, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || new_project::make(&home, &path)).await.map_err(|e| e.to_string())?
}

/// An existing project opened from GitHub (item 258 & 258b, repo_clone.rs): the repository `url` (a GitHub address or `owner/repo`,
/// read into an owner and a name, never passed on as typed) cloned into the folder at `path` in the person's home, by the app's own
/// git with a fixed argument list and streamed `--progress` percentages. Reads the repository and writes only that folder.
#[tauri::command]
async fn project_clone(url: String, path: String, on_progress: Channel<repo_clone::CloneProgress>) -> Result<new_project::Made, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        repo_clone::clone_with_progress(&home, &url, &path, move |progress| {
            let _ = on_progress.send(progress);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lists the signed-in person's GitHub repositories through read-only `gh repo list` (item 258b, repo_clone.rs): returns
/// `not_installed` or `not_signed_in` cleanly when `gh` is unavailable or signed out, and never logs or returns tokens.
#[tauri::command]
async fn project_github_repos() -> Result<repo_clone::GithubRepoList, String> {
    tauri::async_runtime::spawn_blocking(repo_clone::list_repos).await.map_err(|e| e.to_string())
}

/// The ask to make the GitHub repository `name` from the new project at `folder`, private unless `public` (review.rs `ask_repo`):
/// the exact `gh repo create` line, or why it cannot be made. Writes nothing; pushes nothing, ever.
#[tauri::command]
async fn review_ask_repo(asks: State<'_, Arc<review::Ledger>>, folder: String, name: String, public: bool) -> Result<review::Ask, String> {
    let home = user_home()?;
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.ask_repo(&home, &folder, &name, public)).await.map_err(|e| e.to_string())?
}

/// The person's answer to ask `id`, once approval-core settled it on the page (review.rs `settle`): a No runs nothing, a Yes runs
/// what the ask named, once. Only the id and the answer cross; never an argv, a branch or a text.
#[tauri::command]
async fn review_settle(asks: State<'_, Arc<review::Ledger>>, id: String, yes: bool) -> Result<review::Done, String> {
    let l = Arc::clone(&asks);
    tauri::async_runtime::spawn_blocking(move || l.settle(&id, yes)).await.map_err(|e| e.to_string())?
}

/// Takes a waiting ask back, so a later answer to it runs nothing (review.rs `withdraw`).
#[tauri::command]
async fn review_withdraw(asks: State<'_, Arc<review::Ledger>>, id: String) -> Result<(), String> {
    asks.withdraw(&id);
    Ok(())
}

/// The lanes' working folders the app made for the repository `cwd` is in, with what is in each (lane.rs). Only reads.
#[tauri::command]
async fn lane_list(cwd: String) -> Result<Vec<lane::Kept>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane::list(&home, std::path::Path::new(&cwd))).await.map_err(|e| e.to_string())?
}

/// What is in one lane's folder, read by itself: the list reads only the newest 20 of a repository, and the page asks for the
/// rest one at a time (item 256, lane.rs `status`). Only reads.
#[tauri::command]
async fn lane_status(worktree: String) -> Result<lane::Kept, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane::status(&home, &worktree)).await.map_err(|e| e.to_string())?
}

/// The developer's folders the app's lanes were made from (lane.rs), so the Code page lists a project whose last session closed
/// while its lane's folder was kept. Only reads.
#[tauri::command]
async fn lane_projects() -> Result<Vec<String>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane::projects(&home)).await.map_err(|e| e.to_string())
}

/// A known project's cross-machine identity. It only reads local git, through the app's guarded runner.
#[tauri::command]
async fn machine_project(cwd: String) -> Result<Option<machine_project::Identity>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || machine_project::read(&home, std::path::Path::new(&cwd))).await.map_err(|_| "unread".to_string())
}

/// Moving a project to another machine (item 108i, move_project.rs). Each reads or writes only what that module's rules allow: the
/// source is only read, the target's folder must not exist yet, and the one thing removed is the move's own staging folder.
/// What would go from the project at `cwd`, for the branches picked.
#[tauri::command]
async fn move_scan(cwd: String, picked: Vec<String>) -> Result<move_project::Scan, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::scan(&home, std::path::Path::new(&cwd), &picked)).await.map_err(|e| e.to_string())?
}

/// Reads the project again and makes the bundle and the patch in a staging folder of the app's own; `limit` is the most bytes the bundle may be.
#[tauri::command]
async fn move_pack(cwd: String, picked: Vec<String>, limit: u64) -> Result<move_project::Packed, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::pack(&home, std::path::Path::new(&cwd), &picked, limit)).await.map_err(|e| e.to_string())?
}

/// One chunk (base64url) of a part of a packed move, named by the plan's own part and index.
#[tauri::command]
async fn move_read(staging: String, part: String, index: usize, offset: u64) -> Result<move_project::Chunk, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::read(&home, &staging, &part, index, offset)).await.map_err(|e| e.to_string())?
}

/// Whether a folder may be the new project's: it must not exist, and lies one level below a folder in the person's home.
#[tauri::command]
async fn move_folder(folder: String) -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::check_folder(&home, &folder).map(|p| p.to_string_lossy().into_owned())).await.map_err(|e| e.to_string())?
}

/// A staging folder for the move this machine is about to receive.
#[tauri::command]
async fn move_begin() -> Result<String, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::begin(&home)).await.map_err(|e| e.to_string())?
}

/// Keeps the plan the person's passkeys were bound to, with the bundle's size and hash, or refuses it whole.
#[tauri::command]
async fn move_plan(staging: String, plan: move_project::Plan, bundle: move_project::BundleInfo) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::plan(&home, &staging, &plan, &bundle)).await.map_err(|e| e.to_string())?
}

/// Appends one chunk (base64url) to a part of the move being received.
#[tauri::command]
async fn move_write(staging: String, part: String, index: usize, offset: u64, data: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::write(&home, &staging, &part, index, offset, &data)).await.map_err(|e| e.to_string())?
}

/// Builds the project from what arrived and puts it in the new folder, or builds nothing.
#[tauri::command]
async fn move_finish(staging: String, folder: String) -> Result<move_project::Moved, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::finish(&home, &staging, &folder)).await.map_err(|e| e.to_string())?
}

/// Takes away one staging folder of the move's own, and nothing else.
#[tauri::command]
async fn move_forget(staging: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || move_project::forget(&home, &staging)).await.map_err(|e| e.to_string())?
}

/// Removes a lane's working folder the app made, and its branch when asked, once what is there is what the person saw
/// (`ask`: the changed files and the commits they said may go; lane.rs). Refuses anything the app did not make.
#[tauri::command]
async fn lane_remove(worktree: String, ask: lane::RemoveAsk) -> Result<lane::Removed, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane::remove(&home, &worktree, &ask)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn lane_scripts_read(worktree: String) -> Result<lane_scripts::View, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_scripts::read(&home, &worktree)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn lane_scripts_allow(worktree: String, kind: String, hash: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_scripts::allow(&home, &worktree, &kind, &hash)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn lane_scripts_skip(worktree: String, hash: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_scripts::skip(&home, &worktree, &hash)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn lane_scripts_execute(shell: State<'_, Shell>, worktree: String, kind: String, hash: String, env: Option<Vec<String>>, on_event: Channel<String>) -> Result<lane_scripts::ResultOf, String> {
    let home = user_home()?;
    let sessions = shell.sessions.clone();
    let names = env.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        // Pass the project's kept secrets from the keychain to allowed non-preview lane scripts via `preview_secrets`
        // (item 293c). `lane_scripts` refuses AI agents and masks script output before returning to the page.
        let secrets = preview_secrets::for_command(&home, std::path::Path::new(&worktree), &names);
        lane_scripts::execute_with_secrets(&home, &worktree, &kind, &hash, &secrets, sessions, move |text| {
            let _ = on_event.send(text);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn lane_scripts_preview_start(
    shell: State<'_, Shell>,
    cwd: String,
    hash: String,
    env: Vec<(String, String)>,
    session_key: Option<String>,
    on_event: Channel<serde_json::Value>,
) -> Result<u32, String> {
    let home = user_home()?;
    let previews = shell.previews.clone();
    // The page generation is captured here, at dispatch (as `preview_adopt` does), so a start queued by a page that reloads
    // is refused instead of holding the outgoing page's sink (preview.rs `start_command`).
    let expected_gen = previews.page_gen();
    // As `preview_start`: the project's kept secrets go over their samples in the shell (item 293).
    tauri::async_runtime::spawn_blocking(move || {
        previews.start_scripts_for(
            &home,
            std::path::Path::new(&cwd),
            &hash,
            &preview_secrets::for_start(&home, std::path::Path::new(&cwd), &env),
            session_key.as_deref(),
            Some(expected_gen),
            move |out| {
                let _ = on_event.send(match out {
                    preview::PreviewOut::Lines(lines) => serde_json::json!({"event": "lines", "lines": lines}),
                    preview::PreviewOut::Exit { code, stopped } => serde_json::json!({"event": "exit", "code": code, "stopped": stopped}),
                });
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The main branch moving while Kit worked, for the Code page's lane (src/code/moved.ts): the folder's branch, the branch it
/// started from, and the files each side changed since. Runs the person's own `git`, read-only (git_moved.rs); null when
/// there is nothing to say. `show` are the paths whose two diffs are wanted.
#[tauri::command]
async fn session_main_moved(cwd: String, base: Option<String>, branch: Option<String>, show: Option<Vec<String>>) -> Result<Option<git_moved::MainMoved>, String> {
    tauri::async_runtime::spawn_blocking(move || git_moved::main_moved_for(std::path::Path::new(&cwd), base.as_deref(), branch.as_deref(), &show.unwrap_or_default()))
        .await
        .map_err(|e| e.to_string())?
}

/// What really changed in the lane's own folder since it started, from git, for the Diff beside the lane (lane_diff.rs). Only a
/// folder the app made is read; the answer is a short code otherwise.
#[tauri::command]
async fn lane_diff(worktree: String, history: Option<bool>) -> Result<lane_diff::LaneDiff, String> {
    let home = user_home()?;
    // a push about to go asks for the commits it would send too (item 120)
    let with_history = history.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || lane_diff::read_with(&home, &worktree, with_history)).await.map_err(|e| e.to_string())?
}

/// The same folder as sections for the pane's review (item 146): the work not committed yet and each of the lane's own commits,
/// newest first, each with its files (lane_diff.rs `review`). Only reads; the same folder checks and caps as `lane_diff`.
#[tauri::command]
async fn lane_review(worktree: String) -> Result<lane_diff::LaneReview, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_diff::review(&home, &worktree)).await.map_err(|e| e.to_string())?
}

/// What changed in the developer's own folder since a session that works there began (item 249): the same read as `lane_diff`,
/// for a session that has no lane. `since` is when the session began, in seconds since 1970. Only reads. Null when there is
/// nothing to read (no repository, no git, no commit yet): the page then shows what the chat's events say. A lane's own folder
/// is refused (`a_lane`): `lane_diff` reads those, from the lane's record.
#[tauri::command]
async fn folder_diff(dir: String, since: u64) -> Result<Option<lane_diff::LaneDiff>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_diff::read_own(&home, &dir, since)).await.map_err(|e| e.to_string())?
}

/// The same folder as sections for the pane's review: the work not committed yet and each commit made since the session began
/// (lane_diff.rs `review_own`). Only reads; the same checks and caps as `folder_diff`.
#[tauri::command]
async fn folder_review(dir: String, since: u64) -> Result<Option<lane_diff::LaneReview>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_diff::review_own(&home, &dir, since)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn lane_files(worktree: String) -> Result<lane_files::Files, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::list(&home, &worktree)).await.map_err(|_| "unread")?
}

#[tauri::command]
async fn lane_file(worktree: String, path: String) -> Result<lane_files::FileView, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::read(&home, &worktree, &path)).await.map_err(|_| "unread")?
}

#[tauri::command]
async fn lane_file_save(worktree: String, path: String, content: String, hash: String) -> Result<lane_files::write::Saved, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::write::save(&home, &worktree, &path, &content, &hash)).await.map_err(|_| "unwritten")?
}

#[tauri::command]
async fn lane_file_create(worktree: String, path: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::write::create(&home, &worktree, &path)).await.map_err(|_| "unwritten")?
}

#[tauri::command]
async fn lane_file_rename(worktree: String, path: String, to: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::write::rename(&home, &worktree, &path, &to)).await.map_err(|_| "unwritten")?
}

#[tauri::command]
async fn lane_file_remove(worktree: String, path: String, untracked: bool) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::write::remove(&home, &worktree, &path, untracked)).await.map_err(|_| "unwritten")?
}

#[tauri::command]
async fn lane_find_files(worktree: String, query: String) -> Result<lane_files::Search, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::search(&home, &worktree, &query)).await.map_err(|_| "unread")?
}

#[tauri::command]
async fn lane_file_editor(worktree: String, path: String, editor: String, row: Option<u32>) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_files::open_editor(&home, &worktree, &path, &editor, row)).await.map_err(|_| "unread")?
}

/// How many commits the lane's branch is ahead of and behind its remote, for the line on its row (lane_remote.rs, item 146). Only
/// reads what git holds, fetches nothing, and answers a short code for a folder the app did not make.
#[tauri::command]
async fn lane_remote(worktree: String) -> Result<lane_remote::Remote, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || lane_remote::read(&home, &worktree)).await.map_err(|e| e.to_string())?
}

/// Remove session `session`'s saved files (it was closed).
#[tauri::command]
async fn session_files_remove(session: String) -> Result<(), String> {
    session_files::remove(&user_home()?, &session)
}

/// Remove the saved files of every session not in `keep` (manut started; the others are gone).
#[tauri::command]
async fn session_files_prune(keep: Vec<String>) -> Result<(), String> {
    session_files::prune(&user_home()?, &keep)
}

/// Keep what terminal `key` (a SESSIONS id or `panel-<n>`) shows, for after a restart:
/// `~/.manut/term-history/<key>.txt`, owner-only, its newest 2000 lines / 1 MB (`term_history`). `since`: when history
/// was last turned on in the page (ms); a write from before the last clear is refused.
#[tauri::command]
async fn term_history_save(key: String, text: String, since: f64) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || term_history::save(&home, &key, &text, since)).await.map_err(|e| e.to_string())?
}

/// What terminal `key` showed before manut restarted, and when it was kept (seconds); null when nothing was.
#[tauri::command]
async fn term_history_read(key: String) -> Result<Option<(String, f64)>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || term_history::read(&home, &key)).await.map_err(|e| e.to_string())?
}

/// Remove terminal `key`'s kept text (it was closed).
#[tauri::command]
async fn term_history_remove(key: String) -> Result<(), String> {
    term_history::remove(&user_home()?, &key)
}

/// Remove the kept text of every terminal not in `keep` (manut started; the others are gone).
#[tauri::command]
async fn term_history_prune(keep: Vec<String>) -> Result<(), String> {
    term_history::prune(&user_home()?, &keep)
}

/// Remove every terminal's kept text (Settings › Terminal turned history off).
#[tauri::command]
async fn term_history_clear() -> Result<(), String> {
    term_history::clear(&user_home()?)
}

/// Settings › Terminal › Import from… (macOS): which of iTerm2 / Apple Terminal have a prefs file to read.
#[tauri::command]
async fn term_import_list() -> Result<Vec<&'static str>, String> {
    Ok(term_import::list(&user_home()?))
}

/// The profiles (names, colours, font) of `app` (`iterm2` | `terminal`), read once from its fixed prefs file.
#[tauri::command]
async fn term_import_read(app: String) -> Result<Vec<term_import::Profile>, String> {
    let app = term_import::App::parse(&app).ok_or("unknown app")?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || term_import::read(&home, app)).await.map_err(|e| e.to_string())?
}

/// A TERMINALS session's status file for bots holding its link (`~/.manut/terminals/<link>.json`, owner-only) and its
/// inbox folder (`term_share`). `status`: what the page shows of it (title, CLI, folder, state, last line).
#[tauri::command]
async fn term_share_write(link: String, status: term_share::Status) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || term_share::write(&home, &link, &status)).await.map_err(|e| e.to_string())?
}

/// Remove session `link`'s status file and inbox (it was closed).
#[tauri::command]
async fn term_share_remove(link: String) -> Result<(), String> {
    term_share::remove(&user_home()?, &link)
}

/// Remove the status files of every session not in `keep` (manut started; the others are gone).
#[tauri::command]
async fn term_share_prune(keep: Vec<String>) -> Result<(), String> {
    term_share::prune(&user_home()?, &keep)
}

/// Bots' requests to type into sessions `links`, each inbox file taken once (removed); refused files are removed
/// unread. The page shows each as a card: nothing is typed here.
#[tauri::command]
async fn term_share_take(links: Vec<String>) -> Result<Vec<term_share::Request>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || term_share::take(&home, &links).0).await.map_err(|e| e.to_string())
}

/// A lane's preview (preview.rs; the page's src/code/previewStore.ts): what the lane's own folder `cwd` holds for the page to
/// choose the start command from, its `package.json`, the names at its root and its `.env.example`. Only reads, and only in a
/// lane's own folder (`not_a_lane` for any other, the developer's own folder among them).
#[tauri::command]
async fn preview_read(cwd: String) -> Result<preview::Project, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || preview::read(&home, std::path::Path::new(&cwd))).await.map_err(|e| e.to_string())?
}

/// Start a lane's preview in its own folder `cwd`: `argv` is the command the page chose (`pnpm run dev`, one of the sixteen
/// preview.rs runs), `package` the `package.json` text it chose from (`changed` when the folder's is not that any more), and
/// `env` the secrets it runs with, each a sample unless the owner added it (`previewEnv`), over an environment that starts
/// empty. Its lines, and once its end, go to `on_event` (`{event:"lines", lines}`, `{event:"exit", code, stopped}`). The id it
/// answers names it to `preview_stop`. Refusals: `not_a_lane`, `bad_command`, `bad_env`, `changed`, `running`,
/// `missing:<manager>`, `unsupported`, or why the system would not start it.
#[tauri::command]
async fn preview_start(
    shell: State<'_, Shell>,
    cwd: String,
    argv: Vec<String>,
    package: String,
    env: Vec<(String, String)>,
    session_key: Option<String>,
    on_event: Channel<serde_json::Value>,
) -> Result<u32, String> {
    let home = user_home()?;
    let previews = shell.previews.clone();
    // Captured at dispatch, as `lane_scripts_preview_start` does.
    let expected_gen = previews.page_gen();
    tauri::async_runtime::spawn_blocking(move || {
        // The project's secrets kept in the keychain go over their samples here, in the shell, so the page never holds one
        // (item 293, preview_secrets.rs).
        let env = preview_secrets::for_start(&home, std::path::Path::new(&cwd), &env);
        previews.start_for(&home, std::path::Path::new(&cwd), &argv, &package, &env, session_key.as_deref(), Some(expected_gen), move |out| {
            let _ = on_event.send(match out {
                preview::PreviewOut::Lines(lines) => serde_json::json!({"event": "lines", "lines": lines}),
                preview::PreviewOut::Exit { code, stopped } => serde_json::json!({"event": "exit", "code": code, "stopped": stopped}),
            });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lists detached previews kept by the shell across a webview reload whose lane folders still exist (item 269b).
/// Accepts optional caller lane folder spellings so symlinked paths match canonicalized shell paths identically to
/// `preview_close_all`. Returns metadata only, never environment variables or secrets.
#[tauri::command]
async fn preview_list(shell: State<'_, Shell>, folders: Option<Vec<String>>) -> Result<Vec<preview::ListedPreview>, String> {
    let home = user_home()?;
    let previews = shell.previews.clone();
    let dirs: Vec<std::path::PathBuf> = folders.unwrap_or_default().into_iter().map(std::path::PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || previews.list_detached_for(&home, &dirs)).await.map_err(|e| e.to_string())
}

/// Reattaches a reloaded page's channel to detached preview `id`, returning its buffered URL marker, masked recent
/// output tail, and exit status if it ended while detached (item 269b). Captures `page_gen` synchronously before
/// dispatching blocking work so an outgoing page's queued adoption cannot attach across a newer reload.
#[tauri::command]
async fn preview_adopt(
    shell: State<'_, Shell>,
    id: u32,
    on_event: Channel<serde_json::Value>,
) -> Result<preview::AdoptedPreview, String> {
    let home = user_home()?;
    let expected_gen = shell.previews.page_gen();
    let previews = shell.previews.clone();
    tauri::async_runtime::spawn_blocking(move || {
        previews.adopt_for_page(&home, id, expected_gen, move |out| {
            let _ = on_event.send(match out {
                preview::PreviewOut::Lines(lines) => serde_json::json!({"event": "lines", "lines": lines}),
                preview::PreviewOut::Exit { code, stopped } => serde_json::json!({"event": "exit", "code": code, "stopped": stopped}),
            });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Keep `value` in the macOS keychain as secret `name` of the project at `root`, for its lanes' previews (item 293,
/// preview_secrets.rs). The value is never handed back to the page. Refusals: `bad_name`, `bad_value`, `bad_project`,
/// `keychain`, `unavailable`.
#[tauri::command]
async fn preview_secret_save(root: String, name: String, value: String) -> Result<(), String> {
    let value = zeroize::Zeroizing::new(value);
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || preview_secrets::exclusive(|| preview_secrets::save(&home, &root, &name, &value))).await.map_err(|e| e.to_string())?
}

/// Remove secret `name` of the project at `root` (or the project a lane's folder was made from) from the keychain: its previews
/// run on the sample again.
#[tauri::command]
async fn preview_secret_remove(root: String, name: String) -> Result<(), String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || preview_secrets::exclusive(|| preview_secrets::remove(&home, &root, &name))).await.map_err(|e| e.to_string())?
}

/// Which of `names` the project at `root` (or the project a lane's folder was made from) keeps in the keychain, without reading
/// a value.
#[tauri::command]
async fn preview_secrets_kept(root: String, names: Vec<String>) -> Result<Vec<String>, String> {
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || preview_secrets::kept(&home, &root, &names)).await.map_err(|e| e.to_string())?
}

/// Move it out (items 293b and 293c, secret_move.rs): the ask to move all movable keys in `file` of the lane's folder
/// `root` into this Mac's keychain as `name` / `names` (or the names the code suggests). Writes nothing and hands back
/// no key, only masks. Refusals: `bad_root`, `bad_file`, `too_large`, `unsupported`, `no_key`, `not_quoted`, `bad_name`,
/// `already_kept`.
#[tauri::command]
async fn secret_move_ask(moves: State<'_, Arc<secret_move::Moves>>, root: String, file: String, name: Option<String>, names: Option<Vec<String>>) -> Result<secret_move::MoveAsk, String> {
    let home = user_home()?;
    let m = Arc::clone(&moves);
    // The folder is held from the lane's own record when one names it, not from the page's string.
    tauri::async_runtime::spawn_blocking(move || {
        // The file is read from the folder the page named (a lane in `apps/web` stays there); only the keychain's entry is kept
        // under the project the lane was made from.
        let project = secret_move::folder_of(&home, &root);
        let requested = names.or_else(|| name.map(|n| vec![n]));
        let ask = m.ask_in_many(&root, &project, &file, requested.as_deref())?;
        let ask_names: Vec<String> = ask.items.iter().map(|i| i.name.clone()).collect();
        // Any name the project already keeps is refused before the person is asked: a Yes would replace that value unseen.
        match preview_secrets::kept(&home, &project, &ask_names) {
            Ok(k) if k.is_empty() => Ok(ask),
            Ok(_) => {
                m.withdraw(&ask.id);
                Err("already_kept".to_string())
            }
            Err(e) => {
                m.withdraw(&ask.id);
                Err(e)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The person's answer to move ask `id`: approval-core's rules in the shell decide its request first (the page's card settled
/// its own copy before this), and only a decision that settled it moves anything. A No moves nothing; a Yes keeps the value in
/// the keychain for the lane's project, then writes the file with the key replaced, once. Only the id and the answer cross.
#[tauri::command]
async fn secret_move_settle(moves: State<'_, Arc<secret_move::Moves>>, id: String, yes: bool) -> Result<Option<secret_move::MoveDone>, String> {
    let home = user_home()?;
    let m = Arc::clone(&moves);
    // Held across the keep, the write and any take-back, so a plain save of the same name cannot land between them and then be
    // deleted by the take-back (the commands above take the same lock).
    tauri::async_runtime::spawn_blocking(move || preview_secrets::exclusive(|| {
        m.settle(&id, yes, |root, name, value| {
            // read again at the moment of the write: a value kept since the ask is never replaced without the person seeing it
            if preview_secrets::kept(&home, root, &[name.to_string()])?.iter().any(|k| k == name) {
                return Err("already_kept".to_string());
            }
            preview_secrets::save(&home, root, name, value)
        }, |root, name| {
            // the file was not written, so the value this move just kept is taken back
            let _ = preview_secrets::remove(&home, root, name);
        })
    }))
    .await
    .map_err(|e| e.to_string())?
}

/// Takes a waiting move back, so a later answer to it moves nothing.
#[tauri::command]
async fn secret_move_withdraw(moves: State<'_, Arc<secret_move::Moves>>, id: String) -> Result<(), String> {
    moves.withdraw(&id);
    Ok(())
}

/// Stop preview `id` and everything it started (its process group, as a chat's close stops a chat): `stopping`, or `gone`
/// when it had ended already.
#[tauri::command]
async fn preview_stop(shell: State<'_, Shell>, id: u32) -> Result<&'static str, String> {
    let previews = shell.previews.clone();
    tauri::async_runtime::spawn_blocking(move || previews.stop(id)).await.map_err(|e| e.to_string())
}

/// Stop every preview except those whose lane folder is named in `keep` and still valid on disk (item 269b).
/// Calling with no `keep` list (or an empty one) stops every preview, matching the pre-269b fail-closed rule.
#[tauri::command]
async fn preview_close_all(shell: State<'_, Shell>, keep: Option<Vec<String>>) -> Result<(), String> {
    let previews = shell.previews.clone();
    let keep = keep.unwrap_or_default();
    // Take both the reset ticket and page generation before hopping onto the blocking pool, so a cleanup dispatched
    // before a main reload cannot later stop previews that the reload detached for the replacement page to adopt.
    let page_gen = previews.page_gen();
    let ticket = previews.reserve_reset();
    if keep.is_empty() {
        return tauri::async_runtime::spawn_blocking(move || previews.close_all_at_for_page(ticket, Some(page_gen)))
            .await
            .map_err(|e| e.to_string());
    }
    let home = user_home()?;
    let paths: Vec<std::path::PathBuf> = keep.into_iter().map(std::path::PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || previews.close_except_at(&home, &paths, ticket))
        .await
        .map_err(|e| e.to_string())
}

/// A preview's Open: its address in the person's browser, through the system opener. Only an address of this computer, as
/// a dev server prints it (`http://localhost:5173/`), is sent; any other is refused (preview.rs `loopback_url`).
#[tauri::command]
async fn preview_open(url: String) -> Result<(), String> {
    if !preview::loopback_url(&url) {
        return Err("not an address of this computer".into());
    }
    system_open_url(&url)
}

/// Stop the chat's program and forget the session.
#[tauri::command]
async fn chat_close(shell: State<'_, Shell>, id: u32) -> Result<(), String> {
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || chats.close_checked(id)).await.map_err(|e| e.to_string())?
}

/// Start Buddy's chat through `agent` (only Claude Code answers as Buddy, buddy_chat.rs) with Buddy's instructions
/// `prompt`, which the shell writes to a file of Buddy's own and passes by its path. Events come on `on_event` as for
/// `chat_start`, and once `{event:"exit", code, error}`. The chat runs as the account picked for new sessions of that
/// agent, else the CLI's own, in `~/.manut/buddy/chat`. `mode`: none or `default` starts in Ask; `bypassPermissions` starts
/// in Bypass (item 356), only when the call came from the main window, checked here in the handler
/// (`buddy_chat::bypass_at_start`); a second window, the outpost or any other webview is refused with the reason.
#[tauri::command]
async fn buddy_start(
    webview: tauri::Webview,
    shell: State<'_, Shell>,
    agent: String,
    prompt: String,
    mode: Option<String>,
    disallowed_mcp: Option<Vec<String>>,
    on_event: Channel<serde_json::Value>,
) -> Result<u32, String> {
    let bypass = buddy_bypass_from(webview.label(), mode.as_deref())?;
    let buddy = shell.buddy.clone();
    let denied = disallowed_mcp.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home()?;
        let account_env = accounts::session_env_for(&home, &agent, None);
        accounts::prepare(&home, &agent, &account_env);
        buddy_chat::start_with_denied(&buddy, &home, &agent, &prompt, &account_env, bypass, &denied, move |out| {
            let _ = on_event.send(match out {
                ChatOut::Event(e) => e,
                ChatOut::Exit(code, error) => serde_json::json!({"event": "exit", "code": code, "error": error}),
            });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What the person did in Buddy's chat `id`: a message (text only), Stop, the answer to an ask or a question, or one of
/// the chat box's choices, each checked against its fixed list (`buddy_chat::check`: an approval level of
/// `BUDDY_MODES`, Claude Code's own effort levels, a model this chat's Claude Code itself listed). Anything else is
/// refused.
#[tauri::command]
async fn buddy_input(shell: State<'_, Shell>, id: u32, input: agent_chat::Input) -> Result<(), String> {
    let buddy = shell.buddy.clone();
    tauri::async_runtime::spawn_blocking(move || {
        buddy_chat::check(&input, &buddy.models(id))?;
        buddy.input(id, input)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Save one file the person attached in Buddy's chat as `~/.manut/buddy/files/<n>-<name>` and return that path, which the
/// page names in the message (`buddy_chat::save_file`). The body is the file's bytes; the name comes percent-encoded in
/// `x-name`. Nothing else is written, and the agent asks before it reads the copy.
#[tauri::command]
async fn buddy_file_save(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).map(session_files::percent_decode).unwrap_or_default();
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("expected the file's bytes".into()) };
    let data = data.clone();
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || buddy_chat::save_file(&home, &name, &data).map(|p| p.to_string_lossy().into_owned()))
        .await
        .map_err(|e| e.to_string())?
}

/// Stop Buddy's chat `id`.
#[tauri::command]
async fn buddy_close(shell: State<'_, Shell>, id: u32) -> Result<(), String> {
    shell.buddy.close(id);
    Ok(())
}

/// Whether a key is kept for each catalogue provider Buddy can answer through (`own_key`): `{<provider>: bool}`.
/// Upgrades legacy keychain items into `~/.manut/ai-connections.json` on first call without decrypting keys.
/// The keys never come back to the page.
#[tauri::command]
async fn own_key_status(webview: tauri::Webview) -> Result<serde_json::Value, String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || own_key::status(&home)).await.map_err(|e| e.to_string())?
}

/// Lists saved connection records (`~/.manut/ai-connections.json`) alongside keychain presence (`kept`), never keys.
#[tauri::command]
async fn own_key_connections(webview: tauri::Webview) -> Result<Vec<own_key::store::ConnectionView>, String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || own_key::connections(&home)).await.map_err(|e| e.to_string())?
}

/// Lists saved per-company data-handling consents (S9, item 396). Never contains keys.
#[tauri::command]
async fn own_key_consents(webview: tauri::Webview) -> Result<Vec<own_key::store::CompanyConsent>, String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || own_key::consents(&home)).await.map_err(|e| e.to_string())?
}

/// K4 one-box save-and-test (item 396): verifies format, enforces per-company consent (S9), tests the key against that
/// one provider, keeps it on `ok` or `offline` (marked `untested: true`), and refuses to keep a rejected key.
#[tauri::command]
async fn own_key_save_box(
    webview: tauri::Webview,
    shell: State<'_, Shell>,
    provider: String,
    key: String,
    free_tier: Option<bool>,
    key_tier: Option<own_key::store::KeyTier>,
    consent_words: Option<String>,
) -> Result<own_key::SaveBoxResult, String> {
    // Wrap before any fallible check so even a refused call wipes the key from memory (S3).
    let key = Zeroizing::new(key);
    main_window_only(webview.label())?;
    let home = user_home()?;
    let meter = shell.own_key_meter.clone();
    let tier = key_tier.unwrap_or_else(|| {
        if free_tier.unwrap_or(false) {
            own_key::store::KeyTier::Free
        } else {
            own_key::store::KeyTier::Paid
        }
    });
    tauri::async_runtime::spawn_blocking(move || {
        own_key::save_box(&home, &meter, &provider, &key, tier, consent_words.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Cancels any in-flight `own_key_save_box` test for `provider` (e.g. when closing Settings before the test settles).
#[tauri::command]
async fn own_key_cancel_save(webview: tauri::Webview, provider: String) -> Result<(), String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || own_key::cancel_save_box(&home, &provider))
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Keep the key the person pasted for `provider` in the keychain and record its connection metadata, replacing one
/// kept before. Not a key of that provider's shape: `refused`.
#[tauri::command]
async fn own_key_save(webview: tauri::Webview, shell: State<'_, Shell>, provider: String, key: String) -> Result<(), String> {
    // Wrap before any fallible check so even a refused call wipes the key from memory (S3).
    let key = Zeroizing::new(key);
    main_window_only(webview.label())?;
    let home = user_home()?;
    let meter = shell.own_key_meter.clone();
    tauri::async_runtime::spawn_blocking(move || own_key::save(&home, &meter, &provider, &key)).await.map_err(|e| e.to_string())?
}

/// Remove the key and connection record kept for `provider` (or connection id).
#[tauri::command]
async fn own_key_clear(webview: tauri::Webview, shell: State<'_, Shell>, provider: String) -> Result<(), String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    let meter = shell.own_key_meter.clone();
    tauri::async_runtime::spawn_blocking(move || own_key::clear(&home, &meter, &provider)).await.map_err(|e| e.to_string())?
}

/// Ask `provider` whether the key kept for it is good, with a request that costs nothing: `ok`, `none` or a reason
/// (`bad_key`, `no_credit`, `busy`, `model`, `offline`, `failed`).
#[tauri::command]
async fn own_key_test(webview: tauri::Webview, provider: String) -> Result<String, String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || own_key::test(&home, &provider).map(String::from)).await.map_err(|e| e.to_string())?
}

/// Stream Buddy's answer to `lines` through the key kept for `provider` (or connection id), with Buddy's instructions
/// `system`, behind the per-key usage meter and runaway brake. Events come on `on_event`: `{event:"delta", text}`,
/// optional `{event:"warning", kind:"near_limit"}`, and then one `{event:"done"}` or `{event:"error", kind}`.
#[tauri::command]
async fn own_key_chat(webview: tauri::Webview, shell: State<'_, Shell>, provider: String, system: String, lines: Vec<own_key::Line>, chat_key: Option<String>, on_event: Channel<serde_json::Value>) -> Result<u32, String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    let chats = shell.own_key.clone();
    let meter = shell.own_key_meter.clone();
    let chat_key = chat_key.unwrap_or_else(|| provider.clone());
    tauri::async_runtime::spawn_blocking(move || own_key::chat(&home, &chats, &meter, &provider, &chat_key, &system, &lines, move |out| {
        let _ = on_event.send(out.wire());
    }))
    .await
    .map_err(|e| e.to_string())?
}

/// Stop the answer `id` streaming through a key.
#[tauri::command]
async fn own_key_stop(webview: tauri::Webview, shell: State<'_, Shell>, id: u32) -> Result<(), String> {
    main_window_only(webview.label())?;
    shell.own_key.stop(id);
    Ok(())
}

/// Per-connection own-key usage, caps and provider limit snapshot (item 395). Separate from the API gateway ledger.
#[tauri::command]
async fn own_key_usage(webview: tauri::Webview, shell: State<'_, Shell>, refresh: Option<bool>) -> Result<Vec<own_key::limits::ConnectionUsageView>, String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    let meter = shell.own_key_meter.clone();
    let refresh = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || own_key::usage(&home, &meter, refresh)).await.map_err(|e| e.to_string())?
}

/// Updates a saved connection's spending/message limit configuration without touching its key (item 395).
#[tauri::command]
async fn own_key_set_limit(webview: tauri::Webview, provider: String, limit: own_key::store::LimitConfig) -> Result<(), String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || own_key::set_limit(&home, &provider, limit)).await.map_err(|e| e.to_string())?
}

/// Raises a saved connection's cap for TODAY ONLY (current Bangkok day) without changing tomorrow's limit (item 395).
#[tauri::command]
async fn own_key_bump_today(webview: tauri::Webview, shell: State<'_, Shell>, provider: String, extra_satang: Option<u64>, extra_messages: Option<u32>) -> Result<(), String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    let meter = shell.own_key_meter.clone();
    tauri::async_runtime::spawn_blocking(move || own_key::bump_today(&home, &meter, &provider, extra_satang, extra_messages)).await.map_err(|e| e.to_string())?
}

/// On-demand scan for local model servers (Ollama at 127.0.0.1:11434, LM Studio at 127.0.0.1:1234) and memory-based
/// model recommendations (item 397). Never installs, starts, downloads or deletes models.
#[tauri::command]
async fn own_key_local_scan(webview: tauri::Webview) -> Result<own_key::local::LocalScanResult, String> {
    main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(own_key::local::scan_local_models)
        .await
        .map_err(|e| e.to_string())
}

/// Saves a local model connection (`ollama` or `lmstudio`) without touching the OS keychain (item 397). Enforces
/// Ollama's 0.17.1 minimum version (CVE-2026-7482) and S9 consent for cloud-backed Ollama models.
#[tauri::command]
async fn own_key_local_save(
    webview: tauri::Webview,
    provider: String,
    model: String,
    context_tokens: Option<u64>,
    cloud_backed: Option<bool>,
    consent_words: Option<String>,
) -> Result<(), String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    let cloud_backed = cloud_backed.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        own_key::local::save_local_connection(&home, &provider, &model, context_tokens, cloud_backed, consent_words.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Updates the chosen model tier level (`save_money`, `recommended`, `strongest`) for one saved connection (item 398).
#[tauri::command]
async fn own_key_set_level(
    webview: tauri::Webview,
    provider: String,
    level: own_key::catalog::ModelLevel,
) -> Result<(), String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    tauri::async_runtime::spawn_blocking(move || own_key::set_level(&home, &provider, level))
        .await
        .map_err(|e| e.to_string())?
}

/// Runs the 5-check try-out smoke test through the K3 meter (at most 6,000 output tokens total) and persists its
/// `ready` / `draft_only` / `not_ready` result (item 398).
#[tauri::command]
async fn own_key_tryout(
    webview: tauri::Webview,
    shell: State<'_, Shell>,
    provider: String,
) -> Result<own_key::store::TryoutSummary, String> {
    main_window_only(webview.label())?;
    let home = user_home()?;
    let meter = shell.own_key_meter.clone();
    tauri::async_runtime::spawn_blocking(move || own_key::run_tryout(&home, &meter, &provider))
        .await
        .map_err(|e| e.to_string())?
}

/// Stop every one of Buddy's chats: the page calls it before its first, since a reload keeps the shell and any chat
/// the page before it started.
#[tauri::command]
async fn buddy_close_all(shell: State<'_, Shell>) -> Result<(), String> {
    let buddy = shell.buddy.clone();
    // a reload leaves a reply or try-out check that used the person's own key running, and no page would receive it
    shell.own_key.stop_all();
    own_key::tryout::cancel_all_tryouts();
    // and one on the allowance, which spends the workspace's
    shell.hosted_streams.stop_all();
    tauri::async_runtime::spawn_blocking(move || buddy.close_all()).await.map_err(|e| e.to_string())
}

/// Stop every chat (the UI calls this when it loads, like `session_close_all`), except the ones it names in `keep` by their
/// SESSIONS id, which it takes up again with `chat_adopt` (item 213). A chat that cannot be taken up stops whatever is named.
#[tauri::command]
async fn chat_close_all(shell: State<'_, Shell>, keep: Option<Vec<String>>) -> Result<(), String> {
    let chats = shell.chats.clone();
    let keep = keep.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || chats.reset_keeping(&keep)).await.map_err(|e| e.to_string())
}

/// The chats a page that loads may take up again (item 213): each one's id, the SESSIONS id it was started for, its agent and
/// whether it has ended. Nothing the chats said crosses here.
#[tauri::command]
fn chat_list(webview: tauri::Webview, shell: State<'_, Shell>) -> Result<Vec<agent_chat::Listed>, String> {
    main_only(&webview)?;
    Ok(shell.chats.list())
}

/// Take up chat `id`, started for SESSIONS id `session`, in this page: what it sent comes first on `on_event` as a replay, each ask
/// its agent still waits on among it, then the chat goes on live there (`agent_chat/adopt.rs`). Nothing is written to the agent.
#[tauri::command]
async fn chat_adopt(webview: tauri::Webview, shell: State<'_, Shell>, id: u32, session: String, on_event: Channel<serde_json::Value>) -> Result<u32, String> {
    main_only(&webview)?;
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || {
        chats.adopt(id, &session, move |out| {
            let _ = on_event.send(match out {
                ChatOut::Event(e) => e,
                ChatOut::Exit(code, error) => serde_json::json!({"event": "exit", "code": code, "error": error}),
            });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Main's page takes SESSIONS row `session`'s turn-end work from the outbox (item 219, `session_core/outbox.rs`): each effect that
/// waits, marked taken by this page before it is handed over, each uncertain one to offer, and each card the person has not
/// settled to show. It replaces row 213's `chat_ack`.
#[tauri::command]
fn core_outbox_take(webview: tauri::Webview, shell: State<'_, Shell>, session: String, again: Option<bool>) -> Result<Vec<session_core::outbox::Effect>, String> {
    main_only(&webview)?;
    // `again`: the page's last take got no answer, so reading work it may already hold is handed over once more (`Outbox::retake`)
    Ok(if again == Some(true) { shell.outbox.retake(webview.label(), &session) } else { shell.outbox.take(webview.label(), &session) })
}

/// Main's page ran (or the person dismissed) the effects `ids`; the outbox forgets them. Returns how many went.
#[tauri::command]
fn core_outbox_done(webview: tauri::Webview, shell: State<'_, Shell>, ids: Vec<String>) -> Result<usize, String> {
    main_only(&webview)?;
    Ok(shell.outbox.done(webview.label(), &ids))
}

/// Main's page puts what only it can work out of a turn into the outbox (a card, or a step that acts), held to the same rules as
/// the core's own effects.
#[tauri::command]
fn core_outbox_post(webview: tauri::Webview, shell: State<'_, Shell>, session: String, turn: u64, kind: session_core::outbox::Kind, outcome: String, payload: Option<serde_json::Value>) -> Result<String, String> {
    main_only(&webview)?;
    if !session_core::journal::valid_session(&session) {
        return Err("no such session".into());
    }
    Ok(shell.outbox.post(&session, turn, kind, &outcome, payload))
}

/// The person answered card `id`: decided in the core once, by press `command_id`, and only then carried out by this page.
#[tauri::command]
fn core_outbox_settle(webview: tauri::Webview, shell: State<'_, Shell>, id: String, command_id: String, answer: String) -> Result<session_core::outbox::Receipt, String> {
    main_only(&webview)?;
    Ok(shell.outbox.settle(webview.label(), &id, &command_id, &answer))
}

/// The journal's greeting (item 217): its protocol version, which run of the app this is, the newest cursor, and the page's token
/// for `core_subscribe`. A page that remembers another run's `started` reads its sessions with `journal_read` rather than
/// subscribing after an old cursor.
#[tauri::command]
fn core_hello(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>) -> Result<session_core::journal::Hello, String> {
    journal_reader(webview.label(), &windows)?;
    Ok(shell.journal.hello(webview.label()))
}

/// Who may read the journal (item 221b): main, every session (`None`); the registered second window, only the one session its lane
/// is, under the display generation it shows it in; anyone else, nothing.
fn journal_reader(label: &str, windows: &windows::Windows) -> Result<Option<(String, u64)>, String> {
    if label == MAIN {
        return Ok(None);
    }
    windows.shown_lane(label).map(Some).ok_or_else(|| "only the main window, or a window showing a lane, reads the journal".into())
}

/// A window subscribes to the journal after cursor `after` of run `started`: what this run kept after it comes first on
/// `on_event`, marked `replay`, then every entry as it is kept, until the page starts loading another (`chat_pages`). `page` is
/// the token from `core_hello`: a request of a page the window has left is refused, however long it waited to run. Main hears every
/// session; the second window hears only the lane it shows (item 221b), and nothing more once the registry says it shows another
/// or none, which is read again before every entry is sent.
#[tauri::command]
async fn core_subscribe(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>, page: u64, after: u64, started: Option<String>, on_event: Channel<session_core::journal::Delivered>) -> Result<session_core::journal::Subscribed, String> {
    let shown = journal_reader(webview.label(), &windows)?;
    let journal = shell.journal.clone();
    let label = webview.label().to_string();
    let scope = shown.map(|(session, generation)| {
        let app = webview.app_handle().clone();
        let who = label.clone();
        let wanted = (session.clone(), generation);
        session_core::journal::Scope {
            session,
            shows: Box::new(move || app.try_state::<windows::Windows>().is_some_and(|w| w.shown_lane(&who).as_ref() == Some(&wanted))),
        }
    });
    tauri::async_runtime::spawn_blocking(move || journal.subscribe_scoped(&label, page, after, started.as_deref(), scope, move |d| {
        let _ = on_event.send(d.clone());
    }))
    .await
    .map_err(|e| e.to_string())?
}

/// One page of SESSIONS row `session`'s journal, oldest first: the newest entries before seq `before` (all, when none), up to
/// `max` bytes (at most `journal::READ_MAX`). What a page folds into the chat after the app starts again (item 217).
/// A lane's own window (item 221c) reads only the session its lane is, under the display it shows it in, which is read again once the
/// page is read: a window given back meanwhile is told nothing of it.
#[tauri::command]
async fn journal_read(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>, session: String, before: Option<u64>, max: Option<usize>) -> Result<session_core::journal::Read, String> {
    let shown = journal_reader(webview.label(), &windows)?;
    if shown.as_ref().is_some_and(|(lane, _)| *lane != session) {
        return Err(NOT_SHOWN.into());
    }
    let journal = shell.journal.clone();
    let max = max.unwrap_or(session_core::journal::READ_MAX).min(session_core::journal::READ_MAX);
    let read = tauri::async_runtime::spawn_blocking(move || journal.read(&session, before, max)).await.map_err(|e| e.to_string())??;
    if shown.is_some() && windows.shown_lane(webview.label()) != shown {
        return Err(NOT_SHOWN.into());
    }
    Ok(read)
}

/// The refusal a second window hears for a session its lane is not, or no longer is.
const NOT_SHOWN: &str = "this window does not show that lane";

/// Answer an ask of the lane a second window shows (item 221c), from that window, while main's page may be reloading. The window names
/// the session and the display generation it was shown the lane under, and the ask's generation (`ask_gen`) as it was shown it; the
/// shell checks the first two against its registry before the answer and again right before it (rule 4), and the core decides the
/// ask once through [`agent_chat::ChatSessions::lane_answer`], the one answer path every surface takes. Only a registered second
/// window that shows that lane may call it; main answers through `core_answer`.
#[tauri::command]
async fn core_lane_answer(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>, session: String, display: u64, command: session_core::agent_asks::Answer) -> Result<session_core::agent_asks::Receipt, String> {
    let wanted = (session.clone(), display);
    if windows.shown_lane(webview.label()).as_ref() != Some(&wanted) {
        return Err(NOT_SHOWN.into());
    }
    let chats = shell.chats.clone();
    let app = webview.app_handle().clone();
    let label = webview.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let shows = || app.try_state::<windows::Windows>().is_some_and(|w| w.shown_lane(&label).as_ref() == Some(&wanted));
        chats.lane_answer(&session, &command, &shows)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Whether the registered second window `label` still shows `wanted` (its lane's session and display generation), read from the
/// registry at the moment it is asked: what a window's act reads again right before it acts (rule 4).
fn still_shows(app: &tauri::AppHandle, label: &str, wanted: &(String, u64)) -> bool {
    app.try_state::<windows::Windows>().is_some_and(|w| w.shown_lane(label).as_ref() == Some(wanted))
}

/// Send `text` to the lane a second window shows (item 221d), from that window, while main's page may be reloading. As
/// `core_lane_answer`: the window names the session and the display generation it was shown the lane under, which are checked
/// before and again right before the message is held, and a command id of its own, which the core records first so the same id
/// holds once ([`agent_chat::ChatSessions::lane_send`]). Since item 221e the message is held for main's page, which is told at once
/// (`lane-held`) and sends it through its own send when it answers; the core never sends it. Only the words: no picture, mode or
/// model. Main sends through `chat_input`.
#[tauri::command]
async fn core_lane_send(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>, session: String, display: u64, command_id: String, text: String) -> Result<session_core::lane_commands::LaneReceipt, String> {
    let wanted = (session.clone(), display);
    if windows.shown_lane(webview.label()).as_ref() != Some(&wanted) {
        return Err(NOT_SHOWN.into());
    }
    let chats = shell.chats.clone();
    let app = webview.app_handle().clone();
    let label = webview.label().to_string();
    let held_for = session.clone();
    let receipt = tauri::async_runtime::spawn_blocking(move || chats.lane_send(&session, &command_id, &text, &|| still_shows(&app, &label, &wanted)))
        .await
        .map_err(|e| e.to_string())?;
    // Main's page, if it answers now, takes it at once; one that is loading takes it when it takes its chats up. Only the session
    // goes with the event, never the words. A repeat of the same id tells main again, which then finds nothing more to take.
    if receipt == session_core::lane_commands::LaneReceipt::Held {
        let _ = webview.app_handle().emit_to(MAIN, LANE_HELD_EVENT, held_for);
    }
    Ok(receipt)
}

/// The event main's page hears when a lane's own window held a message for it (item 221e). Its payload is the session's id alone.
pub(crate) const LANE_HELD_EVENT: &str = "lane-held";

/// Stop turn `turn` (or kept lane turn `turn_id`, item 221l) of the lane a second window shows (items 221d, 221e and 221l), from that
/// window, checked as `core_lane_send` is. The window names the turn it was shown; one that has ended is not stopped, nor is the turn
/// after it, and the window is told so ([`agent_chat::ChatSessions::lane_stop_target`]).
#[tauri::command]
async fn core_lane_stop(
    webview: tauri::Webview,
    shell: State<'_, Shell>,
    windows: State<'_, windows::Windows>,
    session: String,
    display: u64,
    turn: Option<u64>,
    turn_id: Option<String>,
) -> Result<session_core::lane_commands::LaneReceipt, String> {
    let wanted = (session.clone(), display);
    if windows.shown_lane(webview.label()).as_ref() != Some(&wanted) {
        return Err(NOT_SHOWN.into());
    }
    let chats = shell.chats.clone();
    let app = webview.app_handle().clone();
    let label = webview.label().to_string();
    tauri::async_runtime::spawn_blocking(move || chats.lane_stop_target(&session, turn, turn_id.as_deref(), &|| still_shows(&app, &label, &wanted)))
        .await
        .map_err(|e| e.to_string())
}

/// Main's page stops turn `turn` of chat `id` and no other (item 221f): how main carries out a lane's own window's Stop, which names the
/// turn the window was shown, through the one turn-bound stop the window's own `core_lane_stop` takes
/// ([`agent_chat::ChatSessions::stop_turn`]). Main's alone: no window's list names it (`CORE_WINDOW_COMMANDS`).
#[tauri::command]
async fn chat_stop_turn(shell: State<'_, Shell>, id: u32, turn: u64) -> Result<session_core::lane_commands::LaneReceipt, String> {
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || chats.stop_turn(id, turn, &|| true)).await.map_err(|e| e.to_string())
}

/// Where each message the lane's own window holds for main is (item 221e), for that window only, checked as `core_lane_send` is.
#[tauri::command]
fn core_lane_held(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>, session: String, display: u64) -> Result<Vec<session_core::lane_held::HeldView>, String> {
    let wanted = (session.clone(), display);
    if windows.shown_lane(webview.label()).as_ref() != Some(&wanted) {
        return Err(NOT_SHOWN.into());
    }
    let app = webview.app_handle().clone();
    shell.chats.lane_held(&session, &|| still_shows(&app, webview.label(), &wanted)).map_err(|_| NOT_SHOWN.into())
}

/// The running turn's streamed words of the lane a second window shows (item 221j), which the journal never keeps, so the window draws
/// them while main's page is away as main draws them. Checked as `core_lane_held` is: the window names the session and the display it
/// was shown the lane under, read again once the words are taken, so a window given another lane meanwhile is told nothing of them.
/// None while no turn the core numbered runs with words. Masked, at most `agent_chat::stream::STREAM_MAX` bytes.
#[tauri::command]
fn core_lane_stream(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>, session: String, display: u64) -> Result<Option<agent_chat::Streamed>, String> {
    let wanted = (session.clone(), display);
    if windows.shown_lane(webview.label()).as_ref() != Some(&wanted) {
        return Err(NOT_SHOWN.into());
    }
    let words = shell.chats.streamed(&session);
    if windows.shown_lane(webview.label()).as_ref() != Some(&wanted) {
        return Err(NOT_SHOWN.into());
    }
    Ok(words)
}

/// The person takes back a message the lane's own window holds for main, before main took it (item 221e), from that window only. Its
/// words come back once; one main took is not taken back. None for an id the core does not hold.
#[tauri::command]
fn core_lane_unsend(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>, session: String, display: u64, command_id: String) -> Result<Option<session_core::lane_held::HeldView>, String> {
    let wanted = (session.clone(), display);
    if windows.shown_lane(webview.label()).as_ref() != Some(&wanted) {
        return Err(NOT_SHOWN.into());
    }
    let app = webview.app_handle().clone();
    shell.chats.lane_unsend(&session, &command_id, &|| still_shows(&app, webview.label(), &wanted)).map_err(|_| NOT_SHOWN.into())
}

/// Main's page takes SESSIONS row `session`'s messages a lane's own window held for it (item 221e), each handed once; `page` names this
/// load of main's page (at most `lane_held::PAGE_MAX` bytes). Main's page alone.
#[tauri::command]
fn core_lane_take(webview: tauri::Webview, shell: State<'_, Shell>, session: String, page: String) -> Result<Vec<session_core::lane_held::Taken>, String> {
    main_only(&webview)?;
    if page.is_empty() || page.len() > session_core::lane_held::PAGE_MAX {
        return Err("invalid page".into());
    }
    Ok(shell.chats.lane_take(&session, &page))
}

/// Main's page says what became of a held message it took (item 221e): `with_main` (sent, or waiting in its queue) or `not_sent`.
#[tauri::command]
fn core_lane_settle(webview: tauri::Webview, shell: State<'_, Shell>, session: String, command_id: String, page: String, sent: bool) -> Result<bool, String> {
    main_only(&webview)?;
    let how = if sent { session_core::lane_held::HeldOutcome::WithMain } else { session_core::lane_held::HeldOutcome::NotSent };
    Ok(shell.chats.lane_settle(&session, &command_id, &page, how))
}

/// Main's page ran a deliberate sign-out's cleanup (item 377, app/signOutClear.ts): the lane window registered now, if any, was opened
/// under the person who signed out, so from this moment the core refuses its sends and every other core command of it, and every message
/// a lane's own window held for main goes, with its words, so no page hands one to a later sign-in ([`lane_cleared`]). A window opened
/// after the sign-out is not touched. Main's page alone, as the take and the settle are.
#[tauri::command]
fn core_lane_cleared(webview: tauri::Webview, shell: State<'_, Shell>, windows: State<'_, windows::Windows>) -> Result<(), String> {
    main_only(&webview)?;
    lane_cleared(&windows, &shell.chats);
    Ok(())
}

/// What `core_lane_cleared` does, in its order: the window registered now is fenced first ([`windows::Windows::fence_lane`]), then what is
/// held for main is cleared ([`agent_chat::ChatSessions::lane_cleared`]). A send reads the window again under the held messages' lock, so
/// one that read it before the fence holds its message before the clear, which takes it, and one after the fence is refused: nothing a
/// window of the person who signed out sends is held after the clear.
fn lane_cleared(windows: &windows::Windows, chats: &ChatSessions) {
    windows.fence_lane();
    chats.lane_cleared();
    chats.queue_clear();
}

/// Forget the journal of every SESSIONS row the page no longer lists (`keep`, by id), as `session_files_prune` does for a row's
/// files: a closed row's chat is not kept on disk after it.
#[tauri::command]
async fn journal_prune(webview: tauri::Webview, shell: State<'_, Shell>, keep: Vec<String>) -> Result<(), String> {
    main_only(&webview)?;
    // a closed row's turn-end work goes with its journal (item 219)
    shell.outbox.prune(&keep);
    // and so do the messages a lane's own window held for main, with their words (item 221e)
    shell.chats.lane_prune(&keep);
    // and its steer-queue entries (item 219b)
    shell.chats.queue_prune(&keep);
    let journal = shell.journal.clone();
    tauri::async_runtime::spawn_blocking(move || journal.prune(&keep)).await.map_err(|e| e.to_string())?
}

/// The SESSIONS list the core holds (item 218): what the page restores at start, read from the core's file when the app started.
/// `saved` is false until the core has a list, and the page then restores from its own snapshot.
#[tauri::command]
fn core_sessions(webview: tauri::Webview, shell: State<'_, Shell>) -> Result<session_core::table::CoreSessions, String> {
    main_only(&webview)?;
    Ok(shell.table.read())
}

/// Keep `list` as the SESSIONS list saved at `at` (milliseconds), and write it to the core's file. Refused whole when a record
/// has no id, agent or folder, or the list is past its bound; the page then keeps the list in its own snapshot as before.
#[tauri::command]
async fn core_sessions_save(webview: tauri::Webview, shell: State<'_, Shell>, at: u64, list: Vec<serde_json::Value>) -> Result<(), String> {
    main_only(&webview)?;
    let table = shell.table.clone();
    tauri::async_runtime::spawn_blocking(move || table.save(at, list)).await.map_err(|e| e.to_string())?
}

/// Apply one targeted session mutation immediately to `~/.manut/sessions.json` (0600, masked) and journal a `session.*` event
/// (item 218b), closing the 400 ms snapshot debounce loss window. Main window only.
#[tauri::command]
async fn core_session_command(
    webview: tauri::Webview,
    shell: State<'_, Shell>,
    at: u64,
    command: session_core::table::SessionCommand,
) -> Result<session_core::table::CoreSessions, String> {
    main_only(&webview)?;
    let table = shell.table.clone();
    let journal = shell.journal.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (snap, ev) = table.apply(at, command)?;
        if let Some((session, kind)) = ev {
            journal.append(&session, serde_json::json!({ "event": kind, "session": session }));
        }
        Ok(snap)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Hold a message in the core's steer queue behind `session`'s running turn (item 219b). Main window only.
#[tauri::command]
fn core_queue_hold(
    webview: tauri::Webview,
    shell: State<'_, Shell>,
    session: String,
    id: String,
    text: String,
    images: Option<Vec<String>>,
) -> Result<session_core::steer_queue::QueueHoldResult, String> {
    main_only(&webview)?;
    Ok(shell.chats.queue_hold(&session, &id, text, images.unwrap_or_default()))
}

/// Execute a menu pick (`now`, `steer`, `edit`, `delete`) on held message `id` of `session` / `chat_id` (item 219b). Main window only.
#[tauri::command]
async fn core_queue_pick(
    webview: tauri::Webview,
    shell: State<'_, Shell>,
    chat_id: u32,
    session: String,
    id: String,
    choice: session_core::steer_queue::QueueChoice,
    steers: bool,
) -> Result<session_core::steer_queue::QueuePickOutcome, String> {
    main_only(&webview)?;
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || chats.queue_pick(chat_id, &session, &id, choice, steers))
        .await
        .map_err(|e| e.to_string())?
}

/// List waiting steer-queue items held in the core for `session` (item 219b). Main window only.
#[tauri::command]
fn core_queue_list(webview: tauri::Webview, shell: State<'_, Shell>, session: String) -> Result<Vec<session_core::steer_queue::SteerItem>, String> {
    main_only(&webview)?;
    Ok(shell.chats.queue_list(&session))
}

/// Clear all waiting steer-queue items and bump the sign-out generation (item 219b, #1180). Main window only.
#[tauri::command]
fn core_queue_clear(webview: tauri::Webview, shell: State<'_, Shell>) -> Result<(), String> {
    main_only(&webview)?;
    shell.chats.queue_clear();
    Ok(())
}

/// The journal's commands, but for `core_hello`, `core_subscribe` and `journal_read` (items 221b and 221c, `journal_reader`), answer
/// main's page only.
/// Item 355: a mode of `agent` that skips every ask (`agent_chat::skips_every_ask`) is taken only from the main window, whose own
/// approval menu confirms it once per lane. Any other webview (the second window, the outpost, the preview, a forged label) is
/// refused with the reason. An empty `agent` checks the mode as either lane agent's (`chat_input`, which names no agent).
fn skip_from_main(webview: &tauri::Webview, agent: &str, mode: Option<&str>) -> Result<(), String> {
    skip_from_label(webview.label(), agent, mode)
}

fn skip_from_label(label: &str, agent: &str, mode: Option<&str>) -> Result<(), String> {
    let Some(m) = mode else { return Ok(()) };
    // an unknown agent is checked as both lanes' agents, so a chat the shell lost track of still refuses both names elsewhere
    let skips = if agent.is_empty() { ["claude", "codex"].iter().any(|a| agent_chat::skips_every_ask(a, m)) } else { agent_chat::skips_every_ask(agent, m) };
    if skips && label != MAIN { Err(agent_chat::skip_refused(m)) } else { Ok(()) }
}

/// Item 356, call 6: whether Buddy's chat starts in Bypass, for a call from the webview labelled `label`. Only the main window,
/// whose approval menu confirms it on its card once per chat, may ask for it; every other webview is refused with the reason.
fn buddy_bypass_from(label: &str, mode: Option<&str>) -> Result<bool, String> {
    buddy_chat::bypass_at_start(label == MAIN, mode)
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == MAIN { Ok(()) } else { Err("only the main window reads the journal or takes up a chat".into()) }
}

/// The notice of chat `id`'s turn end numbered `seq` (item 216b): how it ended and the last thing the agent said, given to the
/// first page that asks and to none after it, so a turn's notification fires once across reloads. `null` once taken.
#[tauri::command]
fn chat_notice(shell: State<'_, Shell>, id: u32, seq: u64) -> Result<Option<agent_chat::Notice>, String> {
    shell.chats.notice(id, seq)
}

/// Answer an ask of chat `id` (item 216): `command` names the ask, the option, the revision the surface saw, who decided and a
/// command id of the page's own. The core decides it once under approval-core's rules and only then delivers it to the agent;
/// the receipt says `accepted`, `refused` (with approval-core's word and, when someone decided first, who) or `undelivered`
/// (decided, and never sent again). The same command id gets the same receipt. Every surface's answer comes here through
/// `respond.ts`, never through `chat_input`.
#[tauri::command]
async fn core_answer(shell: State<'_, Shell>, id: u32, command: session_core::agent_asks::Answer) -> Result<session_core::agent_asks::Receipt, String> {
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || chats.answer(id, &command)).await.map_err(|e| e.to_string())?
}

/// Keep the words main's page reads under a command for SESSIONS row `session`'s ask (item 221i): Kit's line, which only main's page can
/// make, so a lane's own window draws it as main's card does. The core keeps it once per ask and generation, masked and bounded, and
/// only while the ask is open; it decides nothing. Main's alone: no window's list names it (`CORE_WINDOW_COMMANDS`).
#[tauri::command]
async fn core_ask_says(shell: State<'_, Shell>, session: String, request_id: String, ask_gen: u64, says: Vec<String>) -> Result<agent_chat::SaysKept, String> {
    let chats = shell.chats.clone();
    tauri::async_runtime::spawn_blocking(move || chats.lane_says(&session, &request_id, ask_gen, &says)).await.map_err(|e| e.to_string())
}

/// A SESSIONS row's "Reveal": show the session's folder in the file manager (rule 30). Only an absolute path to a
/// folder that exists crosses from the page.
#[tauri::command]
async fn session_reveal(cwd: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || folder_open::reveal(&cwd)).await.map_err(|e| e.to_string())?
}

/// A SESSIONS row's "Open in Terminal": the person's own system terminal, in the session's folder, running their
/// shell with nothing typed into it (rule 30).
#[tauri::command]
async fn session_open_terminal(cwd: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || folder_open::open_terminal(&cwd)).await.map_err(|e| e.to_string())?
}

/// The activity log's "Download CSV" (item 237b): open the system's save dialog with a suggested file name and write `text` only to
/// the path the person picked there. The page sends no path and holds no save permission; "cancelled" is the person closing
/// the dialog. The dialog blocks, so it runs off the async runtime's threads.
#[tauri::command]
async fn save_csv_file(app: AppHandle, name: String, text: String) -> Result<csv_save::Saved, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        csv_save::save_with(&name, &text, |suggested| {
            app.dialog().file().set_file_name(suggested).add_filter("CSV", &["csv"]).blocking_save_file().and_then(|p| p.into_path().ok())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Download on something the team made (item 237q2): the same save dialog as `save_csv_file`, for a file of one of
/// `csv_save::TEXT_EXTS` holding exactly what Copy gives. The page sends a suggested name, the kind and the text, never a path.
#[tauri::command]
async fn save_text_file(app: AppHandle, name: String, ext: String, text: String) -> Result<csv_save::Saved, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let filter = ext.clone();
        csv_save::save_text_with(&name, &ext, &text, |suggested| {
            app.dialog().file().set_file_name(suggested).add_filter(&filter, &[filter.as_str()]).blocking_save_file().and_then(|p| p.into_path().ok())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The workspace's export before a deletion (item 237u): the same save dialog and guarded write as the CSV above, with a `.json`
/// name. The page sends a suggested name and the export's text, never a path.
#[tauri::command]
async fn save_json_file(app: AppHandle, name: String, text: String) -> Result<csv_save::Saved, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        csv_save::save_json_with(&name, &text, |suggested| {
            app.dialog().file().set_file_name(suggested).add_filter("JSON", &["json"]).blocking_save_file().and_then(|p| p.into_path().ok())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The editors found on this computer, as (id, label), so the page offers only those (item 107).
#[tauri::command]
async fn editors_installed() -> Result<Vec<(String, String)>, String> {
    tauri::async_runtime::spawn_blocking(folder_open::editors_installed).await.map_err(|e| e.to_string())
}

/// Open a folder in an editor named by an id from the fixed list (rule 30, item 107): the folder is an absolute path to
/// a folder that exists, the editor never a path or a command from the page. With `file` (item 148: a Cmd+click on
/// `path:row:col` in a terminal) the file is opened instead, at `row` and `col` where the editor's own documentation says
/// how; it must be a file inside the folder, which the shell checks again here whatever the page checked.
#[tauri::command]
async fn session_open_in_editor(cwd: String, editor: String, file: Option<String>, row: Option<u32>, col: Option<u32>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let at = file.map(|path| folder_open::At { path, row, col });
        folder_open::open_in_editor(&cwd, &editor, at.as_ref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Which of the paths a terminal printed are files inside the session's folder (item 148): for each, its path from the folder,
/// or null when it is not a file inside it (missing, a folder, outside, or a link out). The page offers a link only for those.
#[tauri::command]
async fn session_files_in_folder(cwd: String, paths: Vec<String>) -> Result<Vec<Option<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || folder_open::files_in_folder(&cwd, &paths)).await.map_err(|e| e.to_string())?
}

/// The home a session of `agent` reads its conversations from: the account it ran with (`account`), else the account
/// picked for new sessions, else the CLI's own (rule 30). An `account` whose folder is gone is an error, not another
/// home: its conversation is not known to be missing, only out of reach.
fn past_home(agent: &str, account: Option<&str>) -> Result<PathBuf, String> {
    past_home_in(&user_home()?, agent, account, &|k| std::env::var(k).ok())
}

/// [`past_home`] for the user's home `home` and environment `var`.
fn past_home_in(home: &std::path::Path, agent: &str, account: Option<&str>, var: &dyn Fn(&str) -> Option<String>) -> Result<PathBuf, String> {
    if !past_chats::lists(agent) {
        return Err(format!("{agent} conversations are not listed"));
    }
    if let (Some(id), Some(cli)) = (account.filter(|a| *a != "default"), accounts::session_cli(agent)) {
        if !accounts::account_dir(home, cli, id).map(|d| d.is_dir() && !d.is_symlink()).unwrap_or(false) {
            return Err("its account folder is gone".into());
        }
    }
    let env = accounts::session_env_for(home, agent, account);
    past_chats::cli_home(home, agent, &env, var).ok_or_else(|| "no home".to_string())
}

/// The recent conversations Claude Code or Codex keeps for `cwds` (the + menu's folders), read-only (rule 30).
#[tauri::command]
async fn past_chats_list(agent: String, cwds: Vec<String>) -> Result<Vec<past_chats::PastChat>, String> {
    tauri::async_runtime::spawn_blocking(move || past_chats::list(&past_home(&agent, None)?, &agent, &cwds)).await.map_err(|e| e.to_string())?
}

/// The newest conversations Claude Code or Codex keeps across the folders brought over (item 101e), for History: bounded by `max`
/// whatever the number of folders (past_chats.rs `recent`), read-only (rule 30).
#[tauri::command]
async fn past_chats_recent(agent: String, cwds: Vec<String>, max: usize) -> Result<Vec<past_chats::PastChat>, String> {
    tauri::async_runtime::spawn_blocking(move || past_chats::recent(&past_home(&agent, None)?, &agent, &cwds, max)).await.map_err(|e| e.to_string())?
}

/// What could be brought over from Claude Code and Codex (item 101e, import_past.rs): the folders they worked in that are still on
/// this Mac, with their conversations counted, newest first, and what was skipped. Read from the homes past chats reads, with its
/// readers; writes nothing, and only folders and counts come back. The page asks nothing but this.
#[tauri::command]
async fn import_past_scan() -> Result<import_past::Found, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home()?;
        let claude = past_home("claude", None).ok();
        let codex = past_home("codex", None).ok();
        Ok(import_past::scan(&home, claude.as_deref(), codex.as_deref(), &import_past::Limits::default()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What Claude Code or Codex used in sessions outside Manut AI, read from the tool's own files on this Mac (item 106,
/// `outside_use.rs`): numbers, dates and a project folder's name, never a path above it or a word of a conversation. The
/// page names the tool and the ids of the sessions it started (matched, never opened) and a number to cancel by; the folders
/// read are the tool's own and the account homes Manut AI made, chosen here.
#[tauri::command]
async fn outside_use_scan(tool: String, exclude: Vec<String>, scan_id: u32) -> Result<outside_use::Report, String> {
    if !outside_use::supported(&tool) {
        return Err(format!("{tool} use is not read"));
    }
    let flag = outside_use::register(scan_id);
    let r = tauri::async_runtime::spawn_blocking(move || {
        let user = user_home()?;
        let primary = past_home(&tool, None).ok();
        let homes = outside_use::homes_for(&user, &tool, primary);
        let exclude = outside_use::clean_ids(exclude);
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let opts = outside_use::Opts { now, offset: &outside_use::system_offset, exclude: &exclude, limits: outside_use::Limits::default(), cancel: &*flag };
        let mut cache = outside_use::shared_cache().lock().map_err(|_| "busy".to_string())?;
        Ok::<_, String>(outside_use::scan(&tool, &homes, &opts, &mut cache))
    })
    .await
    .map_err(|e| e.to_string());
    outside_use::finish(scan_id);
    r?
}

/// The page closed: stop its scan between files.
#[tauri::command]
fn outside_use_cancel(scan_id: u32) {
    outside_use::cancel(scan_id);
}

/// The conversation the Codex in the foreground of TERMINALS session `id` holds open, for the session to continue
/// after a restart (rule 11): only the id, checked as a UUID, from a rollout path inside the session's Codex home
/// (rule 30's checks). The page sends only the session id.
#[tauri::command]
async fn codex_conversation(shell: State<'_, Shell>, id: u32) -> Result<Option<String>, String> {
    let sessions = shell.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || Ok(sessions.codex_conversation(id, &user_home()?).filter(|c| sessions::is_uuid(c))))
        .await
        .map_err(|e| e.to_string())?
}

/// The last messages of one of those conversations, shown before the agent continues it (rule 30).
#[tauri::command]
async fn past_chat_messages(agent: String, id: String, cwd: String) -> Result<Vec<past_chats::PastMsg>, String> {
    tauri::async_runtime::spawn_blocking(move || past_chats::messages(&past_home(&agent, None)?, &agent, &id, &cwd)).await.map_err(|e| e.to_string())?
}

/// Whether the file of a TERMINALS Claude Code or Codex session's own conversation `id` exists, asked before the
/// session continues it (rule 30): `exists`, `absent`, or `unknown`, in the home of the account it runs with
/// (`account`). Only names are looked at. An account whose folder is gone, or a home that cannot be read, is
/// `unknown`: the conversation is out of reach, not known to be missing.
#[tauri::command]
async fn conversation_state(agent: String, id: String, account: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !past_chats::lists(&agent) {
            return Err(format!("{agent} conversations are not listed"));
        }
        match past_home(&agent, account.as_deref()) {
            Ok(home) => past_chats::conversation_state(&home, &agent, &id).map(str::to_string),
            Err(_) => Ok("unknown".to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// How many asks wait on the person, on the Dock icon (macOS) or the launcher entry (Linux desktops that show
/// counts); Windows has no count, so its taskbar button gets a small amber dot. 0 clears it.
#[tauri::command]
async fn asks_badge(window: tauri::WebviewWindow, count: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        let icon = if count > 0 {
            let (rgba, n) = folder_open::overlay_dot();
            Some(tauri::image::Image::new_owned(rgba, n, n))
        } else {
            None
        };
        window.set_overlay_icon(icon).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        window.set_badge_count(if count > 0 { Some(i64::from(count)) } else { None }).map_err(|e| e.to_string())
    }
}

/// Close the window: the page's answer to Close Window (⌘W) when no split pane has the keyboard (app_menu.rs).
#[tauri::command]
fn window_close(window: tauri::WebviewWindow) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

/// Settings › General "Keep the computer awake while agents work": the page's busy/idle edge (never one per output).
/// `now`: the setting was turned off, so an idle edge lets go at once instead of a minute later (power.rs).
#[tauri::command]
fn power_busy(power: State<'_, power::Power>, busy: bool, now: Option<bool>) {
    power.busy(busy, now.unwrap_or(false));
}

/// Settings › General "When the window closes": whether the close hides the window to the tray (the tray icon shows
/// only then), and the tray menu's two labels in the page's language (tray.rs).
#[tauri::command]
fn window_prefs(app: AppHandle, hide: bool, open: Option<String>, quit: Option<String>, awake: Option<bool>, machine_label: Option<String>) {
    let tray = app.try_state::<tray::TrayMenu<tauri::Wry>>();
    // no tray icon (it could not be made): the close keeps quitting, or the window could not come back
    if let Some(s) = app.try_state::<tray::TrayState>() {
        s.set_hides(hide && tray.is_some());
    }
    if let Some(t) = tray {
        t.machine(app.state::<run_as_machine::Machine>().on(), machine_label.as_deref().unwrap_or(""));
        t.apply(hide, open.as_deref().unwrap_or(""), quit.as_deref().unwrap_or(""));
    }
    if let (Some(power), Some(awake)) = (app.try_state::<power::Power>(), awake) {
        power.enabled(awake);
    }
}

/// Read only: never repairs or registers a login item behind the person's back.
#[tauri::command]
fn machine_status<R: tauri::Runtime>(app: AppHandle<R>) -> Result<run_as_machine::Status, String> {
    let hidden = !app.get_webview_window("main").ok_or("window unavailable")?.is_visible().map_err(|_| "window unavailable")?;
    let awake = app.state::<power::Power>().status()?;
    let mut status = app.state::<run_as_machine::Machine>().status(awake, hidden);
    // The terminal helper's own state (item 153i): metadata and what this app already knows, never a request to it.
    if let Some(shell) = app.try_state::<Shell>() {
        status.helper = shell.sessions.helper_status(&user_home().unwrap_or_default());
    }
    Ok(status)
}

#[tauri::command]
fn machine_set(app: AppHandle, on: bool, consent_version: Option<u32>) -> Result<run_as_machine::Status, String> {
    if on && app.try_state::<tray::TrayMenu<tauri::Wry>>().is_none() { return Err("tray unavailable".into()) }
    let result = app.state::<run_as_machine::Machine>().set(on, consent_version);
    if !machine_apply(&app) { tray::show_main(&app); }
    result.map_err(|error| format!("{error:?}"))?;
    machine_status(app)
}

/// Tells the keep-awake and the tray whether this Mac runs as a machine now, and answers it. Whether it does follows the saved
/// choice and the sheet the terminal helper's switch shows (`run_as_machine::Choice::enabled`), so both are told again when
/// either changes.
fn machine_apply(app: &AppHandle) -> bool {
    let on = app.state::<run_as_machine::Machine>().on();
    app.state::<power::Power>().machine(on);
    if let Some(tray) = app.try_state::<tray::TrayMenu<tauri::Wry>>() {
        tray.machine(on, "");
        tray.apply(app.state::<tray::TrayState>().hides(), "", "");
    }
    on
}

/// `manut --statusline-relay <account>` (a TERMINALS Claude Code's status line, `claude_usage.rs`): records the usage
/// Claude Code reports, runs the person's own status line and returns its exit code. No app start-up happens.
/// `manut --computer-mcp`: a chat's Claude Code runs this program as computer use's MCP server, which relays each call to
/// the running app (computer/mcp.rs). Handled before anything of the app starts, as the status line relay is.
pub fn computer_relay(args: &[std::ffi::OsString]) -> Option<i32> {
    if args.get(1)?.to_str()? != computer::mcp::FLAG {
        return None;
    }
    Some(computer::mcp::relay_main())
}

/// `manut --threads-mcp`: another program on this Mac runs this program as the MCP server that reaches the chats the
/// person listed (item 103, threads_mcp/relay.rs). Handled before anything of the app starts, as computer use's is.
pub fn threads_relay(args: &[std::ffi::OsString]) -> Option<i32> {
    if args.get(1)?.to_str()? != threads_mcp::relay::FLAG {
        return None;
    }
    Some(threads_mcp::relay::relay_main())
}

/// The Mac App Store edition's real home, set before anything else runs (app_store.rs); nothing in the GitHub build.
pub fn adopt_real_home() {
    app_store::adopt_real_home();
}

pub fn statusline_relay(args: &[std::ffi::OsString]) -> Option<i32> {
    if args.get(1)?.to_str()? != claude_usage::RELAY_FLAG {
        return None;
    }
    Some(claude_usage::relay_main(args))
}

/// Observations from a terminal's lifecycle hooks can never answer its permission prompts.
pub fn terminal_status_relay(args: &[std::ffi::OsString]) -> Option<i32> {
    terminal_status::relay(args)
}

pub fn run() {
    let home = user_home().ok();
    let machine = run_as_machine::Machine::new(
        home.as_deref().map(run_as_machine::file),
        Box::new(run_as_machine::Os),
        // the sheet a person sees, and so the yes it needs, follows the terminal helper's saved switch (item 153i, train 18)
        Box::new(move || home.as_deref().is_some_and(term_daemon::page::switch_on)),
    );
    // There is no reliable launch reason at this early point without legacy process inspection. The consent sheet
    // explains that all fresh launches with this choice on are hidden; a later reopen shows the ordinary window.
    let mut context = tauri::generate_context!();
    let hidden = run_as_machine::prepare_start(context.config_mut(), machine.on());
    let builder = tauri::Builder::default();
    let builder = builder.manage(machine).manage(windows::Windows::default());
    // macOS: Close Window (⌘W) asks the page first, so a split pane closes instead of the window (app_menu.rs). Other
    // systems keep no menu, as before.
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| app_menu::build(app));
    // Windows and Linux: first, so a second launch carrying an manut:// link hands it over and quits
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init());
    // In-app updates: the page checks the one endpoint in tauri.conf.json, which moves only when the owner publishes
    // a release, and installs only a build signed with the key whose public half is pinned there (docs/releasing.md).
    // The Mac App Store edition leaves it out: the App Store updates that edition, and an app that updates itself is
    // refused there (Guideline 2.4.5(vii), app_store.rs). Its page asks nothing either (src/sidebar/updater.ts).
    #[cfg(not(app_store))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    // A snapshot of any app (computer/snap.rs, item 104): the plugin is there, and registers nothing until the person
    // turns the key on in Settings › Computer. Its one handler reads the app in front when the key goes down. The page is
    // given none of its commands (capabilities/default.json), so only the shell registers a key.
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _keys, event| {
                if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                    computer::snap::pressed(app);
                }
            })
            .build(),
    );
    // item 212: a webview's content process ended. A handler of the app's takes the place of Tauri's own, which reloads the
    // webview, so measures.rs counts main's and then reloads every webview as Tauri did (WebKit tells nobody else; macOS only).
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(measures::on_content_process_end);
    let app = builder
        // The process plugin does the restart that follows an update.
        .plugin(tauri_plugin_process::init())
        // The app's window keeps to the app's own pages and this computer's addresses, frames included (preview.rs)
        .plugin(app_window_guard())
        // item 212: how often main's page loads again, counted on this computer only (measures.rs)
        .plugin(measures::plugin())
        // item 213: a chat whose page goes keeps what it sends for the page that takes it up
        .plugin(chat_pages())
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            // Close Window goes to the window that has the keyboard, as a request of its own that it takes once, and to no other
            // window: it is not an event for every window (windows/focus.rs)
            if app_menu::is_close(id) {
                windows::focus::menu_close(app);
            }
            // ⌘Q quits as the tray's Quit does, through `ExitRequested`, where the terminal helper's card may ask (item 153f)
            if app_menu::is_quit(id) {
                app.exit(0);
            }
        })
        // the window's close hides it while Settings › General says so (tray.rs); a main window that is really gone
        // stops this Mac's outpost and closes its window, so the app can end (outpost/mod.rs); a second window that is gone
        // loses its registration with the shell (windows.rs)
        .on_window_event(|window, event| {
            tray::window_event(window, event);
            outpost::window_event(window, event);
            preview_view::window_event(window, event);
            windows::window_event(window, event);
        })
        // Custom commands need a caller allowlist in addition to Tauri's plugin and origin checks.
        .invoke_handler(move |invoke| app_invoke(invoke, commands))
        .setup(move |app| {
            // item 212's counters, made before the first page begins to load so that its load is counted (measures.rs)
            app.manage(Arc::new(measures::Measures::start(user_home().ok().as_deref())));
            // Build the configured main window once, with only the credential-free picker added to all frames.
            design_mode::main_window(app)?;
            app.manage(outpost::Outposts::new(app.handle().clone()));
            app.manage(Arc::new(preview_view::Views::new(app.handle().clone())));
            // One set of simulators for the Code page's band and for a paired phone's acts, which the shell answers itself
            // (item 206i, remote_sim_acts.rs), so both see the same starts and stops.
            let sims = Arc::new(simulators::Simulators::real());
            remote_sim_acts::install(sims.clone(), app.handle().clone());
            app.manage(sims);
            // Item 206k: a pairing cut off between its keychain write and its last word left its phone pending; that phone was
            // never told it paired, so it is cleared here, off the main thread. A sweep that fails leaves it pending (never
            // paired), and the next start or pairing tries again.
            let _ = std::thread::Builder::new().name("pairing-sweep".into()).spawn(|| {
                let _ = remote_pairing::PAIRING.sweep_stale();
            });
            app.manage(Arc::new(tasks::Tasks::default()));
            app.manage(Arc::new(gh_me::Me::default()));
            // the asks that push a lane and open or merge its pull request, each settled once (review.rs)
            app.manage(Arc::new(review::Ledger::default()));
            app.manage(Arc::new(pull_replies::Ledger::default()));
            app.manage(Arc::new(pull_stacks::Ledger::default()));
            app.manage(Arc::new(pulls::Boards::default()));
            // pull requests on Azure DevOps, Gitea and Forgejo, read only (pulls_other.rs)
            app.manage(Arc::new(pulls_other::Others::default()));
            // the projects' own icons, kept by size and modified time (project_icon.rs)
            app.manage(Arc::new(project_icon::Icons::default()));
            app.manage(Arc::new(skill_links::Installs::default()));
            // the keys being moved out of a lane's code into the keychain (secret_move.rs)
            app.manage(Arc::new(secret_move::Moves::default()));
            // free space on the home folder's volume, read once a minute (disk.rs)
            app.manage(disk::Disk::start(app.handle().clone(), user_home().ok()));
            // close = hide to the tray / menu bar, and the keep-awake assertion's worker (tray.rs, power.rs)
            app.manage(tray::TrayState::default());
            app.manage(power::Power::start());
            app.state::<power::Power>().machine(app.state::<run_as_machine::Machine>().on());
            if let Err(e) = tray::build(app.handle()) {
                // no tray (a Linux desktop without one): the close quits, as before
                app.state::<tray::TrayState>().set_hides(false);
                eprintln!("Manut AI: no tray icon: {e}");
                tray::start(app.handle(), false);
            } else {
                tray::start(app.handle(), hidden);
            }
            // manut://terminal/<id> links: the one manut was opened with, and each one after
            app.manage(term_link::TermLinks::default());
            // and manut://chat/<workspace>/<chat> links, each taken by its own module, which keeps only its own shape (item 331b)
            app.manage(chat_link::ChatLinks::default());
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                // Windows and Linux: an installed build registers the scheme itself; a portable run (AppImage) does it here
                #[cfg(any(target_os = "windows", target_os = "linux"))]
                let _ = app.deep_link().register_all();
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    let urls: Vec<String> = urls.iter().map(|u| u.to_string()).collect();
                    term_link::arrived(app.handle(), &urls);
                    chat_link::arrived(app.handle(), &urls);
                }
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    let urls: Vec<String> = event.urls().iter().map(|u| u.to_string()).collect();
                    term_link::arrived(&handle, &urls);
                    chat_link::arrived(&handle, &urls);
                });
            }
            // computer use (computer/hub.rs): the socket the chats' MCP servers reach and the skill Claude Code is handed.
            // Without it a chat simply gets no computer use; nothing else depends on it.
            #[cfg(target_os = "macos")]
            if let Ok(home) = user_home() {
                if let Err(e) = computer::hub::start(&home) {
                    eprintln!("Manut AI: no computer use: {e}");
                }
            }
            // other programs reaching the listed chats (item 103, threads_mcp): the socket their relays reach. Off until the
            // person turns it on in Settings, and without it nothing else changes.
            #[cfg(target_os = "macos")]
            if threads_mcp::available() {
                if let Ok(home) = user_home() {
                    if let Err(e) = threads_mcp::start(&home) {
                        eprintln!("Manut AI: no threads server: {e}");
                    }
                }
            }
            // the snapshot's key (computer/snap.rs): off until the person turns it on, and registered only then. On the
            // Mac app alone: elsewhere, and in the App Store edition, whose sandbox refuses accessibility, Settings says
            // it is not here and nothing is ever registered.
            #[cfg(target_os = "macos")]
            let keys: Box<dyn computer::snap::Hotkeys> =
                if app_store::APP_STORE { Box::new(computer::snap::Nowhere) } else { Box::new(computer::snap::Plugin(app.handle().clone())) };
            #[cfg(not(target_os = "macos"))]
            let keys: Box<dyn computer::snap::Hotkeys> = Box::new(computer::snap::Nowhere);
            app.manage(computer::snap::Snap::start(user_home().ok(), keys, cfg!(target_os = "macos") && !app_store::APP_STORE));
            app.manage(Arc::new(std::sync::Mutex::new(running::ResourceMeter::default())));
            app.manage(term_daemon::page::QuitState::default());
            // the journal lives beside the session files, in the person's own `~/.manut` (item 217); with no home it keeps memory only
            let journal = Arc::new(match user_home() {
                Ok(home) => session_core::journal::Journal::open(home.join(".manut").join("journal")),
                Err(_) => session_core::journal::Journal::with_bounds(None, session_core::journal::SESSION_MEMORY, session_core::journal::TOTAL_MEMORY, session_core::journal::SESSION_FILE),
            });
            // the session list is read from its file now, at start, before any page asks for it (item 218)
            let table = Arc::new(match user_home() {
                Ok(home) => session_core::table::Table::open(home.join(".manut").join("sessions.json")),
                Err(_) => session_core::table::Table::without_home(),
            });
            let chats = ChatSessions::for_app(user_home().unwrap_or_default());
            chats.set_journal(journal.clone());
            // each turn's end is worked in the core (item 219): its Rewind point kept as `turn_files_end` kept it for the page, and
            // the page's work raised in the outbox
            let outbox = Arc::new(session_core::outbox::Outbox::default());
            chats.set_turn_end(Arc::new(session_core::turn_end::TurnEnd::new(outbox.clone(), Some(Box::new(turn_files::end_now)))));
            // a paired phone's list, open and catch-up are answered from the core while no page is attached (item 222)
            remote_reads::install(chats.clone(), journal.clone(), table.clone());
            // item 218b: start saved continuing chats detached before the page draws, so restore adopts them immediately
            let continuing = chats.begin_boot_restore(&table);
            if !continuing.is_empty() {
                let boot_chats = chats.clone();
                let boot_home = user_home().ok();
                std::thread::spawn(move || {
                    boot_chats.restore_continuing(continuing, boot_home.as_deref());
                });
            }
            app.manage(Shell {
                logins: accounts::Logins::new(),
                sessions: Sessions::for_app(user_home().unwrap_or_default()),
                chats,
                buddy: ChatSessions::new(),
                own_key: own_key::Chats::new(),
                own_key_meter: own_key::limits::KeyMeter::new(),
                hosted_streams: own_key::Chats::new(),
                previews: preview::Previews::new(),
                journal,
                table,
                outbox,
            });
            // the chats' turns keep the Mac awake from the core, whether or not a page is open (item 216b, session_core/turns.rs)
            app.state::<Shell>().chats.on_busy(app.state::<power::Power>().chats_edge());
            Ok(())
        })
        .build(context)
        .expect("error while building Manut AI");

    app.run(|handle, event| {
        // macOS: the Dock icon of a hidden manut shows the window again
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event {
            tray::show_main(handle);
        }
        // A quit with terminals kept in the helper asks first (item 153f): the exit is held, the page draws the card, and its
        // answer asks to exit again. An update's restart never asks, and nothing here ever ends a kept terminal.
        if let RunEvent::ExitRequested { code, api, .. } = &event {
            if term_daemon::page::exit_requested(handle, *code) {
                api.prevent_exit();
            }
        }
        if let RunEvent::Exit = event {
            // Real quits, including a window close set to quit, remove the proxy while its port is still held.
            // the local network's door closes every socket it holds before the process ends
            local_door::shutdown();
            remote_door::shutdown();
            // this Mac's outpost stops, and its window closes
            outpost::shutdown(handle);
            preview_view::shutdown(handle);
            if let Some(power) = handle.try_state::<power::Power>() {
                power.quit();
            }
            if let Some(shell) = handle.try_state::<Shell>() {
                // What the helper keeps, terminals (item 153f) and lanes (item 153h), is let go of and runs on, unless the
                // person said Stop, or saved it (`exit_keeps`, rule S9); the rest ends as it always has. The quit card counted
                // both, since it counts every program in the helper's list, so Stop ends both.
                let keep = term_daemon::page::exit_keeps(handle);
                shell.sessions.quit(keep);
                if keep {
                    shell.chats.reset();
                } else {
                    shell.chats.close_all();
                }
                shell.buddy.close_all();
                // a provider request or try-out check outlives its page unless it is killed, and it spends the person's own key
                shell.own_key.stop_all();
                own_key::tryout::cancel_all_tryouts();
                // and an allowance's answer spends the workspace's
                shell.hosted_streams.stop_all();
                shell.previews.close_all();
                shell.logins.cancel_all();
            }
            // the sessions are gone: so are the status files bots read
            if let Ok(home) = user_home() {
                let _ = term_share::prune(&home, &[]);
            }
        }
    });
}

/// The label of the app's own window (tauri.conf.json's window, which names none).
pub(crate) const MAIN: &str = "main";

/// Whether the window `label` may call an application command: the main window, and a registered secondary window for the
/// bridge commands its registry lists. The windows that show someone else's pages (the outpost's and a machine's preview) never
/// may, by name, whatever a registry says, so a later change to the registry cannot hand either of them the app.
fn caller_allowed(label: &str, registry_allows: impl FnOnce() -> bool) -> bool {
    !outpost::is_outpost_webview(label) && label != preview_view::LABEL && (label == MAIN || registry_allows())
}

fn app_invoke<R: tauri::Runtime>(invoke: tauri::ipc::Invoke<R>, commands: impl FnOnce(tauri::ipc::Invoke<R>) -> bool) -> bool {
    let caller = invoke.message.webview_ref();
    let allowed = caller_allowed(caller.label(), || caller.try_state::<windows::Windows>()
        .is_some_and(|state| state.allows(caller.label(), invoke.message.command())));
    if !allowed {
        invoke.resolver.reject("not allowed");
        return true;
    }
    commands(invoke)
}

/// The app's window loads only its own pages, empty frames and pages on this computer's addresses (preview.rs
/// `app_window_may_load`): the frame beside a lane shows a preview's page there, and a link in that page to another site, or
/// anything that would take the window away from the app, is cancelled. The shell's second look at what the frame shows,
/// after the page's own (src/code/previewFrame.ts) and beside the CSP's `frame-src`, which WebKit applies first. Both of the
/// app's own windows, main and the fixed secondary (`windows::is_app_window`, by label and not by the registry, so a revoked
/// secondary is held to it as well); the outpost's has its own guard (outpost/browser.rs), which is asked before this one.
///
/// On macOS and Linux each of the two windows also gets the frame hook (items 269 and 269b, `frame_hook`), as its
/// webview is made: it knows the window from its frames, so the window loads only the app's own pages and a frame only
/// loopback pages (preview.rs `app_window_may_load_for`). wry's hook below still asks the one rule for both, so the two
/// together only ever refuse more than either alone.
fn app_window_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("app-window")
        .on_navigation(|webview, url| !windows::is_app_window(webview.label()) || preview::app_window_may_load(url.as_str()))
        .on_webview_ready(|webview| {
            if windows::is_app_window(webview.label()) {
                let dev = app_dev_origin(webview.config().build.dev_url.as_ref());
                frame_hook::install(&webview, app_window_decide(dev));
            }
        })
        .build()
}

/// The dev server's origin, which serves the app's own pages in a debug build only. A release build loads none, so it has
/// none, whatever the config names.
fn app_dev_origin(dev_url: Option<&tauri::Url>) -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    dev_url.map(|url| url.origin().ascii_serialization()).filter(|origin| origin != "null")
}

/// The app window's rule as the frame hook asks it: an address that could not be read is refused.
fn app_window_decide(dev: Option<String>) -> frame_hook::Decide {
    std::sync::Arc::new(move |url: Option<&tauri::Url>, navigating| {
        url.is_some_and(|url| preview::app_window_may_load_for(url.as_str(), navigating, dev.as_deref()))
    })
}

/// Item 213: when main's page begins loading another, every chat it started lets go of that page's channel, which nothing would
/// read again, and keeps what it sends for the page that takes it up (`agent_chat/adopt.rs`). Only main starts chats.
fn chat_pages<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("chat-pages")
        .on_page_load(|webview, payload| {
            if webview.label() == MAIN && payload.event() == tauri::webview::PageLoadEvent::Started {
                // Item 221f: the second window learns that main is going now, and is answered as main being away until the new page
                // asks who it is, so a snapshot of the going page is never read as main being up and a press goes one way only.
                if let Some(windows) = webview.try_state::<windows::Windows>() {
                    windows::main_page_loading(&windows);
                }
                if let Some(shell) = webview.try_state::<Shell>() {
                    shell.chats.detach_pages();
                    // Detach preview sinks on main reload so live previews keep running until the new page adopts or reaps them (item 269b).
                    shell.previews.detach_pages();
                    // what the page took from the outbox and had not finished is now uncertain (item 219)
                    shell.outbox.page_gone(webview.label());
                }
                // Item 206d: the relay's socket and its phones' sessions outlive the page, and queue for the next one.
                remote_relay::detach_page();
                // Item 206g: the doors' streams go with the page, the tailnet's and the local network's. The page is counted
                // first, so a door command the old page sent that is still waiting on Tailscale or a road change attaches
                // nothing, and a pairing the old page asked for that is still reading the keychain does not open.
                remote_door_link::page_loading();
                // Item 206h: the page that showed the code is going, so the pairing ends with it. After the count, so a
                // pairing either opened before this reads it, and is ended, or sees the new count, and never opens.
                remote_pairing::end_now();
                remote_door::detach_page();
                local_door::detach_page();
            }
            // item 217: a window's journal subscriptions go with the page that made them, whichever window it is
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(shell) = webview.try_state::<Shell>() {
                    shell.journal.drop_webview(webview.label());
                }
            }
        })
        .build()
}

#[tauri::command]
async fn characters_list(webview: tauri::Webview, shop: String) -> Result<Vec<characters::CharacterProfile>, String> {
    main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || characters::list(&user_home()?, &shop))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn characters_save(
    webview: tauri::Webview,
    shop: String,
    profile: characters::CharacterProfile,
) -> Result<Vec<characters::CharacterProfile>, String> {
    main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || characters::save(&user_home()?, &shop, profile))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn characters_delete(
    webview: tauri::Webview,
    shop: String,
    id: String,
) -> Result<Vec<characters::CharacterProfile>, String> {
    main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || characters::delete(&user_home()?, &shop, &id))
        .await
        .map_err(|e| e.to_string())?
}

/// Every command the page may call (`invoke_handler` in `run` refuses them all to the outpost's window).
fn commands(invoke: tauri::ipc::Invoke) -> bool {
    let answer: fn(tauri::ipc::Invoke) -> bool = tauri::generate_handler![
        preview_view::preview_view_open,
        preview_view::preview_view_picture,
        preview_view::preview_view_control,
        preview_view::preview_view_input,
        preview_view::preview_view_close,
        preview_view::preview_view_close_all,
        daemon_status,
        daemon_adopt,
        daemon_stop,
        daemon_set,
        daemon_quit,
        windows::windows_bootstrap,
        windows::windows_publish,
        windows::windows_snapshot,
        windows::windows_enqueue,
        windows::windows_drain,
        windows::windows_complete,
        windows::windows_receipt,
        windows::windows_forget,
        windows::windows_focus,
        windows::windows_hint,
        windows::windows_hear,
        windows::windows_open_secondary,
        windows::windows_close_secondary,
        windows::windows_display,
        windows::windows_take_carried,
        windows::focus::windows_menu_take,
        windows::focus::windows_focus_target,
        windows::focus::windows_focus_main,
        windows::focus::windows_close_self,
        open_external,
        account_env,
        account_clis,
        account_status,
        account_version,
        account_login_start,
        account_login_cancel,
        agent_signin_start,
        accounts_list,
        accounts_add,
        accounts_set_active,
        accounts_label,
        accounts_remove,
        accounts_discard,
        providers_list,
        provider_save,
        provider_version,
        provider_signin,
        sessions_agents,
        custom_agents_list,
        custom_agent_preview,
        custom_agent_bot_preview,
        custom_agent_confirm,
        custom_agent_remove,
        acp_registry_list,
        acp_registry_preview,
        acp_env_save,
        acp_env_remove,
        acp_env_kept,
        session_start,
        shell_start,
        terminal_script_check,
        shells_available,
        session_write,
        session_ack,
        session_resize,
        session_close,
        session_close_all,
        session_local_name,
        terminal_state,
        chat_start,
        chat_input,
        chat_close,
        session_file_save,
        session_file_read,
        session_files_remove,
        session_files_prune,
        term_history_save,
        term_history_read,
        term_history_remove,
        term_history_prune,
        term_history_clear,
        term_import_list,
        term_import_read,
        term_share_write,
        term_share_remove,
        term_share_prune,
        term_share_take,
        session_branch,
        session_git,
        lane_worktree,
        lane_branches,
        lane_helper_worktree,
        lane_fork_worktree,
        lane_land,
        lane_take_back,
        machine_memory,
        machine_project,
        move_scan,
        move_pack,
        move_read,
        move_folder,
        move_begin,
        move_plan,
        move_write,
        move_finish,
        move_forget,
        lane_list,
        lane_status,
        lane_projects,
        lane_remove,
        lane_scripts_read,
        lane_scripts_allow,
        lane_scripts_skip,
        lane_scripts_execute,
        lane_scripts_preview_start,
        lane_root_check,
        workflows_read,
        workflows_folder,
        workflows_write,
        workflows_replace,
        workflows_remove,
        workflows_rename,
        workflows_project,
        workflows_allowed,
        workflows_allow,
        workflows_disallow,
        agent_config_list,
        skill_bundle_read,
        skill_link_read,
        skill_install_ask,
        skill_install_settle,
        skill_install_withdraw,
        mcp_servers_list,
        mcp_servers_save,
        mcp_servers_check,
        mcp_servers_switch,
        mcp_servers_remove,
        mcp_servers_forget_folder,
        sessions_scratch_folder,
        lane_release,
        lane_clean_merged,
        source_pull,
        review_draft,
        title_run,
        title_cancel,
        review_ask_open,
        review_ask_merge,
        review_ask_merge_pull,
        review_ask_repo,
        project_new,
        project_clone,
        project_github_repos,
        review_settle,
        review_withdraw,
        session_main_moved,
        lane_diff,
        lane_files,
        lane_file,
        lane_file_save,
        lane_file_create,
        lane_file_rename,
        lane_file_remove,
        lane_find_files,
        lane_file_editor,
        lane_review,
        folder_diff,
        folder_review,
        lane_remote,
        chat_close_all,
        chat_list,
        chat_adopt,
        core_outbox_take,
        core_outbox_done,
        core_outbox_post,
        core_outbox_settle,
        core_hello,
        core_subscribe,
        journal_read,
        core_lane_stream,
        journal_prune,
        core_sessions,
        core_sessions_save,
        core_session_command,
        core_queue_hold,
        core_queue_pick,
        core_queue_list,
        core_queue_clear,
        chat_notice,
        core_answer,
        core_ask_says,
        core_lane_answer,
        core_lane_send,
        core_lane_stop,
        chat_stop_turn,
        core_lane_held,
        core_lane_unsend,
        core_lane_take,
        core_lane_settle,
        core_lane_cleared,
        buddy_start,
        buddy_input,
        buddy_file_save,
        buddy_close,
        buddy_close_all,
        characters_list,
        characters_save,
        characters_delete,
        own_key_status,
        own_key_connections,
        own_key_consents,
        own_key_save_box,
        own_key_cancel_save,
        own_key_save,
        own_key_clear,
        own_key_test,
        own_key_chat,
        own_key_stop,
        own_key_usage,
        own_key_set_limit,
        own_key_bump_today,
        own_key_local_scan,
        own_key_local_save,
        own_key_set_level,
        own_key_tryout,
        session_reveal,
        session_open_terminal,
        editors_installed,
        session_open_in_editor,
        session_files_in_folder,
        save_csv_file,
        save_text_file,
        save_json_file,
        past_chats_list,
        past_chats_recent,
        import_past_scan,
        outside_use_scan,
        outside_use_cancel,
        past_chat_messages,
        conversation_state,
        codex_conversation,
        running_list,
        lane_ports,
        running_resources,
        running_stop,
        preview_read,
        preview_start,
        preview_list,
        preview_adopt,
        preview_stop,
        preview_close_all,
        preview_open,
        preview_secret_save,
        preview_secret_remove,
        preview_secrets_kept,
        secret_move_ask,
        secret_move_settle,
        secret_move_withdraw,
        host_name,
        asks_badge,
        tasks_status,
        tasks_list,
        tasks_view,
        tasks_remote,
        pulls_board,
        pulls_view,
        pulls_ready,
        pulls_diff,
        pulls_comments,
        pull_stack_read,
        pull_stack_ask,
        pull_stack_settle,
        pull_stack_withdraw,
        pull_action_ask,
        pull_action_settle,
        pull_action_withdraw,
        pulls_methods,
        pulls_other_remote,
        pulls_other_board,
        project_icon,
        gh_accounts,
        source_tools,
        report_system,
        measures::measures_mark,
        measures::measures_ask,
        measures::measures_read,
        tasks_me,
        gh_login_start,
        window_close,
        power_busy,
        window_prefs,
        machine_status,
        machine_set,
        update_channel::check_update_channel,
        api_request,
        api_stream,
        api_stream_stop,
        api_session_read,
        api_session_write,
        api_session_clear,
        shop_cache_write,
        shop_cache_read,
        shop_cache_clear,
        shop_cache_seal_key,
        shop_cache_seal_key_clear,
        chat_log_status,
        chat_log_append,
        chat_log_read,
        chat_log_list,
        chat_log_delete,
        chat_log_delete_all,
        remote_keys_read,
        remote_switch,
        remote_gate::remote_gate_admit,
        remote_gate::remote_gate_grace,
        remote_gate::remote_gate_renew,
        remote_gate::remote_gate_epoch,
        remote_gate::remote_gate_end,
        remote_gate::remote_gate_reset,
        remote_gate::remote_gate_file,
        remote_gate::remote_passkey_begin,
        remote_relay::remote_relay_start,
        remote_relay::remote_relay_stop,
        remote_relay::remote_relay_send,
        remote_relay::remote_relay_message,
        remote_relay::remote_relay_close,
        remote_gate::remote_passkey_issue,
        remote_gate::remote_passkey_verify,
        remote_gate::remote_passkey_spend,
        remote_gate::remote_passkey_revoke,
        remote_channel::remote_channel_hello,
        remote_channel::remote_channel_finish,
        remote_channel::remote_channel_open,
        remote_channel::remote_channel_seal,
        remote_channel::remote_channel_close,
        remote_channel::remote_channel_reset,
        remote_pairing::remote_pairing_start,
        remote_pairing::remote_pairing_allow,
        remote_pairing::remote_pairing_keep,
        remote_pairing::remote_pairing_finish,
        remote_pairing::remote_pairing_cancel,
        remote_host_make,
        remote_host_sign,
        remote_keys_touch_device,
        remote_keys_set_level,
        remote_keys_remove_device,
        machine_keys_read,
        machine_pairing,
        machine_passkey_make,
        machine_keys_add,
        machine_passkey_sign,
        machine_keys_road,
        machine_keys_remove,
        machine_keys_spend,
        term_link::term_link_take,
        chat_link::chat_link_take,
        disk::disk_watch,
        turn_files::turn_files_take,
        turn_files::turn_files_end,
        turn_files::turn_files_preview,
        turn_files::turn_files_restore,
        turn_files::turn_files_settle,
        turn_files::turn_files_back_preview,
        turn_files::turn_files_bring_back,
        turn_files::turn_files_forget,
        turn_files::turn_files_prune,
        outpost::outpost_status,
        outpost::outpost_signed_in,
        outpost::outpost_signed_out,
        outpost::outpost_run,
        outpost::outpost_register,
        voice::voice_status,
        voice::voice_listen,
        voice::voice_stop,
        computer::computer_status,
        computer::computer_open,
        computer::computer_job_status,
        computer::computer_job_listen,
        computer::computer_stop,
        computer::computer_redirect,
        folder_read::folder_probe,
        photo_read_grant::photo_read_capability,
        photo_read_grant::photo_read_grant_issue,
        photo_read_grant::photo_read_grant_consume,
        photo_read_grant::photo_read_grant_revoke,
        disputes::dispute_sync_roles,
        disputes::dispute_list,
        disputes::dispute_get,
        disputes::dispute_save,
        disputes::dispute_mark_reminded,
        disputes::dispute_delete,
        dispute_evidence::dispute_pick_evidence,
        dispute_evidence::dispute_remove_evidence,
        dispute_evidence::dispute_delete_evidence_files,
        dispute_evidence::dispute_dismiss_retention,
        dispute_evidence::dispute_open_case_folder,
        computer::snap::snapshot_settings,
        computer::snap::snapshot_set,
        computer::snap::snapshot_listen,
        computer::snap::snapshot_cleared,
        threads_mcp::threads_mcp_settings,
        threads_mcp::threads_mcp_set,
        threads_mcp::threads_mcp_listen,
        threads_mcp::threads_mcp_reply,
        tailscale::tailscale_state,
        simulators::simulators_found,
        simulators::simulators_versions,
        simulators::simulators_list,
        simulators::simulators_start,
        simulators::simulators_stop,
        simulators::simulators_erase,
        simulators::simulators_picture,
        simulators::simulators_input,
        remote_sim_acts::views::remote_sim_holds,
        local_door::local_door_on,
        local_door::local_door_off,
        local_door::local_door_devices,
        local_door::local_door_status,
        local_door::local_door_message,
        local_door::local_door_close,
        local_socket::local_connect,
        local_socket::local_send,
        local_socket::local_disconnect,
        remote_door::tailscale_door_on,
        remote_door::tailscale_door_off,
        remote_door::door_devices,
        remote_door::door_status,
        remote_door::door_message,
        remote_door::door_close
    ];
    answer(invoke)
}

#[cfg(test)]
mod tests {
    use super::{allowed_external, past_home_in};

    /// Item 394: every own-key command answers the main window alone before doing any work, and `own_key_save` wraps
    /// `key` in `Zeroizing` before any fallible check so even a refused call wipes it (S3).
    #[test]
    fn only_the_main_window_reaches_own_key_commands() {
        let src = include_str!("lib.rs");
        for command in [
            "async fn own_key_status(",
            "async fn own_key_connections(",
            "async fn own_key_consents(",
            "async fn own_key_save_box(",
            "async fn own_key_cancel_save(",
            "async fn own_key_save(",
            "async fn own_key_clear(",
            "async fn own_key_test(",
            "async fn own_key_chat(",
            "async fn own_key_stop(",
            "async fn own_key_usage(",
            "async fn own_key_set_limit(",
            "async fn own_key_bump_today(",
            "async fn own_key_local_scan(",
            "async fn own_key_local_save(",
            "async fn own_key_set_level(",
            "async fn own_key_tryout(",
        ] {
            let body = &src[src.find(command).unwrap()..];
            let body = &body[..body.find("\n}\n").unwrap()];
            let check = body
                .find("main_window_only(webview.label())?;")
                .unwrap_or_else(|| panic!("{command} does not check main_window_only"));
            if let Some(work) = body.find("spawn_blocking").or_else(|| body.find("shell.own_key.stop")) {
                assert!(check < work, "{command} runs work before main_window_only");
            }
            if command == "async fn own_key_save(" || command == "async fn own_key_save_box(" {
                let wrap = body.find("Zeroizing::new(key)").expect("save command wraps key in Zeroizing");
                assert!(wrap < check, "{command} must wrap key in Zeroizing before main_window_only");
            }
        }
    }

    /// Item 263c: the ACP registry card's keys (`acp_env_save`, `acp_env_remove`, `acp_env_kept`) answer the main window
    /// alone; each handler calls this check first.
    #[test]
    fn only_the_main_window_reaches_a_registry_agents_keys() {
        use super::main_window_only;
        assert_eq!(main_window_only(super::MAIN), Ok(()));
        for label in ["secondary", "outpost", "preview", "main-forged", "Main", ""] {
            assert_eq!(main_window_only(label), Err("main_only".into()), "{label}");
        }
        let src = include_str!("lib.rs");
        for command in ["async fn acp_env_save(", "async fn acp_env_remove(", "async fn acp_env_kept("] {
            let body = &src[src.find(command).unwrap()..];
            let body = &body[..body.find("\n}\n").unwrap()];
            let check = body.find("main_window_only(webview.label())?;").unwrap_or_else(|| panic!("{command} does not check its window"));
            assert!(check < body.find("spawn_blocking").unwrap(), "{command} checks its window after the keychain call");
        }
    }

    /// Both MCP draft handlers must check the window before reading the draft or starting work.
    #[test]
    fn only_the_main_window_can_check_or_save_mcp_servers() {
        let src = include_str!("lib.rs");
        for command in ["async fn mcp_servers_check(", "async fn mcp_servers_save("] {
            let body = &src[src.find(command).unwrap()..];
            let body = &body[..body.find("\n}\n").unwrap()];
            let guard = body.find("main_window_only(webview.label()).map_err(|_| mcp_servers::Refusal::failed())?;").unwrap();
            assert!(guard < body.find("mcp_servers::read_draft").unwrap(), "{command} reads the draft before checking the caller");
            assert!(guard < body.find("spawn_blocking").unwrap(), "{command} starts work before checking the caller");
        }
    }

    /// Item 355, call 5: a mode that skips every ask is taken from the main window alone, in `chat_start` and `chat_input` both,
    /// whichever agent the call names or none; every other mode passes this check as before.
    #[test]
    fn only_the_main_window_sets_a_mode_that_skips_every_ask() {
        use super::skip_from_label;
        for label in ["secondary", "outpost", "preview", "main-forged", "Main", ""] {
            for (agent, mode) in [("claude", "bypassPermissions"), ("codex", "full-access"), ("", "bypassPermissions"), ("", "full-access")] {
                let e = skip_from_label(label, agent, Some(mode)).unwrap_err();
                assert!(e.contains("only from the lane's own approval menu in the main window"), "{label} {agent} {mode}: {e}");
            }
            for (agent, mode) in [("claude", "auto"), ("codex", "auto"), ("claude", "default"), ("codex", "bypassPermissions"), ("", "plan")] {
                assert_eq!(skip_from_label(label, agent, Some(mode)), Ok(()), "{label} {agent} {mode}");
            }
            assert_eq!(skip_from_label(label, "claude", None), Ok(()));
        }
        for (agent, mode) in [("claude", "bypassPermissions"), ("codex", "full-access"), ("", "full-access")] {
            assert_eq!(skip_from_label("main", agent, Some(mode)), Ok(()));
        }
    }

    /// Item 356, call 6: Buddy's chat starts in Bypass only for a call from the main window; every other webview is refused with
    /// the reason, and a start with no mode, or Ask, is anyone's as before.
    #[test]
    fn only_the_main_window_starts_buddys_chat_in_bypass() {
        use super::buddy_bypass_from;
        for label in ["secondary", "outpost", "preview", "main-forged", "Main", ""] {
            let e = buddy_bypass_from(label, Some("bypassPermissions")).unwrap_err();
            assert!(e.contains("only from this chat's own approval menu in the main window"), "{label}: {e}");
            assert_eq!(buddy_bypass_from(label, None), Ok(false));
            assert_eq!(buddy_bypass_from(label, Some("default")), Ok(false));
        }
        assert_eq!(buddy_bypass_from("main", Some("bypassPermissions")), Ok(true));
        assert_eq!(buddy_bypass_from("main", None), Ok(false));
    }

    /// Rule S12: the page reaches the terminal helper by a read-only status and by one stop that names a count (item 153i),
    /// and otherwise only by item 153f's adoption, switch and quit answer, and by no other command: Stop everything and a
    /// degraded helper's Restart are the same `daemon_stop`. A command added for the helper fails here until this list,
    /// `term_daemon/page.rs`'s and docs/terminal-daemon.md change together.
    #[test]
    fn s12_the_page_reaches_the_helper_only_by_a_status_and_one_named_stop() {
        let daemon: Vec<String> = command_names().into_iter().filter(|n| n.contains("daemon")).collect();
        assert_eq!(daemon, ["daemon_status", "daemon_adopt", "daemon_stop", "daemon_set", "daemon_quit"]);
        assert_eq!(daemon.iter().filter(|n| n.contains("stop")).count(), 1, "one way to end the helper's programs");
    }

    #[test]
    fn machine_status_command_reads_the_shell_and_serializes_only_status() {
        use tauri::Manager;
        struct Login;
        impl crate::run_as_machine::LoginItem for Login {
            fn status(&self) -> crate::run_as_machine::LoginState { crate::run_as_machine::LoginState::RequiresApproval }
            fn register(&mut self) -> Result<(), ()> { panic!("a read must not register") }
            fn unregister(&mut self) -> Result<(), ()> { panic!("a read must not unregister") }
        }
        struct Power;
        impl crate::power::Backend for Power {
            fn hold(&mut self) -> bool { true }
            fn release(&mut self) {}
        }
        let app = tauri::test::mock_builder()
            .manage(crate::run_as_machine::Machine::new(None, Box::new(Login), Box::new(|| false)))
            .manage(crate::power::Power::start_with(Power))
            .build(tauri::generate_context!(test = true)).unwrap();
        let _main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        app.state::<crate::power::Power>().busy(true, false);
        let status = super::machine_status(app.handle().clone()).unwrap();
        assert_eq!(serde_json::to_value(status).unwrap(), serde_json::json!({
            "on": false, "loginItem": "requiresApproval", "keepAwake": { "enabled": true, "held": true }, "hidden": false,
            "helper": { "enabled": false, "state": "off", "version": null, "sessions": 0, "quit": "ask", "held": [], "health": "unknown" }
        }));
        app.state::<crate::power::Power>().quit();
    }

    #[test]
    fn a_session_account_whose_folder_is_gone_is_not_read_elsewhere() {
        let home = std::env::temp_dir().join(format!("manut-past-home-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let work = home.join(".manut").join("accounts").join("claude").join("work");
        std::fs::create_dir_all(&work).unwrap();
        let none = |_: &str| None;
        // the account it ran with, while its folder is there
        assert_eq!(past_home_in(&home, "claude", Some("work"), &none), Ok(work.clone()));
        // gone: an error, not the home new sessions use
        assert_eq!(past_home_in(&home, "claude", Some("gone"), &none), Err("its account folder is gone".to_string()));
        std::fs::remove_dir_all(&work).unwrap();
        assert_eq!(past_home_in(&home, "claude", Some("work"), &none), Err("its account folder is gone".to_string()));
        // "This computer", or none saved: the CLI's own home
        assert_eq!(past_home_in(&home, "claude", Some("default"), &none), Ok(home.join(".claude")));
        assert_eq!(past_home_in(&home, "codex", None, &none), Ok(home.join(".codex")));
        assert!(past_home_in(&home, "grok", None, &none).is_err());
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn only_the_relay_flag_as_the_first_argument_skips_the_app() {
        let args = |a: &[&str]| a.iter().map(std::ffi::OsString::from).collect::<Vec<_>>();
        for other in [&["manut"][..], &["manut", "manut://terminal/abcdefgh23"], &["manut", "--statusline-relayx"], &["manut", "x", "--statusline-relay"]] {
            assert_eq!(super::statusline_relay(&args(other)), None, "{other:?}");
        }
    }

    #[test]
    fn opens_thread_links_and_a_lookalike_only_as_a_web_page() {
        assert!(allowed_external("slack://channel?team=T1&id=C1&thread_ts=1.2"));
        assert!(allowed_external("https://discord.com/channels/1/2"));
        // a lookalike is an ordinary web link: it opens in the browser, never in the Discord app
        assert!(allowed_external("https://evil.example/discord.com/channels/1"));
        assert_eq!(super::discord_app_url("https://evil.example/discord.com/channels/1"), None);
        assert!(!allowed_external("slack://open?team=T1"));
        assert!(!allowed_external("discord://evil.example/channels/1"));
        assert!(!allowed_external("file:///etc/passwd"));
        assert!(!allowed_external("https://discord.com/channels/1 --args"));
        assert!(!allowed_external("javascript:alert(1)"));
    }

    #[test]
    fn opens_a_github_pull_request_and_nothing_else_on_github() {
        assert!(allowed_external("https://github.com/rlaope/oh-my-hermes/pull/2746"));
        assert!(allowed_external("https://github.com/o-1/r_e.po/pull/1"));
        for bad in [
            "https://github.com/rlaope/oh-my-hermes/pull/2746/files",
            "https://github.com/rlaope/oh-my-hermes/pull/2746?x=1",
            "https://github.com/rlaope/oh-my-hermes/issues/2746",
            "https://github.com/rlaope/oh-my-hermes/pull/",
            "https://github.com/rlaope/oh-my-hermes/pull/27x",
            "https://github.com/rlaope/../pull/1",
            "https://github.com/_x/r/pull/1",
            "https://github.com.evil.example/o/r/pull/1",
            "http://github.com/o/r/pull/1",
            "https://github.com/o/r/pull/1 --args",
            "https://github.com/settings/tokens",
        ] {
            assert!(!super::github_pr_url(bad), "{bad}");
        }
        // a plan node's PR page is also a web link, so a chip opens the same address
        assert!(allowed_external("https://github.com/rlaope/oh-my-hermes/pull/2746/files"));
    }

    #[test]
    fn opens_web_links_from_link_chips_and_nothing_else() {
        assert!(allowed_external("https://github.com/rlaope/oh-my-hermes/pull/2657"));
        assert!(allowed_external("https://sionicai.slack.com/archives/C0BLC924P1P/p1794195216893139"));
        assert!(allowed_external("http://example.com"));
        assert!(allowed_external("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=83s"));
        assert!(!allowed_external("https://github.com@evil.io/x"));
        assert!(!allowed_external("https://user:pw@example.com/"));
        assert!(!allowed_external("https:///etc/passwd"));
        assert!(!allowed_external("https://"));
        assert!(!allowed_external("ftp://example.com/x"));
        assert!(!allowed_external("vscode://file/etc/passwd"));
        assert!(!allowed_external("https://example.com/a b"));
        assert!(!allowed_external("https://example.com/\nx"));
        assert!(!allowed_external("HTTPS://example.com/"));
        assert!(!allowed_external("https:\\\\evil.io\\x"));
    }

    /// The names of the commands the page may call, as `commands` lists them (the last part of each path).
    fn command_names() -> Vec<String> {
        let src = include_str!("lib.rs");
        let list = &src[src.find("fn commands(").unwrap()..];
        let list = &list[list.find("generate_handler![").unwrap() + "generate_handler![".len()..];
        let list = &list[..list.find("];").unwrap()];
        list.split(',').map(str::trim).filter(|s| !s.is_empty()).map(|s| s.rsplit("::").next().unwrap().to_string()).collect()
    }

    type MockApp = (tauri::App<tauri::test::MockRuntime>, tauri::WebviewWindow<tauri::test::MockRuntime>, std::sync::Arc<std::sync::Mutex<Vec<String>>>);

    /// The app's own capabilities and config (tauri.conf.json, capabilities/), in Tauri's mock runtime, with a stand-in for
    /// every command that answers `ran` and notes its name, and the app's window, which the capability names (a mock build
    /// makes no window of the config's).
    fn mock_app() -> MockApp {
        let ran = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let noted = ran.clone();
        let app = tauri::test::mock_builder()
            .invoke_handler(move |invoke| {
                noted.lock().unwrap().push(invoke.message.command().to_string());
                invoke.resolver.resolve("ran");
                true
            })
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let main = tauri::WebviewWindowBuilder::new(&app, super::MAIN, Default::default()).build().unwrap();
        (app, main, ran)
    }

    #[test]
    fn a_framed_pages_call_reaches_no_command_or_plugin_of_the_app() {
        use tauri::ipc::{CallbackFn, InvokeBody};
        use tauri::webview::InvokeRequest;
        let (_app, main, ran) = mock_app();
        // What Tauri's own `on_message` answers a call from a page at `origin`: the origin it was asked from is the frame's
        // own (wry reads the frame of a message, WebKit sends the frame's Origin with an ipc:// request), and the call
        // carries the key, which a framed page never has on macOS and Linux (Tauri's scripts are the main frame's alone),
        // so this is the next check: the one a page that somehow had the key would meet.
        let call = |cmd: &str, origin: &str| {
            tauri::test::get_ipc_response(
                &main,
                InvokeRequest {
                    cmd: cmd.into(),
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: origin.parse().unwrap(),
                    body: InvokeBody::default(),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.to_string(),
                },
            )
        };
        let names = command_names();
        assert!(names.len() >= 90, "{}", names.len());
        for name in ["preview_open", "preview_start", "open_external", "api_request", "api_stream", "api_stream_stop", "chat_start"] {
            assert!(names.iter().any(|n| n == name), "{name}");
        }
        // The app's own page reaches each command and a core plugin: the refusals below are the origin's alone.
        for name in &names {
            assert!(call(name, "tauri://localhost").is_ok(), "{name}");
        }
        assert!(call("plugin:app|version", "tauri://localhost").is_ok());
        assert_eq!(ran.lock().unwrap().len(), names.len());
        // A page at a preview's address, framed or not, reaches none of them and no plugin: no capability names a remote page.
        let plugins = ["plugin:app|version", "plugin:event|listen", "plugin:event|emit", "plugin:window|show", "plugin:window|set_focus",
            "plugin:window|set_badge_count", "plugin:webview|print", "plugin:path|resolve_directory", "plugin:notification|notify",
            "plugin:dialog|open", "plugin:process|restart", "plugin:opener|open_url"];
        for origin in ["http://localhost:5173/", "https://localhost:3000/", "http://127.0.0.1:8080/", "http://[::1]:5173/", "https://example.com/"] {
            for name in names.iter().map(String::as_str).chain(plugins) {
                let refused = call(name, origin).expect_err(name);
                assert!(refused.to_string().contains("not allowed"), "{name} from {origin}: {refused}");
            }
        }
        assert_eq!(ran.lock().unwrap().len(), names.len(), "a refused call ran a command");
        // A debug build's own dev server is the app's page to Tauri: the page never frames the app's own origin
        // (previewFrame.ts `own`), since a frame there would be the app.
        assert!(call("preview_open", "http://localhost:5207/").is_ok());
        // Tauri lets any page with the key fetch a channel's data (FETCH_CHANNEL_DATA_COMMAND skips the check), so only the
        // key keeps a frame from it: on Windows, where every script reaches every frame, the page frames nothing.
        assert_eq!(call("plugin:__TAURI_CHANNEL__|fetch", "http://localhost:5173/").unwrap_err(), serde_json::json!("missing channel id header"));
    }

    /// Item 163n's frame IPC probe: the second window, asked as a page asks, against Tauri's own ACL as the built app resolves it (the
    /// app's capabilities, in the mock runtime) and behind the app's own caller guard (`app_invoke`), with a registration of the shell's.
    /// Its own page reaches the bridge, exactly the thirteen commands below (item 266 added `windows_hear`, the channel its hints come on), and listens for no event, and nothing else of the
    /// app or of any plugin. A page framed in it (the Design pane's preview, a page a link took that frame to) or a page of another
    /// site in it reaches no command and no plugin, the bridge included, and nothing runs. Once the registry has let the window
    /// go, its own page reaches no bridge command either.
    #[test]
    fn frame_ipc_probe_the_second_windows_frames_reach_nothing_and_its_own_page_only_the_bridge() {
        use serde_json::json;
        use tauri::{ipc::{CallbackFn, InvokeBody}, webview::InvokeRequest, Manager};
        let ran = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let noted = ran.clone();
        let app = tauri::test::mock_builder()
            .manage(super::windows::Windows::default())
            .invoke_handler(move |invoke| super::app_invoke(invoke, |invoke| {
                noted.lock().unwrap().push(invoke.message.command().to_string());
                invoke.resolver.resolve("ran");
                true
            }))
            .build(tauri::generate_context!(test = true))
            .unwrap();
        app.state::<super::windows::Windows>().0.lock().unwrap().register_secondary(super::windows::Target::Lane { lane_id: "lane-a".into() }).unwrap();
        let secondary = tauri::WebviewWindowBuilder::new(&app, super::windows::SECONDARY, Default::default()).build().unwrap();
        let call = |cmd: &str, origin: &str, body: serde_json::Value| {
            tauri::test::get_ipc_response(&secondary, InvokeRequest {
                cmd: cmd.into(), callback: CallbackFn(0), error: CallbackFn(1), url: origin.parse().unwrap(),
                body: InvokeBody::Json(body), headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
            })
        };
        // a refusal by the ACL or by the caller guard; anything else let the call through, however the command then ended
        let refused = |result: Result<tauri::ipc::InvokeResponseBody, serde_json::Value>| result.err().is_some_and(|e| e.to_string().contains("not allowed"));
        // What the window's own page may call, written out here and not read from `BRIDGE_COMMANDS`, so a command added there is a
        // deliberate change of this list too.
        let mut reaches = vec!["windows_bootstrap", "windows_snapshot", "windows_enqueue", "windows_receipt", "windows_focus", "windows_hint", "windows_hear",
            "windows_publish", "windows_drain", "windows_complete", "windows_forget", "windows_menu_take", "windows_close_self"];
        reaches.sort();
        let mut bridge = super::windows::BRIDGE_COMMANDS.to_vec();
        bridge.sort();
        assert_eq!(bridge, reaches);
        // and since item 221b the core's two reads, which `core_subscribe` narrows to the lane the window shows; since item 221c the
        // journal's older pages of that lane alone and the answer to its asks, bound to it, its display and the ask's generation; since
        // item 221d a send and a stop of that lane, bound to it and its display; since item 221e the read of its held messages and the
        // taking back of one, bound the same way; since item 221j the read of its running turn's streamed words, bound the same way
        assert_eq!(super::windows::CORE_WINDOW_COMMANDS, ["core_hello", "core_subscribe", "journal_read", "core_lane_answer", "core_lane_send", "core_lane_stop", "core_lane_held", "core_lane_unsend", "core_lane_stream"]);
        reaches.extend(["core_hello", "core_subscribe", "journal_read", "core_lane_answer", "core_lane_send", "core_lane_stop", "core_lane_held", "core_lane_unsend", "core_lane_stream"]);
        reaches.sort();
        let listen = ("plugin:event|listen", json!({"event": "windows-changed", "target": {"kind": "Any"}, "handler": 7}));
        // every plugin a page could name: the core ones `core:default` would grant, and the ones main's own file grants
        let plugins = [
            ("plugin:event|emit", json!({"event": "threads-mcp-call", "payload": {"id": "forged"}})),
            ("plugin:event|emit_to", json!({"target": {"kind": "AnyLabel", "label": "main"}, "event": "windows-changed", "payload": null})),
            ("plugin:event|unlisten", json!({"event": "windows-changed", "eventId": 1})),
            ("plugin:app|version", json!({})), ("plugin:app|name", json!({})), ("plugin:app|app_hide", json!({})),
            ("plugin:window|show", json!({"label": "main"})), ("plugin:window|set_focus", json!({"label": "main"})),
            ("plugin:window|unminimize", json!({"label": "main"})), ("plugin:window|set_badge_count", json!({"value": 1})),
            ("plugin:window|set_title", json!({"label": "main", "value": "x"})), ("plugin:window|close", json!({"label": "main"})),
            ("plugin:window|destroy", json!({"label": "main"})), ("plugin:window|create", json!({})),
            ("plugin:webview|create_webview_window", json!({})), ("plugin:webview|print", json!({})), ("plugin:webview|webview_close", json!({})),
            ("plugin:path|resolve_directory", json!({})), ("plugin:menu|new", json!({})), ("plugin:tray|new", json!({})),
            ("plugin:image|new", json!({})), ("plugin:resources|close", json!({})),
            ("plugin:notification|notify", json!({})), ("plugin:dialog|open", json!({})), ("plugin:process|restart", json!({})),
            ("plugin:process|exit", json!({})), ("plugin:updater|check", json!({})), ("plugin:opener|open_url", json!({"url": "https://example.com/"})),
        ];
        let names = command_names();
        assert!(names.len() >= 90, "{}", names.len());
        // Its own page: the bridge runs, and every other command and plugin, `listen` included since item 266, is refused, whatever the body claims.
        let own = "tauri://localhost";
        for name in &names {
            let result = call(name, own, json!({"label": "main", "owner": true}));
            if reaches.contains(&name.as_str()) {
                assert!(result.is_ok(), "own page: {name}");
            } else {
                assert_eq!(result.unwrap_err(), json!("not allowed"), "own page: {name}");
            }
        }
        assert!(refused(call(listen.0, own, listen.1.clone())), "its own page is given no listen: its hints come on a channel");
        for (cmd, body) in &plugins {
            assert!(refused(call(cmd, own, body.clone())), "own page: {cmd}");
        }
        let mut seen = ran.lock().unwrap().clone();
        seen.sort();
        assert_eq!(seen, reaches);
        // A frame in it, or another site's page: nothing at all, and nothing runs.
        for origin in ["http://localhost:5173/", "https://localhost:3000/", "http://127.0.0.1:8080/", "http://[::1]:5173/", "https://example.com/"] {
            for name in &names {
                assert!(refused(call(name, origin, json!({}))), "{name} from {origin}");
            }
            for (cmd, body) in plugins.iter().chain(std::iter::once(&listen)) {
                assert!(refused(call(cmd, origin, body.clone())), "{cmd} from {origin}");
            }
        }
        assert_eq!(ran.lock().unwrap().len(), reaches.len(), "a refused call ran a command");
        // Tauri lets a page with the key fetch a channel's data without asking the ACL, so only the key keeps a frame from it, as in main.
        assert_eq!(call("plugin:__TAURI_CHANNEL__|fetch", "http://localhost:5173/", json!({})).unwrap_err(), json!("missing channel id header"));
        // Let go by the registry (returned, closed, or its owner gone): its own page reaches no bridge command. A capability names a label,
        // so the ACL still lets it listen; the shell closes the window, and a hint carries nothing.
        app.state::<super::windows::Windows>().0.lock().unwrap().revoke_secondary();
        for name in &reaches {
            assert_eq!(call(name, own, json!({})).unwrap_err(), json!("not allowed"), "revoked: {name}");
        }
        assert_eq!(ran.lock().unwrap().len(), reaches.len());
    }

    #[test]
    fn the_app_window_guard_cancels_another_site_in_both_app_windows_and_leaves_the_outpost_to_its_own() {
        use tauri::plugin::Plugin;
        let (app, main, _) = mock_app();
        let secondary = tauri::WebviewWindowBuilder::new(&app, super::windows::SECONDARY, Default::default()).build().unwrap();
        let outpost = tauri::WebviewWindowBuilder::new(&app, "outpost", Default::default()).build().unwrap();
        assert!(crate::outpost::is_outpost_webview(outpost.label()));
        let mut guard = super::app_window_guard::<tauri::test::MockRuntime>();
        let url = |u: &str| tauri::Url::parse(u).unwrap();
        // Both windows are held to the same rule, by their label: the secondary has no registration in this app, and is held all the same.
        for window in [&main, &secondary] {
            for ok in ["tauri://localhost", "http://localhost:5173/checkout", "about:blank"] {
                assert!(guard.on_navigation(window.as_ref(), &url(ok)), "{}: {ok}", window.label());
            }
            for bad in ["https://example.com/", "http://192.168.1.5:5173/", "tauri://evil.example/", "file:///etc/passwd", "manut://terminal/1",
                "http://localhost.evil.example/", "tauri://localhost.evil.example/"] {
                assert!(!guard.on_navigation(window.as_ref(), &url(bad)), "{}: {bad}", window.label());
            }
        }
        // the outpost's window shows the shop's sites: its own guard decides, and this one lets it be
        assert!(guard.on_navigation(outpost.as_ref(), &url("https://example.com/")));
        // Making the windows' webviews puts the frame hook on the app's two only; in the mock runtime there is no WKWebView,
        // so this shows only that it does not fail for any of the three.
        for window in [&main, &secondary, &outpost] {
            guard.webview_created(window.as_ref().clone());
        }
    }

    /// The frame hook's decision for the app's windows (item 269): the window held to the app's pages, a frame to loopback
    /// ones, an address it could not read refused, and the dev server's origin named only in a debug build.
    #[test]
    fn the_app_windows_frame_hook_tells_the_window_from_its_frames() {
        use crate::frame_hook::Navigating::{Frame, Page};
        let url = |u: &str| tauri::Url::parse(u).unwrap();
        let dev = super::app_dev_origin(Some(&url("http://localhost:5207")));
        assert_eq!(dev.as_deref(), if cfg!(debug_assertions) { Some("http://localhost:5207") } else { None });
        assert_eq!(super::app_dev_origin(None), None);
        let decide = super::app_window_decide(Some("http://localhost:5207".to_owned()));
        assert!(decide(Some(&url("tauri://localhost/")), Page));
        assert!(decide(Some(&url("http://localhost:5207/")), Page));
        assert!(!decide(Some(&url("http://localhost:5173/")), Page), "a preview's page never takes the window");
        assert!(decide(Some(&url("http://localhost:5173/")), Frame));
        assert!(decide(Some(&url("about:srcdoc")), Frame));
        assert!(!decide(Some(&url("tauri://localhost/")), Frame), "the app's own page never loads in a frame");
        assert!(!decide(Some(&url("http://localhost:5207/")), Frame), "nor the dev server that serves it");
        assert!(!decide(Some(&url("https://example.com/")), Frame));
        assert!(!decide(Some(&url("https://example.com/")), Page));
        assert!(!decide(None, Page));
        assert!(!decide(None, Frame));
    }

    /// The guard, the window-event hook and the command that makes the secondary only work if `run` installs them; a mock runtime
    /// builds none of `run`, so its source is read.
    #[test]
    fn run_installs_the_guard_the_hook_and_the_command_and_builds_main_through_the_one_builder() {
        // main's to call: the caller guard gives a registered secondary only the bridge, and none of these is on it (item 163g adds the
        // two that give the display back and read it, and item 163l the two that bring a window forward)
        // and, since item 163p, the two that hand main's page a program's call and a snapshot on a channel it made, and since the lead's
        // review of 163n the one that hands it dictation's words on one, and since item 377 the two main's page tells of a deliberate
        // sign-out, so a press read before it is never handed to the page and a window's held message never goes to a later sign-in
        for owner_only in ["windows_open_secondary", "windows_close_secondary", "windows_display", "windows_take_carried", "windows_focus_target", "windows_focus_main", "threads_mcp_listen", "snapshot_listen", "snapshot_cleared", "core_lane_cleared", "voice_listen", "computer_job_status", "computer_job_listen", "computer_stop", "computer_redirect"] {
            assert!(command_names().iter().any(|n| n == owner_only), "{owner_only} is not wired");
            assert!(!super::windows::BRIDGE_COMMANDS.contains(&owner_only), "{owner_only} is on the bridge");
        }
        let source = include_str!("lib.rs");
        let run = &source[source.find("pub fn run()").unwrap()..source.find("const MAIN: &str").unwrap()];
        assert_eq!(run.matches(".plugin(app_window_guard())").count(), 1);
        assert_eq!(run.matches("windows::window_event(window, event);").count(), 1);
        assert_eq!(run.matches("design_mode::main_window(app)?;").count(), 1);
        assert_eq!(run.matches(".invoke_handler(move |invoke| app_invoke(invoke, commands))").count(), 1);
        // no window of the app is built here: `setup` makes main through the one builder, and the secondary has its own command
        assert!(!run.contains("WebviewWindowBuilder"));
    }

    #[test]
    fn the_navigation_guard_names_the_apps_two_windows_exactly() {
        for app_window in ["main", "secondary"] {
            assert!(super::windows::is_app_window(app_window), "{app_window}");
        }
        for other in ["outpost", "unknown", "secondary-2", "main-forged", "Secondary", "MAIN", "main ", ""] {
            assert!(!super::windows::is_app_window(other), "{other:?}");
        }
        assert_eq!(super::windows::SECONDARY, "secondary");
    }

    /// The page's grants: one capability file for each of the app's two windows, and nothing else. Main has exactly the nine
    /// permissions it had before the second window existed. The secondary (item 163o) may only listen for the shell's hints: no
    /// `emit`, since an event does not say who sent it (before item 163p main's handler of `threads-mcp-call` took one as a real call
    /// from a program; the door's calls and the snapshot now go by a channel main's page made, so no event of that name is heard
    /// by anyone), no `unlisten` (item 163p), since Tauri's `unlisten_js` removes an id from every window's listeners and the ids come
    /// from one app-wide counter, so a script bug there could remove main's (Tauri drops a closed window's listeners itself), and no
    /// window, dialog, notification, process or updater permission, which only main's own page uses. A permission added for either
    /// window, a third label, a pattern, a `webviews` or `remote` key, one window named by both files or a third capability file
    /// fails here, so a grant is a deliberate change of this list and not a side effect.
    #[test]
    fn two_capabilities_name_one_window_each_and_the_secondary_may_only_listen() {
        use serde_json::json;
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut files: Vec<String> = std::fs::read_dir(root.join("capabilities")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        files.sort();
        assert_eq!(files, ["default.json", "secondary.json"]);
        let read = |file: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(root.join("capabilities").join(file)).unwrap()).unwrap() };
        for (file, identifier, window) in [("default.json", "default", "main"), ("secondary.json", "secondary", "secondary")] {
            let capability = read(file);
            let keys: std::collections::BTreeSet<&str> = capability.as_object().unwrap().keys().map(String::as_str).collect();
            assert_eq!(keys, std::collections::BTreeSet::from(["identifier", "permissions", "windows"]), "{file}");
            assert_eq!(capability["identifier"], identifier, "{file}");
            assert_eq!(capability["windows"], json!([window]), "{file}");
        }
        // The nine permissions the file held before item 163f, in their order: no `*`, no window creation, no shell or file system.
        assert_eq!(read("default.json")["permissions"], json!([
            "core:default", "notification:default", "dialog:allow-open", "process:allow-restart", "updater:default",
            "core:window:allow-set-badge-count", "core:window:allow-unminimize", "core:window:allow-show", "core:window:allow-set-focus",
        ]));
        // The page of the second window is granted nothing of Tauri's plugins (item 266): the shell's hints reach it on a channel the page gave
        // `windows_hear`, which is a command of the app's own, so it needs no grant to listen for events (item 163p's one grant is gone).
        assert_eq!(read("secondary.json")["permissions"], json!([]));
        // Nothing in tauri.conf.json adds a capability of its own either.
        let config: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(root.join("tauri.conf.json")).unwrap()).unwrap();
        assert!(config["app"]["security"].get("capabilities").is_none());
        assert!(config["app"].get("withGlobalTauri").is_none());
    }

    /// What Tauri's own ACL makes of those files (the same resolution the built app uses, in the mock runtime), asked as a page asks
    /// it: the secondary may not listen (item 266: its hints come on a channel it gives `windows_hear`), may not stop listening (item 163p:
    /// that command removes an id from every window's listeners), and emits nothing, to anyone, and reaches no other plugin command; main is as it was. An event does not say who sent it, so no page
    /// of the second window may put one on the wire, whatever listens for its name.
    #[test]
    fn the_acl_lets_the_secondary_nothing_of_the_event_module() {
        use serde_json::json;
        use tauri::ipc::{CallbackFn, InvokeBody};
        use tauri::webview::InvokeRequest;
        let (app, main, _) = mock_app();
        let secondary = tauri::WebviewWindowBuilder::new(&app, super::windows::SECONDARY, Default::default()).build().unwrap();
        let call = |view: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str, body: serde_json::Value| {
            tauri::test::get_ipc_response(view, InvokeRequest {
                cmd: cmd.into(), callback: CallbackFn(0), error: CallbackFn(1), url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(body), headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
            })
        };
        // A call the ACL refused says so; one it let through ends however the command ends, which is not the ACL's word.
        let refused = |result: Result<tauri::ipc::InvokeResponseBody, serde_json::Value>| result.err().is_some_and(|e| e.to_string().contains("not allowed"));
        let listen = json!({"event": "windows-changed", "target": {"kind": "Any"}, "handler": 7});
        let emit = json!({"event": "threads-mcp-call", "payload": {"id": "forged"}});
        let emit_to = json!({"target": {"kind": "AnyLabel", "label": "main"}, "event": "threads-mcp-call", "payload": {"id": "forged"}});
        for (command, body) in [
            ("plugin:event|listen", listen.clone()),
            // another window's listeners are not the secondary's to remove, whatever id it names (a closed window's are dropped by Tauri)
            ("plugin:event|unlisten", json!({"event": "windows-changed", "eventId": 1})), ("plugin:event|unlisten", json!({"event": "threads-mcp-call", "eventId": 7})),
            ("plugin:event|emit", emit.clone()), ("plugin:event|emit_to", emit_to.clone()),
            ("plugin:app|version", json!({})), ("plugin:window|show", json!({"label": "main"})), ("plugin:window|set_focus", json!({"label": "main"})),
            ("plugin:window|unminimize", json!({"label": "main"})), ("plugin:window|set_badge_count", json!({"value": 1})),
            ("plugin:webview|print", json!({})), ("plugin:path|resolve_directory", json!({})),
            ("plugin:notification|notify", json!({})), ("plugin:dialog|open", json!({})), ("plugin:process|restart", json!({})),
            ("plugin:updater|check", json!({})),
        ] {
            assert!(refused(call(&secondary, command, body)), "the secondary was let reach {command}");
        }
        // main keeps what it had: it emits, to itself and to another window, and reads the app's version
        assert!(!refused(call(&main, "plugin:event|emit", emit)));
        assert!(!refused(call(&main, "plugin:event|emit_to", json!({"target": {"kind": "AnyLabel", "label": "secondary"}, "event": "windows-changed", "payload": null}))));
        assert!(!refused(call(&main, "plugin:event|listen", listen)));
        assert!(!refused(call(&main, "plugin:event|unlisten", json!({"event": "windows-changed", "eventId": 1}))));
        assert!(call(&main, "plugin:app|version", json!({})).is_ok());
    }

    /// The content policies, as they were committed before the second window: the new window serves the same local assets through
    /// Tauri, so it receives the same injection and no source, connection or framing exception is added for it.
    #[test]
    fn the_content_policies_are_the_committed_ones() {
        use serde_json::json;
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let config: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(root.join("tauri.conf.json")).unwrap()).unwrap();
        assert_eq!(config["app"]["security"], json!({
            "csp": {
                "default-src": "'self'",
                "script-src": "'self' 'wasm-unsafe-eval'",
                "style-src": "'self' 'unsafe-inline'",
                "img-src": "'self' data: blob:",
                "media-src": "'self' data: blob:",
                "font-src": "'self' data:",
                "connect-src": "'self' ipc: http://ipc.localhost data: blob: wss://manut.xyz wss://*.manut.xyz wss://*.ts.net:47100",
                "worker-src": "'self' blob:",
                "frame-src": "http://localhost:* https://localhost:*",
                "object-src": "'none'",
                "base-uri": "'self'",
                "form-action": "'none'"
            },
            "devCsp": {
                "default-src": "'self'",
                "script-src": "'self' 'unsafe-inline' 'wasm-unsafe-eval' http://localhost:5207",
                "style-src": "'self' 'unsafe-inline' http://localhost:5207",
                "img-src": "'self' data: blob: http://localhost:5207",
                "media-src": "'self' data: blob:",
                "font-src": "'self' data: http://localhost:5207",
                "connect-src": "'self' ipc: http://ipc.localhost data: blob: http://localhost:5207 ws://localhost:5207 ws://127.0.0.1:* wss://manut.xyz wss://*.manut.xyz wss://*.ts.net:47100",
                "worker-src": "'self' blob:",
                "frame-src": "http://localhost:* https://localhost:*",
                "object-src": "'none'",
                "base-uri": "'self'",
                "form-action": "'none'"
            },
            "dangerousDisableAssetCspModification": ["style-src"]
        }));
        // the one configured window is main, which is made in setup and not by the config; a second window is never configured
        assert_eq!(config["app"]["windows"].as_array().unwrap().len(), 1);
        assert_eq!(config["app"]["windows"][0]["create"], false);
        assert!(config["app"]["windows"][0].get("label").is_none());
        assert!(config["app"]["windows"][0].get("url").is_none());
    }

    #[test]
    fn neither_app_window_can_make_a_window_from_javascript_and_no_other_label_has_a_grant() {
        use tauri::ipc::{CallbackFn, InvokeBody};
        use tauri::webview::InvokeRequest;
        let (app, main, _ran) = mock_app();
        let secondary = tauri::WebviewWindowBuilder::new(&app, "secondary", Default::default()).build().unwrap();
        let unknown = tauri::WebviewWindowBuilder::new(&app, "unknown", Default::default()).build().unwrap();
        let outpost = tauri::WebviewWindowBuilder::new(&app, "outpost", Default::default()).build().unwrap();
        let call = |view: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str| {
            tauri::test::get_ipc_response(view, InvokeRequest {
                cmd: cmd.into(), callback: CallbackFn(0), error: CallbackFn(1), url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::default(), headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.to_string(),
            })
        };
        let refused = |view, cmd: &str| call(view, cmd).expect_err(cmd).to_string().contains("not allowed");
        // Anything but Tauri's own refusal means the capability let the call through: a call with no arguments, or to a plugin this mock
        // does not hold, may fail after that, but not as "not allowed".
        let granted = |view, cmd: &str| call(view, cmd).map(|_| true).unwrap_or_else(|e| !e.to_string().contains("not allowed"));
        // what main's file grants reaches main; the second window has a file of its own since item 163o and is given only what its page uses,
        // which since item 266 is nothing: its hints come on a channel (`the_acl_lets_the_secondary_nothing_of_the_event_module` asks what it
        // is refused, which includes listening and, since item 163p, stopping to listen)
        assert!(call(&main, "plugin:app|version").is_ok());
        for cmd in ["plugin:window|show", "plugin:window|set_focus", "plugin:window|unminimize", "plugin:window|set_badge_count",
            "plugin:event|listen", "plugin:event|emit", "plugin:notification|notify", "plugin:dialog|open", "plugin:updater|check"] {
            assert!(granted(&main, cmd), "main: {cmd}");
        }
        for cmd in ["plugin:event|listen", "plugin:app|version", "plugin:window|show", "plugin:window|set_focus", "plugin:window|unminimize", "plugin:window|set_badge_count",
            "plugin:event|unlisten", "plugin:event|emit", "plugin:event|emit_to", "plugin:notification|notify", "plugin:dialog|open", "plugin:updater|check"] {
            assert!(refused(&secondary, cmd), "secondary: {cmd}");
        }
        // Window creation, closing and destruction, other plugins' commands and anything the file never named: refused to both.
        // A page cannot make a window, so a window of the shell's own making only ever comes from the Rust side.
        for view in [&main, &secondary] {
            for cmd in ["plugin:webview|create_webview_window", "plugin:webview|create_webview", "plugin:window|create", "plugin:window|close",
                "plugin:window|destroy", "plugin:webview|webview_close", "plugin:opener|open_url", "plugin:fs|read_file", "plugin:shell|open",
                "plugin:global-shortcut|register", "plugin:process|exit", "plugin:path|not_a_command"] {
                assert!(refused(view, cmd), "{}: {cmd}", view.label());
            }
        }
        // A label the file does not name has no grant at all, not even what both app windows have.
        for view in [&unknown, &outpost] {
            for cmd in ["plugin:app|version", "plugin:window|show", "plugin:event|listen", "plugin:webview|create_webview_window"] {
                assert!(refused(view, cmd), "{}: {cmd}", view.label());
            }
        }
    }

    #[test]
    fn the_windows_that_show_other_pages_never_call_a_command_by_name_whatever_a_registry_says() {
        // A registry that said yes to every label would still not open the app to them, and is not even asked.
        for isolated in ["outpost", super::preview_view::LABEL] {
            assert!(!super::caller_allowed(isolated, || true), "{isolated}");
            assert!(!super::caller_allowed(isolated, || panic!("the registry was asked about {isolated}")), "{isolated}");
        }
        // The main window needs no registry; any other label is as the registry says.
        assert!(super::caller_allowed(super::MAIN, || panic!("the registry was asked about the main window")));
        assert!(super::caller_allowed("secondary", || true));
        for refused in ["secondary", "unknown", "main-forged", "preview-view-2"] {
            assert!(!super::caller_allowed(refused, || false), "{refused}");
        }
        assert!(!super::caller_allowed("main-forged", || false));
    }

    #[test]
    fn window_caller_guard_denies_every_raw_command_to_unregistered_labels() {
        use tauri::ipc::{CallbackFn, InvokeBody};
        use tauri::webview::InvokeRequest;
        let ran = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let noted = ran.clone();
        let app = tauri::test::mock_builder()
            .invoke_handler(move |invoke| super::app_invoke(invoke, |invoke| {
                noted.lock().unwrap().push(invoke.message.command().to_string());
                invoke.resolver.resolve("ran");
                true
            }))
            .build(tauri::generate_context!(test = true)).unwrap();
        let names = command_names();
        for label in ["main", "secondary", "outpost", super::preview_view::LABEL, "unknown", "main-forged"] {
            let view = tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
            for name in &names {
                let result = tauri::test::get_ipc_response(&view, InvokeRequest {
                    cmd: name.clone(), callback: CallbackFn(0), error: CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: InvokeBody::Json(serde_json::json!({"label": "main", "sender": "main", "owner": true})),
                    headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
                });
                if label == "main" {
                    assert!(result.is_ok(), "{label}: {name}");
                } else {
                    assert_eq!(result.unwrap_err(), serde_json::json!("not allowed"), "{label}: {name}");
                }
            }
        }
        assert_eq!(ran.lock().unwrap().len(), names.len());
    }

    #[test]
    fn window_caller_guard_allows_only_listed_bridge_commands_to_a_registered_secondary() {
        use tauri::{Manager, ipc::{CallbackFn, InvokeBody}, webview::InvokeRequest};
        let ran = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let noted = ran.clone();
        let app = tauri::test::mock_builder().manage(super::windows::Windows::default())
            .invoke_handler(move |invoke| super::app_invoke(invoke, |invoke| {
                noted.lock().unwrap().push(invoke.message.command().to_string());
                invoke.resolver.resolve("ran"); true
            })).build(tauri::generate_context!(test = true)).unwrap();
        let names = command_names();
        for name in ["chat_input", "shell_start", "session_file_read", "pull_action_settle"] {
            assert!(names.iter().any(|n| n == name), "missing raw command {name}");
        }
        app.state::<super::windows::Windows>().0.lock().unwrap().register_secondary(
            super::windows::Target::Lane { lane_id: "lane-a".into() }).unwrap();
        for label in ["main", "secondary", "outpost", super::preview_view::LABEL, "unknown"] {
            let view = tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
            for name in names.iter().map(String::as_str).chain(["future_raw_command"]) {
                let response = tauri::test::get_ipc_response(&view, InvokeRequest {
                    cmd: name.into(), callback: CallbackFn(0), error: CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(), body: InvokeBody::Json(serde_json::json!({"label":"main", "owner":true})),
                    headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
                });
                // the bridge, and since items 221b and 221c the core's commands a lane's window makes, each narrowed by the command
                // itself to the lane the window shows; every other command is refused
                let secondary_may = super::windows::BRIDGE_COMMANDS.contains(&name) || super::windows::CORE_WINDOW_COMMANDS.contains(&name);
                let expected = label == "main" || (label == "secondary" && secondary_may);
                assert_eq!(response.is_ok(), expected, "{label}: {name}");
            }
        }
        let expected = names.len() + 1 + super::windows::BRIDGE_COMMANDS.len() + super::windows::CORE_WINDOW_COMMANDS.len();
        assert_eq!(ran.lock().unwrap().len(), expected);
        for name in super::windows::BRIDGE_COMMANDS.iter().chain(super::windows::CORE_WINDOW_COMMANDS) { assert!(names.iter().any(|n| n == name), "unwired command {name}"); }
    }

    #[test]
    fn discord_links_go_to_the_app_first() {
        use super::discord_app_url;
        assert_eq!(
            discord_app_url("https://discord.com/channels/1544/1568").as_deref(),
            Some("discord://discord.com/channels/1544/1568")
        );
        assert!(allowed_external(&discord_app_url("https://discord.com/channels/1/2").unwrap()));
        assert_eq!(discord_app_url("slack://channel?team=T1&id=C1"), None);
        assert_eq!(discord_app_url("https://t.me/x"), None);
    }
}
