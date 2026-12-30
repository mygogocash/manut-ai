import { afterEach, describe, expect, it, vi } from "vitest";
import * as tauriLib from "../lib/tauri";
import {
  getSellerFilesHost,
  MockSellerFilesHost,
  setSellerFilesHostForTests,
  type SellerReadFileRequest,
} from "./host";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

describe("sellerFiles host bridge", () => {
  afterEach(() => {
    setSellerFilesHostForTests(null);
    invokeMock.mockReset();
    vi.restoreAllMocks();
  });

  it("refuses helper sessions, invalid workspaces, and any forged path property fail-closed", async () => {
    const mock = new MockSellerFilesHost();
    setSellerFilesHostForTests(mock);

    await expect(
      getSellerFilesHost().readFile({
        workspace: "ws-1",
        role: "helper",
        expectedKind: "income",
      }),
    ).rejects.toThrow("owner_only");

    await expect(
      getSellerFilesHost().readFile({
        workspace: "../escape",
        role: "owner",
        expectedKind: "income",
      }),
    ).rejects.toThrow("bad_workspace");

    await expect(
      getSellerFilesHost().readFile({
        workspace: "ws-1",
        role: "owner",
        expectedKind: "income",
        path: "/etc/passwd",
      } as unknown as SellerReadFileRequest),
    ).rejects.toThrow("path_not_allowed");

    expect(mock.calls).toEqual([]);
  });

  it("returns cancelled when no file is picked and replays queued typed outcomes", async () => {
    const mock = new MockSellerFilesHost();
    setSellerFilesHostForTests(mock);

    const cancelled = await getSellerFilesHost().readFile({
      workspace: "ws-1",
      role: "owner",
      expectedKind: "income",
    });
    expect(cancelled).toEqual({ status: "cancelled" });

    mock.enqueue({
      status: "refused",
      reason: {
        code: "wrong_file_kind",
        fileName: "shopee-orders.csv",
        expectedKind: "income",
        detectedKind: "orders",
        detectedMarketplace: "shopee",
      },
    });
    const refused = await getSellerFilesHost().readFile({
      workspace: "ws-1",
      role: "owner",
      expectedKind: "income",
    });
    expect(refused).toEqual({
      status: "refused",
      reason: {
        code: "wrong_file_kind",
        fileName: "shopee-orders.csv",
        expectedKind: "income",
        detectedKind: "orders",
        detectedMarketplace: "shopee",
      },
    });
    expect(mock.calls).toHaveLength(2);
  });

  it("wires createTauriSellerFilesHost to seller_read_file with an allowlisted payload and rejects helper/path before IPC", async () => {
    vi.spyOn(tauriLib, "inTauri").mockReturnValue(true);
    invokeMock.mockResolvedValueOnce({ status: "cancelled" });

    const host = getSellerFilesHost();
    expect(host.kind).toBe("tauri");

    await expect(
      host.readFile({
        workspace: "ws-1",
        role: "helper",
        expectedKind: "income",
      }),
    ).rejects.toThrow("owner_only");

    await expect(
      host.readFile({
        workspace: "ws-1",
        role: "owner",
        expectedKind: "income",
        path: "/etc/passwd",
      } as unknown as SellerReadFileRequest),
    ).rejects.toThrow("path_not_allowed");
    expect(invokeMock).not.toHaveBeenCalled();

    const res = await host.readFile({
      workspace: "ws-1",
      role: "owner",
      expectedKind: "orders",
      expectedMarketplace: "shopee",
      extraUnexpected: "must-not-cross-ipc",
    } as unknown as SellerReadFileRequest);

    expect(res).toEqual({ status: "cancelled" });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("seller_read_file", {
      req: {
        workspace: "ws-1",
        role: "owner",
        expectedKind: "orders",
        expectedMarketplace: "shopee",
      },
    });
  });
});
