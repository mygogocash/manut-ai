// @vitest-environment jsdom
// Settings › Manut's AI asking the backend about the free allowance (item 304b): on, it is a road and the page says how much of
// this month's allowance is used, in baht from whole satang; a read that fails says it could not tell rather than "off"; and
// Practice (no read) keeps it as coming soon.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { satangText } from "../pages/job";
import type { HostedRead } from "../runtime/http/hostedLink";
import type { OwnKeyHost } from "../runtime/ownKey";
import { getStore } from "../state/store";
import { BuddyAiPage, connectedHosted } from "./BuddyAiPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const keys: OwnKeyHost = {
  ownKeyStatus: async () => ({ openai: false, anthropic: false }),
  ownKeySave: async () => {},
  ownKeyClear: async () => {},
  ownKeyTest: async () => "none",
  ownKeyChat: async () => 0,
  ownKeyStop: async () => {},
};

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  setLang("en");
});

const draw = async (hosted: (() => Promise<HostedRead>) | null) => {
  await act(async () => root.render(<BuddyAiPage host={keys} hosted={hosted} />));
};
const row = () => el.querySelector('[data-testid="bai-hosted"]');
const byFeature = () => el.querySelector<HTMLElement>('[data-testid="bai-by-feature"]');
const features = () => [...el.querySelectorAll<HTMLLIElement>('[data-testid="bai-by-feature"] li')];

