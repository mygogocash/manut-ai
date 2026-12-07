import { maskSecrets } from "./secrets";

// The words for a thrown value that may be an Error, a host refusal (`{ message }`) or a bare string. Showing the
// message when there is one, and the value itself otherwise, keeps a failed call from ever printing `[object Object]`,
// and masking secrets stops raw tokens or API keys inside thrown errors from reaching UI banners or persisted state.
export const errText = (e: unknown): string =>
  maskSecrets(typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));
