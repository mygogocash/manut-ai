// The owner's web app in the mobile shell (src/app/OwnerShell.tsx, item 336), drawn on its own: its switch is off in every
// test run (src/app/shellSwitch.ts), so OwnerApp.test.tsx keeps checking `/app/` exactly as it is without the shell. Here the
// app's views sit in the shell's places: Today and Needs you under Home, Chat under Manut, Workspaces and Your machines
// under More, with Back from a view opened from another, and the words name a workspace, never a shop.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { readNeeds } from "../src/app/needs";
import { stubApi } from "./helpers";
import { practiceBackend } from "../src/app/mac/practice";
import { shellViewOf, tabOf } from "../src/app/OwnerApp";
import { OwnerShell, tabOfView, type ShellView } from "../src/app/OwnerShell";
import { MOBILE_SHELL } from "../src/app/shellSwitch";
import { en as s } from "../src/app/strings";

function draw(view: ShellView, signedIn = true, mode: "fake" | "live" = "live") {
  const pretend = practiceBackend();
  return render(
    <OwnerShell s={s} view={view} signedIn={signedIn} waiting={3} practice={null} mode={mode} body={<p data-testid="view-body">the view</p>} mac={{ backend: pretend, practice: pretend }} />,
  );
}

const current = () => screen.getByTestId("shell-tabs").querySelector("[aria-current=page]")?.getAttribute("data-tab");

describe("the switch", () => {
  it("is off unless the build turns it on", () => {
    expect(MOBILE_SHELL).toBe(false);
  });

  it("leaves the app's own tabs as they were, and adds More only to the shell's", () => {
    expect(tabOf("#more")).toBe("today");
    expect(shellViewOf("#more")).toBe("more");
    expect(shellViewOf("#needs")).toBe("needs");
    expect(shellViewOf("#pair=AQID")).toBe("mac");
  });
});

