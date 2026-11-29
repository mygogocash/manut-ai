import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import type { MachineSnapshot } from "../remote/machine";
import { MACHINE_CONSENT_POINTS, MachineView } from "./MachineSection";

const OFF: MachineSnapshot = { status: { on: false, loginItem: "notRegistered", keepAwake: { enabled: true, held: false }, hidden: false }, consenting: false, busy: false, failed: false };
function view(change: Partial<MachineSnapshot> = {}) {
  const noop = () => undefined;
  return renderToString(<MachineView snapshot={{ ...OFF, ...change }} onSwitch={noop} onAccept={noop} onCancel={noop} onRead={noop} />);
}
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&gt;/g, ">").replace(/\s+/g, " ");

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
