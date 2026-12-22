// Needs you across the person's workspaces on `/app/`. The reading and deciding rules live in the shared package
// (packages/mobile-ui/src/cloud/needs.ts, item 342c) so `/app/` and the iPhone app share one road through approval-core;
// this file adapts `/app/`'s `PilotApi` and keeps every export name its callers and tests expect.
import type { OptionEffect } from "@manut/approval-core";
import {
  CloudOfflineError,
  decideAsk as decideShared,
  decideAskWithRecheck as decideRecheckShared,
  isOver,
  mayAnswer,
  readInFull,
  readNeeds as readShared,
  recheckAskBeforeAnswer as recheckShared,
  scopedAskKey,
  searchableAsks,
  verifyAskFreshness,
  whoDecided,
  type Ask,
  type AskFreshness,
  type NeedsApi,
  type NeedsRead,
  type Outcome,
  type RecheckOptions,
  type RecheckResult,
} from "@manut/mobile-ui";
import { ApiError, type PilotApi, type WebShop } from "../api";

export {
  isOver,
  mayAnswer,
  readInFull,
  scopedAskKey,
  searchableAsks,
  verifyAskFreshness,
  whoDecided,
  type Ask,
  type AskFreshness,
  type NeedsRead,
  type RecheckOptions,
  type RecheckResult,
};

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

/** Re-checks active revision, workspace scope, role permission, and online state before web approval dispatch (#1127). */
export const recheckAskBeforeAnswer = (
  api: PilotApi,
  ask: Ask,
  options?: RecheckOptions,
): Promise<RecheckResult> => recheckShared(routes(api), ask, options);

/** Re-checks freshness and permission before calling `decideAsk` so stale or revoked requests never dispatch (#1127). */
export const decideAskWithRecheck = (
  api: PilotApi,
  ask: Ask,
  effect: OptionEffect,
  options?: RecheckOptions,
): Promise<Outcome> => decideRecheckShared(routes(api), ask, effect, options);
