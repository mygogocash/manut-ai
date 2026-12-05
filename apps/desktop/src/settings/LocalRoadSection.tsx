// Settings › Sharing and access, the local-network road (item 108j, docs/multi-machine.md part 3 and R9): "Reach this machine
// over the local network", under the main switch, in the desktop app only. It starts off and opens a door on this network
// only after its own sheet, whose first sentence is the design's: anyone on the network can try to reach this machine, it
// answers only the devices that were paired, and it must not be on over Wi-Fi the shop's customers use. Turning it off
// closes every connection. Which machines reach it, and over what, is the shell's (`src-tauri/src/local_door.rs`).
import { useEffect, useRef } from "react";
import { t } from "../i18n";
import { Toggle } from "../pages/kit";
import type { LocalRoad } from "../remote/host";
import { Row } from "./DevRow";

export interface LocalRoadProps {
  road: LocalRoad;
  /** Its own sheet is open: the switch stays as it was until the person accepts it. */
  consenting: boolean;
  onSwitch(on: boolean): void;
  onAccept(): void;
  onCancel(): void;
}

/** The road's line: what it is doing, and where it listens while it is on. */
export function localHint(road: LocalRoad): string {
  return road.state === "on" ? t("local.on", { addresses: road.addresses.join(", ") }) : t(`local.${road.state}`);
}

export function LocalRoadSection({ road, consenting, onSwitch, onAccept, onCancel }: LocalRoadProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  // The safe answer has the focus, so a stray Enter declines.
  useEffect(() => {
    if (consenting) cancel.current?.focus();
  }, [consenting]);
  const on = road.state === "on" || road.state === "starting";
  return (
    <>
      <div className="st-grp" data-testid="remote-local">
        <Row title={t("local.title")} hint={localHint(road)}>
          <Toggle on={on} label={t("local.title")} onChange={onSwitch} testId="remote-local-switch" />
        </Row>
      </div>
      {consenting && (
        <div
          className="rm-card rm-consent"
          role="dialog"
          aria-modal="false"
          aria-labelledby="rm-local-consent-title"
          data-testid="remote-local-consent"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // the question is closed by this Esc, and the Settings window around it stays (item 326)
            event.preventDefault();
            onCancel();
          }}
        >
          <h3 id="rm-local-consent-title">{t("local.consent.title")}</h3>
          <p>{t("local.consent.network")}</p>
          <p>{t("local.consent.boundary")}</p>
          <div className="rm-acts">
            <button ref={cancel} type="button" className="btn ghost" onClick={onCancel} data-testid="remote-local-no">
              {t("local.consent.cancel")}
            </button>
            <button type="button" className="btn dark" onClick={onAccept} data-testid="remote-local-yes">
              {t("local.consent.accept")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
