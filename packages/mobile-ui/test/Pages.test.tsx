// The pages the drawer opens besides a chat (src/frame/Pages.tsx, item 330): Manut's, which is the greeting; Needs you; and the
// notes that say why a list may be short or old. The Macs here are only views, so each state a Mac can be in is put exactly:
// what these pages must never do is say "all clear" over a Mac that cannot be asked, and that is held state by state.
import type { ChatRow, ChatState, MacRemote, MacView, Machines } from "@manut/machine-client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { whenText } from "@manut/format";
import { MacNotes, ManutPage, NeedsPage } from "../src/frame/Pages";
import { chatsOf, type PhoneChat } from "../src/frame/model";
import { fill, phoneStrings, phoneWords } from "./words";

const s = phoneStrings();
const m = s.mac;
const f = phoneWords.frame;

/** 10:00 in Bangkok on 5 December 2026. */
const NOW = Date.parse("2026-12-05T03:00:00Z");
const SEC = NOW / 1000;

const row = (chat: string, state: ChatState, minutesAgo: number, title = `Chat ${chat}`): ChatRow => ({ chat, title, state, updatedAt: SEC - minutesAgo * 60 });

type Link = "live" | "connecting" | "down";
interface Mac {
  id?: string;
  name?: string;
  link?: Link;
  down?: string | null;
  chats?: ChatRow[] | null;
  /** The Mac has answered `list` on the link that is up; by default it has, when there is a live link and a list. */
  listed?: boolean;
  forgotten?: boolean;
  cleared?: boolean;
  /** The Mac listed only some of its chats (item 222b). */
  partial?: boolean;
}

function viewOf(mac: Mac): MacView {
  return {
    phase: "paired",
    link: mac.link ?? "live",
    down: mac.down ?? null,
    confirmedAt: NOW,
    cleared: mac.cleared ?? false,
    forgotten: mac.forgotten ?? false,
    chats: mac.chats === undefined ? [] : mac.chats,
    listed: mac.listed ?? ((mac.link ?? "live") === "live" && mac.chats !== null),
    open: null,
    chatGone: false,
    forgetting: false,
    notify: { offered: "no", on: false, busy: false, note: null },
    machine: mac.name ? { status: { name: mac.name } } : null,
    projects: [],
    operation: { busy: false, note: null, confirm: null },
    ...(mac.partial ? { partial: true } : {}),
  } as unknown as MacView;
}

/** The Macs a phone holds: each an id and a view, with the notification switch the whole phone has. */
function machinesOf(macs: readonly (Mac | MacView)[], notify: { offered: "yes" | "install" | "no"; on?: boolean } = { offered: "no" }): Machines {
  return {
    ready: true,
    entries: macs.map((mac, i) => ({ id: "phase" in mac ? `mac${i}` : (mac.id ?? `mac${i}`), remote: { view: "phase" in mac ? mac : viewOf(mac) } as unknown as MacRemote })),
    notify: { offered: notify.offered, on: notify.on ?? false, busy: false, note: null },
    notifyOn: vi.fn(async () => undefined),
    notifyOff: vi.fn(async () => undefined),
  } as unknown as Machines;
}

const manut = (machines: Machines, over: { now?: number; settled?: boolean; go?: (page: unknown, again?: boolean) => void } = {}) => {
  const chats: PhoneChat[] = chatsOf(machines);
  const go = vi.fn(over.go);
  const view = render(
    <ManutPage s={s} words={f} machines={machines} chats={chats} multi={machines.entries.length > 1} settled={over.settled ?? true} now={over.now ?? NOW} go={go} />,
  );
  return { go, ...view };
};
const needs = (machines: Machines, over: { settled?: boolean } = {}) => {
  const chats: PhoneChat[] = chatsOf(machines);
  const go = vi.fn();
  const view = render(<NeedsPage s={s} words={f} machines={machines} chats={chats} multi={machines.entries.length > 1} settled={over.settled ?? true} now={NOW} go={go} />);
  return { go, ...view };
};

const hello = () => document.querySelector<HTMLElement>(".pf-hello-line");
const cards = () => [...document.querySelectorAll<HTMLElement>("button.pf-card")];
const titles = () => cards().map((card) => card.querySelector(".pf-card-title")?.textContent);
const updated = (minutesAgo: number) => m.updated(whenText(s, new Date((SEC - minutesAgo * 60) * 1000).toISOString(), NOW));

