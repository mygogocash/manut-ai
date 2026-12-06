// Settings › Sharing and access (item 78b): the switch off until consent, the consent sheet's words with the owner's
// placeholder, the code for two minutes, the field for the four digits, how a pairing ended, the phone list with Unpair,
// and the one quiet line while a phone is connected. What each control does is tested where it is done (src/remote/).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang } from "../i18n";
import type { RemoteSnapshot } from "../remote/host";
import { memoryKeyring } from "../remote/keys";
import { CONSENT_VERSION, consentCovers, readChoice, remoteMac, resetRemoteForTests, resumeRemote, turnOn, writeChoice } from "../remote/state";
import { FakeChats } from "../remote/testkit/chats";
import { APP_PAGES, inHood } from "./pages";
import { CONSENT_POINTS, RemoteView, type RemoteViewProps } from "./RemotePage";
import { withoutTags } from "../withoutTags";

const ANSWER = { level: "answer", terminal: false, manage: false } as const;
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const NOW = 1_800_000_000_000;
const LINK = `https://dev.manut.xyz/app/#pair=${"A".repeat(151)}`;

function fakeStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}

function view(snapshot: Partial<RemoteSnapshot>, more: Partial<RemoteViewProps> = {}): string {
  const noop = () => undefined;
  const props: RemoteViewProps = {
    snapshot: { on: false, link: "stopped", pairing: { phase: "idle" }, phones: [], tailscale: { state: "off" }, ...snapshot },
    consenting: false,
    now: NOW,
    copied: false,
    onSwitch: noop,
    onAccept: noop,
    onDecline: noop,
    onPair: noop,
    onCancel: noop,
    onCopy: noop,
    onCode: noop,
    onUnpair: noop,
    ...more,
  };
  return renderToString(<RemoteView {...props} />);
}

beforeEach(() => setLang("en"));
afterEach(() => {
  vi.unstubAllGlobals();
  resetRemoteForTests();
});

