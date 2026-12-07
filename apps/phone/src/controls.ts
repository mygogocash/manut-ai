// The iPhone app's live More and Settings cloud controls host (item 344d): builds the `CloudControlsFactory` over the
// shared `@manut/mobile-ui` controls layer so the signed-in phone gets the workspace switcher, Budget (whole satang),
// Scheduled, Customize, Sites (Cloud Browser Control Vault and Google Sheets) and Data controls through its `manut-api`
// transport, with the exact same owner vs helper scoping and approval-core rules as `/app/` (items 344a and 344b).
//
// Practice mode and unpaired/signed-out Mac-only sessions never receive this factory (host.tsx passes `null`). Mac-local
// vault keys stay strictly on the Mac (`STAYS_ON_MACHINE`) and are never reachable here.
import { createCloudControlsFactory, type CloudControlsFactory, type CloudControlsFactoryOptions } from "@manut/mobile-ui";

export type PhoneControlsOptions = CloudControlsFactoryOptions;

/** Creates the phone's cloud controls factory. Accepts optional `save`, `isOnline` and `openExternal` seams for native
 *  integrations and tests while keeping all `/v1/web/*` traffic strictly on the signed-in `CloudClient` (`manut-api`). */
export function phoneControls(options: PhoneControlsOptions = {}): CloudControlsFactory {
  return createCloudControlsFactory(options);
}
