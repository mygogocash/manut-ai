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

describe("the free allowance in Settings", () => {
  it("is a road once the backend says it is on, with this month's use in baht", async () => {
    await draw(async () => ({ on: true, allowanceSatang: 5000, spentSatang: 1250 }));
    expect(el.querySelector('[data-testid="bai-hosted-on"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="bai-hosted-soon"]')).toBeNull();
    expect(row()?.textContent).toContain(t("bai.h.use", { spent: satangText(1250), allowance: satangText(5000) }));
    expect([...el.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toContain(t("bai.hosted"));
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
    await act(async () => finish[1]!({ on: true, allowanceSatang: 100, spentSatang: 10 }));
    await act(async () => finish[0]!({ on: true, allowanceSatang: 9900, spentSatang: 9000 }));
    expect(row()?.textContent).toContain(t("bai.h.use", { spent: satangText(10), allowance: satangText(100) }));
    expect(row()?.textContent).not.toContain(satangText(9000));
  });

  it("moves focus off the hosted road before a switch of workspace removes it", async () => {
    const store = getStore();
    const shops = (current: string) => store.dispatch({ type: "shops", list: [], current, left: [] });
    shops("a");
    let n = 0;
    await draw(() => (n++ === 0 ? Promise.resolve({ on: true, allowanceSatang: 100, spentSatang: 10 } as HostedRead) : new Promise<HostedRead>(() => {})));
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