describe("Settings › Sharing and access", () => {
  it("is one App page, an everyday one in the window's App group right after Updates, never under the hood", () => {
    const ids = APP_PAGES.map((p) => p.id);
    expect(ids.filter((id) => id === "remote")).toHaveLength(1);
    expect(ids.indexOf("remote")).toBe(ids.indexOf("updates") + 1);
    expect(APP_PAGES.find((p) => p.id === "remote")?.group).toBe("app");
    expect(inHood("remote")).toBe(false);
  });

  it("starts off, says so, and offers no pairing until it is on and the relay answers", () => {
    const html = view({});
    expect(html).toContain('aria-checked="false"');
    expect(words(html)).toContain("Off. No phone can reach this Mac.");
    expect(words(html)).toContain("Turn on Reach this Mac from your phone first.");
    expect(html).toMatch(/data-testid="remote-pair"[^>]*disabled|disabled=""[^>]*data-testid="remote-pair"/);
    expect(words(html)).toContain("No phones are paired.");
    expect(html).not.toContain("remote-consent");
    const relayOff = view({ on: true, link: "unavailable" });
    expect(words(relayOff)).toContain("Not available yet: the relay isn't switched on.");
    expect(relayOff).toMatch(/data-testid="remote-pair"[^>]*disabled|disabled=""[^>]*data-testid="remote-pair"/);
    expect(words(view({ on: true, link: "no_origin" }))).toContain("Connect this app to your workspace first");
  });

  it("asks first with a consent sheet that names no business, its operator sentence left for the owner", () => {
    const html = view({}, { consenting: true });
    expect(html).toContain('data-testid="remote-consent"');
    const text = words(html);
    for (const key of CONSENT_POINTS) expect(text).toContain(DICT.en[key]);
    expect(DICT.en["rm.consent.operator"]).toMatch(/^\[Owner to write: .*\]$/);
    for (const l of LANGS) {
      expect(DICT[l]["rm.consent.operator"], l).toMatch(/^\[.*\]$/);
      for (const key of CONSENT_POINTS) expect(DICT[l][key], `${l} ${key}`).not.toMatch(/GoGoCash|Cloudflare|Manut AI|GoSpark|Anthropic/);
    }
    // Encrypted, what the relay sees, how long, what the phone may do, and how to stop.
    expect(text).toContain("encrypted end to end");
    expect(text).toContain("internet addresses");
    expect(text).toContain("unpair a phone, to stop");
  });

  it("shows the code as a QR code and a link to copy, with the time it has left", () => {
    const html = view({ on: true, link: "ready", pairing: { phase: "showing", link: LINK, expiresAt: NOW + 90_000 } });
    expect(html).toContain('data-testid="remote-qr"');
    expect(html).toContain("<svg");
    expect(words(html)).toContain("Works for 1:30 more.");
    expect(words(html)).toContain("Copy link");
    expect(words(view({ on: true, link: "ready", pairing: { phase: "showing", link: LINK, expiresAt: NOW + 90_000 } }, { copied: true }))).toContain("Copied");
  });

  it("hides the code once the phone has started, and then asks for the four digits once", () => {
    const checking = view({ on: true, link: "ready", pairing: { phase: "checking", expiresAt: NOW + 60_000 } });
    expect(checking).not.toContain('data-testid="remote-qr"');
    expect(checking).not.toContain("#pair=");
    const code = view({ on: true, link: "ready", pairing: { phase: "code", expiresAt: NOW + 45_000 } });
    expect(code).not.toContain('data-testid="remote-qr"');
    expect(words(code)).toContain("Type the four digits your phone shows.");
    expect(words(code)).toContain("One try: a wrong code ends this pairing. 0:45 left.");
    expect(code).toContain('inputMode="numeric"');
    expect(code).toContain('maxLength="4"');
  });

  it("says how a pairing ended, and offers a new code", () => {
    expect(words(view({ on: true, link: "ready", pairing: { phase: "failed", reason: "wrong_code" } }))).toContain("That isn't the code on the phone. Show a new code to try again.");
    expect(words(view({ on: true, link: "ready", pairing: { phase: "failed", reason: "expired" } }))).toContain("The code ran out of time.");
    expect(words(view({ on: true, link: "ready", pairing: { phase: "finishing" } }))).toContain("Finish on your phone");
    expect(words(view({ on: true, link: "ready", pairing: { phase: "paired", name: "Somchai's iPhone" } }))).toContain("Somchai's iPhone is paired.");
    const full = view({ on: true, link: "ready", pairing: { phase: "failed", reason: "full" } });
    expect(words(full)).toContain("Unpair one first.");
    expect(words(full)).not.toContain("Show a new code");
  });

  it("lists the paired phones with Unpair, and says quietly which one is connected", () => {
    const phones = [
      { id: "A", name: "Somchai's iPhone", pairedAt: NOW - 86_400_000, lastSeen: NOW, connected: true, push: true, grant: ANSWER },
      { id: "B", name: "Pixel", pairedAt: NOW, lastSeen: NOW, connected: false, push: false, grant: ANSWER },
    ];
    const html = view({ on: true, link: "ready", phones });
    const text = words(html);
    expect(text).toContain("Somchai's iPhone");
    expect(text).toContain("Pixel");
    expect(text).toContain("last seen");
    // Only the phone that turned on "Tell me when my Mac needs me" says it gets a notification (item 78d).
    expect(text.match(/It gets a notification when this Mac needs you\./g)).toHaveLength(1);
    expect(html.match(/data-testid="remote-unpair"/g)).toHaveLength(2);
    expect(text).toContain("Somchai's iPhone is connected.");
    expect(words(view({ on: true, link: "ready", phones: phones.map((p) => ({ ...p, connected: true })) }))).toContain("2 phones are connected.");
    expect(view({ on: true, link: "ready", phones: phones.map((p) => ({ ...p, connected: false })) })).not.toContain("remote-connected");
  });
});

