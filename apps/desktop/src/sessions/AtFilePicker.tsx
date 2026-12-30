// `@` file mention dropdown for coding chats: displays strictly workspace-confined relative paths,
// keeping keyboard focus on the composer textarea so typing and arrow navigation never lose the caret.
import "../chat/parts/skills.css";
import { t } from "../i18n";
import { Icon } from "../ui/icons";

function splitPath(path: string): { name: string; dir: string } {
  const slash = path.lastIndexOf("/");
  if (slash < 0) return { name: path, dir: "" };
  return { name: path.slice(slash + 1), dir: path.slice(0, slash) };
}

export function AtFilePicker({
  items,
  active,
  reading,
  failed,
  onPick,
  onHover,
}: {
  items: readonly string[];
  active: number;
  reading: boolean;
  failed: boolean;
  onPick: (path: string) => void;
  onHover: (index: number) => void;
}) {
  // Never steal focus from the composer textarea when clicking a row.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div className="sk-pop ss-at-pop" role="listbox" aria-label={t("sessions.atFiles")} data-testid="at-file-picker">
      {items.length > 0 ? (
        items.map((path, i) => {
          const { name, dir } = splitPath(path);
          return (
            <div
              key={path}
              role="option"
              aria-selected={i === active}
              className={`sk-row${i === active ? " on" : ""}`}
              title={path}
              data-testid="at-file-option"
              data-path={path}
              onMouseDown={keepFocus}
              onMouseMove={() => i !== active && onHover(i)}
              onClick={() => onPick(path)}
            >
              <Icon name="file" />
              <span className="sk-name">{name}</span>
              {dir && <span className="sk-d">{dir}</span>}
            </div>
          );
        })
      ) : reading ? (
        <div className="sk-none" role="status" data-testid="at-file-reading">
          {t("sessions.atFilesReading")}
        </div>
      ) : failed ? (
        <div className="sk-none" role="status" data-testid="at-file-failed">
          {t("sessions.atFilesFailed")}
        </div>
      ) : (
        <div className="sk-none" data-testid="at-file-empty">
          {t("sessions.atFilesEmpty")}
        </div>
      )}
    </div>
  );
}
