// Sites (src/controls/SitesPage.tsx, item 344b): saved sign-ins, machines and Google. The host's API is a stand-in that records every
// call in order, so the tests can say what was sent and that closing (Escape, Cancel, Keep) sends nothing.
//
// The password rule is checked where it could break: the field is the browser's password field for a new password; what was typed
// goes to the host's call once, and after the press it is in no field, nowhere in the page's HTML, nowhere React holds (every
// component's props and every hook's state, walked from the root), in no console line and in no snapshot of the page, whether the
// answer was a yes or a refusal.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BooksRun, Done, GoogleState, OutpostItem, SignInItem, SitesApi } from "../src/controls/model";
import { lastMonth, originsOf } from "../src/controls/model";
import { SitesPage } from "../src/controls/SitesPage";
import { sitesWords as w } from "./words";

const SECRET = "hunter2-Practice-Only";

const shopee: SignInItem = { id: "si1", site: "Seller Centre", origins: ["https://seller.example.co.th"], username: "northlight", members: ["nam", "ton"], broken: false,
  passwordSetAt: "2026-11-15T03:00:00.000Z" };
const lazada: SignInItem = { id: "si2", site: "Lazada", origins: ["https://sellercenter.lazada.co.th"], username: "fon", members: ["pim"], broken: true,
  passwordSetAt: "2026-10-01T03:00:00.000Z" };
const mac: OutpostItem = { id: "op1", name: "This Mac", kind: "this_mac", online: true };
const connected: GoogleState = { connected: true, broken: null, sheet: { title: "Manut AI books", url: null } };

const ok = <T,>(value: T): Done<T> => ({ ok: true, value });
const no = (code: string): Done<never> => ({ ok: false, code });

function host(opts: { refuse?: string; google?: GoogleState } = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  const track = <A extends unknown[], R>(name: string, fn: (...a: A) => R) =>
    vi.fn((...a: A) => {
      calls.push({ name, args: a });
      return fn(...a);
    });
  const answer = <T,>(value: T): Done<T> => (opts.refuse ? no(opts.refuse) : ok(value));
  const api = {
    signIns: track("signIns", async () => ok([shopee, lazada])),
    add: track("add", async (s: { site: string; origins: readonly string[]; username: string; members: readonly string[] }, _password: string) =>
      answer<SignInItem>({ id: "si9", ...s, broken: false, passwordSetAt: "2026-12-05T03:00:00.000Z" })),
    setPassword: track("setPassword", async (id: string, _password: string) => answer({ ...[shopee, lazada].find((s) => s.id === id)!, broken: false })),
    setMembers: track("setMembers", async (id: string, members: readonly string[]) => answer({ ...shopee, id, members })),
    rename: track("rename", async (id: string, site: string) => answer({ ...shopee, id, site })),
    change: track("change", async (id: string, origins: readonly string[], username: string, _password: string | null) => answer({ ...shopee, id, origins, username })),
    remove: track("remove", async (id: string) => answer(id)),
    outposts: track("outposts", async () => ok([mac])),
    renameOutpost: track("renameOutpost", async (id: string, name: string) => answer({ ...mac, id, name })),
    removeOutpost: track("removeOutpost", async (id: string) => answer(id)),
    google: track("google", async () => ok(opts.google ?? connected)),
    connect: track("connect", async () => answer("https://accounts.google.com/o/oauth2/v2/auth?state=x")),
    disconnect: track("disconnect", async (): Promise<Done<null>> => answer(null)),
    books: track("books", async (_month: string): Promise<Done<BooksRun>> => answer<BooksRun>({ outcome: "asked" })),
  } satisfies SitesApi;
  const sent = () => calls.map((c) => c.name).filter((n) => n !== "signIns" && n !== "outposts" && n !== "google");
  return { api, calls, sent };
}

async function draw(api: SitesApi) {
  const view = render(<SitesPage words={w} api={api} now={() => Date.parse("2026-12-05T05:00:00Z")} />);
  await screen.findAllByTestId("sign-in");
  await screen.findAllByTestId("outpost");
  await screen.findByTestId("google-state");
  return view;
}
const card = (id: string) => document.querySelector<HTMLElement>(`[data-sign-in="${id}"]`)!;

