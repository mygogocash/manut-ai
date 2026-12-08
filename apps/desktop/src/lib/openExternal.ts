// Open a thread in its own app, or a message's http(s) link (a link chip) in the default browser. Both the Tauri command
// (`allowed_external` in src-tauri/src/lib.rs, rule 22) and the browser fallback enforce the same allowlist so dangerous
// schemes (`javascript:`, `data:`, `file:`, `vbscript:`), embedded credentials (`https://github.com@evil.io/`), and
// control characters are rejected before crossing IPC or calling `window.open`.
const THREAD_PREFIXES = [
  "slack://channel?",
  "https://app.slack.com/",
  "https://discord.com/channels/",
  "discord://discord.com/channels/",
  "https://t.me/",
] as const;

/** True when `url` is an allowed thread deep link or credential-free `http(s)` web link with no whitespace or control characters. */
export function isAllowedExternalUrl(url: string): boolean {
  if (!url || /[\s\u0000-\u001f\u007f-\u009f]/.test(url)) return false;
  if (THREAD_PREFIXES.some((prefix) => url.startsWith(prefix))) return true;
  const rest = url.startsWith("https://")
    ? url.slice("https://".length)
    : url.startsWith("http://")
      ? url.slice("http://".length)
      : null;
  if (!rest) return false;
  const authority = rest.split(/[/?#]/, 1)[0] ?? "";
  if (!authority || authority.includes("@") || authority.includes("\\")) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !!parsed.hostname && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export async function openExternal(url: string): Promise<void> {
  if (!isAllowedExternalUrl(url)) {
    throw new Error("not a thread or web link");
  }
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown };
  if (w.__TAURI_INTERNALS__) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_external", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
