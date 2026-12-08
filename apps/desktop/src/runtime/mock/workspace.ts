// Settings › General's workspace and Security's own devices in Practice (item 237u): a rename kept in memory, a sample export,
// and two pretend devices of the person's own workspace (this one and a phone) to sign out. Practice has no account and no
// email, so asking for the deletion link is refused with `practice` and the page says so: no link is ever pretended to be sent.
import type { OwnDevice, OwnDevices } from "../workspace";

/** The pretend devices of `shop`, this one first: a phone beside it for the person's own sample workspace, and only this one
 *  for a workspace made here. Times are seconds. */
function seedDevices(own: boolean, nowS: number): OwnDevice[] {
  const here: OwnDevice = { id: "practice-own-this", kind: "app", signedInAt: nowS - 9 * 86_400, lastSeenAt: nowS, current: true };
  if (!own) return [here];
  return [here, { id: "practice-own-phone", kind: "iphone", signedInAt: nowS - 3 * 86_400, lastSeenAt: nowS - 2 * 3600, current: false }];
}

export class MockWorkspace {
  private readonly names = new Map<string, string>();
  private readonly devices = new Map<string, OwnDevice[]>();

  constructor(private readonly ownShop: string) {}

  /** The name `shop` was renamed to here, or undefined while it keeps its sample name. */
  nameOf(shop: string): string | undefined {
    return this.names.get(shop);
  }

  rename(shop: string, name: string): void {
    this.names.set(shop, name);
  }

  /** A small export in the API's shape, so the save can be tried: Practice keeps nothing on a server. */
  exportOf(shop: string, name: string, nowS: number): string {
    return JSON.stringify({ tenant: shop, exportedAt: new Date(nowS * 1000).toISOString(), practice: true, name, tasks: [], connections: [] }, null, 2);
  }

  list(shop: string, nowS: number): OwnDevices {
    if (!this.devices.has(shop)) this.devices.set(shop, seedDevices(shop === this.ownShop, nowS));
    return { shop, devices: this.devices.get(shop)!.map((d) => ({ ...d })) };
  }

  /** Signs one other device out, as the API does: this one is `this_device`, and one that is not there is `unknown_device`. */
  signOut(shop: string, device: string, nowS: number): "ok" | "this_device" | "unknown_device" {
    const now = this.list(shop, nowS).devices;
    const found = now.find((d) => d.id === device);
    if (!found) return "unknown_device";
    if (found.current) return "this_device";
    this.devices.set(shop, now.filter((d) => d.id !== device));
    return "ok";
  }

  signOutOthers(shop: string, nowS: number): number {
    const now = this.list(shop, nowS).devices;
    const kept = now.filter((d) => d.current);
    this.devices.set(shop, kept);
    return now.length - kept.length;
  }
}
