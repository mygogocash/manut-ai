// "The preview has no shop ID yet, so the QR code is a sample." with Add the shop ID (the canvas's StatesCodeDev board, "No
// secret in the preview"): the Code page says which secrets the project's code reads that a preview would run on a sample.
// Since item 293 Add opens a field whose value goes once into this Mac's keychain (`previewVault.ts`), never a file, and a secret
// kept there is listed as Keychain with Remove: the page never shows a kept value, and the preview gets it from the shell.
// `PreviewSampleView` takes everything it shows as props and uses no hooks (its form is read on submit, not held in state), so a
// test can draw it; `PreviewSample` reads the project's sessions and its kept names.
import "./kit.css";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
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
  /** Optional refs to each row's Add and Remove buttons so `PreviewSampleFor` can restore focus when the inline form closes. */
  addButtonRef?: (name: string, el: HTMLButtonElement | null) => void;
  removeButtonRef?: (name: string, el: HTMLButtonElement | null) => void;
}

export function PreviewSampleView({ needs, kept = [], asked, onAdd, onSave, onRemove, onCancel, failed = null, bare = false, addButtonRef, removeButtonRef }: PreviewSampleProps) {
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
            <button type="button" className="lk" ref={addButtonRef ? (el) => addButtonRef(n.name, el) : undefined} onClick={() => onAdd(n.name)} data-testid="kit-sample-add">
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
              <button type="button" className="lk" ref={removeButtonRef ? (el) => removeButtonRef(n.name, el) : undefined} onClick={() => onRemove(n.name)} data-testid="kit-sample-remove">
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
  const addButtons = useRef(new Map<string, HTMLButtonElement>());
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const restoreTarget = useRef<{ name: string; opener: HTMLButtonElement | null; container: HTMLElement | null } | null>(null);
  const pendingSaved = useRef<string | null>(null);
  /** The control this restoration focused while the saved name's kept row had not arrived yet, so it is not focused again. */
  const restored = useRef<HTMLElement | null>(null);
  // While the keychain read for this folder has not answered (pending, or failed) nothing is known about what is kept, so no name
  // is claimed as a sample and no Add is offered for a secret that may already be kept.
  const { sample, kept } = vault.ready && !vault.checked ? { sample: [], kept: [] } : splitKept(all, vault.kept);

  const bindRef = (map: Map<string, HTMLButtonElement>) => (name: string, el: HTMLButtonElement | null) => {
    if (el) map.set(name, el);
    else map.delete(name);
  };

  // A keychain read that is no longer answered (a new secret name appeared while a form was open) hides every row, the open form
  // too. That is a close: `asked` is cleared so the form does not reopen on the old name when the answer arrives, and the
  // restoration below then moves focus to a control that remains in the pane instead of leaving it on the body.
  const unchecked = vault.ready && !vault.checked;
  useLayoutEffect(() => {
    if (unchecked && asked !== null) {
      pendingSaved.current = null;
      setAsked(null);
    }
  }, [unchecked, asked]);

  // Restore focus to the opening Add button (or the newly mounted Remove button / next enabled button / enclosing pane
  // control after Save, even when `vault.kept` updates on a subsequent render) so keyboard focus never drops to body.
  useLayoutEffect(() => {
    if (asked !== null) return;
    const saved = pendingSaved.current;
    if (saved) {
      const movedToKept = kept.some((n) => n.name === saved);
      const target = restoreTarget.current;
      const usable = (el: HTMLElement | null | undefined): el is HTMLElement =>
        !!el && el.isConnected && !(el instanceof HTMLButtonElement && el.disabled);
      // Focus is restored once. It moves on to Remove only while it still sits where this restoration put it (or on the body,
      // after the opener went away); a person who tabbed elsewhere in the meantime keeps their place.
      const active = document.activeElement;
      const ownsFocus = !active || active === document.body || active === restored.current;
      if (movedToKept) {
        pendingSaved.current = null;
        restoreTarget.current = null;
        const was = restored.current;
        restored.current = null;
        if (was !== null && !ownsFocus) return;
        const next =
          (usable(removeButtons.current.get(saved)) ? removeButtons.current.get(saved)! : null) ??
          [...addButtons.current.values(), ...removeButtons.current.values()].find(usable) ??
          (target?.container?.isConnected ? target.container.querySelector<HTMLElement>("button:not(:disabled)") : null);
        next?.focus();
      } else if (restored.current === null && usable(target?.opener)) {
        restored.current = target.opener;
        target.opener.focus();
      }
      return;
    }
    if (!restoreTarget.current) return;
    const { name, opener, container } = restoreTarget.current;
    restoreTarget.current = null;
    const usable = (el: HTMLElement | null | undefined): el is HTMLElement =>
      !!el && el.isConnected && !(el instanceof HTMLButtonElement && el.disabled);
    const next =
      (usable(opener) ? opener : null) ??
      (usable(addButtons.current.get(name)) ? addButtons.current.get(name)! : null) ??
      (usable(removeButtons.current.get(name)) ? removeButtons.current.get(name)! : null) ??
      [...addButtons.current.values(), ...removeButtons.current.values()].find(usable) ??
      (container?.isConnected ? container.querySelector<HTMLElement>("button:not(:disabled)") : null);
    next?.focus();
  }, [asked, sample.length, kept]);

  const openForm = (name: string) => {
    pendingSaved.current = null;
    restored.current = null;
    const opener = addButtons.current.get(name) ?? null;
    restoreTarget.current = { name, opener, container: opener?.closest<HTMLElement>(".lpane, .kit") ?? null };
    setAsked(name);
  };

  const closeForm = () => {
    pendingSaved.current = null;
    // Move focus synchronously before removing the Cancel button when the opener is already mounted.
    const opener = restoreTarget.current?.opener;
    if (opener && opener.isConnected && !opener.disabled) opener.focus();
    setAsked(null);
  };

  return (
    <PreviewSampleView
      needs={sample}
      kept={kept}
      asked={asked}
      onAdd={openForm}
      bare={bare}
      failed={vault.failed}
      onCancel={closeForm}
      onRemove={(name) => void vault.remove(name)}
      addButtonRef={bindRef(addButtons.current)}
      removeButtonRef={bindRef(removeButtons.current)}
      {...(vault.ready
        ? {
            onSave: (name: string, value: string) => {
              void vault.save(name, value).then((ok) => {
                if (ok) {
                  pendingSaved.current = name;
                  setAsked(null);
                }
              });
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
