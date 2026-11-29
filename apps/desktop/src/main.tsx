import { bootstrapDesktop } from "./windows/bootstrap";

// A shell failure stays closed rather than importing the application into an unknown webview.
void bootstrapDesktop().catch(() => console.error("Window bootstrap failed"));
