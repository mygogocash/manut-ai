# QA pass: the phone app in the iOS Simulator

Build and run the phone app from alpha in the iPhone Simulator (`apps/phone/README.md`: `node apps/phone/scripts/ios-sim.mjs --tour`,
then by hand; add Rust's `aarch64-apple-ios-sim` target with `rustup target add` if it is missing). Walk the shell
(floating buttons, the tab bar, the drawer, Practice's pill, the back stack), the chat (the header, bubbles, receipts, the
ask sheet that never moves, Stop, the offline banner), pairing, and the iPad's sidebar (an iPad simulator), at the large
text size and in dark mode, with the keyboard up.
