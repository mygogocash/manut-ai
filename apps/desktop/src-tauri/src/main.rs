#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    // The daemon must enter before AppKit, home adoption or any app thread can start.
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    if let Some(code) = manut_lib::term_daemon::daemon_main(&args) {
        std::process::exit(code);
    }
    // the Mac App Store edition: HOME becomes the person's real home, not the sandbox's container, before any thread or
    // child exists (app_store.rs); the GitHub build does nothing here
    manut_lib::adopt_real_home();
    // a TERMINALS Claude Code's status line runs this binary as a relay: handled before anything of the app starts
    if let Some(code) = manut_lib::terminal_status_relay(&args) {
        std::process::exit(code);
    }
    if let Some(code) = manut_lib::statusline_relay(&args) {
        std::process::exit(code);
    }
    // a chat's Claude Code runs this binary as computer use's MCP server (computer/mcp.rs): also before the app starts
    if let Some(code) = manut_lib::computer_relay(&args) {
        std::process::exit(code);
    }
    // another program runs this binary as the MCP server for the chats the person listed (threads_mcp/relay.rs)
    if let Some(code) = manut_lib::threads_relay(&args) {
        std::process::exit(code);
    }
    // Darwin cannot atomically create close-on-exec pipes or sockets. Prepare the bounded key pipes and client sockets
    // before app workers exist, so no child can inherit a key pipe or a socket that later becomes authenticated.
    manut_lib::term_daemon::prepare_app_spawn();
    manut_lib::run()
}
