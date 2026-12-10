// Puts the worker's mock bridge back to how it starts (its `mock.reset`). A worker's bridge outlives every page and, in CI,
// every spec file the worker runs, so a spec that sets the bridge up (shops, a role, a held turn) and does not undo it hands
// that to whichever file runs next on the worker. A file that depends on the bridge's start calls this in `beforeEach`, and a
// file that changes it calls this in `afterEach`, so the order the shards give the files never decides a result.
import { MOCK_PORT } from "./mockPort";

export async function resetMock(): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  try {
    await new Promise<void>((res, rej) => {
      ws.onopen = () => res();
      ws.onerror = () => rej(new Error("mock websocket error"));
    });
    const reply = await new Promise<{ ok?: boolean; error?: string }>((res) => {
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as { id?: string; ok?: boolean; error?: string };
        if (msg.id === "reset") res(msg);
      };
      ws.send(JSON.stringify({ id: "reset", op: "mock.reset" }));
    });
    if (!reply.ok) throw new Error(`mock.reset failed: ${reply.error ?? "no reason given"}`);
  } finally {
    ws.close();
  }
}
