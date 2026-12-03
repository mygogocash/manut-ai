// The app runs on iOS through `run` in lib.rs (its mobile entry point). This binary exists so the crate also builds on
// the Mac for `cargo test`; nobody runs it.
fn main() {
    manut_phone_lib::run()
}
