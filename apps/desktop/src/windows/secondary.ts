import { assignment, shellBridge, type Registration, type WindowBridge } from "./bridge";
import { createViewClient } from "./viewClient";

/** A secondary window's whole start-up: a cache of what main published for the one target the shell gave this window, which 163f will
 *  mount a view on. Its imports are the view client, the shell commands and the protocol and nothing else, so it cannot build a store,
 *  a host, a runtime or a service; `secondary.test.ts` reads the import graph to keep it so. */
export async function startSecondary(role: Registration, bridge: WindowBridge = shellBridge) {
  if (role.role !== "secondary") throw new Error("secondary_required");
  const client = createViewClient(assignment(role), bridge);
  await client.connect();
  return client;
}
