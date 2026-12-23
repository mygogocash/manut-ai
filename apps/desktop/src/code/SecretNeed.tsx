// Kit needing a secret mid-turn (items 293b and 293c; `docs/code-editor.md`, "Kit needing a secret, and a key moved out
// of the code"). No agent we run has a message for "this step needs a secret", but the app knows the moment one does: a
// change of Kit's reads a secret by name (`preview.ts`, the reads the Sample row counts). So the chat asks then, itself,
// above the chat box: the names this chat's changes read (or moved out and later removed) that the project does not keep
// yet, each with a password field whose value goes once into this Mac's keychain through `usePreviewVault`, the one the
// Sample row uses. Kit is sent nothing and never sees the value: only the processes the shell starts (a preview and
// allowed lane commands) get it.
//
// Not now hides a name in that chat until the app starts again; the Code page's Sample row still offers it. `SecretNeedView`
// uses no hooks and takes all it shows as props, so a test can draw it; `SecretNeed` reads the chat's reads and the keychain.
import "./kit.css";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { t } from "../i18n";
import { needsOfChat, usePreviewVersion, type Need } from "./preview";
import { usePreviewVault } from "./previewVault";
import { useMovedVersion, withMoved } from "./secretMove";

export interface SecretNeedProps {
  /** The secrets this chat's changes read that the project keeps no value for, and that were not put off. */
  needs: Need[];
  onSave: (name: string, value: string) => void;
  onLater: (name: string) => void;
  /** Why the last save did not go through (the shell's word), or null. */
  failed?: string | null;
}

export function SecretNeedView({ needs, onSave, onLater, failed = null }: SecretNeedProps) {
  if (!needs.length) return null;
  const submit = (name: string) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const value = new FormData(form).get("value");
    // the field is emptied at once: the value is handed on and the page keeps no copy of it
    form.reset();
    if (typeof value === "string" && value.trim() !== "") onSave(name, value);
  };
  return (
    <div className="kitp kit-need" role="group" aria-label={t("kit.need.title")} data-testid="secret-need">
      {needs.map((n) => (
        <form key={n.name} onSubmit={submit(n.name)} data-testid="secret-need-row" data-name={n.name}>
          <p className="kit-need-line">{t("kit.need.line", { name: n.name })}</p>
          <div className="rowl">
            {/* a password field: not shown as it is typed, not filled in, not remembered by the browser */}
            <input name="value" type="password" autoComplete="off" spellCheck={false} aria-label={t("kit.sample.input", { name: n.name })} className="grow" data-testid="secret-need-input" />
            <button type="submit" className="lk" data-testid="secret-need-save">
              {t("kit.sample.save")}
            </button>
            <button type="button" className="lk" onClick={() => onLater(n.name)} data-testid="secret-need-later">
              {t("kit.need.later")}
            </button>
          </div>
        </form>
      ))}
      <p className="mut">{t("kit.need.note")}</p>
      {failed && (
        <p className="mut" role="alert" data-testid="secret-need-failed">
          {t("kit.sample.failed")}
        </p>
      )}
    </div>
  );
}

// ---- names put off, per chat, for this run of the app ----------------------------------------------------------------------

const later = new Map<string, Set<string>>();
const subs = new Set<() => void>();
let version = 0;

function putOff(chat: string, name: string): void {
  const set = later.get(chat) ?? new Set<string>();
  set.add(name);
  later.set(chat, set);
  version++;
  subs.forEach((f) => f());
}

/** `needs` less what the project keeps and what this chat put off. */
export function stillNeeded(needs: readonly Need[], kept: readonly string[], off: ReadonlySet<string> | undefined): Need[] {
  return needs.filter((n) => !kept.includes(n.name) && !off?.has(n.name));
}

/** The names handed to the keychain whose first confirming read has not come yet. A name the keychain's own list now shows is
 *  dropped, so a later removal of that value makes the name needed again. */
export function expireSent(sent: readonly string[], kept: readonly string[]): string[] {
  const left = sent.filter((n) => !kept.includes(n));
  return left.length === sent.length ? (sent as string[]) : left;
}

/** Tests: nothing put off. */
export function resetSecretNeeds(): void {
  later.clear();
  version++;
}

/** The ask in the coding chat whose chat key is `chat`, working in `folder` (a lane's, or the project's). */
export function SecretNeed({ chat, folder }: { chat: string; folder: string | null }) {
  usePreviewVersion();
  useMovedVersion();
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => version,
    () => version,
  );
  const all = folder ? withMoved(folder, needsOfChat(chat)) : needsOfChat(chat);
  const vault = usePreviewVault(folder, all.map((n) => n.name));
  // a value handed to the keychain whose kept list has not been read again yet is not asked for twice
  const [sent, setSent] = useState<string[]>([]);
  const { kept } = vault;
  useEffect(() => {
    setSent((s) => expireSent(s, kept));
  }, [kept]);
  // nothing is asked until the keychain has answered for this folder: a name is not missing before that read succeeds
  if (!vault.ready || !vault.checked) return null;
  const needs = stillNeeded(all, [...vault.kept, ...sent], later.get(chat));
  return (
    <SecretNeedView
      needs={needs}
      failed={vault.failed}
      onLater={(name) => putOff(chat, name)}
      onSave={(name, value) => {
        void vault.save(name, value).then((ok) => ok && setSent((s) => [...s, name]));
      }}
    />
  );
}
