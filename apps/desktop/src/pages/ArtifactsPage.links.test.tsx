// @vitest-environment jsdom
// Regression tests for UX #1132b on the real ArtifactsPage + MadeView + RemovalIntent stack.
// Covers all 9 required regression cases:
// 1. One artifact with links A and B: stopping A calls remove with A's ask only; B stays and count goes 2 -> 1.
// 2. No "Stopped sharing" text while the remove is still pending.
// 3. Refusal, unknown outcome (reloadThenReport reusing same intent with no second yes), and not_found; focus -> Try again.
// 4. A helper's owner_only shows no mark, never "Not shared", and keeps the artifact list intact.
// 5. A failed links read is NOT drawn as "no links" (shows "Couldn't check sharing").
// 6. Changed-since boundary: item.at > source.at shows the line; item.at === source.at does NOT.
// 7. A link without source attaches to no artifact, and the Settings › Sharing note counts it.
// 8. Workspace switch during a links read drops the stale response and withdraws any open ask.
// 9. Keyboard: Esc on the removal ask returns focus to that row's Stop sharing button.
// Plus offline last-known marks ("Needs a connection"), Practice mode (no marks), and single polite role="status".
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { ArtifactLink, Publishing, RemovePlan } from "../runtime/artifacts";
import type { MadeItem } from "../runtime/made";
import type { RemovalApproval } from "../runtime/removalIntent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type ListResult = { shop: string; publishing: Publishing; skillPublishing: Publishing; origin: string | null; links: ArtifactLink[] };
type MadeListResult = { shop: string | null; items: MadeItem[]; next: string | null; missing: []; older: "none" };

const harness = {
  shop: "ws-a" as string | null,
  offline: false,
  practice: false,
  publish: true,
  bots: [{ name: "pim", display_name: "Pim" }],
  madeList: vi.fn<() => Promise<MadeListResult>>(),
  madeRemoval: vi.fn<() => Promise<RemovalApproval>>(),
  madeRemovalDecision: vi.fn<() => Promise<Record<string, never>>>(),
  madeRemove: vi.fn<() => Promise<{ id: string }>>(),
  artifactsList: vi.fn<() => Promise<ListResult>>(),
  artifactsRemoval: vi.fn<(plan: RemovePlan) => Promise<RemovalApproval>>(),
  artifactsRemovalDecision: vi.fn<(approval: RemovalApproval, approve: boolean) => Promise<Record<string, never>>>(),
  artifactsRemove: vi.fn<(ask: string) => Promise<{ id: string }>>(),
  openSettings: vi.fn<(page?: string) => void>(),
};

