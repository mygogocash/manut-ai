// The chosen workspace is kept across a reload of `/app/` (item 344c, #519): the store's own rules, then the shell on the practice
// world's two workspaces (Fon owns Northlight Studio, Noi helps at Noi Photography).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeApi, PRACTICE_SIGN_IN_CODE } from "../src/api/fake";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { ACTIVE_WORKSPACE_STORAGE_KEY, createActiveWorkspaceStore, type ActiveWorkspaceStorage } from "../src/app/activeWorkspace";
import { practiceBackend } from "../src/app/mac/practice";
import { createMemoryPrefsStore } from "../src/app/prefs";
import { OwnerShell } from "../src/app/OwnerShell";
import { en as s } from "../src/app/strings";

function mapStorage(initial: Record<string, string> = {}): ActiveWorkspaceStorage & { map: Map<string, string>; writes: number } {
  const map = new Map(Object.entries(initial));
  const box = {
    map,
    writes: 0,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      box.writes += 1;
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
  return box;
}

describe("the active workspace store", () => {
  it("reads without writing, and writes only when a workspace is chosen", () => {
    const storage = mapStorage({ [ACTIVE_WORKSPACE_STORAGE_KEY]: "shop_noi" });
    const store = createActiveWorkspaceStore({ mode: "live", storage });
    expect(store.get()).toBe("shop_noi");
    expect(storage.writes).toBe(0);
    store.set("shop_fon");
    expect(storage.map.get(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe("shop_fon");
    expect(createActiveWorkspaceStore({ mode: "live", storage }).get()).toBe("shop_fon");
  });

  it("ignores a stored value that is not an opaque id, and refuses to store one", () => {
    for (const bad of ["", "has space", "x".repeat(81), "<script>", "a/b"]) {
      expect(createActiveWorkspaceStore({ mode: "live", storage: mapStorage({ [ACTIVE_WORKSPACE_STORAGE_KEY]: bad }) }).get()).toBeNull();
    }
    const storage = mapStorage();
    const store = createActiveWorkspaceStore({ mode: "live", storage });
    store.set("x".repeat(80));
    store.set("x".repeat(81));
    expect(storage.map.get(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe("x".repeat(80));
    expect(store.get()).toBe("x".repeat(80));
  });

  it("forgets with null", () => {
    const storage = mapStorage({ [ACTIVE_WORKSPACE_STORAGE_KEY]: "shop_noi" });
    const store = createActiveWorkspaceStore({ mode: "live", storage });
    store.set(null);
    expect(storage.map.size).toBe(0);
    expect(store.get()).toBeNull();
  });

  it("keeps Practice in memory and touches no storage at all", () => {
    for (const mode of ["fake", "practice"] as const) {
      const storage = mapStorage({ [ACTIVE_WORKSPACE_STORAGE_KEY]: "shop_noi" });
      const store = createActiveWorkspaceStore({ mode, storage });
      expect(store.get()).toBeNull();
      store.set("shop_fon");
      expect(store.get()).toBe("shop_fon");
      expect(storage.writes).toBe(0);
      expect(storage.map.get(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe("shop_noi");
    }
  });

  it("survives storage that throws, keeping the choice for this visit", () => {
    const refusing: ActiveWorkspaceStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const store = createActiveWorkspaceStore({ mode: "live", storage: refusing });
    expect(store.get()).toBeNull();
    store.set("shop_fon");
    expect(store.get()).toBe("shop_fon");
    store.set(null);
    expect(store.get()).toBeNull();
  });

  it("works with no storage at all", () => {
    const store = createActiveWorkspaceStore({ mode: "live", storage: null });
    store.set("shop_fon");
    expect(store.get()).toBe("shop_fon");
  });
});

describe("the shell keeps the chosen workspace across a reload", () => {
  afterEach(cleanup);
  const owner = PRACTICE_SHOPS[0]!;
  const helper = PRACTICE_SHOPS[1]!;

  async function draw(storage: ActiveWorkspaceStorage, signedIn = true, shops = [...PRACTICE_SHOPS]) {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    await api.requestEmailCode("fon@baanmali.example");
    await api.webSignIn({ email: "fon@baanmali.example", code: PRACTICE_SIGN_IN_CODE });
    const pretend = practiceBackend();
    const element = (signed: boolean) => (
      <OwnerShell s={s} view="more" signedIn={signed} waiting={0} practice={null} mode="live" prefs={createMemoryPrefsStore()}
        workspaceStore={createActiveWorkspaceStore({ mode: "live", storage })}
        body={<p>the view</p>} mac={{ backend: pretend, practice: pretend }} account={{ name: "Fon", workspace: shops[0]!.name }} workspaces={{ shops, api }} />
    );
    const drawn = render(element(signedIn));
    return { ...drawn, element };
  }
  const titles = () => [...screen.getByTestId("more-grid").querySelectorAll(".mh-tile .mh-title")].map((t) => t.textContent);

  it("a choice made in Settings is the workspace after a reload", async () => {
    const storage = mapStorage();
    const first = await draw(storage);
    expect(titles()).toContain(s.controls.scheduled);
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(within(await screen.findByTestId("settings-workspaces")).getByText(helper.name));
    await waitFor(() => expect(storage.map.get(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe(helper.id));
    first.unmount();
    // The reload: a fresh page over the same storage opens in the helper's workspace, with none of the owner's tiles.
    await draw(storage);
    expect(titles()).not.toContain(s.controls.scheduled);
    fireEvent.click(screen.getByTestId("more-settings"));
    expect(within(await screen.findByTestId("settings-workspace")).getByText(helper.name)).toBeTruthy();
  });

  it("opening the page writes nothing, and a kept id the person is not in falls back to the default without being erased", async () => {
    const storage = mapStorage({ [ACTIVE_WORKSPACE_STORAGE_KEY]: "shop_gone" });
    await draw(storage);
    expect(titles()).toContain(s.controls.scheduled);
    expect(storage.writes).toBe(0);
    expect(storage.map.get(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe("shop_gone");
    expect(owner.role).toBe("owner");
  });

  it("signing out forgets it, and a page that opens signed out leaves a kept choice alone", async () => {
    const storage = mapStorage({ [ACTIVE_WORKSPACE_STORAGE_KEY]: helper.id });
    const signedOut = await draw(storage, false);
    expect(storage.map.get(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe(helper.id);
    signedOut.rerender(signedOut.element(true));
    expect(storage.map.get(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe(helper.id);
    signedOut.rerender(signedOut.element(false));
    await waitFor(() => expect(storage.map.has(ACTIVE_WORKSPACE_STORAGE_KEY)).toBe(false));
  });
});