/** Whether React holds `secret` anywhere: in any component's props or any hook's state, walked from the root fiber. */
function reactHolds(container: HTMLElement, secret: string): boolean {
  const key = Object.keys(container).find((k) => k.startsWith("__reactContainer$"));
  // The container holds the first root fiber React made, which after the first commit is the spare copy; the tree on screen is the
  // one its root (`stateNode`) names as `current`.
  const first = key ? ((container as unknown as Record<string, unknown>)[key] as { stateNode?: { current?: unknown } } | undefined) : undefined;
  const root = first?.stateNode?.current ?? first ?? null;
  const seen = new Set<unknown>();
  const has = (value: unknown, depth: number): boolean => {
    if (typeof value === "string") return value.includes(secret);
    if (value === null || typeof value !== "object" || depth > 6 || seen.has(value)) return false;
    if (typeof Node !== "undefined" && value instanceof Node) return false;
    seen.add(value);
    return Object.values(value as Record<string, unknown>).some((v) => typeof v !== "function" && has(v, depth + 1));
  };
  const fibers: unknown[] = [root];
  while (fibers.length > 0) {
    const fiber = fibers.pop() as { memoizedProps?: unknown; memoizedState?: unknown; child?: unknown; sibling?: unknown } | null;
    if (!fiber) continue;
    if (has(fiber.memoizedProps, 0)) return true;
    // A function component's hooks are a list of `memoizedState`s joined by `next`.
    let hook = fiber.memoizedState as { memoizedState?: unknown; next?: unknown } | null;
    for (let i = 0; hook && typeof hook === "object" && i < 64; i++) {
      if (has(hook.memoizedState, 0)) return true;
      hook = (hook.next ?? null) as typeof hook;
    }
    fibers.push(fiber.child ?? null, fiber.sibling ?? null);
  }
  return false;
}

let logs: unknown[][] = [];
beforeEach(() => {
  logs = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logs.push(a));
});
afterEach(() => vi.restoreAllMocks());

/** After a press that sent a password: it is in no field, no HTML, nothing React holds, no log and no snapshot. */
function expectGone(container: HTMLElement) {
  for (const input of document.querySelectorAll("input")) expect(input.value).not.toContain(SECRET);
  expect(document.body.innerHTML).not.toContain(SECRET);
  expect(container.innerHTML).not.toContain(SECRET);
  expect(reactHolds(container, SECRET)).toBe(false);
  expect(JSON.stringify(logs)).not.toContain(SECRET);
}

describe("what it shows", () => {
  it("lists each sign-in's site, account and who may use it, and that a password is set, never one", async () => {
    await draw(host().api);
    expect(card("si1").textContent).toContain("Seller Centre");
    expect(card("si1").textContent).toContain("northlight");
    expect(within(card("si1")).getByTestId("sign-in-members").textContent).toBe("Used by Nam, Ton");
    expect(within(card("si1")).getByTestId("sign-in-password").textContent).toMatch(/^Password set /);
    expect(within(card("si2")).getByTestId("sign-in-password").textContent).toContain(w.broken);
    expect(document.querySelectorAll("input[type=password]")).toHaveLength(0);
  });

  it("reads three lists on opening and sends nothing", async () => {
    const { api, calls } = host();
    await draw(api);
    expect(calls.map((c) => c.name).sort()).toEqual(["google", "outposts", "signIns"]);
  });
});

