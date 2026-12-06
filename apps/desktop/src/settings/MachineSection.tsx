import { useEffect, useRef, useSyncExternalStore } from "react";
import { type Key, t } from "../i18n";
import { Toggle } from "../pages/kit";
import { machineSetting, type LoginItemState, type MachineSnapshot } from "../remote/machine";
import type { HelperStatus } from "../terminal/helper";
import { Row } from "./DevRow";

export const MACHINE_CONSENT_POINTS: Key[] = [
  "machine.consent.running", "machine.consent.login", "machine.consent.awake", "machine.consent.relay", "machine.consent.roads", "machine.consent.protect", "machine.consent.stop",
];
/** The consent sheet's points. While the terminal helper's switch is on, one more says what keeps running through a restart
 *  or an update; with the switch off the sheet reads as it always has, since the line would not be true. */
export function consentPoints(helper: HelperStatus | undefined): Key[] {
  return helper?.enabled ? [MACHINE_CONSENT_POINTS[0], "machine.consent.helper", ...MACHINE_CONSENT_POINTS.slice(1)] : MACHINE_CONSENT_POINTS;
}
/** What the helper row says: nothing is drawn for a helper whose switch is off. */
function helperWords(helper: HelperStatus): { key: Key; n?: number } {
  if (helper.health === "degraded" && helper.sessions > 0) return { key: "machine.helper.degraded" };
  if (helper.state === "running") return { key: "machine.helper.running", n: helper.sessions };
  return { key: "machine.helper.idle" };
}
const LOGIN_WORDS: Record<LoginItemState, Key> = {
  notRegistered: "machine.login.off", enabled: "machine.login.on", requiresApproval: "machine.login.approval", notFound: "machine.login.missing", unavailable: "machine.login.unavailable",
};

export interface MachineViewProps {
  snapshot: MachineSnapshot;
  onSwitch(on: boolean): void;
  onAccept(): void;
  onCancel(): void;
  onRead(): void;
}

export function MachineView({ snapshot, onSwitch, onAccept, onCancel, onRead }: MachineViewProps) {
  const { status, consenting, busy, failed } = snapshot;
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (consenting) cancel.current?.focus(); }, [consenting]);
  return <section data-testid="machine-section" aria-label={t("machine.title")}>
    <div className="st-gh">{t("machine.title")}</div>
    <div className="st-grp">
      <Row title={t("machine.title")} hint={t(status?.on ? "machine.on" : "machine.off")}>
        <Toggle on={status?.on ?? false} label={t("machine.title")} disabled={busy || !status || (!status.on && status.loginItem === "unavailable")} onChange={onSwitch} testId="machine-switch" />
      </Row>
      <Row title={t("machine.login")} hint={t(status ? LOGIN_WORDS[status.loginItem] : "machine.reading")} />
      {status && <>
        <Row title={t("machine.awake")} hint={t(!status.keepAwake.enabled ? "machine.awake.off" : status.keepAwake.held ? "machine.awake.held" : "machine.awake.ready")} />
        {status.helper?.enabled && <Row title={t("machine.helper")} hint={(({ key, n }) => t(key, n === undefined ? undefined : { n }))(helperWords(status.helper))} testId="machine-helper" />}
        <Row title={t("machine.window")} hint={t(status.hidden ? "machine.window.hidden" : "machine.window.open")}>
          <button type="button" className="btn" disabled={busy} onClick={onRead} data-testid="machine-refresh">{t("machine.refresh")}</button>
        </Row>
      </>}
    </div>
    {busy && <p className="st-note" role="status">{t("machine.saving")}</p>}
    {failed && <p className="st-note" role="alert">{t("machine.failed")} <button type="button" className="btn" onClick={onRead}>{t("machine.refresh")}</button></p>}
    {consenting && <div className="rm-card rm-consent" role="dialog" aria-modal="false" aria-labelledby="machine-consent-title" data-testid="machine-consent" onKeyDown={(event) => { if (event.key !== "Escape") return; event.preventDefault(); onCancel(); }}>
      <h3 id="machine-consent-title">{t("machine.consent.title")}</h3>
      <ul>{consentPoints(status?.helper).map((key) => <li key={key}>{t(key)}</li>)}</ul>
      <div className="rm-acts">
        <button ref={cancel} type="button" className="btn ghost" onClick={onCancel} data-testid="machine-consent-no">{t("machine.consent.cancel")}</button>
        <button type="button" className="btn dark" onClick={onAccept} data-testid="machine-consent-yes">{t("machine.consent.accept")}</button>
      </div>
    </div>}
  </section>;
}

export function MachineSection() {
  const setting = machineSetting();
  const snapshot = useSyncExternalStore(setting.subscribe, setting.snapshot, setting.snapshot);
  useEffect(() => {
    const read = () => { void setting.load(); };
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [setting]);
  return <MachineView snapshot={snapshot} onSwitch={(on) => void setting.switch(on)} onAccept={() => void setting.accept()} onCancel={() => setting.cancel()} onRead={() => void setting.load()} />;
}
