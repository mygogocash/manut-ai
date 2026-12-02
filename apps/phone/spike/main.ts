// The spike build's page (`VITE_PHONE_SPIKE=1`, scripts/ios-sim.mjs): runs the checks in spike/checks.ts in the iOS web
// view, shows each result on the screen, and hands each to the shell as one line (`spike_report`, src-tauri's feature
// `spike`), which prints it to the app's standard output. Tauri's iOS entry point sends that to the Simulator's system
// log, where the script reads it.
// Nothing here is in the app people install: the release build has neither this page nor that command.
import { runChecks } from "./checks";

async function report(line: string): Promise<void> {
  if (!("__TAURI_INTERNALS__" in window)) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("spike_report", { line }).catch(() => undefined);
}

export async function runSpike(root: HTMLElement): Promise<void> {
  root.replaceChildren();
  const title = document.createElement("h1");
  title.textContent = "Item 240 spikes";
  title.style.cssText = "font:600 22px -apple-system,system-ui;margin:16px";
  const list = document.createElement("ol");
  list.style.cssText = "font:15px/1.4 -apple-system,system-ui;margin:0 16px;padding-left:20px";
  root.append(title, list);
  await report(`START ${location.origin} ${navigator.userAgent}`);
  const checks = await runChecks();
  for (const check of checks) {
    const item = document.createElement("li");
    item.textContent = `${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`;
    item.style.color = check.ok ? "#1a7f37" : "#cf222e";
    list.append(item);
    await report(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
  }
  await report(`DONE ${checks.filter((c) => c.ok).length}/${checks.length}`);
}
