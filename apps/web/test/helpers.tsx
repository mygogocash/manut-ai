import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { onTestFinished, vi } from "vitest";
import { ApiProvider, type ApiMode, type ApprovalView, type DeletionView, type PilotApi } from "../src/api";

/// A PilotApi whose every method fails loudly unless the test gives it one, so a test can never pass by
/// reaching a route it did not mean to.
export function stubApi(overrides: Partial<PilotApi>): PilotApi {
  const missing = (name: string) => () => Promise.reject(new Error(`unexpected call: ${name}`));
  return {
    deliverLineWebhook: missing("deliverLineWebhook"),
    getApproval: missing("getApproval"),
    giveConsent: missing("giveConsent"),
    decide: missing("decide"),
    createShop: missing("createShop"),
    listShops: missing("listShops"),
    listTemplates: missing("listTemplates"),
    getQuestions: missing("getQuestions"),
    answerQuestion: missing("answerQuestion"),
    createLineConnection: missing("createLineConnection"),
    getFlags: missing("getFlags"),
    setFlag: missing("setFlag"),
    listMessages: missing("listMessages"),
    proposeReply: missing("proposeReply"),
    listActions: missing("listActions"),
    recordPayment: missing("recordPayment"),
    listPayments: missing("listPayments"),
    exportShop: missing("exportShop"),
    deleteShop: missing("deleteShop"),
    getDeletion: missing("getDeletion"),
    getSharedChat: missing("getSharedChat"),
    decideDeletion: missing("decideDeletion"),
    recordSubscriptionPayment: missing("recordSubscriptionPayment"),
    listSubscriptionPayments: missing("listSubscriptionPayments"),
    createSubscriptionCheckout: missing("createSubscriptionCheckout"),
    getGate: missing("getGate"),
    setGateCohort: missing("setGateCohort"),
    listAudit: missing("listAudit"),
    listReports: missing("listReports"),
    getMemory: missing("getMemory"),
    rememberFact: missing("rememberFact"),
    confirmFact: missing("confirmFact"),
    correctFact: missing("correctFact"),
    forgetFact: missing("forgetFact"),
    getPeople: missing("getPeople"),
    createInvite: missing("createInvite"),
    revokeInvite: missing("revokeInvite"),
    removeHelper: missing("removeHelper"),
    setAway: missing("setAway"),
    clearAway: missing("clearAway"),
    linkOwner: missing("linkOwner"),
    unlinkOwner: missing("unlinkOwner"),
    getModelUsage: missing("getModelUsage"),
    setModelCap: missing("setModelCap"),
    getModelAlerts: missing("getModelAlerts"),
    listSignIns: missing("listSignIns"),
    setSignInMembers: missing("setSignInMembers"),
    removeSignIn: missing("removeSignIn"),
    listOutposts: missing("listOutposts"),
    removeOutpost: missing("removeOutpost"),
    replaceOutpostCredential: missing("replaceOutpostCredential"),
    getRoutines: missing("getRoutines"),
    createRoutine: missing("createRoutine"),
    pauseRoutine: missing("pauseRoutine"),
    resumeRoutine: missing("resumeRoutine"),
    removeRoutine: missing("removeRoutine"),
    pauseTeam: missing("pauseTeam"),
    resumeTeam: missing("resumeTeam"),
    listWorkerJobs: missing("listWorkerJobs"),
    requestEmailCode: missing("requestEmailCode"),
    exchangeEmailCode: missing("exchangeEmailCode"),
    acceptInvite: missing("acceptInvite"),
    endShopSession: missing("endShopSession"),
    signOut: missing("signOut"),
    webSignIn: missing("webSignIn"),
    webShops: missing("webShops"),
    webApprovals: missing("webApprovals"),
    webDecide: missing("webDecide"),
    webPassOn: missing("webPassOn"),
    webCompanion: missing("webCompanion"),
    webChatThread: missing("webChatThread"),
    webChatPin: missing("webChatPin"),
    webCompanionSend: missing("webCompanionSend"),
    webFeed: missing("webFeed"),
    webSearch: missing("webSearch"),
    webSignOut: missing("webSignOut"),
    webChatByLink: missing("webChatByLink"),
    webReceipt: missing("webReceipt"),
    webNotify: missing("webNotify"),
    webNotifyPrefs: missing("webNotifyPrefs"),
    webNotifyDevice: missing("webNotifyDevice"),
    webShop: missing("webShop"),
    webAccountDeletion: missing("webAccountDeletion"),
    getOwnerLine: missing("getOwnerLine"),
    setOwnerLineAccount: missing("setOwnerLineAccount"),
    createOwnerLinkCode: missing("createOwnerLinkCode"),
    unlinkOwnerLine: missing("unlinkOwnerLine"),
    retryOwnerCard: missing("retryOwnerCard"),
    deliverOwnerLineWebhook: missing("deliverOwnerLineWebhook"),
    ...overrides,
  };
}

export function sampleDeletionView(overrides: Partial<DeletionView> = {}): DeletionView {
  return {
    shopName: "Northlight Studio",
    goes: { messages: 7, replies: 6, payments: 2, lineConnected: true },
    state: "awaiting_owner",
    expiresAt: new Date(Date.now() + 55 * 60 * 1000).toISOString(),
    requestedBy: "owner",
    lifetimeHours: 1,
    ...overrides,
  };
}

export function sampleView(overrides: Partial<ApprovalView> = {}): ApprovalView {
  return {
    shopName: "Northlight Studio",
    memberName: "Nam",
    memberRole: "customer messages",
    kind: "line.reply",
    customerName: "Ploy",
    customerMessage: "สวัสดีค่ะ จ่ายมัดจำไปตั้งแต่วันพุธ ยังไม่ได้รับไฟล์งานเลยค่ะ",
    replyText: "ขออภัยที่ส่งงานล่าช้านะคะ ตอนนี้ไฟล์พร้อมแล้ว คาดว่าจะส่งให้ภายในวันอังคารค่ะ",
    state: "proposed",
    expiresAt: new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString(),
    needsConsent: false,
    ...overrides,
  };
}

export function renderWithApi(ui: ReactElement, api: PilotApi, mode: ApiMode = "live") {
  return render(<ApiProvider value={{ api, mode }}>{ui}</ApiProvider>);
}

type CapturedDownload = { name: string; href: string; attached: boolean };

/// Records every file the page hands to the browser. jsdom has no object URLs and does not follow links, so
/// this stands in for both: each Blob is kept, and a click on a link records its file name instead of
/// navigating. Everything is put back when the test ends.
export function captureDownloads() {
  const blobs: Blob[] = [];
  const revoked: string[] = [];
  const downloads: CapturedDownload[] = [];
  const saved = {
    create: Object.getOwnPropertyDescriptor(URL, "createObjectURL"),
    revoke: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL"),
  };
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: (blob: Blob) => {
      blobs.push(blob);
      return `blob:https://web.test/download-${blobs.length}`;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: (url: string) => {
      revoked.push(url);
    },
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.href, attached: this.isConnected });
  });
  onTestFinished(() => {
    for (const [key, descriptor] of [
      ["createObjectURL", saved.create],
      ["revokeObjectURL", saved.revoke],
    ] as const) {
      if (descriptor) Object.defineProperty(URL, key, descriptor);
      else delete (URL as unknown as Record<string, unknown>)[key];
    }
  });
  return { blobs, revoked, downloads };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