describe("the shell's places", () => {
  it("puts Today and Needs you under Home, Chat under Manut, and Workspaces and Your machines under More", () => {
    expect((["today", "needs", "chat", "shops", "mac", "more"] as const).map((v) => tabOfView(v))).toEqual(["home", "home", "manut", "more", "more", "more"]);
  });

  it("draws the view's own content under the shell's title and tab", () => {
    draw("today");
    expect(screen.getByTestId("view-body")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(s.shell.home);
    expect(current()).toBe("home");
    expect(screen.queryByTestId("shell-back")).toBeNull();
  });

  it("says in one line why Home has no composer yet, in the shell's pill slot", () => {
    const pretend = practiceBackend();
    render(
      <OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} home={{ name: null, waiting: 0, oldest: null, read: true }} mac={{ backend: pretend, practice: pretend }} />,
    );
    expect(screen.getByTestId("home-composer-reason").textContent).toBe(s.shell.cannotStart);
    expect(screen.queryByTestId("home-composer")).toBeNull();
  });

  it("draws Chat as the companion: Manut's face and name floating over one blur, with no bar, and the view's own content", () => {
    draw("chat");
    expect(screen.getByTestId("view-body")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(s.shell.manut);
    expect(screen.getByTestId("chat-face").querySelector("[data-face='manut']")).not.toBeNull();
    expect(screen.getAllByTestId("shell-blur")).toHaveLength(1);
    expect(current()).toBe("manut");
  });

  it("floats no title and draws no blur on a page that is not the chat", () => {
    draw("today");
    expect(screen.queryByTestId("shell-blur")).toBeNull();
    expect(screen.queryByTestId("chat-face")).toBeNull();
  });

  it("goes to a tab's root by its address", () => {
    draw("today");
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    expect(window.location.hash).toBe("#chat");
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    expect(window.location.hash).toBe("#more");
  });

  it("gives Needs you a Back to Home, and Your machines a Back to More", () => {
    const first = draw("needs");
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(window.location.hash).toBe("#today");
    first.unmount();
    draw("mac");
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(window.location.hash).toBe("#more");
  });

  it("lists Needs you, Workspaces and Your machines as tiles on More, and names no shop", () => {
    draw("more");
    const grid = screen.getByTestId("more-grid");
    expect([...grid.querySelectorAll(".mh-tile .mh-title")].map((t) => t.textContent)).toEqual([s.tabs.needs, s.shell.workspaces, s.tabs.mac]);
    fireEvent.click(screen.getByTestId("more-tile-shops"));
    expect(window.location.hash).toBe("#shops");
    expect(document.body.textContent).not.toMatch(/shop/i);
  });

  it("offers Workspaces only once signed in, and Your machines always", () => {
    draw("more", false);
    expect([...screen.getByTestId("more-grid").querySelectorAll(".mh-tile .mh-title")].map((t) => t.textContent)).toEqual([s.tabs.mac]);
    expect(screen.queryByTestId("shell-row-shops")).toBeNull();
    expect(screen.getByTestId("shell-row-mac")).toBeTruthy();
  });

  it("keeps the drawer's rows, with what waits counted on Needs you", () => {
    draw("today");
    const rows = [...screen.getByTestId("shell-drawer").querySelectorAll("[data-testid^=shell-row-]")].map((el) => el.getAttribute("data-testid"));
    expect(rows).toEqual(["shell-row-today", "shell-row-needs", "shell-row-chat", "shell-row-shops", "shell-row-mac", "shell-row-more"]);
    expect(within(screen.getByTestId("shell-row-needs")).getByText("3")).toBeTruthy();
  });
});

describe("pinning from More (item 339)", () => {
  const pin = (id: string) => {
    fireEvent.click(screen.getByTestId(`more-options-${id}`));
    fireEvent.click(screen.getByTestId(`more-pin-${id}`));
  };

  it("writes nothing to storage until a person pins, then keeps the pin in its one allowlisted key", async () => {
    draw("more");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    pin("machines");
    expect(screen.getByTestId("shell-tab-pin:machines")).toBeTruthy();
    await waitFor(() => expect(localStorage.length).toBe(1));
    expect(localStorage.key(0)).toBe("manut.mobile.prefs.v1");
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps the pins of Practice mode in memory and writes nothing, even after a pin", () => {
    draw("more", true, "fake");
    pin("needs");
    expect(screen.getByTestId("shell-tab-pin:needs")).toBeTruthy();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("makes a pinned view a tab of its own, with no Back, and the pinned Needs you carries its count", () => {
    draw("more", true, "fake");
    pin("needs");
    expect(within(screen.getByTestId("shell-tab-pin:needs")).getByText("3")).toBeTruthy();
    expect(tabOfView("needs", new Set(["needs"]))).toBe("pin:needs");
    expect(tabOfView("shops", new Set(["needs"]))).toBe("more");
    expect(tabOfView("mac", new Set(["machines"]))).toBe("pin:machines");
  });

  it("asks which to replace for a third, and Needs you opened from a tile goes Back to More", () => {
    draw("more", true, "fake");
    pin("needs");
    pin("shops");
    pin("machines");
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByTestId("more-replace-needs"));
    expect(screen.queryByTestId("shell-tab-pin:needs")).toBeNull();
    expect(screen.getByTestId("shell-tab-pin:machines")).toBeTruthy();
    expect(screen.getByTestId("shell-tab-pin:shops")).toBeTruthy();
  });

  it("opens a tile's view by its address", () => {
    draw("more", true, "fake");
    fireEvent.click(screen.getByTestId("more-tile-needs"));
    expect(window.location.hash).toBe("#needs");
  });

  it("leaves Search and Settings out until item 340", () => {
    draw("more");
    expect(screen.queryByTestId("more-search")).toBeNull();
    expect(screen.queryByTestId("more-settings")).toBeNull();
  });
});

describe("the drawer's focus", () => {
  it("goes back to the menu button when the drawer is closed without going anywhere", () => {
    draw("today");
    const menu = screen.getByTestId("phone-menu");
    fireEvent.click(menu);
    fireEvent.click(screen.getByTestId("shell-drawer-close"));
    expect(document.activeElement).toBe(menu);
  });
});

describe("the page's heading", () => {
  const drawWith = (body: React.ReactNode, view: ShellView = "needs") => {
    const pretend = practiceBackend();
    return render(<OwnerShell s={s} view={view} signedIn waiting={0} practice={null} body={body} mac={{ backend: pretend, practice: pretend }} />);
  };

  it("is the one level-one heading a screen reader hears when the page draws its own, the shell's title staying on screen", () => {
    drawWith(<h1>{s.needsTitle}</h1>);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([s.needsTitle]);
    const title = screen.getByTestId("phone-title");
    expect(title.getAttribute("aria-hidden")).toBe("true");
    expect(title.textContent).toBe(s.tabs.needs);
  });

  it("takes the focus from the shell's title when it arrives late, before the title is hidden", () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    const { rerender } = render(<OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} mac={mac} />);
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<p>loading</p>} mac={mac} />);
    expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<h1>{s.needsTitle}</h1>} mac={mac} />);
    expect(screen.getByTestId("phone-title").getAttribute("aria-hidden")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: s.needsTitle, hidden: false }));
  });

  it("does not move the focus when the user has already chosen another control", () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    const { rerender } = render(<OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} mac={mac} />);
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<>{null}<button type="button">go</button></>} mac={mac} />);
    const other = screen.getByRole("button", { name: "go" });
    other.focus();
    rerender(<OwnerShell s={s} view="needs" signedIn waiting={0} practice={null} body={<><h1>{s.needsTitle}</h1><button type="button">go</button></>} mac={mac} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "go" }));
  });

  it("is the shell's title when the page draws none", () => {
    drawWith(<p>no heading</p>, "more");
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([s.shell.more]);
    expect(screen.getByTestId("phone-title").getAttribute("aria-hidden")).toBeNull();
  });
});

