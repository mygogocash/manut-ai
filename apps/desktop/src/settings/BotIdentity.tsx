// Bot identity editing: picture and display name, plus the read-only "what this bot has done" facts.
// Used by the bot page in Settings. Only presentation changes: the Hermes profile id never moves.
import { useEffect, useRef, useState } from "react";
import type { Bot, BotInfo } from "../lib/protocol";
import { useStore } from "../state/store";
import { Avatar, SourceIcon, Spinner } from "../ui";
import { shownId } from "../ui/face";
import { shortTime } from "../app/time";
import { lang, t, tx } from "../i18n";
import { composing } from "../lib/ime";
import { Icon } from "../ui/icons";
import { BUDDY } from "../ui/face";
import { LookEditor } from "../pages/LookEditor";

const SIDE = 256;
const KINDS = ["image/png", "image/jpeg", "image/webp"];

/** Center-crop to a square and scale to 256px PNG, so any photo fits Hermes' 2 MB cap and reads round. */
async function squarePicture(file: Blob): Promise<string> {
  if (!KINDS.includes(file.type)) throw new Error(t("id.picKinds"));
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error(t("id.picUnreadable")));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = c.height = SIDE;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error(t("id.picUnreadable"));
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIDE, SIDE);
    return c.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const msg = (e: unknown) =>
  typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);

