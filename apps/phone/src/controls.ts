// The iPhone app's live More and Settings cloud controls host (item 344d): builds the `CloudControlsFactory` over the
// shared `@manut/mobile-ui` controls layer so the signed-in phone gets the workspace switcher, Budget (whole satang),
// Scheduled, Customize, Sites (Cloud Browser Control Vault and Google Sheets) and Data controls through its `manut-api`
// transport, with the exact same owner vs helper scoping and approval-core rules as `/app/` (items 344a and 344b).
//
// Practice mode and unpaired/signed-out Mac-only sessions never receive this factory (host.tsx passes `null`). Mac-local
// vault keys stay strictly on the Mac (`STAYS_ON_MACHINE`) and are never reachable here.
import { createCloudControlsFactory, EXPORT_NEEDS_TAP, type CloudControlsFactory, type CloudControlsFactoryOptions } from "@manut/mobile-ui";

export type PhoneControlsOptions = CloudControlsFactoryOptions;

/** Delivers an exported workspace JSON file on iOS through the system Web Share sheet so the person can save it to Files
 *  or AirDrop it out of the app sandbox. Rejects (surfacing `save_failed`) when file sharing is unavailable or cancelled
 *  instead of clicking a sandboxed Blob link that reports success without a user-accessible file. */
export async function saveExportOnPhone(name: string, body: string): Promise<void> {
  if (typeof File !== "function" || typeof navigator === "undefined" || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") {
    throw new Error("share_unavailable");
  }
  const file = new File([body], name, { type: "application/json" });
  if (!navigator.canShare({ files: [file] })) {
    throw new Error("share_unavailable");
  }
  // A slow export outlives the tap's transient activation (WebKit allows about five seconds), after which share() rejects
  // with NotAllowedError. When the page says it has no activation, ask for a second tap instead of failing the file.
  if (navigator.userActivation && !navigator.userActivation.isActive) throw new Error(EXPORT_NEEDS_TAP);
  try {
    await navigator.share({ files: [file], title: name });
  } catch (error) {
    if (typeof error === "object" && error !== null && "name" in error && error.name === "NotAllowedError") throw new Error(EXPORT_NEEDS_TAP, { cause: error });
    throw error;
  }
}

/** Creates the phone's cloud controls factory. Defaults to `saveExportOnPhone` for production file delivery while still
 *  accepting optional `save`, `isOnline` and `openExternal` seams for tests, keeping all `/v1/web/*` traffic strictly on
 *  the signed-in `CloudClient` (`manut-api`). */
export function phoneControls(options: PhoneControlsOptions = {}): CloudControlsFactory {
  return createCloudControlsFactory({ save: saveExportOnPhone, ...options });
}
