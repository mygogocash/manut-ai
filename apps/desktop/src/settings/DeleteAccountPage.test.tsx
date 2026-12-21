// @vitest-environment jsdom
// Item 377 (CodeRabbit on #1180): Settings › Delete account acts on a deletion only while the sign-in it was asked under is still the one
// held here. Drawn in a real DOM over a runtime and a session this file stands in for, whose answer the test releases: a deletion answered
// after its sign-in ended here (someone else signed in meanwhile, or the person signed out) leaves the runtime chosen for the next start and
// General's row as they are and says what happened, any other answer about such a sign-in shows none of that sign-in's list or error, and
// a deletion of the sign-in held now still goes back to Practice and says it is done. Each test reads the page's module afresh, since what
// this run deleted is the module's own.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountDeletion, SignInState } from "../runtime/http/session";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// What the app runs, as this file says it: the API it started on, the sign-in held now, where the session's sign-in stands (its chain,
// which moves with every sign-in and every end), and what Settings saves for the next start.
const run = vi.hoisted(() => ({
  session: { kind: "signed_in", tenant: "email:3f2a91", signedInAt: 0 } as SignInState,
  chain: 1,
  answer: null as null | ((r: AccountDeletion) => void),
  saved: [] as unknown[][],
}));
vi.mock("../runtime/link", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/link")>()),
  startedOrigin: () => "https://api.example.com",
  useSignIn: () => run.session,
  saveRuntimeChoice: (...args: unknown[]) => void run.saved.push(args),
  restartApp: () => {},
}));
vi.mock("../runtime/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/http")>()),
  sessionFor: () => ({
    get signInChain() {
      return run.chain;
    },
    deleteAccount: () => new Promise<AccountDeletion>((resolve) => (run.answer = resolve)),
  }),
}));
// a helper at one workspace: the last step is the red Delete, with no name to type
const store = { shops: { list: [{ id: "pilot:b", name: "Khao Hom", owner: "Nok", role: "helper" }], current: "pilot:b" }, openSettings: () => {} };
vi.mock("../state/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("../state/store")>()), useStore: () => store }));

let root: Root;
let box: HTMLDivElement;
const q = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(() => q(id)!.click());

beforeEach(() => {
  vi.resetModules();
  run.chain = 1;
  run.answer = null;
  run.saved = [];
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
});

afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

/** Opens the page, presses Continue and Delete, and answers the deletion with `answer`; with `ended`, the sign-in it was asked under ends
 *  here, and someone else signs in, while it is on its way. `asked` sees the page as it waits for the answer. */
async function deleteWith(answer: AccountDeletion, { ended = false, asked = () => {} }: { ended?: boolean; asked?: () => void } = {}) {
  const { AccountRows, DeleteAccountPage } = await import("./DeleteAccount");
  act(() => root.render(h(DeleteAccountPage)));
  press("delete-continue");
  press("delete-confirm");
  expect(run.answer, "the deletion was asked").not.toBeNull();
  asked();
  if (ended) run.chain += 2;
  await act(async () => run.answer!(answer));
  return { AccountRows };
}

/** What General's account row says of the account, read from its status. */
const rowStatus = () => box.querySelector<HTMLElement>("[data-status]")?.dataset.status;

describe("Settings › Delete account, once the API answers", () => {
  it("a deletion answered after its sign-in ended here changes neither the next start's runtime nor General's row, and says so", async () => {
    // the page's one polite status is there and empty while the deletion is on its way (CodeRabbit on #1180, its fourth round)
    const waiting: { status: HTMLElement | null } = { status: null };
    const { AccountRows } = await deleteWith(
      { kind: "deleted_after_end", apple: "retrying" },
      {
        asked: () => {
          waiting.status = q("delete-status");
          expect(waiting.status?.getAttribute("role")).toBe("status");
          expect(waiting.status?.textContent).toBe("");
        },
      },
    );
    expect(run.saved).toEqual([]);
    expect(q("delete-account")?.dataset.step).toBe("what");
    expect(q("delete-done")).toBeNull();
    // the same region says it and Apple's line, with no alert (CodeRabbit on #1180)
    const said = q("delete-status");
    expect(said).not.toBeNull();
    expect(said).toBe(waiting.status);
    expect(said?.querySelector('[data-testid="delete-ended"]')?.textContent).toBe(
      "The account you asked to delete is deleted. Its sign-in had ended here before the answer came, so nothing else on this Mac changed.",
    );
    expect(said?.querySelector('[data-testid="delete-apple"]')?.textContent).toContain("Apple has not confirmed yet.");
    expect(box.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(q("delete-error")).toBeNull();
    act(() => root.render(h(AccountRows)));
    expect(rowStatus()).toBe("signed_in");
  });

  it.each<[string, AccountDeletion]>([
    ["the workspaces it owned, as the API had them", { kind: "owned_changed", owned: [{ id: "pilot:x", name: "Baan Suan" }] }],
    ["a deletion that stopped part way", { kind: "incomplete" }],
  ])("an answer of %s, come after its sign-in ended here, shows nothing of that sign-in over whoever is here now", async (_, answer) => {
    await deleteWith(answer, { ended: true });
    expect(q("delete-account")?.dataset.step).toBe("what");
    expect(q("delete-error"), "that sign-in's error").toBeNull();
    expect(q("delete-goes")?.textContent).not.toContain("Baan Suan");
    expect(q("delete-goes")?.textContent).toContain("Khao Hom");
    expect(run.saved).toEqual([]);
  });

  it("the same list, answered while its sign-in is still held, is read again from the first step", async () => {
    await deleteWith({ kind: "owned_changed", owned: [{ id: "pilot:x", name: "Baan Suan" }] });
    expect(q("delete-account")?.dataset.step).toBe("what");
    expect(q("delete-error")?.textContent).toBe("Your workspaces changed since this page opened. Read the list again, then continue.");
    expect(q("delete-goes")?.textContent).toContain("Baan Suan");
  });

  it("a deletion of the sign-in held now goes back to Practice at the next start, once, and General's row says it is deleted", async () => {
    const { AccountRows } = await deleteWith({ kind: "deleted", shops: [], left: [{ id: "pilot:b", name: "Khao Hom" }] });
    expect(run.saved).toHaveLength(1);
    expect(run.saved[0]?.[1]).toEqual({ mode: "practice" });
    expect(q("delete-account")?.dataset.step).toBe("done");
    act(() => root.render(h(AccountRows)));
    expect(rowStatus()).toBe("deleted");
  });
});
