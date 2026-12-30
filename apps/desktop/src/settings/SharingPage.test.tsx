// Settings › Sharing (gap-share-chat): every live link, the artifacts' and the chats', with its title, who can open it, the time it has
// left and its opens, and Stop sharing named with its title; "Nothing is shared." when there is none; Stop sharing disabled offline;
// an artifact's Stop sharing asks first; and where to turn sharing on while both switches are off.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { APP_PAGES } from "./pages";
import { RemovalIntent } from "../runtime/removalIntent";
import { artifactRows, chatRows, intentAfterFailure, keepUnread, liveRows, newestRead, opensWords, questionLost, readLinks, reloadThenReport, SharingView, timeLeft, withoutRow, type SharingViewProps } from "./SharingPage";

const NOW = 1_800_000_000;
const CHAT = { id: "chl-1", thread: "cht-1", title: "Christmas post", includeDetails: false, createdAt: NOW - 86_400, expiresAt: NOW + 3 * 86_400 + 60, opens: 4, messages: 6 };
const PAGE = { id: "art-1", title: "Menu", kind: "html" as const, bytes: 100, createdAt: NOW - 60, url: "https://links.example/a/x.y" };

const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const draw = (over: Partial<SharingViewProps> = {}) =>
  renderToString(createElement(SharingView, { off: false, rows: [...chatRows("pilot:a", [CHAT]), ...artifactRows("pilot:a", [PAGE])], error: null,
    offline: false, busy: null, asking: null, now: NOW, onStop: () => undefined, onConfirm: () => undefined, onKeep: () => undefined, onSettings: () => undefined, ...over }));

beforeEach(() => setLang("en"));

