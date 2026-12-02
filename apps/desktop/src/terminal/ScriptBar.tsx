import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { Popover } from "../ui/Popover";
import { KeyCaps } from "../ui/KeyCaps";
import { keyedProps, useKeys } from "../app/keyHints";
import { isMacHere, type Keys } from "../app/keys";
import { composing } from "../lib/ime";
import { formKeys } from "../pages/formKeys";
import { runScript, saveScript, removeScript, scriptFolders, loadScriptFolders, scriptKey, useScripts, useScriptError, type TerminalScript } from "./scripts";
import "./scripts.css";

const fresh = (): TerminalScript => ({ id: `script-${crypto.randomUUID()}`, name: "", commands: [""], folder: { kind: "focused" }, mode: "sequence" });

export function ScriptSheet({ scripts, folders, onClose }: { scripts: TerminalScript[]; folders: string[]; onClose(): void }) {
  const [draft, setDraft] = useState(fresh);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [knownFolders, setKnownFolders] = useState(folders);
  useEffect(() => { let live = true; void loadScriptFolders().then((f) => { if (live) setKnownFolders(f); }, () => { if (live) setWhy(t("scripts.foldersFailed")); }); return () => { live = false; }; }, []);
  const exists = scripts.some((s) => s.id === draft.id);
  const folder = draft.folder.kind === "folder" ? draft.folder.path : "";
  const save = async () => {
    if (busy) return;
    setBusy(true); setWhy("");
    try { await saveScript(draft); onClose(); }
    catch (e) { setWhy(e instanceof Error ? e.message : t("scripts.failed")); }
    finally { setBusy(false); }
  };
  return <form className="script-sheet" onKeyDown={(e) => { if (composing(e)) { formKeys()(e); e.stopPropagation(); } else formKeys(onClose)(e); }} onSubmit={(e) => { e.preventDefault(); void save(); }} data-testid="script-sheet">
    <h3>{t("scripts.manage")}</h3>
    <label>{t("scripts.edit")}<select aria-label={t("scripts.edit")} value={exists ? draft.id : ""} disabled={busy} onChange={(e) => { setDraft(scripts.find((s) => s.id === e.target.value) ?? fresh()); setWhy(""); }}>
      <option value="">{t("scripts.add")}</option>
      {scripts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select></label>
    <label>{t("scripts.name")}<input autoFocus required maxLength={80} aria-label={t("scripts.name")} value={draft.name} disabled={busy} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
    <label>{t("scripts.commands")}<textarea required rows={4} aria-label={t("scripts.commands")} value={draft.commands.join("\n")} disabled={busy} onChange={(e) => setDraft({ ...draft, commands: e.target.value.split("\n") })} /></label>
    <small>{t("scripts.commandHelp")}</small>
    <label>{t("scripts.folder")}<select aria-label={t("scripts.folder")} value={folder} disabled={busy} onChange={(e) => setDraft({ ...draft, folder: e.target.value ? { kind: "folder", path: e.target.value } : { kind: "focused" } })}>
      <option value="">{t("scripts.focused")}</option>
      {folder && !knownFolders.includes(folder) && <option value={folder} disabled>{folder}</option>}
      {knownFolders.map((f) => <option key={f} value={f}>{f}</option>)}
    </select></label>
    <label>{t("scripts.mode")}<select aria-label={t("scripts.mode")} value={draft.mode} disabled={busy} onChange={(e) => setDraft({ ...draft, mode: e.target.value as TerminalScript["mode"] })}>
      <option value="sequence">{t("scripts.sequence")}</option><option value="split">{t("scripts.split")}</option>
    </select></label>
    {why && <p role="alert" data-testid="script-save-error">{why}</p>}
    <div className="script-actions">
      {exists && <button type="button" className="st-btn" disabled={busy} onClick={() => { try { removeScript(draft.id); setDraft(fresh()); setWhy(""); } catch { setWhy(t("scripts.storage")); } }}>{t("scripts.remove")}</button>}
      <button type="button" className="st-btn" disabled={busy} onClick={onClose}>{t("scripts.cancel")}</button>
      <button type="submit" className="st-btn" disabled={busy}>{t("scripts.save")}</button>
    </div>
  </form>;
}

export function ScriptBarView({ scripts, error, onRun, onManage, mac, keys }: { scripts: TerminalScript[]; error: string; onRun(id: string): void; onManage(): void; mac: boolean; keys?: Keys }) {
  return <>
    <div className="script-bar" role="group" aria-label={t("scripts.title")} data-testid="script-bar">
      <div className="script-buttons">{scripts.map((s, index) => {
        const shown = scriptKey(index, mac, keys);
        return <button type="button" className="st-btn script-run" key={s.id} data-testid="script-run" data-script={s.id} {...keyedProps(t("scripts.run", { name: s.name }), shown)} onClick={() => onRun(s.id)}>{s.name}{shown && <KeyCaps shown={shown} />}</button>;
      })}</div>
      <button type="button" className="st-btn" data-testid="script-manage" onClick={onManage}>{t("scripts.manage")}</button>
    </div>
    {error && <div role="alert" className="script-error" data-testid="script-run-error">{error}</div>}
  </>;
}

export function ScriptBar() {
  const scripts = useScripts();
  const error = useScriptError();
  // each script names the key the person set for the scripts, and follows it when they change it
  const keys = useKeys();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); anchor.current?.querySelector<HTMLButtonElement>('[data-testid="script-manage"]')?.focus(); };
  return <div className="script-anchor" ref={anchor}>
    <ScriptBarView scripts={scripts} error={error} onRun={(id) => { void runScript(id); }} onManage={() => setOpen(!open)} mac={isMacHere()} keys={keys} />
    <Popover open={open} onClose={close} side="top" width="min(420px, calc(100vw - 24px))" label={t("scripts.manage")}>
      {open && <ScriptSheet scripts={scripts} folders={scriptFolders()} onClose={close} />}
    </Popover>
  </div>;
}