/** Picture editing state shared by the big avatar (click or drop) and the inline "Change picture" link. */
export function usePictureEditor(bot: Bot) {
  const s = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const apply = async (file: Blob | null | undefined) => {
    if (!file) return;
    setErr("");
    setBusy(true);
    try {
      // The shop is noted before the picture is prepared, which takes a while, so a switch made meanwhile refuses the upload.
      const at = s.shopMark();
      await s.setAvatar(bot.name, await squarePicture(file), at);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setErr("");
    setBusy(true);
    try {
      await s.setAvatar(bot.name, null);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const pick = () => input.current?.click();
  const fileInput = (
    <input
      ref={input}
      type="file"
      accept={KINDS.join(",")}
      hidden
      data-testid="avatar-file"
      onChange={(e) => {
        void apply(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );
  return { busy, err, apply, reset, pick, fileInput, own: bot.avatar_rev != null };
}

/** The bot's picture, 64px: click or drop a picture on it; a camera shows on hover. */
export function AvatarEditor({ bot, ed }: { bot: Bot; ed: ReturnType<typeof usePictureEditor> }) {
  const [over, setOver] = useState(false);
  const { busy, apply, pick } = ed;
  return (
    <div className="be-av-wrap">
      <button
        type="button"
        className={`be-av${over ? " over" : ""}`}
        onClick={pick}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void apply(e.dataTransfer.files?.[0]);
        }}
        disabled={busy}
        title={t("id.changePic")}
        aria-label={t("id.changePicOf", { bot: bot.display_name })}
        data-testid="avatar-edit"
      >
        <Avatar bot={bot.name} size={64} />
        <span className="be-av-cover" aria-hidden="true">
          {busy ? <Spinner size={14} label={t("id.savingPic")} /> : <CameraIcon />}
        </span>
      </button>
      {ed.fileInput}
    </div>
  );
}

/** Inline picture actions next to Open chat, plus the error line when a picture was refused. */
export function PictureActions({ ed }: { ed: ReturnType<typeof usePictureEditor> }) {
  return (
    <>
      <button type="button" className="be-link" onClick={ed.pick} disabled={ed.busy} data-testid="avatar-change">
        {t("id.changePic")}
      </button>
      {ed.own && (
        <button type="button" className="be-link" onClick={() => void ed.reset()} disabled={ed.busy} data-testid="avatar-reset">
          {t("id.defaultFace")}
        </button>
      )}
      {ed.err && (
        <span className="be-err" role="alert" data-testid="avatar-error">
          {ed.err}
        </span>
      )}
    </>
  );
}

/** Edit look (item 322), beside Change picture: the look editor on this member, and its Saved once it saves, until the next
 *  edit. The big face above still takes a picture, as it did before the redesign; this is the flow's way in from the member's
 *  page. Not offered for Manut, whose face is the logo. */
export function LookLink({ bot }: { bot: Bot }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  if (bot.name === BUDDY) return null;
  return (
    <>
      <button
        type="button"
        className="be-link"
        onClick={() => {
          setSaved(false);
          setOpen(true);
        }}
        aria-haspopup="dialog"
        data-testid="look-edit"
      >
        {t("face.edit")}
      </button>
      {saved && (
        <span className="be-saved" role="status" data-testid="look-saved">
          {t("face.saved")}
        </span>
      )}
      {open && (
        <LookEditor
          member={bot.name}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            setSaved(true);
          }}
        />
      )}
    </>
  );
}

/** The bot's name, shown big; the pencil turns it into a field (Enter saves, Escape cancels). */
export function NameEditor({ bot }: { bot: Bot }) {
  const s = useStore();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(bot.display_name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const pen = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (!editing) setValue(bot.display_name);
  }, [bot.display_name, editing]);
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  useEffect(() => {
    // Closing the editor (Esc, Cancel, a saved name) takes the field away, and the keyboard with it: a keyboard that is nowhere is outside
    // the Settings window, which keeps Tab and Esc to itself only for keys that are inside it. It goes back to the pencil that opened the
    // editor; one that something else took in the meantime stays where it is (item 326, CodeRabbit on #478).
    if (wasEditing.current && !editing && document.activeElement === document.body) pen.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const save = async () => {
    const next = value.trim();
    if (next === bot.display_name) {
      setEditing(false);
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await s.renameBot(bot.name, next);
      setEditing(false);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  if (!editing)
    return (
      <div className="be-name">
        <b data-testid="bot-name">{bot.display_name}</b>
        <button ref={pen} type="button" className="be-pen" onClick={() => setEditing(true)} aria-label={t("id.rename")} title={t("id.rename")} data-testid="rename">
          <PenIcon />
        </button>
      </div>
    );
  return (
    <div className="be-name-edit">
      <input
        ref={field}
        value={value}
        maxLength={64}
        placeholder={shownId(bot.name)}
        aria-label={t("id.botName")}
        data-testid="rename-input"
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          // A key that steers an input method (Chinese, Japanese, Korean) is the method's: its Enter commits a word and is not a save, and
          // its Esc cancels the word and not the edit, so the draft is not lost to it (CodeRabbit on #478)
          if (composing(e)) return;
          if (e.key === "Enter") void save();
          if (e.key === "Escape") {
            // the edit is closed by this Esc, and the Settings window around it stays (item 326)
            e.preventDefault();
            setEditing(false);
            setErr("");
          }
        }}
      />
      <button type="button" className="st-btn" onClick={() => void save()} disabled={busy} data-testid="rename-save">
        {busy ? t("id.saving") : t("id.save")}
      </button>
      <button type="button" className="be-link quiet" onClick={() => setEditing(false)} disabled={busy}>
        {t("id.cancel")}
      </button>
      <div className="be-hint">
        {err ? (
          <span className="be-err" role="alert">
            {err}
          </span>
        ) : (
          tx("id.nameHint", { id: <code>{shownId(bot.name)}</code> })
        )}
      </div>
    </div>
  );
}

const SOURCE: Record<string, string> = { slack: "Slack", discord: "Discord", cron: "Cron", telegram: "Telegram" };
export const placeName = (src: string) => SOURCE[src] ?? src.charAt(0).toUpperCase() + src.slice(1);

function sinceLabel(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  return d.toLocaleDateString(lang(), { month: "short", day: "numeric", year: "numeric" });
}

/** Read-only facts for the bot page: where it works (sessions per place), skills, routines, since when. */
export function useBotInfo(bot: Bot): BotInfo | null | undefined {
  const s = useStore();
  const [info, setInfo] = useState<BotInfo | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setInfo(undefined);
    s.botInfo(bot.name).then(
      (r) => live && setInfo(r),
      () => live && setInfo(null),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.name]);
  return info;
}

export function BotFacts({ info }: { info: BotInfo | null | undefined }) {
  if (info === undefined)
    return (
      <div className="be-facts" data-testid="bot-facts">
        <Spinner size={12} label={t("id.loading")} />
      </div>
    );
  if (info === null) return <div className="be-facts muted">{t("id.unreadable")}</div>;
  const places = Object.entries(info.places);
  const total = places.reduce((a, [, n]) => a + n, 0);
  return (
    <div className="be-facts" data-testid="bot-facts">
      <div className="be-stats">
        <Stat n={total} label={total === 1 ? t("id.elsewhere1") : t("id.elsewhere")} />
        <Stat n={info.skills} label={info.skills === 1 ? t("id.skill1") : t("id.skills")} />
        <Stat n={info.routines} label={info.routines === 1 ? t("id.routine1") : t("id.routines")} />
        <Stat text={info.last_active ? shortTime(info.last_active) : "—"} label={t("id.lastActive")} />
      </div>
      {places.length > 0 && (
        <div className="be-places" data-testid="bot-places">
          {places.map(([src, n]) => (
            <span key={src} className="be-place">
              <SourceIcon source={src} size={12} />
              {placeName(src)}
              <b>{n}</b>
            </span>
          ))}
          {info.first_active && <span className="be-since">{t("id.since", { date: sinceLabel(info.first_active) })}</span>}
        </div>
      )}
    </div>
  );
}

function Stat({ n, text, label }: { n?: number; text?: string; label: string }) {
  return (
    <div className="be-stat">
      <b>{text ?? (n ?? 0).toLocaleString(lang())}</b>
      <span>{label}</span>
    </div>
  );
}

function CameraIcon() {
  return (
    <Icon name="camera" />
  );
}

function PenIcon() {
  return (
    <Icon name="pencil" />
  );
}
