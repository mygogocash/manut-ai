/// What test/remote-mac.test.ts and test/remote-phone.test.ts use of `cloudflare:test`, for tsconfig.remote-mac.json,
/// which checks them with the browser's library instead of the Workers types: the Worker's own fetch, whose upgrade
/// answers carry a socket to accept; and, for the iPhone app's push (item 241), the two Durable Object namespaces the
/// phone test reaches and a way into one object, typed only as far as that test goes, so the Worker's own source and
/// its types stay out of this check.
declare module "cloudflare:test" {
  export const SELF: {
    fetch(input: string, init?: RequestInit): Promise<Response & { webSocket: (WebSocket & { accept(): void }) | null }>;
  };
  type ObjectId = { readonly __objectId: unique symbol };
  type ObjectStub = { readonly __objectStub: unique symbol };
  type Namespace = { idFromName(name: string): ObjectId; get(id: ObjectId): ObjectStub };
  export const env: { readonly RELAY: Namespace; readonly APNS_TOKEN: Namespace };
  export function runInDurableObject<T>(
    stub: ObjectStub,
    callback: (instance: unknown, state: { storage: { get<V>(key: string): Promise<V | undefined> } }) => T | Promise<T>,
  ): Promise<T>;
}