describe("what each phone may do from afar (item 108b)", () => {
  const phone = (id: string, name: string, level: "watch" | "answer" | "work") => ({ id, name, pairedAt: NOW, lastSeen: NOW, connected: false, push: false, grant: { ...ANSWER, level } });
  /** Each phone's level choices as drawn: its label, and each offered level with whether it is the one chosen. */
  const choices = (html: string) =>
    [...html.matchAll(/<div class="ui-modes" role="radiogroup" aria-label="([^"]*)" data-testid="remote-level">(.*?)<\/div>/g)].map(([, label, radios]) => [
      label!.replace(/&#x27;/g, "'"),
      [...radios!.matchAll(/aria-checked="(true|false)"[^>]*>([^<]*)</g)].map(([, on, word]) => `${word}${on === "true" ? " (chosen)" : ""}`),
    ]);

  it("shows each phone's level, offers Watch, Answer and Work, and says what each lets a phone do", () => {
    const html = view({ on: true, link: "ready", phones: [phone("A", "Somchai's iPhone", "answer"), phone("B", "Pixel", "watch")] });
    expect(choices(html)).toEqual([
      ["What Somchai's iPhone can do", ["Watch", "Answer (chosen)", "Work"]],
      ["What Pixel can do", ["Watch (chosen)", "Answer", "Work"]],
    ]);
    expect(words(html)).toContain("Work");
    const note = words(html);
    expect(note).toContain("Watch: the phone sees your chats and their asks, can say No and can stop a turn.");
    expect(note).toContain("Answer: it can also allow once and answer questions, each with Face ID or its passcode.");
    expect(note).toContain("A change applies to the phone's next request.");
    // Shown with the switch off too, as the phones are; and no note with no phones.
    expect(choices(view({ phones: [phone("B", "Pixel", "watch")] }))).toEqual([["What Pixel can do", ["Watch (chosen)", "Answer", "Work"]]]);
    expect(view({ on: true, link: "ready" })).not.toContain("remote-levels-note");
  });

  it("shows a level it does not offer when a phone's record holds one, so it can be narrowed", () => {
    expect(choices(view({ on: true, link: "ready", phones: [phone("C", "Mac mini", "work")] }))).toEqual([["What Mac mini can do", ["Watch", "Answer", "Work (chosen)"]]]);
  });

  it("shows the newest selection while its wider authority is still waiting on the keychain", () => {
    const pending = { ...phone("B", "Pixel", "watch"), pendingGrant: ANSWER };
    expect(choices(view({ phones: [pending] }))).toEqual([["What Pixel can do", ["Watch", "Answer (chosen)", "Work"]]]);
  });

  it("offers Manage only for Work and displays the newest pending permission", () => {
    const work = phone("C", "Mini", "work");
    const html = view({ phones: [work, phone("A", "Phone", "answer")] });
    expect([...html.matchAll(/data-testid="remote-manage"/g)]).toHaveLength(1);
    expect(html).toContain('aria-label="Manage Mini"');
    expect(html).toContain('aria-checked="false" aria-label="Manage Mini"');
    expect(view({ phones: [{ ...work, pendingGrant: { ...work.grant, manage: true } }] })).toContain('aria-checked="true" aria-label="Manage Mini"');
  });

  it("offers Terminal only for Work, beside Manage, and displays the newest pending permission", () => {
    const work = phone("C", "Mini", "work");
    const html = view({ phones: [work, phone("A", "Phone", "answer"), phone("B", "Pixel", "watch")] });
    expect([...html.matchAll(/data-testid="remote-terminal"/g)]).toHaveLength(1);
    expect(html).toContain('aria-checked="false" aria-label="Let Mini open terminals"');
    expect(view({ phones: [{ ...work, grant: { ...work.grant, terminal: true } }] })).toContain('aria-checked="true" aria-label="Let Mini open terminals"');
    expect(view({ phones: [{ ...work, pendingGrant: { ...work.grant, terminal: true } }] })).toContain('aria-checked="true" aria-label="Let Mini open terminals"');
    // Each switch is named beside it, so a person is not asked to give a shell by a bare switch.
    expect(html).toContain('<span class="rm-perm"><span class="help">Terminal</span>');
    expect(html).toContain('<span class="rm-perm"><span class="help">Manage</span>');
    expect(view({ phones: [phone("A", "Phone", "answer"), phone("B", "Pixel", "watch")] })).not.toContain("rm-perm");
    // A narrower pending level takes the toggle away at once, as it takes the authority.
    expect(view({ phones: [{ ...work, grant: { ...work.grant, terminal: true }, pendingGrant: { ...work.grant, level: "answer", terminal: false } }] })).not.toContain("remote-terminal");
  });

  it("says what Terminal gives, once, when a connection is at Work, and not otherwise", () => {
    const work = phone("C", "Mini", "work"), say = "lets it open a login shell on this Mac";
    expect(words(view({ phones: [work, phone("D", "Pixel", "work")] })).split(say).length - 1).toBe(1);
    expect(words(view({ phones: [phone("A", "Phone", "answer"), phone("B", "Pixel", "watch")] }))).not.toContain(say);
    expect(words(view({ phones: [] }))).not.toContain(say);
    // The newest choice decides, as it does for the switches.
    expect(words(view({ phones: [{ ...phone("A", "Phone", "answer"), pendingGrant: { ...ANSWER, level: "work" } }] }))).toContain(say);
    expect(words(view({ phones: [{ ...work, pendingGrant: { ...ANSWER, level: "answer" } }] }))).not.toContain(say);
    const html = view({ phones: [work] });
    expect(html).toContain('data-testid="remote-terminal-note"');
    for (const l of LANGS) { expect(DICT[l]["machines.terminal.note"], l).toContain("Terminal"); expect(DICT[l]["machines.terminal.note"], l).toContain("15"); }
  });

  it("gives Terminal from the toggle for that phone, and lists terminals opened from afar with a Close for each", () => {
    const find = (node: ReactNode, pick: (e: ReactElement<Record<string, any>>) => boolean): ReactElement<Record<string, any>>[] => {
      if (Array.isArray(node)) return node.flatMap((n) => find(n, pick));
      if (!isValidElement<Record<string, any>>(node)) return [];
      return [...(pick(node) ? [node] : []), ...find(node.props.children, pick)];
    };
    const noop = () => undefined, work = phone("C", "Mini", "work");
    const given: [string, boolean][] = [], closed: string[] = [];
    const snapshot: RemoteSnapshot = { on: true, link: "ready", pairing: { phase: "idle" }, phones: [work, phone("D", "Pixel", "work")], tailscale: { state: "off" },
      terminals: [{ terminal: "t-1", device: "C" }, { terminal: "t-2", device: "D" }] };
    const tree = RemoteView({ snapshot, consenting: false, now: NOW, copied: false, onSwitch: noop, onAccept: noop, onDecline: noop, onPair: noop, onCancel: noop, onCopy: noop, onCode: noop, onUnpair: noop,
      onTerminal: (id, on) => given.push([id, on]), onCloseTerminal: (id) => closed.push(id) });
    const toggles = find(tree, (e) => e.props.testId === "remote-terminal");
    expect(toggles.map((t) => t.props.label)).toEqual(["Let Mini open terminals", "Let Pixel open terminals"]);
    toggles[1]!.props.onChange(true); toggles[0]!.props.onChange(false);
    expect(given).toEqual([["D", true], ["C", false]]);
    const buttons = find(tree, (e) => e.props["data-testid"] === "remote-terminal-close");
    expect(buttons).toHaveLength(2);
    buttons[1]!.props.onClick(); expect(closed).toEqual(["t-2"]);
    const html = view({ on: true, link: "ready", phones: [work, phone("D", "Pixel", "work")], terminals: snapshot.terminals });
    expect(words(html)).toContain("Terminals opened from afar"); expect(words(html)).toContain("Opened by Mini"); expect(words(html)).toContain("Opened by Pixel");
    // Nothing to list, nothing drawn.
    expect(words(view({ on: true, link: "ready", phones: [work], terminals: [] }))).not.toContain("Terminals opened from afar");
    expect(words(view({ on: true, link: "ready", phones: [work] }))).not.toContain("Terminals opened from afar");
  });

  it("has its words in every language", () => {
    for (const l of LANGS) {
      for (const key of ["rm.level", "rm.level.watch", "rm.level.answer", "rm.level.work", "rm.levels", "machines.terminal.permission", "machines.terminal.local", "machines.terminal.device", "machines.terminal.close"] as const) expect(DICT[l][key], `${l} ${key}`).toBeTruthy();
      expect(DICT[l]["rm.level"]).toContain("{name}");
    }
  });
});

