// Where a preview's real secrets are kept (item 293): the macOS keychain, through the shell (`src-tauri/src/preview_secrets.rs`).
//
// The owner decided on 6 Dec 2026 that a developer's secrets live in the macOS keychain or the credential vault, never in a file.
// So the page hands a value to the shell once, when the person types it, and never sees it again: it learns only which names a
// project keeps (`kept`). It never writes one into `.env`, the lane's folder, browser storage or a log, and a preview still starts
// from the page with every secret on its sample; the shell puts each kept value over its sample just before the process starts.
//
// A folder may be the project's own or a lane's: the shell finds the project a lane was made from, so the lane's pane and the
// Code page reach the same secrets. In a plain browser (dev, e2e, Practice) there is no keychain: the mock keeps only names in
// memory and never a value, so nothing a test types is held anywhere.
import { useCallback, useEffect, useState } from "react";
import { inTauri } from "../lib/tauri";

export interface PreviewVault {
  /** Keep `value` as `name` for the project of `folder`. Rejects with the shell's word (`bad_name`, `bad_value`, `keychain`). */
  save(folder: string, name: string, value: string): Promise<void>;
  /** Forget `name` for the project of `folder`: the preview runs on its sample again. */
  remove(folder: string, name: string): Promise<void>;
  /** Which of `names` the project of `folder` keeps, without any value. */
  kept(folder: string, names: readonly string[]): Promise<string[]>;
}

const word = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : "keychain");

export class TauriPreviewVault implements PreviewVault {
  async save(folder: string, name: string, value: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      await invoke("preview_secret_save", { root: folder, name, value });
    } catch (e) {
      throw new Error(word(e), { cause: e });
    }
  }
  async remove(folder: string, name: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("preview_secret_remove", { root: folder, name });
  }
  async kept(folder: string, names: readonly string[]) {
    if (!names.length) return [];
    const { invoke } = await import("@tauri-apps/api/core");
    const got = await invoke<unknown>("preview_secrets_kept", { root: folder, names });
    return Array.isArray(got) ? got.filter((n): n is string => typeof n === "string" && names.includes(n)) : [];
  }
}

/** No keychain here: names only, in memory, so a page in a browser can show the flow and keeps no value at all. */
export class MockPreviewVault implements PreviewVault {
  private readonly names = new Map<string, Set<string>>();
  async save(folder: string, name: string, value: string) {
    if (value.trim() === "") throw new Error("bad_value");
    const set = this.names.get(folder) ?? new Set<string>();
    set.add(name);
    this.names.set(folder, set);
  }
  async remove(folder: string, name: string) {
    this.names.get(folder)?.delete(name);
  }
  async kept(folder: string, names: readonly string[]) {
    const set = this.names.get(folder);
    return names.filter((n) => set?.has(n));
  }
}

let vault: PreviewVault | null = null;
export const getPreviewVault = (): PreviewVault => (vault ??= inTauri() ? new TauriPreviewVault() : new MockPreviewVault());
/** For a test: the vault the page uses. */
export const setPreviewVault = (v: PreviewVault | null): void => {
  vault = v;
};

export interface VaultState {
  /** There is a folder to keep secrets for, so Save can be offered. */
  ready: boolean;
  /** The keychain was read for this folder and these names and answered. Until then `kept` is not known, so a name must not be
   *  called missing: "not read yet" and "kept nothing" are two states. */
  checked: boolean;
  /** The names the keychain read covers (`kept` is a subset of them). */
  asked: string[];
  /** The names the project keeps a real value for. */
  kept: string[];
  /** Why the last save did not go through, as the shell's word, or null. */
  failed: string | null;
  save(name: string, value: string): Promise<boolean>;
  remove(name: string): Promise<void>;
}

/** Which of `names` the project of `folder` keeps, read again whenever the names or the folder change, with Save and Remove.
 *  With no folder nothing is kept and nothing can be saved. */
export function usePreviewVault(folder: string | null, names: readonly string[]): VaultState {
  const [kept, setKept] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  // the folder and names the last successful read was for; a change of either makes the read pending again
  const [readFor, setReadFor] = useState<string | null>(null);
  const key = names.join("\n");
  const want = folder === null ? null : JSON.stringify([folder, key]);
  useEffect(() => {
    let live = true;
    if (!folder || !key) {
      setKept([]);
      return;
    }
    const asked = JSON.stringify([folder, key]);
    getPreviewVault()
      .kept(folder, key.split("\n"))
      .then((got) => {
        if (!live) return;
        setKept(got);
        setReadFor(asked);
      })
      .catch(() => {
        // a failed read is not "keeps nothing": `checked` stays false for this folder and these names
        if (!live) return;
        setKept([]);
        setReadFor(null);
      });
    return () => {
      live = false;
    };
  }, [folder, key, reads]);
  const save = useCallback(
    async (name: string, value: string) => {
      if (!folder) return false;
      try {
        await getPreviewVault().save(folder, name, value);
        setFailed(null);
        setReads((n) => n + 1);
        return true;
      } catch (e) {
        setFailed(word(e));
        return false;
      }
    },
    [folder],
  );
  const remove = useCallback(
    async (name: string) => {
      if (!folder) return;
      await getPreviewVault().remove(folder, name).catch(() => undefined);
      setReads((n) => n + 1);
    },
    [folder],
  );
  return { ready: folder !== null, checked: folder !== null && (!key || readFor === want), asked: key ? key.split("\n") : [], kept, failed, save, remove };
}

/** What a Start may rely on from the keychain read: the names it covered and which of them are kept, or null while it has not
 *  answered (a name is then neither a sample nor kept). A name Start's own fresh read adds is outside `asked`, so it is unknown. */
export function vaultCheck(vault: VaultState): { asked: readonly string[]; kept: readonly string[] } | null {
  return vault.ready && !vault.checked ? null : { asked: vault.asked, kept: vault.kept };
}
