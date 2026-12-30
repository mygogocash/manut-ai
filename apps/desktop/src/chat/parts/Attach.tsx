// Attaching files in the composer: the + button (one file picker, plus the bot's plugins in its chat), the chips row, the drop overlay on the chat,
// and the files in the person's own sent bubble. Sending lives in the store (`sendWithFiles`).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { OutFile, SentFile } from "../../state/store";
import type { PluginRow } from "../../lib/protocol";
import { PlugIcon } from "../../pages/icons";
import { isMac } from "../../app/shortcuts";
import { Spinner } from "@manut/ui-kit";
import { ChevronDown, PlusIcon } from "../../ui";
import { isHeicFile, heicToJpegBase64 } from "./heic";
import { COLLAPSE_AT, attachKind, badgeFor, chipKey, fileSig, limitReason, previewKind } from "./attachFiles";
import { fileSize } from "./mediaLines";
import { browserEncode, goesSmaller, isAnimated, shrinkImage } from "./imageShrink";
import { FileRow, gridOf, ImageTile } from "./Media";
import { t } from "../../i18n";
import { Icon } from "../../ui/icons";

export interface Chip extends OutFile {
  id: string;
  /** What makes it the same file as another (`fileSig`): a second one with it is left out. */
  sig: string;
  /** Why it will not be sent (red chip), or null. */
  reason: string | null;
  /** The file could not be read when the message was sent (taken off the disk since it was chosen, or changed under us): its chip is
   *  red and the message waits until the chip is removed, where any other red chip is simply left out of the message. */
  broken?: true;
  /** Whether the file can still be read, found out by reading one byte, so a file gone from the disk is known before anything is
   *  sent and without holding the whole file in memory. A chip with none (a draft's file) is taken as readable. */
  probe?: () => Promise<boolean>;
  /** A picture over 20 MB: `read` gives it drawn smaller, and its chip says "Sent smaller" (item 324b). The file on the disk is never changed. */
  smaller?: true;
  /** The file the chip was made for. `read` and `probe` hold it already; a box that is made again when another workspace is shown hands it
   *  on, so the chip is there when the person comes back (Composer, item 361). */
  file?: File;
}

let chipSeq = 0;

function readBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error ?? new Error(t("att.readFailed")));
    r.readAsDataURL(file);
  });
}

/** The chip without its "Sent smaller" claim: an animated png or webp is sent whole (`shrinkImage`), and only a read of its first bytes
 *  finds that out, so the chip says it was going smaller until `dropSmallerIfAnimated` has looked. */
export function withoutSmaller(c: Chip): Chip {
  const { smaller: _s, readOriginal: _r, ...rest } = c;
  return rest;
}

/** Finds out whether the `smaller` chips made for `files` are animated, and hands each one that is to `onAnimated` (its id), so its
 *  chip stops saying "Sent smaller". A file that cannot be read keeps its claim: the send's own read says what went wrong. */
export function dropSmallerIfAnimated(made: readonly Chip[], files: readonly File[], onAnimated: (id: string) => void): void {
  made.forEach((c, i) => {
    const f = files[i];
    if (c.smaller && f) void isAnimated(f).then((anim) => anim && onAnimated(c.id), () => undefined);
  });
}

/** New chips for `files`, after the `have` already there (limits count from that position). */
export function chipsFor(files: File[], have: number): Chip[] {
  return files.map((f, i) => {
    const kind = previewKind(f.name, f.type);
    const reason = limitReason(f.size, have + i);
    const smaller = !reason && goesSmaller(f.name, f.size);
    return {
      id: `chip-${++chipSeq}`,
      sig: fileSig(f),
      name: f.name || "pasted",
      size: f.size,
      modified: f.lastModified,
      kind,
      attach: attachKind(f.name, f.type),
      url: !reason && kind !== "file" ? URL.createObjectURL(f) : null,
      // HEIC is never in the shrink list (raster only), so the two branches cannot both apply to one file.
      read: () =>
        isHeicFile(f.name, f.type)
          ? heicToJpegBase64(f, t("att.heicFailed"))
          : smaller
            ? shrinkImage(f, browserEncode, t("att.shrinkFailed")).then(readBase64)
            : readBase64(f),
      // Set aside keeps the file's own bytes: the smaller copy is made when the message goes, never for a draft.
      ...(smaller ? { smaller: true as const, readOriginal: () => readBase64(f) } : {}),
      probe: () => f.slice(0, 1).arrayBuffer().then(() => true, () => false),
      reason,
      file: f,
    };
  });
}