describe("the switch and consent, kept on this computer", () => {
  it("reads as off with no consent unless both were kept, and asks again when the words change", () => {
    const store = fakeStorage();
    expect(readChoice(store)).toEqual({ on: false, consent: null });
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION } }, store);
    expect(readChoice(store)).toEqual({ on: true, consent: { at: NOW, version: CONSENT_VERSION } });
    expect(consentCovers(readChoice(store))).toBe(true);
    expect(consentCovers(readChoice(store), CONSENT_VERSION + 1)).toBe(false);
    for (const odd of ["not json", "[]", '{"on":"yes"}', '{"on":true,"consent":{"at":"x"}}']) {
      expect(readChoice(fakeStorage({ "manut.remote": odd })).consent).toBeNull();
    }
  });

  it("turns on only after consent, and at launch only for a person who turned it on", async () => {
    const keyring = memoryKeyring();
    const chats = new FakeChats();
    const sockets: string[] = [];
    const deps = {
      keyring,
      origin: "https://dev.manut.xyz",
      connect: (url: string) => {
        sockets.push(url);
        throw new Error("no network in this test");
      },
      probe: async () => "off" as const,
      chats,
      actions: chats.actions,
      now: () => NOW,
    };
    vi.stubGlobal("localStorage", fakeStorage());
    remoteMac(deps);
    expect(await turnOn()).toBe(false);
    resumeRemote();
    await new Promise((r) => setTimeout(r, 0));
    expect(keyring.doc()).toBeNull();
    expect(sockets).toEqual([]);
    // On, but under words since changed: still nothing at launch.
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION - 1 } });
    resumeRemote();
    await new Promise((r) => setTimeout(r, 0));
    expect(sockets).toEqual([]);
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION } });
    resumeRemote();
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    expect(keyring.doc()?.host).toBeTruthy();
  });
});

