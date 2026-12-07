// "The preview has no shop ID yet, so the QR code is a sample." with Add the shop ID (the canvas's StatesCodeDev board, "No
// secret in the preview"): the Code page says which secrets the project's code reads that a preview would run on a sample.
// Since item 293 Add opens a field whose value goes once into this Mac's keychain (`previewVault.ts`), never a file, and a secret
// kept there is listed as Keychain with Remove: the page never shows a kept value, and the preview gets it from the shell.
// `PreviewSampleView` takes everything it shows as props and uses no hooks (its form is read on submit, not held in state), so a
// test can draw it; `PreviewSample` reads the project's sessions and its kept names.
import "./kit.css";
import { useState, type FormEvent } from "react";
import { t, type Key } from "../i18n";
import { useSessions } from "../sessions/sessions";
import { needsOfProject, sessionsWithNeeds, usePreviewVersion, type Need } from "./preview";
import { usePreviewVault, type VaultState } from "./previewVault";

export interface PreviewSampleProps {
  /** The secrets the preview would run on their sample. */
  needs: Need[];
  /** The secrets kept in this Mac's keychain for the project, which the preview runs with. */
  kept?: Need[];
  /** The secret whose Add was pressed: its field shows under it. */
  asked: string | null;
  onAdd: (name: string) => void;
  /** Keep the typed value for the secret in the keychain. Without it there is no field, only the note. */
  onSave?: (name: string, value: string) => void;
  onRemove?: (name: string) => void;
  onCancel?: () => void;
  /** Why the last save did not go through (the shell's word), or null. */
  failed?: string | null;
  /** Without the band that names it, for a place that says so itself (the pane beside a lane, under its Preview). */
  bare?: boolean;
}

export function PreviewSampleView({ needs, kept = [], asked, onAdd, onSave, onRemove, onCancel, failed = null, bare = false }: PreviewSampleProps) {
  if (!needs.length && !kept.length) return null;
  const submit = (name: string) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const value = new FormData(form).get("value");
    // the field is emptied at once: the value is handed on and the page keeps no copy of it
    form.reset();
    if (typeof value === "string" && value.trim() !== "") onSave?.(name, value);
  };
  return (
    <>
      {!bare && (
        <div className="band">
          <span>{t("kit.sample.title")}</span>
        </div>
      )}
      {needs.map((n) => (
        <div key={n.name} data-testid="kit-sample">
          <div className="rowl">
            <span className="tag">{t("kit.sample.tag")}</span>
            <span className="grow">{n.kind === "shop_id" ? t("kit.sample.shop_id") : t("kit.sample.key", { name: n.name })}</span>
            <button type="button" className="lk" onClick={() => onAdd(n.name)} data-testid="kit-sample-add">
              {t(`kit.sample.add.${n.kind}` satisfies Key)}
            </button>
          </div>
          {asked === n.name && !onSave && (
            <p className="mut" role="status" data-testid="kit-sample-vault">
              {t("kit.sample.vault")}
            </p>
          )}
          {asked === n.name && onSave && (
            <form className="rowl" onSubmit={submit(n.name)} data-testid="kit-sample-form">
              {/* a password field: the value is not shown as it is typed, not filled in, and not remembered by the browser */}
              <input name="value" type="password" autoComplete="off" spellCheck={false} aria-label={t("kit.sample.input", { name: n.name })} className="grow" data-testid="kit-sample-input" autoFocus />
              <button type="submit" className="lk" data-testid="kit-sample-save">
                {t("kit.sample.save")}
              </button>
              <button type="button" className="lk" onClick={onCancel} data-testid="kit-sample-cancel">
                {t("kit.sample.cancel")}
              </button>
              <p className="mut" data-testid="kit-sample-vault">
                {t("kit.sample.keychainNote")}
              </p>
              {failed && (
                <p className="mut" role="alert" data-testid="kit-sample-failed">
                  {t("kit.sample.failed")}
                </p>
              )}
            </form>
          )}
        </div>
      ))}
      {kept.map((n) => (
        <div key={n.name} data-testid="kit-sample-kept">
          <div className="rowl">
            <span className="tag">{t("kit.sample.keptTag")}</span>
            <span className="grow">{t("kit.sample.kept", { name: n.name })}</span>
            {onRemove && (
              <button type="button" className="lk" onClick={() => onRemove(n.name)} data-testid="kit-sample-remove">
                {t("kit.sample.remove")}
              </button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

/** The secrets of `all` split by whether the project keeps a value for them in the keychain. */
export function splitKept(all: readonly Need[], kept: readonly string[]): { sample: Need[]; kept: Need[] } {
  return { sample: all.filter((n) => !kept.includes(n.name)), kept: all.filter((n) => kept.includes(n.name)) };
}

/** The Sample rows with the keychain wired in: `vault` is `usePreviewVault` for the project's own folder, or a lane's, whose
 *  project the shell finds. The caller holds it, so what else it draws (the preview's own line of samples) agrees. */
export function PreviewSampleFor({ vault, all, bare = false }: { vault: VaultState; all: Need[]; bare?: boolean }) {
  const [asked, setAsked] = useState<string | null>(null);
  const { sample, kept } = splitKept(all, vault.kept);
  return (
    <PreviewSampleView
      needs={sample}
      kept={kept}
      asked={asked}
      onAdd={setAsked}
      bare={bare}
      failed={vault.failed}
      onCancel={() => setAsked(null)}
      onRemove={(name) => void vault.remove(name)}
      {...(vault.ready
        ? {
            onSave: (name: string, value: string) => {
              void vault.save(name, value).then((ok) => ok && setAsked(null));
            },
          }
        : {})}
    />
  );
}

export function PreviewSample({ root }: { root: string }) {
  const ss = useSessions();
  usePreviewVersion();
  const all = needsOfProject(root, sessionsWithNeeds(), ss.list);
  const vault = usePreviewVault(root, all.map((n) => n.name));
  return <PreviewSampleFor vault={vault} all={all} />;
}