describe("a Mac that listed only some of its chats (CodeRabbit on #949)", () => {
  it("is said on the Needs you page, which would otherwise show nothing with none waiting, and never as all clear", () => {
    needs(machinesOf([{ chats: [row("a", "done", 5)], partial: true }]));
    expect(screen.getByTestId("phone-note-partial").textContent).toBe(f["phone.chatsPartial"]);
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
  });

  it("names the Mac when there are two, and says nothing of a whole list", () => {
    needs(machinesOf([{ name: "Studio", chats: [], partial: true }, { name: "Laptop", chats: [] }]));
    expect(screen.getAllByTestId("phone-note-partial").map((n) => n.textContent)).toEqual([`Studio: ${f["phone.chatsPartial"]}`]);
  });

  it("is not said while the Mac is away, where its own note says what is known", () => {
    needs(machinesOf([{ link: "down", down: "lost", chats: [], partial: true }]));
    expect(screen.queryByTestId("phone-note-partial")).toBeNull();
  });
});

describe("Manut's page", () => {
  it("greets by the shop's clock: morning until noon, afternoon until six, evening after", () => {
    for (const [hour, key] of [
      ["2026-12-05T03:00:00Z", "phone.morning"],
      ["2026-12-05T07:30:00Z", "phone.afternoon"],
      ["2026-12-05T12:00:00Z", "phone.evening"],
    ] as const) {
      const { unmount } = manut(machinesOf([{ chats: [] }]), { now: Date.parse(hour) });
      expect(screen.getByRole("heading", { name: f[key] })).toBeTruthy();
      unmount();
    }
  });

  it("says that nothing needs the person only when every Mac is connected, has its chats, and none waits", () => {
    manut(machinesOf([{ chats: [row("c1", "done", 30)] }]));
    expect(hello()?.textContent).toBe(f["phone.allClear"]);
    expect(hello()?.getAttribute("role")).toBe("status");
  });

  it("says one chat waits, or how many, when some do", () => {
    const one = manut(machinesOf([{ chats: [row("c1", "needs_you", 5), row("c2", "done", 30)] }]));
    expect(hello()?.textContent).toBe(f["phone.waitingOne"]);
    one.unmount();
    manut(machinesOf([{ chats: [row("c1", "needs_you", 5), row("c2", "needs_you", 6), row("c3", "needs_you", 7), row("c4", "done", 30)] }]));
    expect(hello()?.textContent).toBe(fill(f["phone.waitingMany"], { count: 3 }));
  });

  it("says how many wait even while another Mac is away: that much is known", () => {
    manut(machinesOf([{ id: "a", chats: [row("c1", "needs_you", 5)] }, { id: "b", link: "down", down: "lost", chats: [] }]));
    expect(hello()?.textContent).toBe(f["phone.waitingOne"]);
  });

  it("says nothing of how many wait, never 'all clear', over a Mac that is away, being reached, cleared or forgotten", () => {
    const states: Mac[] = [
      { link: "down", down: "lost", chats: [row("c1", "done", 30)] },
      { link: "connecting", chats: [row("c1", "done", 30)] },
      { link: "down", down: "lost", cleared: true, chats: null },
      { link: "down", forgotten: true, chats: null },
      { link: "live", chats: null },
    ];
    for (const mac of states) {
      const { unmount } = manut(machinesOf([mac]), { settled: false });
      expect(hello(), JSON.stringify(mac)).toBeNull();
      expect(screen.queryByText(f["phone.allClear"])).toBeNull();
      unmount();
    }
  });

  it("says nothing of how many wait, never 'all clear', while a Mac's link is back but its list is still the old one, and draws that list as the greyed view does", () => {
    manut(machinesOf([{ chats: [row("c1", "done", 30, "Old news")], listed: false }]), { settled: false });
    expect(hello()).toBeNull();
    expect(screen.queryByText(f["phone.allClear"])).toBeNull();
    expect(titles()).toEqual(["Old news"]);
  });

  it("says nothing of 'all clear' with one Mac live and another away", () => {
    manut(machinesOf([{ id: "a", chats: [row("c1", "done", 30)] }, { id: "b", link: "down", down: "lost", chats: [] }]));
    expect(hello()).toBeNull();
  });

  it("suggests three chats: what needs the person first, then the newest of the rest", () => {
    manut(
      machinesOf([
        {
          chats: [row("c1", "done", 10, "Newest done"), row("c2", "working", 20, "Working"), row("c3", "needs_you", 90, "Old waiting"), row("c4", "done", 15, "Done too"), row("c5", "needs_you", 80, "Waiting")],
        },
      ]),
    );
    expect(titles()).toEqual(["Waiting", "Old waiting", "Newest done"]);
    expect(screen.getByRole("heading", { name: f["phone.recent"] })).toBeTruthy();
  });

  it("draws each as a card with its state and when it changed, and opens its chat, asking for its sheet again", () => {
    const { go } = manut(machinesOf([{ id: "macA", chats: [row("c1", "needs_you", 14, "Send the LINE news")] }]));
    const card = cards()[0]!;
    expect(card.getAttribute("data-chat")).toBe("c1");
    expect(card.textContent).toContain("Send the LINE news");
    expect(card.textContent).toContain(m.states.needs_you);
    expect(card.textContent).toContain(updated(14));
    fireEvent.click(card);
    expect(go).toHaveBeenCalledWith({ kind: "chat", place: { host: "macA", chat: "c1" } }, true);
  });

  it("names the Mac on each card only when there are several", () => {
    const one = manut(machinesOf([{ name: "Shop Mac", chats: [row("c1", "done", 10)] }]));
    expect(cards()[0]!.textContent).not.toContain("Shop Mac");
    one.unmount();
    manut(machinesOf([{ id: "a", name: "Shop Mac", chats: [row("c1", "done", 10)] }, { id: "b", name: "Back Mac", chats: [] }]));
    expect(cards()[0]!.textContent).toContain(fill(f["phone.onMachine"], { machine: "Shop Mac" }));
  });

  it("says there are no chats yet, in the app's words, only over Macs that can be asked", () => {
    manut(machinesOf([{ chats: [] }]));
    expect(screen.getByText(m.noChatsBody)).toBeTruthy();
    expect(cards()).toHaveLength(0);
  });

  it("does not say there are no chats over a Mac that is away: its note says what is known", () => {
    manut(machinesOf([{ link: "down", down: "lost", chats: [] }]));
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    expect(screen.getByTestId("phone-note-down")).toBeTruthy();
  });

  it("shows a skeleton, not 'no chats', while the Macs are still saying which chats they have", () => {
    manut(machinesOf([{ link: "connecting", chats: null }]), { settled: false });
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    expect(document.querySelector(".k-skels")).not.toBeNull();
  });

  it("shows neither a skeleton nor 'no chats' once the lists have settled over a Mac that will not say", () => {
    manut(machinesOf([{ link: "down", down: "lost", chats: null }]), { settled: true });
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    expect(document.querySelector(".k-skels")).toBeNull();
  });

  it("says that the way to reach the Mac is off, and nothing of its chats, over a Mac the phone cannot reach at all", () => {
    manut(machinesOf([{ phase: "unavailable" } as MacView]), { settled: true });
    expect(screen.getByTestId("phone-note-unavailable").textContent).toContain(m.unavailableTitle);
    expect(hello()).toBeNull();
    expect(screen.queryByText(f["phone.allClear"])).toBeNull();
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    expect(document.querySelector(".k-skels")).toBeNull();
  });

  it("offers the notification switch, once, where the phone can have it, and nothing where it cannot", () => {
    const on = manut(machinesOf([{ chats: [] }], { offered: "yes" }));
    expect(screen.getAllByTestId("mac-notify")).toHaveLength(1);
    on.unmount();
    manut(machinesOf([{ chats: [] }], { offered: "no" }));
    expect(screen.queryByTestId("mac-notify")).toBeNull();
  });
});