// the makers' faces read the whole store, which this one is not
vi.mock("../ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("../ui")>()), Avatar: () => null }));
vi.mock("../state/store", () => ({
  selectSidebarBots: () => harness.bots,
  useStore: () => ({
    shops: { current: harness.shop },
    bots: harness.bots,
  }),
  getStore: () => ({
    getState: () => ({ shops: { current: harness.shop }, selectedBot: "pim", ui: { canvas: null } }),
    actions: {
      madeList: () => harness.madeList(),
      madeRename: vi.fn(),
      madeRemoval: () => harness.madeRemoval(),
      madeRemovalDecision: () => harness.madeRemovalDecision(),
      madeRemove: () => harness.madeRemove(),
      artifactsList: () => harness.artifactsList(),
      artifactsPublish: vi.fn(),
      artifactsPublishSkills: vi.fn(),
      artifactsRemoval: (plan: RemovePlan) => harness.artifactsRemoval(plan),
      artifactsRemovalDecision: (approval: RemovalApproval, approve: boolean) =>
        harness.artifactsRemovalDecision(approval, approve),
      artifactsRemove: (ask: string) => harness.artifactsRemove(ask),
      openSettings: (page?: string) => harness.openSettings(page),
      selectBot: vi.fn(async () => undefined),
      openJob: vi.fn(),
    },
  }),
}));

vi.mock("../runtime", () => ({
  startedRuntime: () => (harness.practice ? { mode: "practice" } : { mode: "connected", origin: "https://api.example" }),
  runtimeKind: (s: { mode: string }) => (s.mode === "connected" ? "http" : "mock"),
}));

vi.mock("../runtime/link", () => ({
  useSignIn: () => (harness.practice ? null : { kind: "signed_in" }),
  useShowingCache: () => harness.offline,
}));

vi.mock("../lib/artifactLinks", () => ({
  artifactSettings: () => ({ publish: harness.publish, skills: false, chats: false }),
  useArtifactSettings: () => ({ publish: harness.publish, skills: false, chats: false }),
}));

vi.mock("../lib/openExternal", () => ({
  openExternal: vi.fn(async () => undefined),
}));

import { ArtifactsPage } from "./ArtifactsPage";

const BASE_SEC = Math.floor(Date.UTC(2026, 11, 21, 7, 0) / 1000);
const ITEM: MadeItem = {
  id: "made-1",
  kind: "post",
  title: "Spring teaser",
  who: "pim",
  at: BASE_SEC + 600,
  status: "done",
  body: { format: "text", text: "Spring is coming." },
  chat: null,
};
const ITEM_TWO: MadeItem = {
  id: "made-2",
  kind: "page",
  title: "Price sheet",
  who: "pim",
  at: BASE_SEC,
  status: "done",
  body: { format: "markdown", text: "# Prices" },
  chat: null,
};
const LINK_A: ArtifactLink = {
  id: "art-a",
  title: "Spring teaser",
  kind: "markdown",
  bytes: 1280,
  createdAt: BASE_SEC + 60,
  url: "https://links.example/a/a.k",
  source: { made: "made-1", at: BASE_SEC + 60 }, // older than ITEM.at -> changed
};
const LINK_B: ArtifactLink = {
  id: "art-b",
  title: "Spring teaser",
  kind: "markdown",
  bytes: 1536,
  createdAt: BASE_SEC + 600,
  url: "https://links.example/a/b.k",
  source: { made: "made-1", at: BASE_SEC + 600 }, // equal to ITEM.at -> NOT changed
};
const OLD_LINK: ArtifactLink = {
  id: "art-old",
  title: "Legacy menu",
  kind: "html",
  bytes: 900,
  createdAt: BASE_SEC - 3600,
  url: "https://links.example/a/old.k",
};

const listOk = (links: ArtifactLink[], shop = "ws-a"): ListResult => ({
  shop,
  publishing: "on",
  skillPublishing: "feature_disabled",
  origin: "https://links.example",
  links,
});

const madeOk = (items: MadeItem[], shop = "ws-a"): MadeListResult => ({
  shop,
  items,
  next: null,
  missing: [],
  older: "none",
});

let host: HTMLDivElement;
let root: Root;

const render = () => act(async () => root.render(<ArtifactsPage />));
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const allById = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
  });
};

async function openFirstItem() {
  await click(byId("made-item"));
  expect(byId("made-canvas")).not.toBeNull();
}

