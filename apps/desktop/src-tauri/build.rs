// MANUT_APP_STORE=1 at build time makes the Mac App Store edition (docs/app-store.md): the shell is built with
// `cfg(app_store)`, which leaves the in-app updater out and reads the person's real home folder from the password
// database (app_store.rs). The page reads the same variable in vite.config.ts. It is the one flag for both halves, set
// only by scripts/appstore-mac.sh, so the GitHub build is exactly what it was without it.
fn main() {
    println!("cargo::rustc-check-cfg=cfg(app_store)");
    println!("cargo::rerun-if-env-changed=MANUT_APP_STORE");
    // The alpha channel's public key (item 111f), read by update_channel.rs with `option_env!`. rustc already records that
    // read for cargo; saying it here too keeps a build made with and one made without the key from sharing a cache.
    println!("cargo::rerun-if-env-changed=NIGHTLY_UPDATER_PUBKEY");
    if std::env::var("MANUT_APP_STORE").as_deref() == Ok("1") {
        println!("cargo::rustc-cfg=app_store");
    }
    tauri_build::build()
}