describe("the Tailscale road (item 78f-2b)", () => {
  const READY = { state: "ready" as const, name: "mac.tail1234.ts.net" };
  const plain = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

  it("shows only while the main switch is on, its switch off and usable only where Tailscale is ready", () => {
    expect(view({ on: false }, { tailscaleHere: READY })).not.toContain('data-testid="remote-tailscale"');
    const ready = view({ on: true, link: "ready" }, { tailscaleHere: READY });
    expect(plain(ready)).toContain("Off. Phones on your tailnet would reach this Mac at mac.tail1234.ts.net, without the relay.");
    expect(ready).toMatch(/data-testid="remote-tailscale-switch"(?![^>]*disabled)/);
    const notReady = view({ on: true, link: "ready" }, { tailscaleHere: { state: "needs_https" } });
    expect(notReady).toMatch(/disabled=""[^>]*data-testid="remote-tailscale-switch"|data-testid="remote-tailscale-switch"[^>]*disabled/);
    expect(plain(view({ on: true, link: "ready" }, { tailscaleHere: { state: "missing" } }))).toContain("Tailscale isn");
  });

  it("says when it is on, starting, or did not start and why", () => {
    expect(plain(view({ on: true, link: "ready", tailscale: { state: "on", name: "mac.tail1234.ts.net", port: 47100 } }, { tailscaleHere: READY }))).toContain("On. Phones on your tailnet reach this Mac at mac.tail1234.ts.net, port 47100.");
    expect(plain(view({ on: true, link: "ready", tailscale: { state: "starting" } }, { tailscaleHere: READY }))).toContain("Starting: Tailscale is serving this Mac's door.");
    expect(plain(view({ on: true, link: "ready", tailscale: { state: "failed", why: "Tailscale already serves something else on port 47100" } }, { tailscaleHere: READY }))).toContain("It did not start: Tailscale already serves something else on port 47100");
  });

  it("asks first on its own sheet, which says what changes in Tailscale and what stays the same", () => {
    const html = plain(view({ on: true, link: "ready" }, { tailscaleHere: READY, tailscaleConsenting: true }));
    expect(html).toContain("on port 47100 under mac.tail1234.ts.net, and removes it when you turn this off. Your other serve entries are not touched.");
    expect(html).toContain("only a paired phone gets in");
    expect(html).toContain("Face ID for each Allow are the same as on the relay");
    expect(html).toContain("public certificate logs");
    expect(html).toContain("Turn on");
    expect(html).toContain("Not now");
  });
});