beforeEach(() => {
  setLang("en");
  harness.shop = "ws-a";
  harness.offline = false;
  harness.practice = false;
  harness.publish = true;
  harness.madeList.mockReset();
  harness.madeRemoval.mockReset();
  harness.madeRemovalDecision.mockReset();
  harness.madeRemove.mockReset();
  harness.artifactsList.mockReset();
  harness.artifactsRemoval.mockReset();
  harness.artifactsRemovalDecision.mockReset();
  harness.artifactsRemove.mockReset();
  harness.openSettings.mockReset();
  harness.madeList.mockResolvedValue(madeOk([ITEM]));
  harness.madeRemoval.mockResolvedValue({ id: "made-appr-1", revision: 1 });
  harness.madeRemovalDecision.mockResolvedValue({});
  harness.madeRemove.mockResolvedValue({ id: "made-1" });
  harness.artifactsList.mockResolvedValue(listOk([LINK_A, LINK_B]));
  harness.artifactsRemoval.mockImplementation(async (plan) => ({ id: `appr-${plan.id}`, revision: 1 }));
  harness.artifactsRemovalDecision.mockResolvedValue({});
  harness.artifactsRemove.mockImplementation(async (ask) => ({ id: ask.replace("appr-", "") }));

  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("UX #1132b regression suite", () => {
  it("1. stopping link A on an item with A and B sends A's ask only, keeps B, and drops count from 2 to 1", async () => {
    let currentLinks = [LINK_A, LINK_B];
    harness.artifactsList.mockImplementation(async () => listOk(currentLinks));
    harness.artifactsRemove.mockImplementation(async (ask) => {
      currentLinks = currentLinks.filter((l) => l.id !== ask.replace("appr-", ""));
      return { id: ask.replace("appr-", "") };
    });

    await render();
    await flush();

    const row = byId("made-item")!;
    expect(row.textContent).toContain("Shared · Anyone with the link · 2 links");
    expect(byId("made-link-mark")?.getAttribute("data-count")).toBe("2");

    await openFirstItem();
    expect(allById("made-link-row")).toHaveLength(2);
    const facts = byId("made-shared-facts")!.textContent;
    expect(facts).toContain("Who can open it");
    expect(facts).toContain("Anyone with the link");
    expect(facts).toContain("When it stops");
    expect(facts).toContain("Until you stop it");

    const stopA = host.querySelector<HTMLButtonElement>('[data-link-id="art-a"] [data-testid="made-link-stop"]')!;
    expect(stopA.getAttribute("aria-label")).toContain("Spring teaser");
    await click(stopA);

    const ask = byId("made-link-ask")!;
    expect(ask.getAttribute("data-link-id")).toBe("art-a");
    expect(byId("made-link-ask-body")!.textContent).toContain("Your item in Manut AI is kept");

    await click(byId("made-link-stop-yes"));
    await flush();

    expect(harness.artifactsRemoval).toHaveBeenCalledTimes(1);
    expect(harness.artifactsRemoval).toHaveBeenCalledWith({
      shop: "ws-a",
      id: "art-a",
      title: LINK_A.title,
      url: LINK_A.url,
    });
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledWith({ id: "appr-art-a", revision: 1 }, true);
    expect(harness.artifactsRemove).toHaveBeenCalledTimes(1);
    expect(harness.artifactsRemove).toHaveBeenCalledWith("appr-art-a");
    // Re-read artifacts.list after the confirmed stop (initial load + post-stop reload = 2 calls).
    expect(harness.artifactsList).toHaveBeenCalledTimes(2);

    // Since link B still remains for this item, the notice names the specific stopped version (title + time).
    expect(byId("made-links-note")!.textContent).toContain("Stopped sharing “Spring teaser” from");
    expect(byId("made-live")!.textContent).toContain("Stopped sharing “Spring teaser” from");
    expect(host.querySelectorAll('[data-testid="made"] [role="status"]')).toHaveLength(1);
    expect(allById("made-link-row")).toHaveLength(1);
    expect(allById("made-link-row")[0].getAttribute("data-link-id")).toBe("art-b");
    expect(byId("made-link-mark")!.textContent).toBe("Shared · Anyone with the link");
    expect(byId("made-link-mark")!.getAttribute("data-count")).toBe("1");
    expect(allById("made-item")).toHaveLength(1);

    // Stopping the last remaining link B uses the whole-item "Stopped sharing {title}" message.
    await click(host.querySelector('[data-link-id="art-b"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();
    expect(harness.artifactsList).toHaveBeenCalledTimes(3);
    expect(byId("made-links-note")!.textContent).toBe("Stopped sharing Spring teaser");
    expect(byId("made-shared")).toBeNull();
  });

  it("2. shows no 'Stopped sharing' text while the remove is still pending, and shows it only after perform returns true", async () => {
    const pendingRemove = deferred<{ id: string }>();
    let currentLinks = [LINK_A, LINK_B];
    harness.artifactsList.mockImplementation(async () => listOk(currentLinks));
    harness.artifactsRemove.mockImplementation(() => pendingRemove.promise);

    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();

    expect(host.textContent).not.toContain("Stopped sharing");
    expect(byId("made-link-stop-yes")?.getAttribute("aria-busy")).toBe("true");

    currentLinks = [LINK_B];
    await act(async () => {
      pendingRemove.resolve({ id: "art-a" });
    });
    await flush();

    expect(byId("made-links-note")!.textContent).toContain("Stopped sharing “Spring teaser” from");
  });

  it("3a. refusal keeps the row, shows Try again, and moves focus cleanly to Try again", async () => {
    harness.artifactsRemove.mockRejectedValueOnce({ code: "refused", message: "Removal refused." });
    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();

    // Row A stays, error is shown, Try again is rendered and focused.
    expect(allById("made-link-row")).toHaveLength(2);
    expect(byId("made-link-stop-err")!.textContent).toBe("Removal refused.");
    const retry = byId("made-link-stop-retry")!;
    expect(retry).not.toBeNull();
    expect(retry.textContent).toBe("Try again");
    expect(document.activeElement).toBe(retry);
    expect(host.textContent).not.toContain("Stopped sharing");
  });

  it("3b. unknown outcome re-reads first (reloadThenReport), reuses the same intent without sending a second yes, and focuses Try again when still listed", async () => {
    const order: string[] = [];
    let listCalls = 0;
    harness.artifactsList.mockImplementation(async () => {
      listCalls += 1;
      if (listCalls > 1) order.push("reload");
      return listOk([LINK_A, LINK_B]);
    });
    harness.artifactsRemove
      .mockRejectedValueOnce({ code: "unavailable", message: "Connection dropped." })
      .mockResolvedValueOnce({ id: "art-a" });

    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();

    // Reload happened first (listCalls went from 1 -> 2), error shown, focus moved to Try again.
    expect(order).toEqual(["reload"]);
    expect(byId("made-link-stop-err")!.textContent).toContain("Couldn't confirm");
    const retry = byId("made-link-stop-retry")!;
    expect(document.activeElement).toBe(retry);
    // Decide(true) was called once.
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledTimes(1);

    // Pressing Try again reuses the SAME RemovalIntent and NEVER sends a second yes!
    await click(retry);
    await flush();
    expect(harness.artifactsRemoval).toHaveBeenCalledTimes(1);
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledTimes(1);
    expect(harness.artifactsRemove).toHaveBeenCalledTimes(2);
    expect(harness.artifactsRemove).toHaveBeenLastCalledWith("appr-art-a");
  });

  it("3c. not_found means the link was already stopped elsewhere: refreshes and says so honestly", async () => {
    let links = [LINK_A, LINK_B];
    harness.artifactsList.mockImplementation(async () => listOk(links));
    harness.artifactsRemove.mockImplementationOnce(async () => {
      links = [LINK_B];
      throw { code: "not_found", message: "That link is not there any more." };
    });

    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();

    expect(byId("made-link-ask")).toBeNull();
    expect(allById("made-link-row")).toHaveLength(1);
    expect(allById("made-link-row")[0].getAttribute("data-link-id")).toBe("art-b");
    expect(byId("made-links-note")!.textContent).toContain("already stopped elsewhere");
    expect(byId("made-links-note")!.textContent).not.toContain("Stopped sharing");
  });

  it("4. a helper's owner_only shows no mark, never 'Not shared', and keeps the artifact list intact", async () => {
    harness.artifactsList.mockRejectedValue({ code: "owner_only", message: "Only the workspace's owner shares or removes its links." });
    await render();
    await flush();

    expect(allById("made-item")).toHaveLength(1);
    expect(byId("made-link-mark")).toBeNull();
    expect(byId("made-links-failed")).toBeNull();
    expect(byId("made-unsourced")).toBeNull();
    expect(host.textContent).not.toContain("Not shared");
    expect(host.textContent).not.toContain("Couldn't check sharing");

    // Opening the item still works and shows no Shared section.
    await openFirstItem();
    expect(byId("made-shared")).toBeNull();
  });

  it("5. a failed links read is NOT drawn as 'no links' and shows 'Couldn't check sharing'", async () => {
    harness.artifactsList.mockRejectedValue({ code: "unavailable", message: "Your links could not be read just now." });
    await render();
    await flush();

    expect(byId("made-links-failed")).not.toBeNull();
    expect(byId("made-links-failed")!.textContent).toContain("Couldn't check sharing");
    expect(byId("made-live")!.textContent).toContain("Couldn't check sharing");
    expect(byId("artifacts-empty")).toBeNull();
    expect(host.textContent).not.toContain("No public links yet");
  });

  it("6. changed-since boundary: item.at > source.at shows 'changed after it was shared'; item.at === source.at does NOT", async () => {
    await render();
    await flush();
    await openFirstItem();

    const rowA = host.querySelector('[data-link-id="art-a"]')!;
    const rowB = host.querySelector('[data-link-id="art-b"]')!;
    // LINK_A has source.at < ITEM.at -> shows changed line.
    expect(rowA.querySelector('[data-testid="made-link-changed"]')?.textContent).toContain("changed after it was shared");
    // LINK_B has source.at === ITEM.at -> does NOT show changed line.
    expect(rowB.querySelector('[data-testid="made-link-changed"]')).toBeNull();
  });

  it("7. a link without source attaches to no artifact, and the Settings › Sharing note counts it and opens Sharing", async () => {
    harness.madeList.mockResolvedValue(madeOk([ITEM, ITEM_TWO]));
    harness.artifactsList.mockResolvedValue(listOk([OLD_LINK, { ...OLD_LINK, id: "art-old-2" }]));

    await render();
    await flush();

    // Neither item gets a shared mark.
    expect(byId("made-link-mark")).toBeNull();
    const note = byId("made-unsourced")!;
    expect(note).not.toBeNull();
    expect(note.textContent).toContain("2 shared links aren't tied to an item here.");
    const linkBtn = byId("made-unsourced-sharing")!;
    expect(linkBtn.textContent).toBe("Settings › Sharing");
    await click(linkBtn);
    expect(harness.openSettings).toHaveBeenCalledWith("sharing");
  });

  it("8. workspace switch during a links read drops the stale response and withdraws any open removal ask", async () => {
    const wsALinks = deferred<ListResult>();
    const wsBLinks = deferred<ListResult>();
    let listCall = 0;
    harness.artifactsList.mockImplementation(() => {
      listCall += 1;
      return listCall === 1 ? wsALinks.promise : wsBLinks.promise;
    });
    // Both workspaces have an item with id "made-1" so a leaked ws-a link would falsely mark ws-b's item.
    harness.madeList.mockImplementation(async () =>
      harness.shop === "ws-a" ? madeOk([ITEM], "ws-a") : madeOk([ITEM, ITEM_TWO], "ws-b"),
    );

    await render();
    await flush();

    // Switch to ws-b BEFORE ws-a's links read resolves.
    harness.shop = "ws-b";
    await render();

    // ws-b resolves empty, THEN ws-a's stale response resolves with LINK_A.
    await act(async () => {
      wsBLinks.resolve(listOk([], "ws-b"));
    });
    await act(async () => {
      wsALinks.resolve(listOk([LINK_A], "ws-a"));
    });
    await flush();

    // ws-b shows zero marks and zero public links; ws-a's late answer was dropped.
    expect(byId("made-link-mark")).toBeNull();
    expect(allById("art-link")).toHaveLength(0);

    // Open a removal ask in ws-b and switch back to ws-a -> ask is withdrawn (decided false).
    const wsBLink: ArtifactLink = { ...LINK_A, id: "art-wb", source: { made: "made-1", at: BASE_SEC } };
    harness.artifactsList.mockResolvedValueOnce(listOk([wsBLink], "ws-b")).mockResolvedValueOnce(listOk([], "ws-a"));
    await act(async () => root.unmount());
    root = createRoot(host);
    harness.shop = "ws-b";
    await render();
    await flush();

    await openFirstItem();
    await click(host.querySelector('[data-link-id="art-wb"] [data-testid="made-link-stop"]'));
    expect(byId("made-link-ask")).not.toBeNull();
    expect(harness.artifactsRemoval).toHaveBeenCalledWith({
      shop: "ws-b",
      id: "art-wb",
      title: wsBLink.title,
      url: wsBLink.url,
    });

    // Switch workspace to ws-a: open ask closes immediately and settles no (approve=false).
    harness.shop = "ws-a";
    await render();
    await flush();

    expect(byId("made-link-ask")).toBeNull();
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledWith({ id: "appr-art-wb", revision: 1 }, false);
  });

  it("9. keyboard: Esc on the removal ask returns focus to that row's Stop sharing button without closing the canvas", async () => {
    await render();
    await flush();
    await openFirstItem();

    const stopB = host.querySelector<HTMLButtonElement>('[data-link-id="art-b"] [data-testid="made-link-stop"]')!;
    await click(stopB);

    const ask = byId("made-link-ask")!;
    expect(ask.getAttribute("data-link-id")).toBe("art-b");
    const keepBtn = byId("made-link-stop-no")!;
    expect(document.activeElement).toBe(keepBtn);

    // Press Esc inside the removal ask.
    await act(async () => {
      keepBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await flush();

    // Ask closed, canvas stayed open, approval settled no, and focus returned to row B's Stop sharing button!
    expect(byId("made-link-ask")).toBeNull();
    expect(byId("made-canvas")).not.toBeNull();
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledWith({ id: "appr-art-b", revision: 1 }, false);
    const stopBAfter = host.querySelector<HTMLButtonElement>('[data-link-id="art-b"] [data-testid="made-link-stop"]')!;
    expect(document.activeElement).toBe(stopBAfter);
  });

  it("offline labels marks from the last read as last known and disables Stop sharing with 'Needs a connection'", async () => {
    await render();
    await flush();
    expect(byId("made-link-mark")!.textContent).toBe("Shared · Anyone with the link · 2 links");

    // Go offline: marks stay from last read, labelled Last known, Stop sharing says Needs a connection.
    harness.offline = true;
    await render();
    await flush();

    expect(byId("made-link-mark")!.textContent).toBe("Shared · Anyone with the link · 2 links · Last known");
    await openFirstItem();
    expect(byId("made-shared-last-known")!.textContent).toBe("Last known");
    const stopA = host.querySelector<HTMLButtonElement>('[data-link-id="art-a"] [data-testid="made-link-stop"]')!;
    expect(stopA.getAttribute("aria-disabled")).toBe("true");
    expect(stopA.getAttribute("title")).toBe("Needs a connection");
    // Pressing it while offline opens no removal ask.
    await click(stopA);
    expect(byId("made-link-ask")).toBeNull();
  });

  it("Practice mode has no artifact links and shows no marks", async () => {
    harness.practice = true;
    await render();
    await flush();

    expect(harness.artifactsList).not.toHaveBeenCalled();
    expect(byId("made-link-mark")).toBeNull();
    expect(byId("made-links-failed")).toBeNull();
    expect(byId("made-unsourced")).toBeNull();
    await openFirstItem();
    expect(byId("made-shared")).toBeNull();
  });

  it("prevents opening a second ask (item menu, Share a file, Share skills, Remove) while a link Stop sharing ask is open", async () => {
    harness.madeList.mockResolvedValue(madeOk([{ ...ITEM, changeable: true }]));
    await render();
    await flush();
    await openFirstItem();

    // Before opening a link ask, menu button, header Share buttons and bottom Remove buttons are enabled.
    expect((byId("made-menu-btn") as HTMLButtonElement).disabled).toBe(false);
    expect((byId("art-share") as HTMLButtonElement).disabled).toBe(false);
    expect((byId("art-share-skills") as HTMLButtonElement).disabled).toBe(false);
    expect((byId("art-remove") as HTMLButtonElement).disabled).toBe(false);

    // Open link Stop sharing ask -> every competing ask trigger disables.
    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    expect(byId("made-link-ask")).not.toBeNull();
    expect((byId("made-menu-btn") as HTMLButtonElement).disabled).toBe(true);
    expect((byId("art-share") as HTMLButtonElement).disabled).toBe(true);
    expect((byId("art-share-skills") as HTMLButtonElement).disabled).toBe(true);
    for (const btn of allById("art-remove")) expect((btn as HTMLButtonElement).disabled).toBe(true);

    // Close link ask -> controls re-enable; opening Delete… from the item menu disables Stop sharing on links.
    await click(byId("made-link-stop-no"));
    await flush();
    expect((byId("made-menu-btn") as HTMLButtonElement).disabled).toBe(false);
    await click(byId("made-menu-btn"));
    await click(byId("made-menu-delete"));
    expect(byId("made-ask")).not.toBeNull();
    expect((host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("repeated identical refusal clears live region during retry so the second refusal is announced again", async () => {
    const secondTry = deferred<{ id: string }>();
    harness.artifactsRemove
      .mockRejectedValueOnce({ code: "refused", message: "Removal refused." })
      .mockImplementationOnce(() => secondTry.promise);
    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();
    expect(byId("made-live")!.textContent).toBe("Removal refused.");
    expect(document.activeElement).toBe(byId("made-link-stop-retry"));

    // Press Try again: live region clears while pending, then announces the identical refusal again.
    await click(byId("made-link-stop-retry"));
    expect(byId("made-live")!.textContent).toBe("");
    await act(async () => {
      secondTry.reject({ code: "refused", message: "Removal refused." });
    });
    await flush();
    expect(byId("made-live")!.textContent).toBe("Removal refused.");
    expect(document.activeElement).toBe(byId("made-link-stop-retry"));
  });

  it("not_found when re-read fails (e.g. workspace lost) keeps the row and does not claim already stopped elsewhere", async () => {
    harness.artifactsList
      .mockResolvedValueOnce(listOk([LINK_A, LINK_B]))
      .mockRejectedValueOnce({ code: "no_shop", message: "Open a workspace first." });
    harness.artifactsRemove.mockRejectedValueOnce({ code: "not_found", message: "That link is not there any more." });

    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();

    // Row A stays in the list, no "already stopped elsewhere" claim, and Try again is focused.
    expect(allById("made-link-row")).toHaveLength(2);
    expect(host.textContent).not.toContain("already stopped elsewhere");
    expect(byId("made-link-stop-err")!.textContent).toBe("That link is not there any more.");
    expect(document.activeElement).toBe(byId("made-link-stop-retry"));
  });

  it("keeps last-known links on online failed refresh without 'Needs a connection', and Retry keeps Last known until load succeeds", async () => {
    const retryDeferred = deferred<ListResult>();
    harness.artifactsList
      .mockResolvedValueOnce(listOk([LINK_A, LINK_B]))
      .mockRejectedValueOnce({ code: "unavailable", message: "Temporary outage." })
      .mockImplementationOnce(() => retryDeferred.promise);

    await render();
    await flush();
    await openFirstItem();

    // Trigger an online refresh that fails by bouncing offline -> online.
    harness.offline = true;
    await render();
    harness.offline = false;
    await render();
    await flush();

    // Links are kept from last read with Last known and Couldn't check sharing, but NOT "Needs a connection" and Stop sharing works.
    expect(allById("made-link-row")).toHaveLength(2);
    expect(byId("made-shared-last-known")).not.toBeNull();
    expect(byId("made-links-failed")!.textContent).toContain("Couldn't check sharing");
    expect(byId("made-shared-offline")).toBeNull();
    expect(host.textContent).not.toContain("Needs a connection");
    const stopA = host.querySelector<HTMLButtonElement>('[data-link-id="art-a"] [data-testid="made-link-stop"]')!;
    expect(stopA.getAttribute("aria-disabled")).toBeNull();

    // Click Retry: Last known stays visible while retry is pending, and clears only after load succeeds.
    await click(byId("made-links-retry"));
    expect(byId("made-shared-last-known")).not.toBeNull();
    await act(async () => {
      retryDeferred.resolve(listOk([LINK_A, LINK_B]));
    });
    await flush();
    expect(byId("made-shared-last-known")).toBeNull();
    expect(byId("made-links-failed")).toBeNull();
  });

  it("starts a fresh approval on Try again after an approval_expired error", async () => {
    let apprCount = 0;
    harness.artifactsRemoval.mockImplementation(async (plan) => ({ id: `appr-${plan.id}-${++apprCount}`, revision: 1 }));
    harness.artifactsRemove
      .mockRejectedValueOnce({ code: "approval_expired", message: "That approval expired." })
      .mockResolvedValueOnce({ id: "art-a" });

    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();
    expect(harness.artifactsRemoval).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(byId("made-link-stop-retry"));

    // Retry opens a brand new approval (appr-art-a-2) and consumes it.
    await click(byId("made-link-stop-retry"));
    await flush();
    expect(harness.artifactsRemoval).toHaveBeenCalledTimes(2);
    expect(harness.artifactsRemove).toHaveBeenLastCalledWith("appr-art-a-2");
  });

  it("reports 'That link is no longer active.' when unknown-outcome re-read confirms the link is gone", async () => {
    harness.artifactsList
      .mockResolvedValueOnce(listOk([LINK_A, LINK_B]))
      .mockResolvedValueOnce(listOk([LINK_B]));
    harness.artifactsRemove.mockRejectedValueOnce({ code: "unavailable", message: "Reply lost." });

    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    await click(byId("made-link-stop-yes"));
    await flush();

    expect(byId("made-link-ask")).toBeNull();
    expect(allById("made-link-row")).toHaveLength(1);
    expect(byId("made-links-note")!.textContent).toBe("That link is no longer active.");
    expect(harness.artifactsRemove).toHaveBeenCalledTimes(1);
  });

  it("unmounting the page answers an open link removal ask with no", async () => {
    await render();
    await flush();
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    expect(byId("made-link-ask")).not.toBeNull();

    await act(async () => root.unmount());
    await flush();
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledWith({ id: "appr-art-a", revision: 1 }, false);
    // Re-create root so afterEach unmount stays clean.
    root = createRoot(host);
  });

  it("withdraws an open ask whose link disappeared on reconnect refresh, and re-reads when connection returns", async () => {
    harness.artifactsList
      .mockResolvedValueOnce(listOk([LINK_A, LINK_B]))
      .mockResolvedValueOnce(listOk([LINK_B]));

    await render();
    await flush();
    expect(harness.artifactsList).toHaveBeenCalledTimes(1);
    await openFirstItem();

    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    expect(byId("made-link-ask")).not.toBeNull();

    // Go offline (no extra read), then come back online -> triggers re-read without art-a -> ask is withdrawn.
    harness.offline = true;
    await render();
    expect(harness.artifactsList).toHaveBeenCalledTimes(1);
    harness.offline = false;
    await render();
    await flush();

    expect(harness.artifactsList).toHaveBeenCalledTimes(2);
    expect(byId("made-link-ask")).toBeNull();
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledWith({ id: "appr-art-a", revision: 1 }, false);
  });

  it("opening another made item cancels an open non-busy link removal ask", async () => {
    harness.madeList.mockResolvedValue(madeOk([ITEM, ITEM_TWO]));
    await render();
    await flush();

    // Open ITEM and start stopping art-a.
    await click(allById("made-item")[0]);
    await click(host.querySelector('[data-link-id="art-a"] [data-testid="made-link-stop"]'));
    expect(byId("made-link-ask")).not.toBeNull();

    // Open ITEM_TWO -> cancels art-a's removal ask with approve=false.
    await click(allById("made-item")[1]);
    await flush();
    expect(byId("made-link-ask")).toBeNull();
    expect(harness.artifactsRemovalDecision).toHaveBeenCalledWith({ id: "appr-art-a", revision: 1 }, false);
  });
});
