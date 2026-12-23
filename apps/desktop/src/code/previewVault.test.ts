import { afterEach, describe, expect, it, vi } from "vitest";
import { MockPreviewVault, TauriPreviewVault } from "./previewVault";
import { splitKept } from "./PreviewSample";

// Item 293: a preview's real secret lives in this Mac's keychain, through the shell, never in a file or in the page.
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

afterEach(() => invoke.mockReset());

describe("the keychain, through the shell", () => {
  it("hands a value to the shell once, and asks back only which names are kept", async () => {
    const v = new TauriPreviewVault();
    invoke.mockResolvedValueOnce(undefined);
    await v.save("/Users/fon/northlight", "PROMPTPAY_SHOP_ID", "made-up-1234");
    expect(invoke).toHaveBeenLastCalledWith("preview_secret_save", { root: "/Users/fon/northlight", name: "PROMPTPAY_SHOP_ID", value: "made-up-1234" });
    // the shell answers names; a name the page did not ask about, or anything else, is dropped
    invoke.mockResolvedValueOnce(["PROMPTPAY_SHOP_ID", "OTHER", 3]);
    expect(await v.kept("/Users/fon/northlight", ["PROMPTPAY_SHOP_ID", "STRIPE_KEY"])).toEqual(["PROMPTPAY_SHOP_ID"]);
    expect(invoke).toHaveBeenLastCalledWith("preview_secrets_kept", { root: "/Users/fon/northlight", names: ["PROMPTPAY_SHOP_ID", "STRIPE_KEY"] });
    // no command reads a value back
    expect(invoke.mock.calls.map(([cmd]) => cmd)).not.toContain("preview_secret_read");
    invoke.mockResolvedValueOnce(undefined);
    await v.remove("/Users/fon/northlight", "PROMPTPAY_SHOP_ID");
    expect(invoke).toHaveBeenLastCalledWith("preview_secret_remove", { root: "/Users/fon/northlight", name: "PROMPTPAY_SHOP_ID" });
    // no names, no call
    invoke.mockClear();
    expect(await v.kept("/Users/fon/northlight", [])).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says the shell's word when a save is refused", async () => {
    invoke.mockRejectedValueOnce("keychain");
    await expect(new TauriPreviewVault().save("/p", "A", "x")).rejects.toThrow("keychain");
  });
});

describe("the stand-in without a keychain", () => {
  it("keeps names only, never a value, per folder", async () => {
    const v = new MockPreviewVault();
    await v.save("/p", "A", "made-up");
    expect(await v.kept("/p", ["A", "B"])).toEqual(["A"]);
    expect(await v.kept("/q", ["A"])).toEqual([]);
    expect(JSON.stringify([...(v as unknown as { names: Map<string, Set<string>> }).names.values()].map((s) => [...s]))).not.toContain("made-up");
    await expect(v.save("/p", "B", "  ")).rejects.toThrow("bad_value");
    await v.remove("/p", "A");
    expect(await v.kept("/p", ["A"])).toEqual([]);
  });
});

describe("which rows are samples", () => {
  it("splits the secrets by whether the project keeps one", () => {
    const shop = { name: "PROMPTPAY_SHOP_ID", kind: "shop_id" as const };
    const key = { name: "STRIPE_KEY", kind: "key" as const };
    expect(splitKept([shop, key], ["STRIPE_KEY"])).toEqual({ sample: [shop], kept: [key] });
  });
});
