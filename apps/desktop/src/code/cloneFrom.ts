// Open an existing project from GitHub (item 258, part 2): what the page checks of the typed address before the shell does, so a wrong
// one is told at once and the folder's name can follow it. The shell reads the address again with the same rules
// (src-tauri/src/repo_clone.rs `parse`) and passes on only an address it made itself; this copy decides nothing about safety.

/** `{ owner, repo }` of `https://github.com/owner/repo` (`.git` or a slash after it allowed) or `owner/repo`, or null for anything else. */
export function readGithubRepo(text: string): { owner: string; repo: string } | null {
  const t = text.trim();
  const rest = t.replace(/^https:\/\/(www\.)?github\.com\//, "").replace(/\/+$/, "").replace(/\.git$/, "");
  const parts = rest.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  const ownerOk = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner);
  const repoOk = /^[A-Za-z0-9._-]{1,100}$/.test(repo) && repo !== "." && repo !== "..";
  return ownerOk && repoOk ? { owner, repo } : null;
}

/** The folder a clone of `text` starts with: the repository's name under `base` (the home folder as `~` when none is chosen), or "". */
export function cloneFolder(text: string, base = "~"): string {
  const r = readGithubRepo(text);
  return r ? `${base.replace(/\/+$/, "")}/${r.repo}` : "";
}

/** The folder a clone's field shows. A folder typed by hand (`own` with no `parent`) is kept as typed. A parent the person chose is kept
 *  apart from the address, so the repository's name is put under it whenever it becomes known and the parent itself is never the target
 *  (CodeRabbit on #526). With neither, the name follows the address under the home folder. */
export function cloneTarget(url: string, own: boolean, parent: string | null, path: string, homeField: string): string {
  if (parent) return cloneFolder(url, parent) || parent;
  if (own) return path;
  return cloneFolder(url, "~") || homeField;
}
