import {
  openCompanion as openShared,
  readCanSend as canSendShared,
  readOlder as readShared,
  sendToCompanion as sendShared,
  COMPANION_PAGE,
  type CompanionApi,
  type Pager,
  type Read,
} from "@manut/mobile-ui";
import type { PilotApi } from "../api";

/// The shop's lifelong conversation with Manut on `/app/` (item 342, Gate G4). Its rules moved to the shared package
/// (packages/mobile-ui/src/cloud/companion.ts, item 341e) so the phone reads the conversation by the same ones; `/app/`
/// hands them its `PilotApi`'s web routes, and keeps calling them by the names it always has (test/appCompanion.test.ts).
export {
  COMPANION_PAGE,
  finalCompanionRefusal,
  refusalOf,
  type CompanionMessage,
  type CompanionRefusal,
  type Pager,
  type Read,
  type Segment,
} from "@manut/mobile-ui";

/// The four calls the shared rules make, on `/app/`'s own client. A rejection is no answer, as the shared rules read it.
function routes(api: PilotApi): CompanionApi {
  return {
    companion: (shop) => api.webCompanion(shop),
    thread: (shop, id, page) => api.webChatThread(shop, id, page),
    send: (input) => api.webCompanionSend(input),
    reopen: () => api.webShops(),
  };
}

export const readCanSend = (api: PilotApi, shop: string): Promise<boolean | null> => canSendShared(routes(api), shop);
export const readOlder =(api: PilotApi, shop: string, pager: Pager, want = COMPANION_PAGE): Promise<Read<Pager>> => readShared(routes(api), shop, pager, want);
export const openCompanion = (api: PilotApi, shop: string, want = COMPANION_PAGE): Promise<Read<Pager>> => openShared(routes(api), shop, want);
export const sendToCompanion = (api: PilotApi, shop: string, text: string, pager: Pager, file?: { name: string; text: string }): ReturnType<typeof sendShared> => sendShared(routes(api), shop, text, pager, file);