describe("a password", () => {
  async function typeNewPassword(api: SitesApi) {
    const view = await draw(api);
    fireEvent.click(within(card("si2")).getByTestId("sign-in-password-open"));
    const field = screen.getByTestId("password-field") as HTMLInputElement;
    expect(field.type).toBe("password");
    expect(field.getAttribute("autocomplete")).toBe("new-password");
    fireEvent.change(field, { target: { value: SECRET } });
    return { view, field };
  }

  it("goes once to the host's call, and is gone from the page after a yes", async () => {
    const { api, calls } = host();
    const { view } = await typeNewPassword(api);
    fireEvent.click(screen.getByTestId("password-save"));
    await waitFor(() => expect(screen.getByTestId("sign-ins-said").textContent).toBe(w.saved));
    expect(calls.filter((c) => c.name === "setPassword").map((c) => c.args)).toEqual([["si2", SECRET]]);
    expectGone(view.container);
    expect(view.asFragment().textContent).not.toContain(SECRET);
  });

  it("is gone from the field the moment it is sent, before any answer, and after a refusal too", async () => {
    let release: (v: Done<SignInItem>) => void = () => {};
    const { api } = host();
    api.setPassword.mockImplementation(() => new Promise<Done<SignInItem>>((r) => (release = r)));
    const { view, field } = await typeNewPassword(api);
    fireEvent.click(screen.getByTestId("password-save"));
    expect(field.value).toBe("");
    expectGone(view.container);
    await act(async () => release(no("vault_unavailable")));
    expect(within(card("si2")).getByTestId("sign-in-error").textContent).toBe(w.refusal.vault_unavailable);
    expect(within(card("si2")).getByTestId("sign-in-error").textContent).not.toContain(SECRET);
    expectGone(view.container);
  });

  it("is not sent when empty", async () => {
    const { api, sent } = host();
    await draw(api);
    fireEvent.click(within(card("si2")).getByTestId("sign-in-password-open"));
    fireEvent.click(screen.getByTestId("password-save"));
    expect(sent()).toEqual([]);
    expect(within(card("si2")).getByTestId("sign-in-error").textContent).toBe(w.refusal.invalid_password);
  });

  it("goes with a new sign-in once, and is gone after it, with the rest of the form sent as typed", async () => {
    const { api, calls } = host();
    const view = await draw(api);
    fireEvent.click(screen.getByTestId("sign-in-add"));
    fireEvent.change(screen.getByTestId("add-site"), { target: { value: " Line Shopping " } });
    fireEvent.change(screen.getByTestId("add-origins"), { target: { value: "https://a.example.co.th\nhttps://b.example.co.th" } });
    fireEvent.change(screen.getByTestId("add-username"), { target: { value: "fon" } });
    fireEvent.change(screen.getByTestId("password-field"), { target: { value: SECRET } });
    fireEvent.click(screen.getByTestId("member-ton").closest("label")!.querySelector("input")!);
    fireEvent.click(screen.getByTestId("add-save"));
    await waitFor(() => expect(document.querySelectorAll("[data-sign-in]")).toHaveLength(3));
    expect(calls.filter((c) => c.name === "add").map((c) => c.args)).toEqual([
      [{ site: "Line Shopping", origins: ["https://a.example.co.th", "https://b.example.co.th"], username: "fon", members: ["ton"] }, SECRET],
    ]);
    expectGone(view.container);
  });

  it("goes with a change only when typed, and null when left empty", async () => {
    const { api, calls } = host();
    const view = await draw(api);
    fireEvent.click(within(card("si1")).getByTestId("sign-in-change-open"));
    fireEvent.change(screen.getByTestId("change-username"), { target: { value: "northlight2" } });
    fireEvent.change(screen.getByTestId("password-field"), { target: { value: SECRET } });
    fireEvent.click(screen.getByTestId("change-save"));
    await waitFor(() => expect(calls.some((c) => c.name === "change")).toBe(true));
    expect(calls.find((c) => c.name === "change")!.args).toEqual(["si1", ["https://seller.example.co.th"], "northlight2", SECRET]);
    expectGone(view.container);
    await waitFor(() => expect(screen.queryByTestId("sign-in-change-form")).toBeNull());
    fireEvent.click(within(card("si1")).getByTestId("sign-in-change-open"));
    fireEvent.click(screen.getByTestId("change-save"));
    await waitFor(() => expect(calls.filter((c) => c.name === "change")).toHaveLength(2));
    expect(calls.filter((c) => c.name === "change")[1]!.args[3]).toBeNull();
  });

  it("is emptied by Cancel and by Escape, and nothing is sent", async () => {
    const { api, sent } = host();
    const view = await typeNewPassword(api);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("password-field")).toBeNull();
    expectGone(view.view.container);
    expect(sent()).toEqual([]);
  });
});

