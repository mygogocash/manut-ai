// The Manut tab on `/app/` (item 342b): thin adapter over the shared `ManutThread` in `@manut/mobile-ui` (item 342c) so
// `/app/` and the iPhone app run the exact same lifelong thread, inline approvals, text attachments, Seen receipts and helper
// pass-on UI.
import {
  COMPANION_MESSAGE_MAX,
  companionShopOf,
  ManutThread as SharedManutThread,
  passable,
  timelineOf,
  type ManutThreadApi,
  type ManutThreadProps as SharedProps,
} from "@manut/mobile-ui/shell";
import { useMemo } from "react";
import type { PilotApi, WebShop } from "../api";

export { COMPANION_MESSAGE_MAX, companionShopOf, passable, timelineOf };

export type ManutThreadProps = Omit<SharedProps, "api" | "shops"> & {
  api: PilotApi;
  shops: readonly WebShop[];
};

function pilotThreadApi(api: PilotApi): ManutThreadApi {
  return {
    companion: (shop) => api.webCompanion(shop),
    thread: (shop, id, page) => api.webChatThread(shop, id, page),
    send: (input) => api.webCompanionSend(input),
    ...(api.webChatSendStream
      ? {
          sendStream: (input, callbacks) =>
            api.webChatSendStream!(
              {
                shop: input.shop,
                text: input.text,
                thread: "companion",
                ...(input.file ? { file: input.file } : {}),
                ...(input.characterId ? { characterId: input.characterId } : {}),
              },
              callbacks,
            ),
        }
      : {}),
    ...(api.webChatStop
      ? {
          stopChatTurn: async (shop, requestId) => {
            try {
              const res = await api.webChatStop!({ shop, requestId });
              if (res.status === 200 && res.body && typeof res.body === "object" && !Array.isArray(res.body)) {
                return { ok: true, delivered: (res.body as { delivered?: unknown }).delivered === true };
              }
              return { ok: false, status: res.status };
            } catch {
              return { ok: false };
            }
          },
        }
      : {}),
    passOn: (input) => api.webPassOn(input),
    reopen: () => api.webShops(),
  };
}

export function ManutThread({ api, ...rest }: ManutThreadProps) {
  // Memoize the adapter per `PilotApi` instance so `ManutThread`'s opening effect does not re-read on unrelated renders.
  const adapted = useMemo(() => pilotThreadApi(api), [api]);
  return <SharedManutThread api={adapted} {...rest} />;
}
