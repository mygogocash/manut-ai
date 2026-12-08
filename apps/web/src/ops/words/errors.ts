import { ApiError } from "../../api";
import { isAuthError } from "./helpers";
import { switchesWords } from "./switches";

export function errorText(error: unknown): string {
  if (isAuthError(error)) {
    return "The API refused the operator key. Check the key, and that this browser is signed in to Cloudflare Access.";
  }
  if (error instanceof ApiError) {
    if (error.status === 0) return "Could not reach the API. Check the connection and try again.";
    if (error.code === "feature_disabled") {
      const row = switchesWords.rows.find((one) => one.flag === error.feature);
      return `${row ? row.name : "That"} is switched off on this API, so nothing was done. The Switches page turns it on, ` +
        "once the owner has said so.";
    }
    if (error.status === 404) return `Not found (${error.code}). It may have been removed.`;
    if (error.status === 400) return `The API did not accept this (${error.code}).`;
    return `The API answered with an error (${error.code}).`;
  }
  return "Something unexpected went wrong. Try again.";
}

/// Why the switches could not be read, or one could not be turned. A change that failed may have landed or not, so it says
/// that, and says nothing of where the switch stands: the rows show that only from a read that worked.
export function switchesErrorText(error: unknown, action: "read" | "write"): string {
  if (action === "write" && !isAuthError(error)) return `${errorText(error)} The switch may or may not have changed.`;
  return errorText(error);
}