describe("Settings › Sharing", () => {
  it("is a page of the Shop group", () => {
    expect(APP_PAGES.find((p) => p.id === "sharing")).toMatchObject({ label: "shr.page", where: "everyday", group: "shop" });
  });

  it("lists every live link with its title, who can open it, the time left and its opens, and Stop sharing named with its title", () => {
    const html = draw();
    const text = words(html);
    expect(text).toContain("Christmas post Chat · Anyone with the link · 3 days left · 4 opens");
    // an artifact link has no end and counts no opens
    expect(text).toContain("Menu Page · Anyone with the link · Until you stop it · Opens not counted");
    expect(html).toMatch(/aria-label="Stop sharing Christmas post"[^>]*data-testid="sharing-stop"/);
    expect(html).toMatch(/aria-label="Stop sharing Menu"[^>]*data-testid="sharing-stop"/);
  });

  it("says Nothing is shared. when there is no link", () => {
    expect(words(draw({ rows: [] }))).toContain("Nothing is shared.");
  });

  it("disables Stop sharing offline, with why", () => {
    const html = draw({ offline: true });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Needs a connection"[^>]*aria-label="Stop sharing Christmas post"/);
  });

  it("keeps the connection note in a status region that is there before the note is", () => {
    expect(draw({ offline: false })).toContain('<div role="status"></div>');
    expect(draw({ offline: true })).toMatch(/<div role="status"><div[^>]*data-testid="sharing-offline"/);
  });

  it("makes a new intent after an opening that failed, and keeps one whose yes was already sent", async () => {
    const failed = new RemovalIntent({ open: () => Promise.reject(new Error("down")), decide: async () => undefined });
    await failed.approve().catch(() => undefined);
    expect(failed.failedToOpen).toBe(true);
    const fresh = new RemovalIntent({ open: async () => ({ id: "a", revision: 1 }), decide: async () => undefined });
    expect(intentAfterFailure(failed, () => fresh)).toBe(fresh);
    expect(intentAfterFailure(fresh, () => failed)).toBe(fresh);
    const make = vi.fn(() => fresh);
    expect(intentAfterFailure(fresh, make)).toBe(fresh);
    expect(make).not.toHaveBeenCalled();
  });

  it("takes a question back only when its row is gone from the list read again", () => {
    const rows = chatRows("pilot:a", [CHAT]);
    expect(questionLost(null, rows)).toBe(false);
    expect(questionLost(rows[0].key, rows)).toBe(false);
    expect(questionLost("artifact:gone", rows)).toBe(true);
  });

  it("disables the Stop sharing of an open question too when the connection is lost, with why", () => {
    const [, page] = [...chatRows("pilot:a", [CHAT]), ...artifactRows("pilot:a", [PAGE])];
    const html = draw({ asking: page, offline: true });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Needs a connection"[^>]*data-testid="sharing-confirm"/);
  });

  it("keeps the earlier rows of a list that could not be read, so a failed read is not a removal", async () => {
    const earlier = [...chatRows("pilot:a", [CHAT]), ...artifactRows("pilot:a", [PAGE])];
    const read = await readLinks(true, true, {
      artifactsList: async () => { throw new Error("offline"); },
      chatLinksList: async () => ({ shop: "pilot:a", links: [] }),
    } as unknown as Parameters<typeof readLinks>[2]);
    expect(read.unread).toEqual({ chat: false, art: true });
    const next = keepUnread(earlier, read);
    // The chat list was read and is empty; the artifact list was not, so its row stays and its question stays open.
    expect(next.map((r) => r.title)).toEqual(["Menu"]);
    expect(questionLost(earlier[1].key, next)).toBe(false);
    // A list that was read and no longer holds the row does take the question back.
    expect(questionLost(earlier[0].key, next)).toBe(true);
  });

  it("does not draw a stopped link back when the list read after the stop fails", async () => {
    const earlier = [...chatRows("pilot:a", [CHAT]), ...artifactRows("pilot:a", [PAGE])];
    const read = await readLinks(true, true, {
      artifactsList: async () => { throw new Error("offline"); },
      chatLinksList: async () => { throw new Error("offline"); },
    });
    // The chat stop was confirmed, so its row is forgotten first; the artifact row, never stopped, stays through the failure.
    const next = keepUnread(withoutRow(earlier, earlier[0].key), read);
    expect(next.map((r) => r.title)).toEqual(["Menu"]);
    expect(withoutRow(earlier, "nothing").length).toBe(2);
  });

  it("keeps the links of the list that was read when the other list fails", async () => {
    const refused = { code: "feature_disabled", message: "Sharing chats by link is off." };
    const read = await readLinks(true, true, {
      artifactsList: async () => ({ shop: "pilot:a", links: [PAGE] }),
      chatLinksList: async () => { throw refused; },
    } as unknown as Parameters<typeof readLinks>[2]);
    expect(read.rows.map((r) => r.title)).toEqual(["Menu"]);
    expect(read.error).toBe("Sharing chats by link is off.");
    const both = await readLinks(true, true, {
      artifactsList: async () => ({ shop: "pilot:a", links: [PAGE] }),
      chatLinksList: async () => ({ shop: "pilot:a", links: [CHAT] }),
    } as unknown as Parameters<typeof readLinks>[2]);
    expect(both.rows.map((r) => r.title)).toEqual(["Christmas post", "Menu"]);
    expect(both.error).toBeNull();
  });

  it("asks before an artifact link is stopped, since its page is removed for good", () => {
    const [, page] = [...chatRows("pilot:a", [CHAT]), ...artifactRows("pilot:a", [PAGE])];
    const text = words(draw({ asking: page }));
    expect(text).toContain("Stop sharing “Menu”? Its page is removed and the link stops at once. This can't be undone.");
    expect(text).toContain("Keep it");
  });

  it("says where to turn sharing on while both switches are off, hides the privacy note, and reads nothing", () => {
    const html = draw({ off: true, rows: null });
    expect(words(html)).toContain("Sharing chats and files by link is off. Turn it on in Settings › Library.");
    expect(html).not.toContain('data-testid="sharing-list"');
    expect(html).not.toContain('data-testid="sharing-privacy-note"');
  });

  it("says the time left in days, hours or less, and the opens in plain words", () => {
    expect(timeLeft(NOW + 86_400 + 5, NOW)).toBe("1 day left");
    expect(timeLeft(NOW + 5 * 3600 + 5, NOW)).toBe("5 hours left");
    expect(timeLeft(NOW + 60, NOW)).toBe("Less than an hour left");
    expect(timeLeft(null, NOW)).toBe("Until you stop it");
    expect([0, 1, 7, null].map(opensWords)).toEqual(["Not opened yet", "1 open", "7 opens", "Opens not counted"]);
  });

  it("has its words in all five languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const key of ["shr.page", "shr.empty", "shr.stop", "shr.stopNamed", "shr.leftDays", "shr.opens", "shr.off", "shr.privacyNote", "shr.why.asking", "shr.why.busy"] as const) {
        expect(t(key, { title: "x", n: 2 }), `${lang} ${key}`).not.toBe(key);
      }
    }
  });

  it("reassures that published pages and skills keep private chats private across Sharing, publish asks, and all five languages", () => {
    const html = draw();
    expect(html).toContain('data-testid="sharing-privacy-note"');
    expect(words(html)).toContain("Publishing a page or skill shares only that output. Your private chats stay private unless you share a chat directly.");

    expect(t("art.ask.public")).toContain("your private chat stays private.");
    expect(t("ashare.exact", { path: "pages/menu.html" })).toContain("your private chat stays private.");

    for (const lang of LANGS) {
      setLang(lang);
      expect(t("art.ask.public").length, `${lang} art.ask.public`).toBeGreaterThan(20);
      expect(t("ashare.exact", { path: "pages/menu.html" }).length, `${lang} ashare.exact`).toBeGreaterThan(30);
    }
  });

  it("links disabled Stop sharing buttons to visible accessible reasons when offline, confirming another link, or busy", () => {
    const offlineHtml = draw({ offline: true });
    expect(offlineHtml).toMatch(/aria-label="Stop sharing Christmas post"[^>]*aria-describedby="[^"]+"|aria-describedby="[^"]+"[^>]*aria-label="Stop sharing Christmas post"/);

    const [, page] = [...chatRows("pilot:a", [CHAT]), ...artifactRows("pilot:a", [PAGE])];
    const askingHtml = draw({ asking: page });
    expect(askingHtml).toContain('data-testid="sharing-disabled-why"');
    expect(words(askingHtml)).toContain("Finish or cancel the open stop-sharing confirmation first.");
    expect(askingHtml).toMatch(/aria-label="Stop sharing Christmas post"[^>]*aria-describedby="[^"]+"|aria-describedby="[^"]+"[^>]*aria-label="Stop sharing Christmas post"/);

    const busyHtml = draw({ busy: "chat:chl-1" });
    expect(busyHtml).toContain('data-testid="sharing-disabled-why"');
    expect(words(busyHtml)).toContain("Wait until the current stop-sharing request finishes.");

    // While confirming an artifact removal in flight (both asking and busy), busy takes precedence so confirm's aria-describedby matches.
    const confirmingBusy = draw({ asking: page, busy: page.key });
    expect(words(confirmingBusy)).toContain("Wait until the current stop-sharing request finishes.");
    expect(confirmingBusy).toMatch(/data-testid="sharing-confirm"[^>]*aria-describedby="[^"]+"/);
  });
});

