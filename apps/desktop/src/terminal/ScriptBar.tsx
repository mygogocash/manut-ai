import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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

/** The bar above the dock's tabs: a button for each saved script, and Scripts…. With no script saved there is no bar (item 358: a row of
 *  45px for one button), only the refusal of a run, which a person must still see, and Scripts… is `ScriptsButton` in the tab row. */
export function ScriptBarView({ scripts, error, open = false, onRun, onManage, mac, keys }: { scripts: TerminalScript[]; error: string; open?: boolean; onRun(id: string): void; onManage(): void; mac: boolean; keys?: Keys }) {
  return <>
    {scripts.length > 0 && <div className="script-bar" role="group" aria-label={t("scripts.title")} data-testid="script-bar">
      <div className="script-buttons">{scripts.map((s, index) => {
        const shown = scriptKey(index, mac, keys);
        return <button type="button" className="st-btn script-run" key={s.id} data-testid="script-run" data-script={s.id} {...keyedProps(t("scripts.run", { name: s.name }), shown)} onClick={() => onRun(s.id)}>{s.name}{shown && <KeyCaps shown={shown} />}</button>;
      })}</div>
      <button type="button" className="st-btn" aria-haspopup="dialog" aria-expanded={open} data-testid="script-manage" onClick={onManage}>{t("scripts.manage")}</button>
    </div>}
    {error && <div role="alert" className="script-error" data-testid="script-run-error">{error}</div>}
  </>;
}

/** Scripts… for a dock with no saved script: a small button in the tab row, beside the new-terminal button, in place of the bar. */
export function ScriptsButton({ open, onManage }: { open: boolean; onManage(): void }) {
  return <button type="button" className="termpanel-ib termpanel-text" aria-haspopup="dialog" aria-expanded={open} data-testid="script-manage" onClick={onManage}>{t("scripts.manage")}</button>;
}

/** The bar and the sheet that Scripts… opens. `slot` is the place in the tab row where the button stands while no script is saved; it
 *  is a portal's target, so that one component keeps the sheet's state when the first script is saved and the button moves into the bar. */
export function ScriptBar({ slot }: { slot: HTMLElement | null }) {
  const scripts = useScripts();
  const error = useScriptError();
  // each script names the key the person set for the scripts, and follows it when they change it
  const keys = useKeys();
  // Where the sheet was opened ("tab": the button in the tab row, "bar": the bar's), null while it is closed. An open sheet stays where it
  // was opened until it closes, even if saving its first script or removing its last one changes which of the two the button is in, so it
  // is never redrawn in a new place (a blank sheet fading there) in the middle of closing.
  const [openIn, setOpenIn] = useState<"tab" | "bar" | null>(null);
  const open = openIn !== null;
  const here = scripts.length === 0 ? "tab" : "bar";
  const where = openIn ?? here;
  const toggle = () => setOpenIn(open ? null : here);
  const anchor = useRef<HTMLDivElement>(null);
  // Focus returns to Scripts… on every way the sheet closes (Escape, a press outside, Cancel, Save), once the render that closes it has
  // drawn: saving the first script moves the button from the tab row into the new bar, so it is looked for then, where it now is.
  const refocus = useRef(false);
  const close = () => { setOpenIn(null); refocus.current = true; };
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    (anchor.current ?? slot)?.querySelector<HTMLButtonElement>('[data-testid="script-manage"]')?.focus();
  });
  const sheet = (align: "left" | "right") => <Popover open={open} onClose={close} side="top" align={align} fit={align === "left"} width="min(420px, calc(100vw - 24px))" label={t("scripts.manage")}>
    {open && <ScriptSheet scripts={scripts} folders={scriptFolders()} onClose={close} />}
  </Popover>;
  const view = <ScriptBarView scripts={scripts} error={error} open={open} onRun={(id) => { void runScript(id); }} onManage={toggle} mac={isMacHere()} keys={keys} />;
  // no script: no bar, and Scripts… in the tab row with the sheet opening from it (the popover's wrapper holds both, so a press on the
  // button while the sheet is open is not a press outside it)
  if (where === "tab") return <>
    {view}
    {slot && createPortal(<span className="script-anchor script-anchor-tab"><ScriptsButton open={open} onManage={toggle} />{sheet("left")}</span>, slot)}
  </>;
  return <div className="script-anchor" ref={anchor}>
    {view}
    {sheet("right")}
  </div>;
}
