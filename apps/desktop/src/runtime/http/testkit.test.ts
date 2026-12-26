// The API's stand-in (testkit.ts): a request whose answer is lost and one whose answer is held back are told apart by when they came, so a test
// about both says which of two requests heard nothing.
import { describe, expect, it } from "vitest";
import { LinkDown } from "./shell";
import { fakeApi } from "./testkit";

const PATH = "/v1/things";
const ask = (api: ReturnType<typeof fakeApi>) => api.fetch(`https://api.test${PATH}`, { method: "POST", headers: {} }).then((r) => r.status, (e: unknown) => e);

describe("the API's stand-in", () => {
  it("loses the answers of the next requests and of none after them, each handled on arrival", async () => {
    let handled = 0;
    const api = fakeApi().on("POST", PATH, () => ({ status: 200 + handled++ }));
    api.lose("POST", PATH, 2);
    expect(await ask(api)).toEqual(new LinkDown("offline"));
    expect(await ask(api)).toEqual(new LinkDown("offline"));
    expect(await ask(api)).toBe(202);
    expect(api.to("POST", PATH)).toHaveLength(3);
  });

  it("loses the answer of the request that came first, also when that answer is held back and another request comes meanwhile", async () => {
    const api = fakeApi().on("POST", PATH, { status: 200 });
    const late = api.hold("POST", PATH);
    api.lose("POST", PATH);
    const first = ask(api);
    expect(await ask(api)).toBe(200);
    late.release();
    expect(await first).toEqual(new LinkDown("offline"));
  });
});
