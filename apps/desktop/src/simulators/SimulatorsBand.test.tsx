// The Code page's phone simulators band (item 110, docs/phone-simulators.md): what it shows in each state, drawn as a
// string from the pure view. What each press does, the listing every five seconds and the screen's pictures run in a
// browser against a stand-in shell in e2e/simulators.spec.ts.
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { t } from "../i18n";
import { SimulatorsView, type SimulatorsViewProps } from "./SimulatorsBand";
import type { Device, Listing } from "./shell";

const IPHONE_OFF: Device = { id: "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9", name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "off" };
const IPAD_ON: Device = { id: "ios:11111111-2222-4333-8444-555555555555", name: "iPad Air", platform: "ios", system: "iOS 26.1", state: "on" };
const PIXEL_OFF: Device = { id: "android:Pixel_Test_API_36", name: "Pixel_Test_API_36", platform: "android", system: "Android", state: "off" };
const listing = (...devices: Device[]): Listing => ({ ios: "ready", android: "ready", devices });
/** Words as React writes them into markup. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const tx: typeof t = (key, vars) => esc(t(key, vars));

function draw(over: Partial<SimulatorsViewProps> = {}): string {
  const props: SimulatorsViewProps = {
    found: { ios: true, android: true }, open: true, listing: listing(IPHONE_OFF, IPAD_ON, PIXEL_OFF), listFailed: false,
    shown: null, asking: null, busy: new Set(), notes: {}, held: () => false,
    onOpen: () => {}, onAct: () => {}, onShow: () => {}, onAsk: () => {}, screen: (d) => <div data-testid="screen-of">{d.id}</div>,
    ...over,
  };
  return renderToString(<SimulatorsView {...props} />);
}
/** The markup of one device's row, from its opening tag to the next row. */
function row(html: string, device: Device): string {
  const at = html.indexOf(device.name);
  expect(at, device.name).toBeGreaterThan(-1);
  const end = html.indexOf("</li>", at);
  return html.slice(html.lastIndexOf("<li", at), end);
}
const button = (label: string) => new RegExp(`<button[^>]*>${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</button>`);

describe("before it is opened", () => {
  it("says plainly that neither tool is installed, and offers nothing", () => {
    const html = draw({ found: { ios: false, android: false }, open: false, listing: null });
    expect(html).toContain(tx("sims.none"));
    expect(html).not.toContain('data-testid="sims-open"');
  });

  it("says which tools are here and that nothing runs until it is opened", () => {
    for (const [found, line] of [[{ ios: true, android: true }, "sims.both"], [{ ios: true, android: false }, "sims.onlyIos"], [{ ios: false, android: true }, "sims.onlyAndroid"]] as const) {
      const html = draw({ found, open: false, listing: null });
      expect(html).toContain(tx(line));
      expect(html).toContain(tx("sims.closedHint"));
      expect(html).toMatch(/aria-expanded="false"[^>]*data-testid="sims-open"/);
      expect(html).not.toContain(IPHONE_OFF.name);
    }
  });

  it("shows nothing but its title while it has not heard from the shell", () => {
    const html = draw({ found: null, open: false, listing: null });
    expect(html).toContain(tx("sims.title"));
    expect(html).not.toContain(tx("sims.none"));
  });
});

