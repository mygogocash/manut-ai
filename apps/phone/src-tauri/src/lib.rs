//! Manut AI on the iPhone and iPad (item 240, docs/ios-design.md). The shell is small on purpose: the page is the web
//! app's Your Mac pages, and the phone channel runs in the page with Web Crypto, as it does in the browser. The shell
//! adds what a page cannot do on its own.

/// The spike page's results (apps/phone/spike), one line at a time, printed where the Simulator's launch writes the
/// app's standard output. Only in the spike build (feature `spike`): the app people install has no such command.
#[cfg(feature = "spike")]
#[tauri::command]
fn spike_report(line: String) {
    // One line per call, so a reader can wait for the line it needs. Nothing secret is ever in it: the checks report
    // what passed, never a key.
    println!("MANUT_SPIKE {}", line.replace(['\n', '\r'], " "));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(feature = "spike")]
    let builder = builder.invoke_handler(tauri::generate_handler![spike_report]);
    builder.run(tauri::generate_context!()).expect("the app could not start");
}