/** A row of the + menu that a key picks while the menu is open. */
export type PlusRow = "files" | "folder" | "teammate" | "skills" | "actions";

/** The row a key picks while the + menu is open (item 324, the flow's "press its letter"): F for Files and O for Folder, by
 *  the key's place as well as its letter, so a Thai layout picks them too; @, $ and / as typed, the signs the box opens
 *  those lists with. None with ⌘, Ctrl or Alt held, or while an input method is composing. */
export function plusRowOf(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; isComposing?: boolean }): PlusRow | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return null;
  if (e.key === "@") return "teammate";
  if (e.key === "$") return "skills";
  if (e.key === "/") return "actions";
  if (e.code === "KeyF" || e.key.toLowerCase() === "f") return "files";
  if (e.code === "KeyO" || e.key.toLowerCase() === "o") return "folder";
  return null;
}

/** The + at the composer's left edge: Add context (item 80). Its menu has a row for each way of adding something that
 *  works in this chat, and no other, each with the key that picks it while the menu is open (item 324, the design system's
 *  Composer): "Files" (F, one picker for every kind of file; ⌘O from anywhere in the chat), "Folder" (O, named by its path,
 *  never copied), "Teammate" (@, the team's menu), "Skills" ($, the member's skills) and "Actions" (/, the agent's
 *  commands and skills), then Bring context from… and, in a bot's chat, its plugins in a submenu beside the menu (a colour
 *  tile and the name; the description is the tooltip) with Manage plugins. Picking a plugin names it at the start of the
 *  message. With files as its only row, the + opens the picker straight away. Pasting into the box and dropping on the
 *  chat add files too. */
