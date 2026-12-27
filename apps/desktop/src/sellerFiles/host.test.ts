import { afterEach, describe, expect, it } from "vitest";
import {
  getSellerFilesHost,
  MockSellerFilesHost,
  setSellerFilesHostForTests,
  type SellerReadFileRequest,
} from "./host";

describe("sellerFiles host bridge", () => {
  afterEach(() => {
    setSellerFilesHostForTests(null);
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
});
