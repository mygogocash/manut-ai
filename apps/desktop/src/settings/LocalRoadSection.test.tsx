import { renderToString } from "react-dom/server";
import { beforeEach, expect, it } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import { LocalRoadSection } from "./LocalRoadSection";

beforeEach(() => setLang("en"));
const noop = () => {};
it("starts off, with the exact network warning behind a separate consent sheet in every dictionary", () => {
  const props = { road: { state: "off" as const }, consenting: false, onSwitch: noop, onAccept: noop, onCancel: noop };
  const off = renderToString(<LocalRoadSection {...props} />);
  expect(off).toContain('aria-checked="false"'); expect(off).not.toContain('role="dialog"');
  const sheet = renderToString(<LocalRoadSection {...props} consenting />);
  expect(sheet).toContain('aria-checked="false"'); expect(sheet).toContain('role="dialog"');
  expect(DICT.en["local.consent.network"]).toBe("Anyone on this network can try to reach this machine. It answers only devices you paired. Do not turn this on over Wi-Fi your customers use.");
  for (const lang of LANGS) {
    setLang(lang);
    const text = renderToString(<LocalRoadSection {...props} consenting />);
    for (const key of ["local.consent.network", "local.consent.boundary", "local.consent.accept", "local.consent.cancel"] as const) {
      expect(DICT[lang][key]).toBeTruthy();
      expect(text).toContain(DICT[lang][key].replaceAll("'", "&#x27;"));
    }
  }
});
it("keeps off available while starting, on, or failed", () => {
  for (const road of [{ state: "starting" as const }, { state: "on" as const, addresses: [] }, { state: "failed" as const }]) {
    const html = renderToString(<LocalRoadSection road={road} consenting={false} onSwitch={noop} onAccept={noop} onCancel={noop} />);
    expect(html).not.toContain('disabled=""');
  }
});