describe("the free allowance in Settings", () => {
  it("is a road once the backend says it is on, with this month's use in baht", async () => {
    await draw(async () => ({ on: true, allowanceSatang: 5000, spentSatang: 1250, byFeature: [] }));
    expect(el.querySelector('[data-testid="bai-hosted-on"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="bai-hosted-soon"]')).toBeNull();
    expect(row()?.textContent).toContain(t("bai.h.use", { spent: satangText(1250), allowance: satangText(5000) }));
    expect([...el.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toContain(t("bai.hosted"));
  });

  it("shows this month's spend by feature from the same read, in the API's order, each in baht from whole satang", async () => {
    await draw(async () => ({ on: true, allowanceSatang: 5000, spentSatang: 1252, byFeature: [
      { feature: "before_features", spentSatang: 2 }, { feature: "buddy_routine", spentSatang: 50 }, { feature: "manut_chat", spentSatang: 1200 },
    ] }));
    expect(byFeature()?.dataset.state).toBe("read");
    expect(byFeature()?.textContent).toContain(t("bai.f.title"));
    expect(features().map((li) => li.textContent)).toEqual([
      t("bai.f.line", { feature: t("bai.f.manutChat"), spent: satangText(1200) }),
      t("bai.f.line", { feature: t("bai.f.buddyRoutine"), spent: satangText(50) }),
      t("bai.f.line", { feature: t("bai.f.before"), spent: satangText(2) }),
    ]);
  });

  it("says nothing was spent for a month with no call, and that it could not tell for a breakdown it could not read, never zero", async () => {
    await draw(async () => ({ on: true, allowanceSatang: 5000, spentSatang: 0, byFeature: [] }));
    expect(byFeature()?.dataset.state).toBe("none");
    expect(byFeature()?.textContent).toContain(t("bai.f.none"));
    act(() => root.unmount());
    root = createRoot(el);
    await draw(async () => ({ on: true, allowanceSatang: 5000, spentSatang: 1250, byFeature: "unknown" }));
    expect(byFeature()?.dataset.state).toBe("unknown");
    expect(byFeature()?.textContent).toContain(t("bai.f.unread"));
    expect(byFeature()?.textContent).not.toContain(satangText(0));
    expect(features()).toEqual([]);
    // The whole is still shown: only its breakdown could not be read.
    expect(row()?.textContent).toContain(t("bai.h.use", { spent: satangText(1250), allowance: satangText(5000) }));
    // The one existing live region says both, once: the whole usage and that the breakdown could not be read.
    expect(el.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(el.querySelector('[data-testid="bai-hosted-live"]')?.textContent).toBe(`${t("bai.h.use", { spent: satangText(1250), allowance: satangText(5000) })} ${t("bai.f.unread")}`);
  });

  it("shows no breakdown while the allowance is off or its read failed", async () => {
    for (const hosted of [async () => ({ on: false }) as HostedRead, async () => ({ on: "unknown" }) as HostedRead]) {
      await draw(hosted);
      expect(byFeature()).toBeNull();
      act(() => root.unmount());
      root = createRoot(el);
    }
  });

  it("names every feature in every language", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      for (const key of ["bai.f.manutChat", "bai.f.teamWork", "bai.f.dailySummary", "bai.f.buddyChat", "bai.f.buddyStream",
        "bai.f.buddyRoutine", "bai.f.before"] as const) {
        expect(t(key), `${lang} ${key}`).not.toBe(key);
      }
    }
  });

  it("stays coming soon while it is off", async () => {
    await draw(async () => ({ on: false }));
    expect(el.querySelector('[data-testid="bai-hosted-soon"]')).not.toBeNull();
    expect(row()?.textContent).toContain(t("bai.hostedHint"));
  });

  it("says it could not tell when the read fails, and does not offer it", async () => {
    for (const hosted of [async () => ({ on: "unknown" }) as HostedRead, () => Promise.reject(new Error("offline"))]) {
      await draw(hosted);
      expect(row()?.textContent).toContain(t("bai.h.unread"));
      expect([...el.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).not.toContain(t("bai.hosted"));
      act(() => root.unmount());
      root = createRoot(el);
    }
  });

  it("shows no Coming soon badge when the read failed, and says the result in one polite live region mounted before it", async () => {
    let done: (r: HostedRead) => void = () => {};
    await draw(() => new Promise<HostedRead>((r) => (done = r)));
    const live = el.querySelector('[data-testid="bai-hosted-live"]');
    expect(live?.getAttribute("role")).toBe("status");
    expect(live?.textContent).toBe("");
    await act(async () => done({ on: "unknown" }));
    expect(el.querySelector('[data-testid="bai-hosted-live"]')).toBe(live);
    expect(live?.textContent).toBe(t("bai.h.unread"));
    expect(el.querySelector('[data-testid="bai-hosted-soon"]')).toBeNull();
  });

  it("drops a read that ends after the workspace changed, and reads again for the new one", async () => {
    const store = getStore();
    const shops = (current: string) => store.dispatch({ type: "shops", list: [], current, left: [] });
    shops("a");
    const finish: ((r: HostedRead) => void)[] = [];
    await draw(() => new Promise<HostedRead>((r) => finish.push(r)));
    expect(finish).toHaveLength(1);
    await act(async () => shops("b"));
    expect(finish).toHaveLength(2);
    // the first workspace's answer comes last: nothing of it is shown in the second
    await act(async () => finish[1]!({ on: true, allowanceSatang: 100, spentSatang: 10, byFeature: [{ feature: "buddy_chat", spentSatang: 10 }] }));
    await act(async () => finish[0]!({ on: true, allowanceSatang: 9900, spentSatang: 9000, byFeature: [{ feature: "team_work", spentSatang: 9000 }] }));
    expect(row()?.textContent).toContain(t("bai.h.use", { spent: satangText(10), allowance: satangText(100) }));
    expect(row()?.textContent).not.toContain(satangText(9000));
    // The spend by feature is the second workspace's too, never the first's.
    expect(features().map((li) => li.dataset.feature)).toEqual(["buddy_chat"]);
  });

  it("moves focus off the hosted road before a switch of workspace removes it", async () => {
    const store = getStore();
    const shops = (current: string) => store.dispatch({ type: "shops", list: [], current, left: [] });
    shops("a");
    let n = 0;
    await draw(() => (n++ === 0 ? Promise.resolve({ on: true, allowanceSatang: 100, spentSatang: 10, byFeature: [] } as HostedRead) : new Promise<HostedRead>(() => {})));
    const radios = () => [...el.querySelectorAll<HTMLButtonElement>('[data-testid="bai-road"] [role="radio"]')];
    radios().find((r) => r.textContent === t("bai.hosted"))!.focus();
    await act(async () => shops("b"));
    expect(radios().map((r) => r.textContent)).not.toContain(t("bai.hosted"));
    expect(document.activeElement).toBe(radios()[0]);
  });

  it("in Practice there is no read, so it stays coming soon", async () => {
    expect(connectedHosted({ mode: "practice" })).toBeNull();
    await draw(null);
    expect(el.querySelector('[data-testid="bai-hosted-soon"]')).not.toBeNull();
  });

  it("in Connected the read is one function per origin, so drawing again does not read again", () => {
    const a = connectedHosted({ mode: "connected", origin: "https://api.example.test" });
    expect(a).not.toBeNull();
    expect(connectedHosted({ mode: "connected", origin: "https://api.example.test" })).toBe(a);
  });
});
