import { env, runInDurableObject } from "cloudflare:test";
import type { Env } from "../src/index";

// Swapping one Durable Object's own bindings in a test. An object calls another through its own `env`, never through
// the Worker's, so a test that needs one object's call to another to fail, or to wait, replaces that binding on the
// object's instance (`withObjectBinding`) with a namespace that hands every call to the real one except those it takes
// over (`namespaceWith`). Shared by the approval lookup's tests and the removed member's asks' tests.

const bindings = env as unknown as Env;

/// Runs `body` with one object's own binding swapped, as when that object's call to another fails, and puts the
/// original back.
export async function withObjectBinding<T>(stub: DurableObjectStub, binding: "TASK" | "TENANT", replacement: unknown,
  body: () => Promise<T>): Promise<T> {
  let original: unknown;
  await runInDurableObject(stub, (instance) => {
    const object = instance as unknown as { env: Record<string, unknown> };
    original = object.env;
    object.env = { ...object.env, [binding]: replacement };
  });
  try {
    return await body();
  } finally {
    await runInDurableObject(stub, (instance) => {
      (instance as unknown as { env: unknown }).env = original;
    });
  }
}

/// A namespace that hands every call to the real one, except those `answer` takes over. `real` sends the call on to the
/// real object, so an answer can wait before it does, or look at what it answered.
export function namespaceWith(binding: "TASK" | "TENANT",
  answer: (request: Request, id: DurableObjectId, real: () => Promise<Response>) => Promise<Response> | null) {
  const namespace = bindings[binding];
  return {
    idFromName: (name: string) => namespace.idFromName(name),
    get: (id: DurableObjectId) => {
      const stub = namespace.get(id);
      return { fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        return answer(request, id, () => stub.fetch(request)) ?? stub.fetch(request);
      } };
    },
  };
}