describe("the Manut tab's conversation across tabs", () => {
  it("keeps a message that did not go, and its Try again, when the person opens Home and comes back", async () => {
    const pretend = practiceBackend();
    const mac = { backend: pretend, practice: pretend };
    let calls = 0;
    const api = stubApi({
      webApprovals: async () => ({ status: 200, body: { asks: [] } }),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
      // A send that fails for want of a connection, so it offers Try again.
      webCompanionSend: async () => {
        calls += 1;
        return { status: 503, body: {} };
      },
    });
    const needs = await readNeeds(api, PRACTICE_SHOPS);
    const thread = { api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: () => undefined, onPassedOn: () => undefined };
    const at = (view: ShellView) => <OwnerShell s={s} view={view} signedIn waiting={0} practice={null} body={<p>page</p>} mac={mac} thread={thread} />;
    const { rerender } = render(at("chat"));
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    await waitFor(() => expect(calls).toBe(1));
    rerender(at("today"));
    expect(screen.getByTestId("companion-slot").style.display).toBe("none");
    rerender(at("chat"));
    expect(screen.getByTestId("companion-slot").style.display).toBe("contents");
    expect((await screen.findByTestId("companion-receipt")).textContent).toContain(s.companion.notSent);
  });
});

describe("the morning brief on /app/'s mobile shell (item 350a)", () => {
  const BRIEF = "Yesterday Nam answered 12 questions and Pim posted twice.";
  const summary = (id: string, at: number) => ({ id, kind: "summary", at, text: BRIEF });
  const memory = () => {
    const data = new Map<string, string>();
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };
  const home = { name: null, waiting: 0, oldest: null, read: true };

  function drawHome(feed: { id: string; kind: string; at: number; text?: string }[], storage = memory()) {
    const pretend = practiceBackend();
    const view = render(
      <OwnerShell s={s} view="today" signedIn waiting={0} practice={null} body={null} home={home} mac={{ backend: pretend, practice: pretend }} feed={feed} briefStorage={storage} />,
    );
    return { storage, view };
  }

  it("is Home's first card with its words and time, and opens the Manut tab, where it sits in the conversation", () => {
    window.location.hash = "";
    drawHome([summary("s-1", Date.now() - 2 * 3600_000)]);
    const cards = within(screen.getByTestId("home-deck")).getAllByRole("listitem");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain(s.shell.brief);
    expect(cards[0]!.textContent).toContain(BRIEF);
    expect(cards[0]!.querySelector(".pf-card-when")?.textContent).toBeTruthy();
    fireEvent.click(within(cards[0]!).getByText(BRIEF));
    expect(window.location.hash).toBe("#chat");
  });

  it("has no deck, and no card saying the brief is not on, when there is no summary or the day was skipped", () => {
    drawHome([]);
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(screen.queryByText(s.briefWaits)).toBeNull();
    cleanup();
    drawHome([{ id: "k-1", kind: "summary.skipped", at: Date.now() - 3600_000 }]);
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });

  it("is dismissed on this device, kept in its storage, and stays dismissed when Home is drawn again", () => {
    const { storage } = drawHome([summary("s-1", Date.now() - 2 * 3600_000)]);
    fireEvent.click(screen.getByRole("button", { name: s.shell.briefDismiss }));
    expect(screen.queryByTestId("home-deck")).toBeNull();
    expect(JSON.parse(storage.data.get("manut.brief.dismissed")!)).toEqual(["s-1"]);
    cleanup();
    drawHome([summary("s-1", Date.now() - 2 * 3600_000)], storage);
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });

  it("shows in the Manut tab once at its time, marked as the daily summary, with nothing to answer", async () => {
    const pretend = practiceBackend();
    const T = Date.parse("2026-12-06T01:00:00Z");
    const iso = (ms: number) => new Date(ms).toISOString();
    const api = stubApi({
      webApprovals: async () => ({ status: 200, body: { asks: [] } }),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({
        status: 200,
        body: { messages: [{ id: "m1", from: "owner", text: "Morning", at: iso(T) }, { id: "m2", from: "buddy", text: "Hello", at: iso(T + 120_000) }], next: null },
      }),
    });
    const needs = await readNeeds(api, PRACTICE_SHOPS);
    const thread = { api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: () => undefined, onPassedOn: () => undefined };
    render(
      <OwnerShell s={s} view="chat" signedIn waiting={0} practice={null} body={null} mac={{ backend: pretend, practice: pretend }} thread={thread} feed={[summary("s-1", T + 60_000), summary("s-1", T + 60_000)]} briefStorage={memory()} />,
    );
    const brief = await screen.findByTestId("companion-brief");
    expect(screen.getAllByTestId("companion-brief")).toHaveLength(1);
    expect(within(brief).getByText(s.shell.briefMark)).toBeTruthy();
    expect(within(brief).getByText(BRIEF)).toBeTruthy();
    expect(within(brief).queryByRole("button")).toBeNull();
    const order = [...screen.getByTestId("companion-thread").querySelectorAll("[data-message], [data-brief]")].map((el) => el.getAttribute("data-brief") ?? el.textContent);
    expect(order).toEqual(["Morning", "s-1", "Hello"]);
  });
});
