import { assignment, shellBridge, type Registration, type WindowBridge } from "./bridge";
import { createViewClient } from "./viewClient";

/** 163f will mount the view on this cache. This entry cannot construct application owners. */
export async function startSecondary(role: Registration, bridge: WindowBridge = shellBridge) {
  if (role.role !== "secondary") throw new Error("secondary_required");
  const client = createViewClient(assignment(role), bridge);
  await client.connect();
  return client;
}