describe("a list read that is overtaken", () => {
  it("is the newest only until the next read starts, so a slow list cannot put a stopped link back", () => {
    const start = newestRead();
    const slow = start();
    expect(slow()).toBe(true);
    const afterStop = start();
    expect(slow()).toBe(false);
    expect(afterStop()).toBe(true);
  });
});

describe("the clock of the list", () => {
  it("drops a chat link once its end has passed and keeps artifact links, which have no end", () => {
    const rows = [...chatRows("pilot:a", [CHAT, { ...CHAT, id: "chl-2", expiresAt: NOW + 60 }]), ...artifactRows("pilot:a", [PAGE])];
    expect(liveRows(rows, NOW).map((r) => r.id)).toEqual(["chl-1", "chl-2", "art-1"]);
    expect(liveRows(rows, NOW + 61).map((r) => r.id)).toEqual(["chl-1", "art-1"]);
    expect(liveRows(rows, NOW + 100 * 86_400).map((r) => r.id)).toEqual(["art-1"]);
  });
});

describe("a Stop whose outcome is unknown", () => {
  it("reads the list again before it shows the error, and shows it even when that read fails too", async () => {
    const order: string[] = [];
    await reloadThenReport(async () => void order.push("load"), () => order.push("report"), new Error("lost"));
    expect(order).toEqual(["load", "report"]);
    const failed: string[] = [];
    await reloadThenReport(async () => { throw new Error("offline"); }, (e) => failed.push((e as Error).message), new Error("lost"));
    expect(failed).toEqual(["lost"]);
  });
});