describe("open", () => {
  it("offers Start and Erase on a device that is off, and Show and Shut down on one that is on", () => {
    const html = draw();
    const off = row(html, IPHONE_OFF), on = row(html, IPAD_ON);
    expect(off).toMatch(button(t("sims.start")));
    expect(off).toMatch(button(t("sims.erase")));
    expect(off).not.toMatch(button(t("sims.show")));
    expect(off).not.toMatch(button(t("sims.stop")));
    expect(on).toMatch(button(t("sims.show")));
    expect(on).toMatch(button(t("sims.stop")));
    expect(on).not.toMatch(button(t("sims.start")));
    expect(on).not.toMatch(button(t("sims.erase")));
    expect(off).toContain(tx("sims.state.off"));
    expect(on).toContain(tx("sims.state.on"));
  });

  it("says an Android Erase starts the device too", () => {
    expect(row(draw(), PIXEL_OFF)).toMatch(button(t("sims.eraseStart")));
  });

  it("offers only Shut down while starting, and nothing while stopping or busy", () => {
    const starting = { ...IPHONE_OFF, state: "starting" as const }, stopping = { ...IPAD_ON, state: "stopping" as const }, busy = { ...PIXEL_OFF, state: "busy" as const };
    const html = draw({ listing: listing(starting, stopping, busy) });
    expect(row(html, starting).match(/<button/g)?.length).toBe(1);
    expect(row(html, starting)).toMatch(button(t("sims.stop")));
    expect(row(html, stopping)).not.toContain("<button");
    expect(row(html, busy)).not.toContain("<button");
  });

  it("holds a press while that device's last press is under way", () => {
    expect(row(draw({ busy: new Set([IPHONE_OFF.id]) }), IPHONE_OFF)).toMatch(/<button[^>]*disabled=""[^>]*>Start<\/button>|<button[^>]*disabled=""/);
  });

  it("asks before an erase, naming the device, and says what goes", () => {
    const html = draw({ asking: IPHONE_OFF.id });
    expect(html).toContain(tx("sims.eraseAsk", { name: IPHONE_OFF.name }));
    expect(row(html, IPHONE_OFF)).toContain('data-testid="sims-erase-yes"');
    expect(row(html, IPHONE_OFF)).toMatch(button(t("sims.cancel")));
    expect(draw({ asking: PIXEL_OFF.id })).toContain(tx("sims.eraseAskAndroid", { name: PIXEL_OFF.name }));
  });

  it("draws its buttons as the kit's: an erase's confirm is the danger button and the way back the quiet one (item 328)", () => {
    const html = draw({ asking: IPHONE_OFF.id });
    const at = row(html, IPHONE_OFF);
    expect(at.match(/<button[^>]*data-testid="sims-erase-yes"[^>]*>/)![0]).toMatch(/class="k-btn k-danger"/);
    expect(at).toMatch(new RegExp(`<button[^>]*class="k-btn k-quiet"[^>]*>${tx("sims.cancel")}</button>`));
    // the toggle that opens the band says whether the list is shown, and nothing in the band is the old canvas's button
    expect(draw({ open: false, listing: null })).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-testid="sims-open"[^>]*class="k-btn"/);
    expect(html).not.toContain('class="btn"');
  });

  it("never asks to erase a device that is not off", () => {
    expect(row(draw({ asking: IPAD_ON.id }), IPAD_ON)).not.toContain("sims-erase-yes");
  });

  it("shows the screen of the device shown, only while it is on", () => {
    expect(draw({ shown: IPAD_ON.id })).toContain(`data-testid="screen-of">${IPAD_ON.id}`);
    expect(row(draw({ shown: IPAD_ON.id }), IPAD_ON)).toMatch(button(t("sims.hide")));
    expect(draw({ shown: IPHONE_OFF.id })).not.toContain("screen-of");
  });

  it("says when a paired phone is in control of a simulator", () => {
    const html = draw({ held: (id) => id === IPAD_ON.id });
    expect(row(html, IPAD_ON)).toContain(tx("sims.held"));
    expect(row(html, IPHONE_OFF)).not.toContain(tx("sims.held"));
  });

  it("says why a press did not happen, beside that device", () => {
    expect(row(draw({ notes: { [IPHONE_OFF.id]: "sims.failed.start" } }), IPHONE_OFF)).toContain(tx("sims.failed.start"));
  });

  it("says what a tool that is installed but did not list, or has no devices, needs", () => {
    expect(draw({ listing: { ios: "failed", android: "ready", devices: [] } })).toContain(tx("sims.iosFailed"));
    const empty = draw({ listing: { ios: "ready", android: "ready", devices: [] } });
    expect(empty).toContain(tx("sims.iosEmpty"));
    expect(empty).toContain(tx("sims.androidEmpty"));
    expect(draw({ listing: { ios: "missing", android: "failed", devices: [] } })).toContain(tx("sims.androidFailed"));
    expect(draw({ listing: null })).toContain(tx("sims.loading"));
    expect(draw({ listing: null, listFailed: true })).toContain(tx("sims.failed.list"));
  });

  it("offers nothing that installs on a phone or publishes", () => {
    const html = draw({ shown: IPAD_ON.id, asking: IPHONE_OFF.id }).toLowerCase();
    for (const word of ["install", "testflight", "app store", "play store", "publish", "upload"]) expect(html).not.toContain(word);
  });
});