export function AttachButton({
  disabled,
  onFiles,
  plugins,
  onPlugin,
  onManage,
  onFolder,
  onMention,
  onSkills,
  readSkills,
  onActions,
  onBring,
}: {
  disabled: boolean;
  /** Files are taken here; without it there is no files row. */
  onFiles?: (files: File[]) => void;
  /** Reads the bot's plugins when the menu opens (a bot's chat only). */
  plugins?: () => Promise<PluginRow[]>;
  onPlugin?: (p: PluginRow) => void;
  onManage?: () => void;
  /** Folder: the chat picks a folder and names it in the message. */
  onFolder?: () => void;
  /** Teammate: the `@` menu opens in the box. */
  onMention?: () => void;
  /** Skills: the `$` menu of the member's skills opens in the box. Its row shows once `readSkills`, asked when the menu
   *  opens, finds any, so a member with none (Connected lists none) has no row that would open nothing. */
  onSkills?: () => void;
  readSkills?: () => Promise<readonly unknown[]>;
  /** Actions: the `/` menu opens in the box. */
  onActions?: () => void;
  /** Bring context from… (item 97): another chat's context as a chip. Only in a + that already opens a menu: a + whose one row
   *  is files still opens the file picker at once. */
  onBring?: () => void;
}) {
  // Skills is not counted: its row shows only once the list is read, so a + whose other row is files still opens the picker
  const menu = !!(plugins || onFolder || onMention || onActions);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(false);
  const [rows, setRows] = useState<PluginRow[] | null>(null);
  const [hasSkills, setHasSkills] = useState(false);
  // what each row's key picks now (kept current after every render, below), read by the keydown listener of the open menu
  const picks = useRef<Partial<Record<PlusRow, () => void>>>({});
  useEffect(() => {
    if (!open) setSub(false);
  }, [open]);
  // the menu opened from the keyboard (Enter or Space on the +): its first row takes the focus, as a menu's does
  const focusFirst = useRef(false);
  useEffect(() => {
    if (!open || !focusFirst.current) return;
    focusFirst.current = false;
    wrap.current?.querySelector<HTMLButtonElement>(".att-menu > [role=menuitem]")?.focus();
  }, [open]);
  // → or Enter on "Plugins ›": the first row of the submenu takes the focus once the plugins have been read
  const focusSub = useRef(false);
  useEffect(() => {
    if (!sub || rows === null || !focusSub.current) return;
    focusSub.current = false;
    wrap.current?.querySelector<HTMLButtonElement>(".att-sub .att-row")?.focus();
  }, [sub, rows]);

  // ⌘O (Ctrl+O on Windows/Linux) opens the picker while this chat is open.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const m = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!m || e.altKey || e.shiftKey || disabled || !onFiles || e.key.toLowerCase() !== "o") return;
      e.preventDefault();
      setOpen(false);
      input.current?.click();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [disabled, onFiles]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        // a row had the focus: it goes back to the +, not to the page
        if (wrap.current?.contains(document.activeElement)) plus.current?.focus();
        setOpen(false);
        return;
      }
      // a row's key (plusRowOf), unless it is going into a field: the box's own @, $ and / stay words there
      if ((e.target as HTMLElement | null)?.closest?.("textarea, input, [contenteditable='true']")) return;
      const row = plusRowOf(e);
      const pick = row ? picks.current[row] : undefined;
      if (!pick) return;
      e.preventDefault();
      pick();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !plugins) return;
    let live = true;
    plugins().then(
      (list) => live && setRows(list.filter((p) => p.enabled)),
      () => live && setRows([]),
    );
    return () => {
      live = false;
    };
  }, [open, plugins]);

  // the member's skills, read when the menu opens (the store asks once per member): the Skills row is there when it has any
  const skillsRow = !!onSkills;
  useEffect(() => {
    if (!open || !readSkills || !skillsRow) return;
    let live = true;
    readSkills().then(
      (list) => live && setHasSkills(list.length > 0),
      () => live && setHasSkills(false),
    );
    return () => {
      live = false;
    };
  }, [open, readSkills, skillsRow]);

  const picked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length) onFiles?.(files);
  };
  const pickFiles = () => {
    setOpen(false);
    input.current?.click();
  };
  /** A row that hands the focus back to the box (Folder, Teammate, Skills, Actions): the menu closes first. */
  const then = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  // the flow's rows in its order, each with the key that picks it (plusRowOf); a row that does not work in this chat is not here
  const keyed: { row: PlusRow; id: string; icon: ReactNode; label: string; key: string; pick: (() => void) | undefined }[] = [
    { row: "files", id: "attach-files", icon: <ClipIcon />, label: t("cmp.plus.files"), key: "F", pick: onFiles ? pickFiles : undefined },
    { row: "folder", id: "attach-folder", icon: <FolderGlyph />, label: t("box.folder"), key: "O", pick: onFolder ? then(onFolder) : undefined },
    { row: "teammate", id: "attach-mention", icon: <Icon name="at-sign" />, label: t("cmp.plus.teammate"), key: "@", pick: onMention ? then(onMention) : undefined },
    { row: "skills", id: "attach-skills", icon: <Icon name="sparkle" />, label: t("cmp.plus.skills"), key: "$", pick: onSkills && hasSkills ? then(onSkills) : undefined },
    { row: "actions", id: "attach-actions", icon: <Icon name="square-slash" />, label: t("cmp.plus.actions"), key: "/", pick: onActions ? then(onActions) : undefined },
  ];
  const shown = keyed.filter((r) => r.pick);
  useEffect(() => {
    picks.current = {};
    for (const r of shown) picks.current[r.row] = r.pick;
  });

  /** ↑ and ↓ walk the menu's own rows, Home and End go to its ends (the plugins submenu keeps its own keys). */
  const walk = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || (e.target as HTMLElement).closest(".att-sub")) return;
    const items = [...(wrap.current?.querySelectorAll<HTMLButtonElement>(".att-menu > [role=menuitem]") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (at + 1) % items.length : (at <= 0 ? items.length : at) - 1;
    items[next].focus();
  };

  return (
    <div className="att-wrap" ref={wrap}>
      <button
        ref={plus}
        type="button"
        className="att-plus"
        aria-label={onFolder || onMention || onActions ? t("box.addContext") : t("att.attach")}
        title={onFolder || onMention || onActions ? t("box.addContext") : t("att.attach")}
        aria-haspopup={menu ? "menu" : undefined}
        aria-expanded={menu ? open : undefined}
        disabled={disabled}
        onClick={(e) => {
          if (!menu) return input.current?.click();
          // a click made with Enter or Space has no pointer behind it (detail 0): the first row takes the focus
          if (!open && e.detail === 0) focusFirst.current = true;
          setOpen((o) => !o);
        }}
        data-testid="attach"
      >
        <PlusIcon />
      </button>
      <input ref={input} type="file" multiple hidden onChange={picked} data-testid="attach-file-input" />
      {open && (
        <div className="att-menu" role="menu" onKeyDown={walk} data-testid="attach-menu">
          {shown.map((r) => (
            <button
              key={r.row}
              type="button"
              role="menuitem"
              className="att-row"
              aria-keyshortcuts={r.row === "files" ? `F ${isMac() ? "Meta" : "Control"}+O` : r.key}
              onClick={r.pick}
              onMouseEnter={() => setSub(false)}
              data-testid={r.id}
            >
              <span className="att-ic" aria-hidden="true">
                {r.icon}
              </span>
              <span className="att-n">{r.label}</span>
              <kbd aria-hidden="true">{r.key}</kbd>
            </button>
          ))}
          {onBring && (
            <button type="button" role="menuitem" className="att-row" onClick={then(onBring)} onMouseEnter={() => setSub(false)} data-testid="attach-bring">
              <span className="att-ic">
                <Icon name="message" />
              </span>
              <span className="att-n">{t("carry.bring")}</span>
            </button>
          )}
          {plugins && (
            <>
              <button
                type="button"
                role="menuitem"
                className={`att-row att-more${sub ? " on" : ""}`}
                aria-haspopup="menu"
                aria-expanded={sub}
                onMouseEnter={() => setSub(true)}
                onClick={() => setSub(true)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "Enter") {
                    e.preventDefault();
                    focusSub.current = true;
                    setSub(true);
                  }
                }}
                data-testid="attach-plugins"
              >
                <span className="att-ic">
                  <PlugIcon />
                </span>
                <span className="att-n">{t("att.plugins")}</span>
                <span className="att-chev" aria-hidden="true">
                  ›
                </span>
              </button>
              {sub && (
                <div
                  className="att-sub"
                  role="menu"
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      setSub(false);
                      wrap.current?.querySelector<HTMLButtonElement>("[data-testid=attach-plugins]")?.focus();
                    }
                  }}
                  data-testid="attach-sub"
                >
                  {rows === null ? (
                    <div className="att-empty">{t("att.pluginsLoading")}</div>
                  ) : (
                    rows.map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        role="menuitem"
                        className="att-row"
                        title={p.description || pluginName(p)}
                        onClick={() => {
                          setOpen(false);
                          onPlugin?.(p);
                        }}
                        data-testid="attach-plugin"
                        data-name={p.name}
                      >
                        <PluginTile p={p} />
                        <span className="att-n">{pluginName(p)}</span>
                      </button>
                    ))
                  )}
                  {!!rows?.length && <div className="att-sep" />}
                  <button
                    type="button"
                    role="menuitem"
                    className="att-row att-manage"
                    onClick={() => {
                      setOpen(false);
                      onManage?.();
                    }}
                    data-testid="attach-manage"
                  >
                    <span className="att-ic">
                      <GearIcon />
                    </span>
                    <span className="att-n">{rows && !rows.length ? t("att.pluginsNone") : t("att.pluginsManage")}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const FolderGlyph = () => (
  <Icon name="folder" />
);

/** A plugin's name for people: the catalog title, else its folder name with the dashes spaced and a capital. */
export function pluginName(p: Pick<PluginRow, "title" | "name">): string {
  if (p.title) return p.title;
  const n = p.name.replace(/[-_]+/g, " ").trim();
  return n ? n[0].toUpperCase() + n.slice(1) : p.name;
}

/** A colour per plugin, the same every time: the logo's violet, coral, amber and pink with green, teal, blue and indigo
 *  between them, so neighbouring hues differ. */
const TILE = ["#b83fa8", "#e0595e", "#c98a2b", "#6f9a2e", "#2fa37a", "#2a8fc4", "#7c5cff", "#d33c8d"];
function tileColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE[h % TILE.length];
}

