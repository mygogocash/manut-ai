import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import type { MachineSnapshot } from "../remote/machine";
import type { HelperStatus } from "../terminal/helper";
import { MACHINE_CONSENT_POINTS, MachineView, consentPoints } from "./MachineSection";
import { withoutTags } from "../withoutTags";

const OFF: MachineSnapshot = { status: { on: false, loginItem: "notRegistered", keepAwake: { enabled: true, held: false }, hidden: false }, consenting: false, busy: false, failed: false };
function view(change: Partial<MachineSnapshot> = {}) {
  const noop = () => undefined;
  return renderToString(<MachineView snapshot={{ ...OFF, ...change }} onSwitch={noop} onAccept={noop} onCancel={noop} onRead={noop} />);
}
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&gt;/g, ">").replace(/\s+/g, " ");

beforeEach(() => setLang("en"));
describe("Run as a machine in Sharing and access", () => {
  it("starts off and shows read-back login, keep-awake and window status", () => {
    const html = view();
    expect(html).toContain('aria-checked="false"');
    expect(html).not.toContain('data-testid="machine-consent"');
    expect(words(html)).toContain("Not registered with macOS.");
    expect(words(html)).toContain("Closing the lid still sleeps this Mac.");
    expect(words(html)).toContain("App window Open.");
  });
  it("shows the complete consent while the setting remains off, with Cancel and Agree", () => {
    const html = view({ consenting: true });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-checked="false"');
    const text = words(html);
    for (const key of MACHINE_CONSENT_POINTS) {
      expect(text).toContain(DICT.en[key]);
      for (const lang of LANGS) expect(DICT[lang][key]).toBe(DICT.en[key]);
    }
    for (const term of ["logged in and awake", "close a laptop lid", "relay sees internet addresses", "FileVault", "Quit Manut AI", "Cancel", "Agree and turn on"]) expect(text).toContain(term);
  });
  it("says plainly when macOS needs approval and reports an active assertion and hidden window", () => {
    const html = view({ status: { on: true, loginItem: "requiresApproval", keepAwake: { enabled: true, held: true }, hidden: true } });
    expect(html).toContain('aria-checked="true"');
    const text = words(html);
    expect(text).toContain("Needs your approval in System Settings > General > Login Items.");
    expect(text).toContain("Keeping this Mac awake now");
    expect(text).toContain("Hidden. The app keeps running.");
  });
  it("disables unsupported or pending writes, and shows failures with a status refresh", () => {
    for (const snapshot of [{ status: null }, { busy: true }, { status: { ...OFF.status!, loginItem: "unavailable" as const } }]) {
      expect(view(snapshot)).toMatch(/disabled=""[^>]*data-testid="machine-switch"|data-testid="machine-switch"[^>]*disabled/);
    }
    expect(words(view({ failed: true }))).toContain("Could not finish changing Run as a machine.");
    expect(view({ failed: true })).toContain('role="alert"');
  });
});

// Item 153i: what the machines page says of the terminal helper, and the one consent line that is true only while it is on.
describe("the terminal helper in Run as a machine", () => {
  const HELPER: HelperStatus = { enabled: true, state: "running", version: "0.1.1", sessions: 3, health: "healthy" };
  const withHelper = (helper: HelperStatus | undefined, consenting = false) => view({ status: { ...OFF.status!, helper }, consenting });
  const LINE = "Terminals and agents keep running while Manut AI restarts or updates.";

  it("shows nothing of the helper, and the consent as it always read, while its switch is off", () => {
    for (const helper of [undefined, { ...HELPER, enabled: false }]) {
      const html = withHelper(helper, true);
      expect(html).not.toContain('data-testid="machine-helper"');
      expect(words(html)).not.toContain("Terminal helper");
      expect(words(html)).not.toContain(LINE);
    }
    expect(consentPoints(undefined)).toEqual(MACHINE_CONSENT_POINTS);
    expect(consentPoints({ ...HELPER, enabled: false })).toEqual(MACHINE_CONSENT_POINTS);
  });

  it("says how many terminals the running helper keeps", () => {
    const text = words(withHelper(HELPER));
    expect(text).toContain("Terminal helper");
    expect(text).toContain("Running. Terminals it keeps: 3.");
  });

  it("says when the helper is on but has not started, and when its terminals cannot reach Apple's certificate service", () => {
    expect(words(withHelper({ ...HELPER, state: "not_running", sessions: 0, health: "unknown" }))).toContain("On. It starts with the next terminal you open.");
    expect(words(withHelper({ ...HELPER, health: "degraded" }))).toContain("terminals started before cannot reach Apple's certificate service. See Settings > Terminal.");
    // a degraded helper that keeps nothing has nothing to warn of
    expect(words(withHelper({ ...HELPER, health: "degraded", sessions: 0 }))).toContain("Running. Terminals it keeps: 0.");
  });

  it("adds one line to the consent while the helper is on, after what keeps running, and no other", () => {
    expect(consentPoints(HELPER)).toEqual(["machine.consent.running", "machine.consent.helper", ...MACHINE_CONSENT_POINTS.slice(1)]);
    const text = words(withHelper(HELPER, true));
    expect(text).toContain(LINE);
    expect(text.indexOf(LINE)).toBeGreaterThan(text.indexOf("While the window is hidden"));
    expect(text.indexOf(LINE)).toBeLessThan(text.indexOf("This Mac must stay logged in and awake."));
    for (const lang of LANGS) expect(DICT[lang]["machine.consent.helper"]).toBe(DICT.en["machine.consent.helper"]);
  });
});
