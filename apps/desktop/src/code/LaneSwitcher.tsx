// The palette's own rows and surfaces, with no input: the held key owns selection.
import { useEffect, useRef } from "react";
import { t, type Key } from "../i18n";
import { LaneDot } from "./LaneDot";
import { laneMarkOf, markWords } from "./laneMark";
import { cancelLaneSwitcher, pickLaneSwitcher, useLaneSwitcher } from "./switcherState";
import "../palette/palette.css";

export function LaneSwitcher() {
  const held = useLaneSwitcher();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (held) {
      list.current?.focus();
      document.getElementById(`lane-switcher-${held.cycle.selected}`)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [held]);
  if (!held) return null;
  return (
    <div className="pal-back" onMouseDown={(e) => e.target === e.currentTarget && cancelLaneSwitcher()}>
      <div className="pal" role="dialog" aria-modal="true" aria-label={t("pal.switcher")} aria-describedby="lane-switcher-help" data-testid="lane-switcher">
        <div className="pal-h">{t("pal.switcher")}</div>
        <ul className="pal-list" ref={list} tabIndex={-1} role="listbox" aria-label={t("pal.lanes")} aria-activedescendant={`lane-switcher-${held.cycle.selected}`}>
          {held.groups.map((g) => (
            <li className="pal-g" role="presentation" key={g.bucket} data-testid={`lane-switcher-${g.bucket}`}>
              <div className="pal-h">{t(`pal.bucket.${g.bucket}` as Key)}</div>
              <ul role="presentation">
                {g.rows.map((r) => {
                  const mark = laneMarkOf(r.status, r.notLooked, null, r.passed);
                  return <li id={`lane-switcher-${r.id}`} key={r.id} role="option" aria-selected={held.cycle.selected === r.id} className={`pal-row${held.cycle.selected === r.id ? " on" : ""}${mark.notLooked ? " unread" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pickLaneSwitcher(r.id)} data-testid="lane-switcher-row" data-lane={r.id}>
                    <LaneDot mark={mark} />
                    <span className="pal-n">{r.title}</span>
                    <span className="vh">{markWords(mark)}{mark.notLooked ? `, ${t("lane.notLooked")}` : ""}</span>
                    {r.branch && <span className="pal-sub">{r.branch.name}</span>}
                  </li>;
                })}
              </ul>
            </li>
          ))}
        </ul>
        <div className="pal-foot" id="lane-switcher-help">{t(held.chord ? "pal.switchHelp" : "pal.switchKeysHelp")}</div>
      </div>
    </div>
  );
}