describe("the local network road (item 108j)", () => {
  const plain = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const here = { localHere: true };

  it("shows only while the main switch is on and only where the shell has a door for it, never in a browser", () => {
    expect(view({ on: true, link: "ready" })).not.toContain('data-testid="remote-local"');
    expect(view({ on: false }, here)).not.toContain('data-testid="remote-local"');
    const shown = view({ on: true, link: "ready" }, here);
    expect(shown).toContain('data-testid="remote-local"');
    // it starts off, with no door open and no sheet showing
    expect(shown).toMatch(/data-testid="remote-local-switch"/);
    expect(shown).toContain('aria-checked="false"');
    expect(plain(shown)).toContain("Off. No door is open on this network.");
    expect(shown).not.toContain('data-testid="remote-local-consent"');
    // a snapshot made before this road reads as off
    expect(plain(view({ on: true, link: "ready", local: undefined }, here))).toContain("Off. No door is open on this network.");
  });

  it("says when it is on and where, starting, or did not open", () => {
    expect(plain(view({ on: true, link: "ready", local: { state: "on", addresses: ["192.168.1.20:47101", "[fd12:3456::1]:47101"] } }, here)))
      .toContain("On. Desktops you paired can reach this machine at 192.168.1.20:47101, [fd12:3456::1]:47101.");
    expect(plain(view({ on: true, link: "ready", local: { state: "starting" } }, here))).toContain("Opening a door on this network.");
    expect(plain(view({ on: true, link: "ready", local: { state: "failed" } }, here))).toContain("It did not open.");
  });

  it("asks first on its own sheet, which opens with the design's sentence, and leaves the switch where it was", () => {
    const html = view({ on: true, link: "ready" }, { ...here, localConsenting: true });
    expect(html).toContain('data-testid="remote-local-consent"');
    expect(html).toContain('aria-checked="false"');
    expect(plain(html)).toContain("Anyone on this network can try to reach this machine. It answers only devices you paired. Do not turn this on over Wi-Fi your customers use.");
    expect(plain(html)).toContain("never a web page");
    expect(plain(html)).toContain("turning this off closes every connection");
  });
});

describe("the webhook-only link on this page (item 274b)", () => {
  const find = (node: ReactNode, pick: (e: ReactElement<Record<string, any>>) => boolean): ReactElement<Record<string, any>>[] => {
    if (Array.isArray(node)) return node.flatMap((n) => find(n, pick));
    if (!isValidElement<Record<string, any>>(node)) return [];
    return [...(pick(node) ? [node] : []), ...find(node.props.children, pick)];
  };

  it("says the link is on for webhooks only, with a Turn off, and only while it is", () => {
    const html = view({ on: false, hooksOnly: true, link: "ready" });
    expect(html).toContain('data-testid="remote-hooks-only"');
    expect(words(html)).toContain("on for webhooks only. No phone can reach this Mac over it.");
    expect(words(html)).toContain("Turn off");
    expect(view({ on: false, link: "stopped" })).not.toContain("remote-hooks-only");
    expect(view({ on: true, link: "ready" })).not.toContain("remote-hooks-only");
  });

  it("calls the same turn-off the webhook card does", () => {
    const noop = () => undefined;
    let off = 0;
    const tree = RemoteView({ snapshot: { on: false, hooksOnly: true, link: "ready", pairing: { phase: "idle" }, phones: [], tailscale: { state: "off" } }, consenting: false, now: NOW, copied: false,
      onSwitch: noop, onAccept: noop, onDecline: noop, onPair: noop, onCancel: noop, onCopy: noop, onCode: noop, onUnpair: noop, onHooksOnlyOff: () => off++ });
    const buttons = find(tree, (e) => e.props["data-testid"] === "remote-hooks-only-off");
    expect(buttons).toHaveLength(1);
    buttons[0]!.props.onClick();
    expect(off).toBe(1);
  });

  it("has its words in every language", () => {
    for (const l of LANGS) for (const key of ["rm.hooks.on", "rm.hooks.off"] as const) expect(DICT[l][key], `${l} ${key}`).toBeTruthy();
  });
});
