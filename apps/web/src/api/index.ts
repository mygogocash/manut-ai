import { createContext, useContext } from "react";
import { readOperatorKey } from "../ops/operatorKey";
import { createHttpApi } from "./client";
import type { PilotApi } from "./types";

export * from "./types";

/// `fake` is practice mode: sample data, nothing leaves the browser.
export type ApiMode = "fake" | "live";

/// `origin` is the live API's origin, for the owner's app's cloud transport (src/app/main.tsx); practice has none.
export type ApiSetup = { api: PilotApi; mode: ApiMode; reset?: () => void; origin?: string };

/// Picks the backend from `VITE_API_ORIGIN`: absent or empty means the in-memory fake. `same-origin` means
/// the API that served this page: the Worker build serves the pages and the API from one origin, so the
/// console needs no CORS and one Cloudflare Access application covers both (`apps/api/wrangler.jsonc`).
/// Anything else is the API's origin.
///
/// The live client is made at once. The fake is a 62 KiB module that only practice mode uses, so it is its own chunk,
/// fetched by `createPracticeApi` when practice starts, and `liveApiSetup` answers `undefined` when that is the case.
export function liveApiSetup(origin: string | undefined = import.meta.env.VITE_API_ORIGIN): ApiSetup | undefined {
  const trimmed = origin?.trim();
  if (!trimmed) return undefined;
  const resolved = trimmed === "same-origin" ? window.location.origin : trimmed;
  return { api: createHttpApi({ origin: resolved, operatorKey: readOperatorKey }), mode: "live", origin: resolved };
}

/// Practice mode's API: loads the fake's chunk, then builds it. Rejects when the chunk cannot be fetched, so the caller can
/// say so and offer another try.
export async function createPracticeApi(): Promise<ApiSetup> {
  const { createFakeApi } = await import("./fake");
  const fake = createFakeApi({ operatorKey: readOperatorKey, latencyMs: 300, storage: browserStorage() });
  return { api: fake, mode: "fake", reset: () => fake.reset() };
}

/// The backend `VITE_API_ORIGIN` picks (see `liveApiSetup`), the fake's chunk awaited when practice is the pick.
export function createApi(origin?: string): ApiSetup | Promise<ApiSetup> {
  return liveApiSetup(origin) ?? createPracticeApi();
}

function browserStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

const ApiContext = createContext<ApiSetup | null>(null);

export const ApiProvider = ApiContext.Provider;

export function useApiSetup(): ApiSetup {
  const setup = useContext(ApiContext);
  if (!setup) throw new Error("useApiSetup needs an ApiProvider above it");
  return setup;
}

export function useApi(): PilotApi {
  return useApiSetup().api;
}