function PluginTile({ p }: { p: PluginRow }) {
  return (
    <span className="att-tile" style={{ background: tileColor(p.name) }} aria-hidden="true">
      {pluginName(p).charAt(0).toUpperCase()}
    </span>
  );
}

const GearIcon = () => (
  <Icon name="gear" />
);

const ClipIcon = () => (
  <Icon name="paperclip" />
);

/** The attachments above the input, as Codex shows them: a picture or video the person can see is a large square
 *  tile (the picture itself, cropped to fill; × on hover or focus; the name and size as its tooltip), so it reads at
 *  a glance; any other file, and a file that will not be sent (red), stays a one-line chip with its name and size.
 *
 *  Each chip's × is in the tab order and says what it is on ("File, menu-dec.txt, 4.2 KB, remove": the flow's reading), and Delete (or
 *  Backspace) on it removes the chip: the focus moves to the next chip first, else the one before, else `onEmpty` (the box), so the
 *  keyboard is not dropped out of the page with the chip it was on.
 *
 *  While the message is on its way (`reading`) each file that goes shows a small ring and the row is marked busy: the flow's "Each chip
 *  shows a small ring while the file is read". From ten chips (attachFiles.ts COLLAPSE_AT) the row is one chip that says how many and how
 *  big, and opens to the files; it stays open while any chip is red (blocked or unreadable), so the one to remove is never hidden. */
