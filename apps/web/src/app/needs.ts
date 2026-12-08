// Needs you across the person's workspaces on `/app/`. The reading and deciding rules live in the shared package
// (packages/mobile-ui/src/cloud/needs.ts, item 342c) so `/app/` and the iPhone app share one road through approval-core;
// this file adapts `/app/`'s `PilotApi` and keeps every export name its callers and tests expect.
import type { OptionEffect } from "@manut/approval-core";
import {
  CloudOfflineError,
  decideAsk as decideShared,
  isOver,
  mayAnswer,
  readInFull,
  readNeeds as readShared,
  searchableAsks,
  whoDecided,
  type Ask,
  type NeedsApi,
  type NeedsRead,
  type Outcome,
} from "@manut/mobile-ui";
import { ApiError, type PilotApi, type WebShop } from "../api";

export { isOver, mayAnswer, readInFull, searchableAsks, whoDecided, type Ask, type NeedsRead };

function routes(api: PilotApi): NeedsApi {
  return {
    approvals: async (shop, state) => {
      try {
        return await api.webApprovals(shop, state);
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) throw new CloudOfflineError();
        throw err;
      }
    },
    decide: (input) => api.webDecide(input),
    reopen: async () => {
      try {
        const session = await api.webShops();
        return session.signedIn ? { signedIn: true, shops: session.shops } : { signedIn: false };
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) throw new CloudOfflineError();
        throw err;
      }
    },
  };
}

export const readNeeds = (api: PilotApi, shops: readonly WebShop[]): Promise<NeedsRead> => readShared(routes(api), shops);

export const decideAsk = (
  api: PilotApi,
  ask: Ask,
  effect: OptionEffect,
  stillCurrent?: () => boolean,
): Promise<Outcome> => decideShared(routes(api), ask, effect, stillCurrent);