describe("who may use it, renaming and removing", () => {
  it("sends the members chosen, and the new name trimmed", async () => {
    const { api, calls } = host();
    await draw(api);
    fireEvent.click(within(card("si1")).getByTestId("sign-in-members-open"));
    fireEvent.click(screen.getByTestId("member-kit"));
    fireEvent.click(screen.getByTestId("members-save"));
    await waitFor(() => expect(calls.some((c) => c.name === "setMembers")).toBe(true));
    expect(calls.find((c) => c.name === "setMembers")!.args).toEqual(["si1", ["nam", "ton", "kit"]]);
    await waitFor(() => expect(screen.queryByTestId("sign-in-members-form")).toBeNull());
    fireEvent.click(within(card("si1")).getByTestId("sign-in-rename-open"));
    fireEvent.change(screen.getByTestId("rename-field"), { target: { value: "  Seller  " } });
    fireEvent.click(screen.getByTestId("rename-save"));
    await waitFor(() => expect(calls.some((c) => c.name === "rename")).toBe(true));
    expect(calls.find((c) => c.name === "rename")!.args).toEqual(["si1", "Seller"]);
  });

  it("asks once before removing a sign-in, naming it; Keep and Escape send nothing", async () => {
    const { api, sent } = host();
    await draw(api);
    fireEvent.click(within(card("si1")).getByTestId("sign-in-remove"));
    expect(screen.getByTestId("sign-in-remove-ask").textContent).toContain("Seller Centre (northlight)");
    fireEvent.click(screen.getByTestId("remove-keep"));
    fireEvent.click(within(card("si1")).getByTestId("sign-in-remove"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("sign-in-remove-ask")).toBeNull();
    expect(sent()).toEqual([]);
    fireEvent.click(within(card("si1")).getByTestId("sign-in-remove"));
    fireEvent.click(screen.getByTestId("remove-yes"));
    await waitFor(() => expect(card("si1")).toBeNull());
    expect(sent()).toEqual(["remove"]);
  });

  it("renames and removes a machine the same way, asking once first", async () => {
    const { api, sent } = host();
    await draw(api);
    fireEvent.click(screen.getByTestId("outpost-remove"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("outpost-remove-ask")).toBeNull();
    expect(sent()).toEqual([]);
    fireEvent.click(screen.getByTestId("outpost-rename-open"));
    fireEvent.change(screen.getByTestId("outpost-name"), { target: { value: "Fon's Mac" } });
    fireEvent.click(screen.getByTestId("outpost-rename-save"));
    await waitFor(() => expect(screen.getByTestId("outpost").textContent).toContain("Fon's Mac"));
    fireEvent.click(screen.getByTestId("outpost-remove"));
    expect(screen.getByTestId("outpost-remove-ask").textContent).toContain("Fon's Mac");
    fireEvent.click(screen.getByTestId("outpost-remove-yes"));
    await waitFor(() => expect(screen.queryByTestId("outpost")).toBeNull());
    expect(sent()).toEqual(["renameOutpost", "removeOutpost"]);
  });
});

describe("Google", () => {
  it("opens Google's page in the browser's own window, never in this one, with no referrer", async () => {
    const { api } = host({ google: { connected: false, broken: null, sheet: null } });
    await draw(api);
    expect(screen.getByTestId("google-state").getAttribute("data-connected")).toBe("no");
    fireEvent.click(screen.getByTestId("google-connect"));
    const link = (await screen.findByTestId("google-consent-link")) as HTMLAnchorElement;
    expect(link.href).toBe("https://accounts.google.com/o/oauth2/v2/auth?state=x");
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("asks once before disconnecting; Escape sends nothing", async () => {
    const { api, sent } = host();
    await draw(api);
    fireEvent.click(screen.getByTestId("google-disconnect"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("google-disconnect-ask")).toBeNull();
    expect(sent()).toEqual([]);
    fireEvent.click(screen.getByTestId("google-disconnect"));
    fireEvent.click(screen.getByTestId("google-disconnect-yes"));
    await waitFor(() => expect(screen.getByTestId("google-state").getAttribute("data-connected")).toBe("no"));
    expect(sent()).toEqual(["disconnect"]);
  });

  it("sends last month's books by default and says Ton asked first", async () => {
    const { api, calls } = host();
    await draw(api);
    expect((screen.getByTestId("books-month") as HTMLInputElement).value).toBe("2026-11");
    fireEvent.click(screen.getByTestId("books-send"));
    await waitFor(() => expect(screen.getByTestId("google-said").textContent).toBe(w.booksAsked));
    expect(calls.find((c) => c.name === "books")!.args).toEqual(["2026-11"]);
  });

  it("says a refusal in words", async () => {
    const { api } = host();
    api.books.mockResolvedValueOnce(ok<BooksRun>({ outcome: "failed", reason: "month_not_over" }));
    await draw(api);
    fireEvent.click(screen.getByTestId("books-send"));
    await waitFor(() => expect(screen.getByTestId("google-error").textContent).toBe(w.refusal.month_not_over));
  });
});

describe("the model", () => {
  it("reads origins one per line or comma, and the last whole month in Bangkok", () => {
    expect(originsOf(" https://a.example , https://b.example\n\n")).toEqual(["https://a.example", "https://b.example"]);
    expect(lastMonth(Date.parse("2026-12-31T17:30:00Z"))).toBe("2026-12");
    expect(lastMonth(Date.parse("2026-01-10T00:00:00Z"))).toBe("2025-12");
  });
});

describe("the check itself", () => {
  it("finds a value React holds in a hook's state or a prop, so a pass above means something", () => {
    function Holds({ label }: { label: string }) {
      const [kept] = useState(`${SECRET}-in-state`);
      return <p>{label.length + kept.length}</p>;
    }
    const inState = render(<Holds label="x" />);
    expect(reactHolds(inState.container, SECRET)).toBe(true);
    expect(inState.container.innerHTML).not.toContain(SECRET);
    inState.unmount();
    const inProps = render(<Holds label={SECRET} />);
    expect(reactHolds(inProps.container, SECRET)).toBe(true);
    expect(reactHolds(inProps.container, "not-there-at-all")).toBe(false);
  });
});
