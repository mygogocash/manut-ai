// Host bridge for the local seller spreadsheet reader (`apps/desktop/src-tauri/src/seller_files.rs`, item 404).
//
// The page NEVER names or receives a filesystem path: `readFile` sends only workspace, role, expectedKind,
// and optional expectedMarketplace to the shell's single `seller_read_file` command, which opens the OS file
// dialog itself, enforces all archive/XML/size/row/column caps, strips unmapped columns (including buyer
// details), and returns typed rows.

import { inTauri } from "../lib/tauri";
import type {
  Marketplace,
  OrderLine,
  PaidOrder,
  SellerFileKind,
} from "../../../../packages/seller-payout/src/index";

export type SellerCallerRole = "owner" | "helper";

export interface SellerReadFileRequest {
  readonly workspace: string;
  readonly role: SellerCallerRole;
  readonly expectedKind: SellerFileKind;
  readonly expectedMarketplace?: Marketplace;
}

export interface ParsedPaidOrder extends PaidOrder {
  readonly hasExplicitPayoutTotal?: boolean;
}

export interface ParsedOrderLine extends OrderLine {
  readonly platformDiscountSatang?: number;
  readonly buyerShippingSatang?: number;
  readonly orderStatus?: string;
  readonly shipByAt?: number;
  readonly shippedAt?: number;
  readonly deliveredAt?: number;
  readonly carrier?: string;
  readonly trackingNumber?: string;
  readonly returnStatus?: string;
}

export interface RefusalDetail {
  readonly code: string;
  readonly fileName?: string;
  readonly expectedKind?: SellerFileKind;
  readonly detectedKind?: SellerFileKind;
  readonly expectedMarketplace?: Marketplace;
  readonly detectedMarketplace?: Marketplace;
  readonly detectedMapId?: string;
  readonly missingHeaders?: readonly string[];
  readonly unmappedHeaders?: readonly string[];
  readonly cap?: number;
  readonly observed?: number;
}

export interface SellerReadOk {
  readonly status: "ok";
  readonly fileName: string;
  readonly fileModifiedAtMs: number | null;
  readonly mapId: string;
  readonly mapVersion: number;
  readonly marketplace: Marketplace;
  readonly fileKind: SellerFileKind;
  readonly checked: boolean;
  readonly source: string;
  readonly sheetName: string | null;
  readonly otherSheets: readonly string[];
  readonly rowCount: number;
  readonly presentColumns?: readonly string[];
  readonly unmappedHeaders: readonly string[];
  readonly hasExplicitPayoutTotal: boolean;
  readonly paidOrders: readonly ParsedPaidOrder[];
  readonly orderLines: readonly ParsedOrderLine[];
}

export type SellerReadOutcome =
  | { readonly status: "cancelled" }
  | SellerReadOk
  | { readonly status: "refused"; readonly reason: RefusalDetail };

export interface SellerFilesHost {
  readonly kind: "tauri" | "mock";
  readFile(req: SellerReadFileRequest): Promise<SellerReadOutcome>;
}

const SAFE_WORKSPACE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function assertValidRequest(req: SellerReadFileRequest): void {
  if ("path" in (req as unknown as Record<string, unknown>)) {
    throw new Error("path_not_allowed");
  }
  if (req.role !== "owner") {
    throw new Error("owner_only");
  }
  if (!SAFE_WORKSPACE.test(req.workspace) || req.workspace.includes("..")) {
    throw new Error("bad_workspace");
  }
  if (req.expectedKind !== "income" && req.expectedKind !== "orders") {
    throw new Error("bad_kind");
  }
}

function createTauriSellerFilesHost(): SellerFilesHost {
  return {
    kind: "tauri",
    async readFile(req: SellerReadFileRequest): Promise<SellerReadOutcome> {
      assertValidRequest(req);
      const { invoke } = await import("@tauri-apps/api/core");
      // Build an explicit allowlisted payload so no unexpected field (like a path) can cross IPC.
      const payload: {
        workspace: string;
        role: SellerCallerRole;
        expectedKind: SellerFileKind;
        expectedMarketplace?: Marketplace;
      } = {
        workspace: req.workspace,
        role: req.role,
        expectedKind: req.expectedKind,
        ...(req.expectedMarketplace !== undefined ? { expectedMarketplace: req.expectedMarketplace } : {}),
      };
      return invoke<SellerReadOutcome>("seller_read_file", { req: payload });
    },
  };
}

export type MockReadResponder = (req: SellerReadFileRequest) => SellerReadOutcome | Promise<SellerReadOutcome>;

/** Browser-only Playwright/dev stand-in hook (never consulted inside Tauri). */
export interface BrowserMockSellerFiles {
  queue?: SellerReadOutcome[];
  delayMs?: number;
  calls?: SellerReadFileRequest[];
  responder?: MockReadResponder;
}

function browserMockSellerFiles(): BrowserMockSellerFiles | null {
  if (inTauri()) return null;
  const w = globalThis as unknown as { __manutMockSellerFiles?: BrowserMockSellerFiles };
  return w.__manutMockSellerFiles ?? null;
}

/** In-memory browser/test stand-in enforcing the exact same owner-only and no-path rules. */
export class MockSellerFilesHost implements SellerFilesHost {
  readonly kind = "mock" as const;
  private queue: SellerReadOutcome[] = [];
  private responder: MockReadResponder | null = null;
  readonly calls: SellerReadFileRequest[] = [];

  enqueue(outcome: SellerReadOutcome): void {
    this.queue.push(outcome);
  }

  setResponder(fn: MockReadResponder | null): void {
    this.responder = fn;
  }

  reset(): void {
    this.queue = [];
    this.responder = null;
    this.calls.length = 0;
  }

  async readFile(req: SellerReadFileRequest): Promise<SellerReadOutcome> {
    assertValidRequest(req);
    const cleanReq: SellerReadFileRequest = {
      workspace: req.workspace,
      role: req.role,
      expectedKind: req.expectedKind,
      ...(req.expectedMarketplace !== undefined ? { expectedMarketplace: req.expectedMarketplace } : {}),
    };
    this.calls.push(cleanReq);
    const hook = browserMockSellerFiles();
    if (hook) {
      hook.calls?.push(cleanReq);
      if (typeof hook.delayMs === "number" && hook.delayMs > 0) {
        await new Promise((r) => setTimeout(r, hook.delayMs));
      }
      if (hook.queue && hook.queue.length > 0) {
        return hook.queue.shift()!;
      }
      if (hook.responder) {
        return hook.responder(cleanReq);
      }
    }
    if (this.queue.length > 0) {
      return this.queue.shift()!;
    }
    if (this.responder) {
      return this.responder(cleanReq);
    }
    return { status: "cancelled" };
  }
}

let activeHost: SellerFilesHost | null = null;
let defaultMockHost: MockSellerFilesHost | null = null;

export function getSellerFilesHost(): SellerFilesHost {
  if (activeHost) return activeHost;
  if (inTauri()) {
    activeHost = createTauriSellerFilesHost();
    return activeHost;
  }
  if (!defaultMockHost) {
    defaultMockHost = new MockSellerFilesHost();
  }
  return defaultMockHost;
}

export function getMockSellerFilesHost(): MockSellerFilesHost {
  if (!defaultMockHost) {
    defaultMockHost = new MockSellerFilesHost();
  }
  return defaultMockHost;
}

export function setSellerFilesHostForTests(host: SellerFilesHost | null): void {
  activeHost = host;
}