export function Chips({ chips, onRemove, onEmpty, reading = false }: { chips: Chip[]; onRemove: (id: string) => void; onEmpty?: () => void; reading?: boolean }) {
  const [open, setOpen] = useState(false);
  const many = chips.length >= COLLAPSE_AT;
  const hasBlocked = chips.some((c) => c.broken || Boolean(c.reason));
  // Any red chip that blocks Send opens the row, and the row then stays open: taking the red chip out (Delete moves the focus to a
  // neighbour first) would otherwise shut the row on the chip the focus is on. Under ten chips there is no summary to open, so the choice is dropped.
  if (many && !open && hasBlocked) setOpen(true);
  else if (!many && open) setOpen(false);
  if (!chips.length) return null;
  const shown = !many || open || hasBlocked;
  const going = chips.filter((c) => !c.reason);
  const left = chips.length - going.length;
  const size = fileSize(going.reduce((n, c) => n + c.size, 0));
  return (
    <div className="att-chips" data-testid="attach-chips" aria-busy={reading || undefined}>
      {many && (
        // the one chip for many files: a button that opens and closes the row, so a keyboard reaches each file too
        <button
          type="button"
          className={`att-chip att-many${left ? " bad" : ""}`}
          aria-expanded={shown}
          aria-label={t(shown ? "att.manyHide" : "att.manyShow", { n: chips.length, size })}
          onClick={() => setOpen((v) => !v)}
          data-testid="attach-many"
        >
          <span className="att-thumb att-badge" aria-hidden="true">
            <Icon name="paperclip" />
          </span>
          <span className="att-name">{t("att.many", { n: chips.length, size })}</span>
          {left > 0 && <span className="att-size">{t("att.manyLeft", { n: left })}</span>}
          <ChevronDown />
        </button>
      )}
      {shown && chips.map((c) => {
        const tile = !c.reason && !!c.url && (c.kind === "image" || c.kind === "video");
        const note = c.reason ?? (c.smaller ? `${fileSize(c.size)} · ${t("att.smaller")}` : fileSize(c.size));
        const label = `${c.name} · ${note}`;
        return (
          <div
            key={c.id}
            className={`att-chip${c.reason ? " bad" : ""}${tile ? " tile" : ""}`}
            data-testid="attach-chip"
            data-chip={c.id}
            data-name={c.name}
            data-tile={tile || undefined}
            data-reading={reading && !c.reason ? "true" : undefined}
            data-broken={c.broken || undefined}
            title={label}
            onKeyDown={(e) => {
              const hit = chipKey(e, chips.map((x) => x.id), c.id);
              if (!hit) return;
              e.preventDefault();
              if (hit.next) e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-chip="${hit.next}"] .att-x`)?.focus();
              else onEmpty?.();
              onRemove(c.id);
            }}
          >
            <Thumb chip={c} />
            <span className={tile ? "att-name att-vh" : "att-name"}>{c.name}</span>
            {reading && !c.reason && (
              <span className="att-reading" aria-hidden="true" data-testid="attach-reading">
                <Spinner size={tile ? 22 : 12} />
              </span>
            )}
            <span className={tile ? "att-size att-vh" : "att-size"} data-testid="attach-chip-note">
              {note}
            </span>
            <button type="button" className="att-x" aria-label={t("att.chipOf", { name: c.name, note })} onClick={() => onRemove(c.id)} data-testid="attach-remove">
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Thumb({ chip }: { chip: Chip }) {
  if (chip.url && chip.kind === "image") return <img className="att-thumb" src={chip.url} alt="" />;
  if (chip.url && chip.kind === "video")
    return (
      <span className="att-thumb att-vid">
        <video src={chip.url} muted playsInline preload="metadata" />
        <span className="att-play">▶</span>
      </span>
    );
  return <span className="att-thumb att-badge">{badgeFor(chip.name)}</span>;
}

/** Dragging files over the chat area shows a dashed "Drop to attach" overlay; dropping adds chips. */
export function useDropZone(anchor: React.RefObject<HTMLElement | null>, enabled: boolean, onFiles: (f: File[]) => void) {
  const [zone, setZone] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState(false);
  const cb = useRef(onFiles);
  cb.current = onFiles;
  useEffect(() => {
    const pane = anchor.current?.closest<HTMLElement>(".pane") ?? null;
    setZone(pane);
    if (!pane || !enabled) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setOver(true);
    };
    const overFn = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) cb.current(files);
    };
    pane.addEventListener("dragenter", enter);
    pane.addEventListener("dragover", overFn);
    pane.addEventListener("dragleave", leave);
    pane.addEventListener("drop", drop);
    return () => {
      pane.removeEventListener("dragenter", enter);
      pane.removeEventListener("dragover", overFn);
      pane.removeEventListener("dragleave", leave);
      pane.removeEventListener("drop", drop);
    };
  }, [anchor, enabled]);
  return over && zone
    ? createPortal(
        <div className="att-drop" data-testid="attach-drop">
          <span>{t("att.drop")}</span>
        </div>,
        zone,
      )
    : null;
}

/** The text files a conversation read back says went with a message (item 238d2): only their names, since the words are never read
 *  back and no size is known in bytes. Drawn where there are no local copies to show. */
export function KeptFiles({ files }: { files: { name: string; chars: number }[] }) {
  return (
    <div className="media att-sent" data-testid="kept-files" data-grid={gridOf(files.map(() => "file"))}>
      {files.map((f, i) => (
        <FileRow key={i} name={f.name} title={f.name} testId="kept-file" />
      ))}
    </div>
  );
}

/** Files in the person's own bubble, from the local copies made when they were picked. */
export function SentFiles({ files }: { files: SentFile[] }) {
  return (
    <div className="media att-sent" data-testid="sent-files" data-grid={gridOf(files.map((f) => (f.url ? f.kind : "file")))}>
      {files.map((f, i) =>
        f.url && f.kind === "image" ? (
          <ImageTile key={i} url={f.url} name={f.name} />
        ) : f.url && f.kind === "video" ? (
          <video key={i} className="media-video" src={f.url} controls preload="metadata" />
        ) : (
          <FileRow key={i} name={f.name} size={f.size} title={f.name} testId="sent-file" />
        ),
      )}
    </div>
  );
}