describe("Needs you", () => {
  it("lists the chats that wait, oldest first, so nothing hides in a long chat", () => {
    needs(machinesOf([{ chats: [row("c1", "needs_you", 5, "Newest"), row("c2", "done", 30, "Done"), row("c3", "needs_you", 50, "Oldest"), row("c4", "needs_you", 20, "Middle")] }]));
    expect(titles()).toEqual(["Oldest", "Middle", "Newest"]);
    expect(within(screen.getByTestId("phone-needs-list")).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
  });

  it("opens a chat from its card with its approval as a sheet again, even one closed before", () => {
    const { go } = needs(machinesOf([{ id: "macA", chats: [row("c1", "needs_you", 5)] }]));
    fireEvent.click(cards()[0]!);
    expect(go).toHaveBeenCalledWith({ kind: "chat", place: { host: "macA", chat: "c1" } }, true);
  });

  it("lists chats of every Mac, saying which Mac each is on", () => {
    needs(machinesOf([{ id: "a", name: "Shop Mac", chats: [row("c1", "needs_you", 10, "One")] }, { id: "b", name: "Back Mac", chats: [row("c1", "needs_you", 20, "Two")] }]));
    expect(titles()).toEqual(["Two", "One"]);
    expect(cards()[0]!.textContent).toContain(fill(f["phone.onMachine"], { machine: "Back Mac" }));
    expect(cards()[1]!.textContent).toContain(fill(f["phone.onMachine"], { machine: "Shop Mac" }));
  });

  it("says all clear, as a status that is heard as it appears, when every Mac is connected and nothing waits", () => {
    needs(machinesOf([{ chats: [row("c1", "done", 30)] }]));
    const empty = screen.getByTestId("phone-needs-empty");
    expect(empty.getAttribute("role")).toBe("status");
    expect(empty.textContent).toContain(f["phone.allClear"]);
    expect(empty.textContent).toContain(f["phone.allClearBody"]);
  });

  it("says all clear for a connected Mac with no chats at all", () => {
    needs(machinesOf([{ chats: [] }]));
    expect(screen.getByTestId("phone-needs-empty")).toBeTruthy();
  });

  it("does not say all clear while a Mac is away, being reached, cleared or forgotten: only its note", () => {
    const states: Mac[] = [{ link: "down", down: "lost", chats: [] }, { link: "connecting", chats: [] }, { link: "down", down: "lost", cleared: true, chats: null }, { link: "down", forgotten: true, chats: null }, { chats: null }];
    for (const mac of states) {
      const { unmount } = needs(machinesOf([mac]));
      expect(screen.queryByTestId("phone-needs-empty"), JSON.stringify(mac)).toBeNull();
      unmount();
    }
  });

  it("does not say all clear over a Mac the phone cannot reach at all: only the note that says so", () => {
    needs(machinesOf([{ phase: "unavailable" } as MacView]));
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
    expect(screen.getByTestId("phone-note-unavailable")).toBeTruthy();
  });

  it("does not say all clear with one Mac connected and another away", () => {
    needs(machinesOf([{ id: "a", chats: [row("c1", "done", 5)] }, { id: "b", link: "down", down: "lost", chats: [] }]));
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
    expect(screen.getByTestId("phone-note-down")).toBeTruthy();
  });

  it("does not say all clear from the list a Mac kept through a drop or while the app was out of view, only loading lines until the Mac has answered on the link that is up", () => {
    needs(machinesOf([{ chats: [row("c1", "done", 30)], listed: false }]), { settled: false });
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
    expect(screen.queryByTestId("phone-needs-list")).toBeNull();
    expect(document.querySelector(".k-skels")).not.toBeNull();
  });

  it("still lists what waits in the old list while it is read again, and shows no loading lines over a list that has something to say", () => {
    needs(machinesOf([{ chats: [row("c1", "needs_you", 5, "Waiting")], listed: false }]), { settled: false });
    expect(titles()).toEqual(["Waiting"]);
    expect(document.querySelector(".k-skels")).toBeNull();
  });

  it("shows no loading lines over a Mac that will not say soon, only its note", () => {
    needs(machinesOf([{ link: "down", down: "lost", chats: [] }]), { settled: true });
    expect(document.querySelector(".k-skels")).toBeNull();
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
    expect(screen.getByTestId("phone-note-down")).toBeTruthy();
  });

  it("still lists what waits on a Mac that is connected, with the note of the one that is away", () => {
    needs(machinesOf([{ id: "a", chats: [row("c1", "needs_you", 5, "Waiting")] }, { id: "b", link: "down", down: "lost", chats: [] }]));
    expect(titles()).toEqual(["Waiting"]);
    expect(screen.getByTestId("phone-note-down")).toBeTruthy();
  });
});

describe("the notes on a Mac that is not connected", () => {
  const notes = (macs: readonly (Mac | MacView)[], go = vi.fn()) => {
    const machines = machinesOf(macs);
    const view = render(<MacNotes s={s} words={f} machines={machines} multi={machines.entries.length > 1} go={go} />);
    return { go, ...view };
  };

  it("are nothing for a Mac that is connected", () => {
    const { container } = notes([{ chats: [] }]);
    expect(container.firstChild).toBeNull();
  });

  it("say that a Mac is away, in the Mac's own words for why", () => {
    for (const why of ["lost", "offline"]) {
      const { unmount } = notes([{ link: "down", down: why }]);
      expect(screen.getByTestId("phone-note-down").textContent).toContain(m.down(why as Parameters<typeof m.down>[0], null));
      unmount();
    }
  });

  it("say 'lost' for a Mac that is down without a reason", () => {
    notes([{ link: "down", down: null }]);
    expect(screen.getByTestId("phone-note-down").textContent).toContain(m.down("lost", null));
  });

  it("say that a Mac is being reached, as a status, before it has been lost", () => {
    notes([{ link: "connecting", down: null }]);
    expect(screen.getByRole("status").textContent).toContain(m.reaching);
    expect(screen.queryByTestId("phone-note-down")).toBeNull();
  });

  it("say that the Mac no longer knows this phone, with a way to More, where it is forgotten", () => {
    const { go } = notes([{ link: "down", forgotten: true }]);
    const note = screen.getByTestId("phone-note-forgotten");
    expect(note.textContent).toContain(m.forgottenTitle);
    fireEvent.click(within(note).getByRole("button", { name: f["phone.more"] }));
    expect(go).toHaveBeenCalledWith({ kind: "more" });
  });

  it("say, as a status, that a Mac is still being checked, once however many are", () => {
    notes([{ phase: "checking" } as MacView, { phase: "checking" } as MacView]);
    const note = screen.getByTestId("phone-note-checking");
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toContain(m.checking);
    expect(screen.getAllByTestId("phone-note-checking")).toHaveLength(1);
  });

  it("say, in the app's words, that the way to reach a Mac is off, once however many Macs it holds", () => {
    notes([{ phase: "unavailable" } as MacView, { phase: "unavailable" } as MacView]);
    const note = screen.getByTestId("phone-note-unavailable");
    expect(note.textContent).toContain(m.unavailableTitle);
    expect(note.textContent).toContain(m.unavailableBody);
    expect(screen.getAllByTestId("phone-note-unavailable")).toHaveLength(1);
    // it names no Mac, since it knows none, and it offers no button: nothing here can be pressed to switch the relay on
    expect(note.textContent).not.toContain(`${m.machine}: `);
    expect(within(note).queryByRole("button")).toBeNull();
  });

  it("name the Mac only where there are several, in the Mac's own name", () => {
    const one = notes([{ link: "down", down: "lost", name: "Shop Mac" }]);
    expect(screen.getByTestId("phone-note-down").textContent).not.toContain("Shop Mac");
    one.unmount();
    notes([{ id: "a", link: "down", down: "lost", name: "Shop Mac" }, { id: "b", link: "down", down: "lost" }]);
    const both = screen.getAllByTestId("phone-note-down");
    expect(both[0]!.textContent).toContain("Shop Mac: ");
    expect(both[1]!.textContent).toContain(`${m.machine}: `);
  });

  it("are one for each Mac that is not connected, in order, and none for the Macs that are", () => {
    notes([{ id: "a", link: "down", down: "lost" }, { id: "b", chats: [] }, { id: "c", link: "connecting" }, { id: "d", link: "down", forgotten: true }]);
    const kinds = [...document.querySelectorAll<HTMLElement>(".pf-notes > *")].map((el) => el.getAttribute("data-testid") ?? el.className);
    expect(kinds).toEqual(["phone-note-down", "pf-status", "phone-note-forgotten"]);
  });

  it("keep the order of the Macs when one is being checked and another has its way off", () => {
    notes([{ id: "a", link: "down", down: "lost" }, { phase: "unavailable" } as MacView, { phase: "checking" } as MacView]);
    const kinds = [...document.querySelectorAll<HTMLElement>(".pf-notes > *")].map((el) => el.getAttribute("data-testid"));
    expect(kinds).toEqual(["phone-note-down", "phone-note-unavailable", "phone-note-checking"]);
  });

  it("are nothing for a phone that is not paired with this one", () => {
    const { container } = notes([{ phase: "unpaired", failed: null } as unknown as MacView]);
    expect(container.firstChild).toBeNull();
  });
});
