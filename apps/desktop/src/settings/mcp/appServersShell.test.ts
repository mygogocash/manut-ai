// The page's side of Manut AI's own MCP servers: what is read from the shell's answers (names and whether a value is kept, never a value),
// how a refusal is read (a field and a code, never words the person typed), the four commands the desktop shell is called with, and the
// browser stand-in the specs drive.
import { describe, expect, it, vi } from "vitest";
import { getAppServersShell, mockAppServersShell, readList, readRefusal, tauriAppServersShell, type AppDraft, type MockGlobals } from "./appServersShell";

// A made-up value in every place a real one could come from, so a leak says where it was.
const SECRET = "sk-SECRET-never-on-the-page";
/** What the shell says a server is now: 64 hex digits, as `mcp_servers::recipient` writes one. */
const DIGEST = "ab".repeat(32);

const SERVER = {
  name: "shop-db",
  kind: "program",
  program: "npx",
  args: ["-y", "shop-mcp"],
  address: "",
  bearer: false,
  secrets: [{ name: "SHOP_KEY", kept: true }],
  on: true,
  added: 1000,
  changed: 1001,
  digest: DIGEST,
};

function draft(over: Partial<AppDraft> = {}): AppDraft {
  return { adding: true, digest: "", name: "shop-db", kind: "program", program: "npx", args: ["-y"], address: "", bearer: false, secrets: [], ...over };
}

/** A change of a server the stand-in lists, sent as the page's form sends one: with the digest the list gave the server. */
function edit(g: MockGlobals, over: Partial<AppDraft> = {}): AppDraft {
  const name = over.name ?? "shop-db";
  const listed = g.__manutAppServers?.list.servers.find((s) => s.name === name);
  return draft({ adding: false, digest: listed?.digest ?? "", ...over });
}

describe("reading the shell's list", () => {
  it("keeps each server's words, its secrets' names and whether each is kept, and nothing else", () => {
    const list = readList({
      available: true,
      readable: true,
      keychain: true,
      servers: [{ ...SERVER, secrets: [{ name: "SHOP_KEY", kept: true, value: SECRET }], env: { SHOP_KEY: SECRET }, token: SECRET }],
      extra: SECRET,
    });
    expect(list).toEqual({ available: true, readable: true, keychain: true, servers: [SERVER] });
    expect(JSON.stringify(list)).not.toContain(SECRET);
  });

  it("leaves out a server with no name or no kind, a secret with no name, and an argument that is not a string", () => {
    const list = readList({
      available: true,
      readable: true,
      keychain: true,
      servers: [{ ...SERVER, name: "" }, { ...SERVER, kind: "other" }, null, 7, { ...SERVER, args: ["ok", 5, null], secrets: [{ kept: true }, { name: "A", kept: "yes" }, null] }],
    });
    expect(list.servers).toHaveLength(1);
    expect(list.servers[0]!.args).toEqual(["ok"]);
    expect(list.servers[0]!.secrets).toEqual([{ name: "A", kept: false }]);
  });

  it("reads a malformed answer as a build that keeps no list, and an unreadable file or a keychain that did not answer as it says", () => {
    for (const raw of [null, undefined, "x", 5, []]) expect(readList(raw)).toEqual({ available: false, readable: true, keychain: true, servers: [] });
    expect(readList({ available: true, readable: false, keychain: true, servers: [] })).toMatchObject({ readable: false });
    expect(readList({ available: true, servers: [] })).toMatchObject({ readable: false });
    expect(readList({ available: true, readable: true, keychain: false, servers: [] })).toMatchObject({ keychain: false });
  });

  it("keeps why a server is held back only when it is one of the reasons the page has words for", () => {
    const servers = ["reference", "changed", "earlier", "agent_folder", "unmarked", "other", 5, null].map((withheld, i) => ({ ...SERVER, name: `s${i}`, withheld }));
    const list = readList({ available: true, readable: true, keychain: true, servers });
    expect(list.servers.map((s) => s.withheld)).toEqual(["reference", "changed", "earlier", "agent_folder", "unmarked", undefined, undefined, undefined]);
    expect(list.servers[5]).not.toHaveProperty("withheld");
  });

  it("keeps a server's digest only when it is 64 lower-case hex digits, as the shell writes one, and an empty one otherwise", () => {
    const servers = [DIGEST, DIGEST.toUpperCase(), "ab12", `${DIGEST}0`, 5, null, undefined].map((digest, i) => ({ ...SERVER, name: `s${i}`, digest }));
    const list = readList({ available: true, readable: true, keychain: true, servers });
    expect(list.servers.map((s) => s.digest)).toEqual([DIGEST, "", "", "", "", "", ""]);
  });

  it("keeps at most fifty servers, whatever came", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ ...SERVER, name: `s${i}` }));
    expect(readList({ available: true, readable: true, keychain: true, servers: many }).servers).toHaveLength(50);
  });
});

describe("reading a refusal", () => {
  it("keeps the field, the code and what the code names", () => {
    expect(readRefusal({ field: "name", why: "agent", with: "claude" })).toEqual({ field: "name", why: "agent", with: "claude" });
    expect(readRefusal({ field: "secrets", why: "env_name", with: "2" })).toEqual({ field: "secrets", why: "env_name", with: "2" });
    expect(readRefusal({ field: "form", why: "file" })).toEqual({ field: "form", why: "file" });
  });

  it("reads anything else as the plain did-not-work, and never repeats a word of it", () => {
    for (const raw of [`invalid args \`name\` for command: ${SECRET}`, { field: "other", why: "x" }, { field: "name", why: `bad ${SECRET}` }, null, 5]) {
      expect(readRefusal(raw)).toEqual({ field: "form", why: "failed" });
    }
    // a name for the code that is not a short plain word is dropped, the rest stands
    expect(readRefusal({ field: "name", why: "agent", with: `x ${SECRET}` })).toEqual({ field: "name", why: "agent" });
  });
});

describe("the desktop shell's four commands", () => {
  const seen = () => {
    const invoke = vi.fn(async (cmd: string) => (cmd === "mcp_servers_remove" ? Promise.reject({ field: "form", why: "keychain" }) : { available: true, readable: true, keychain: true, servers: [{ ...SERVER, value: SECRET }] }));
    return { invoke, shell: tauriAppServersShell(async () => ({ invoke: invoke as never })) };
  };

  it("asks for the list, saves a draft, checks a draft, switches and removes by name, and reads each answer", async () => {
    const { invoke, shell } = seen();
    const listed = await shell.list();
    expect(listed.ok && listed.list.servers.map((s) => s.name)).toEqual(["shop-db"]);
    const sent = draft({ secrets: [{ name: "SHOP_KEY", value: SECRET }] });
    await shell.save(sent);
    await shell.save(sent, "/Users/fon/shop-site");
    expect(await shell.check(sent)).toEqual({ ok: true });
    expect(await shell.check(sent, "/Users/fon/shop-site")).toEqual({ ok: true });
    await shell.switch("shop-db", false);
    // the chosen project goes with a save and a check, so the shell's name check reads that project's own servers too; with none it sends null
    expect(invoke.mock.calls).toEqual([
      ["mcp_servers_list", undefined],
      ["mcp_servers_save", { draft: sent, cwd: null }],
      ["mcp_servers_save", { draft: sent, cwd: "/Users/fon/shop-site" }],
      ["mcp_servers_check", { draft: sent, cwd: null }],
      ["mcp_servers_check", { draft: sent, cwd: "/Users/fon/shop-site" }],
      ["mcp_servers_switch", { name: "shop-db", on: false }],
    ]);
    expect(JSON.stringify(listed)).not.toContain(SECRET);
  });

  it("answers a check refusal as one, and never repeats bridge error text", async () => {
    const refused = tauriAppServersShell(async () => ({ invoke: (async () => Promise.reject({ field: "address", why: "plain_http" })) as never }));
    expect(await refused.check(draft())).toEqual({ ok: false, refusal: { field: "address", why: "plain_http" } });
    const broken = tauriAppServersShell(async () => ({ invoke: (async () => Promise.reject(new Error(`bad args: ${SECRET}`))) as never }));
    const out = await broken.check(draft());
    expect(out).toEqual({ ok: false, refusal: { field: "form", why: "failed" } });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it("answers a refusal as one, and anything else the bridge says as the plain did-not-work", async () => {
    const { shell } = seen();
    expect(await shell.remove("shop-db")).toEqual({ ok: false, refusal: { field: "form", why: "keychain" } });
    const broken = tauriAppServersShell(async () => ({ invoke: (async () => Promise.reject(new Error(`bad args: ${SECRET}`))) as never }));
    const out = await broken.save(draft());
    expect(out).toEqual({ ok: false, refusal: { field: "form", why: "failed" } });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    const gone = tauriAppServersShell(async () => Promise.reject(new Error("no bridge")));
    expect(await gone.list()).toEqual({ ok: false, refusal: { field: "form", why: "failed" } });
  });
});

describe("the browser stand-in", () => {
  const fresh = (): { g: MockGlobals; shell: ReturnType<typeof mockAppServersShell> } => {
    const g: MockGlobals = {};
    return { g, shell: mockAppServersShell(g) };
  };

  it("keeps a list: a server is added, changed, switched and removed, and every call is noted", async () => {
    const { g, shell } = fresh();
    const added = await shell.save(draft({ secrets: [{ name: "SHOP_KEY", value: SECRET }] }));
    expect(added.ok && added.list.servers.map((s) => [s.name, s.on, s.secrets])).toEqual([["shop-db", true, [{ name: "SHOP_KEY", kept: true }]]]);
    // an empty value keeps the one that is kept
    const kept = await shell.save(edit(g, { args: ["--other"], secrets: [{ name: "SHOP_KEY", value: "" }] }));
    expect(kept.ok && kept.list.servers[0]).toMatchObject({ args: ["--other"], secrets: [{ name: "SHOP_KEY", kept: true }] });
    await shell.switch("shop-db", false);
    const off = await shell.list();
    expect(off.ok && off.list.servers[0]!.on).toBe(false);
    // a change keeps the switch as it was
    const again = await shell.save(edit(g, { secrets: [{ name: "SHOP_KEY", value: "" }] }));
    expect(again.ok && again.list.servers[0]!.on).toBe(false);
    const removed = await shell.remove("shop-db");
    expect(removed.ok && removed.list.servers).toEqual([]);
    expect(g.__manutAppServers!.calls.map((c) => c.op)).toEqual(["save", "save", "switch", "list", "save", "remove"]);
  });

  // item 298c
  it("forgets a noted folder by the path the row named, and reads that path only with the folder reason", async () => {
    const invoke = vi.fn(async (cmd: string) =>
      cmd === "mcp_servers_forget_folder"
        ? { available: true, readable: true, keychain: true, servers: [{ ...SERVER, withheld: "agent_folder", heldIn: "/Users/fon" }, { ...SERVER, name: "other", withheld: "changed", heldIn: "/Users/fon" }, { ...SERVER, name: "far", heldIn: "/x".repeat(3000), withheld: "agent_folder" }] }
        : { available: true, readable: true, keychain: true, servers: [] },
    );
    const shell = tauriAppServersShell(async () => ({ invoke: invoke as never }));
    const out = await shell.forgetFolder("/Users/fon");
    expect(invoke.mock.calls).toEqual([["mcp_servers_forget_folder", { folder: "/Users/fon" }]]);
    expect(out.ok && out.list.servers.map((s) => [s.name, s.heldIn])).toEqual([["shop-db", "/Users/fon"], ["other", undefined], ["far", undefined]]);
  });

  // item 298d: a lane's folder is named with the folder reason only, and never beside a noted folder
  it("reads a lane folder only with the folder reason and no noted folder", async () => {
    const rows = [
      { ...SERVER, withheld: "agent_folder", heldBy: "/Users/fon/lanes/kit-a" },
      { ...SERVER, name: "noted", withheld: "agent_folder", heldIn: "/Users/fon", heldBy: "/Users/fon/lanes/kit-a" },
      { ...SERVER, name: "other", withheld: "changed", heldBy: "/Users/fon/lanes/kit-a" },
      { ...SERVER, name: "far", withheld: "agent_folder", heldBy: "/x".repeat(3000) },
    ];
    const invoke = vi.fn(async () => ({ available: true, readable: true, keychain: true, servers: rows }));
    const out = await tauriAppServersShell(async () => ({ invoke: invoke as never })).list();
    expect(out.ok && out.list.servers.map((s) => [s.name, s.heldIn, s.heldBy])).toEqual([
      ["shop-db", undefined, "/Users/fon/lanes/kit-a"],
      ["noted", "/Users/fon", undefined],
      ["other", undefined, undefined],
      ["far", undefined, undefined],
    ]);
  });

  it("the stand-in forgets a folder: what it alone held back is handed again, and a folder not noted is refused", async () => {
    const { g, shell } = fresh();
    await shell.save(draft());
    await shell.save(draft({ name: "shop-api" }));
    g.__manutAppServers!.list.servers[0] = { ...g.__manutAppServers!.list.servers[0]!, withheld: "agent_folder", heldIn: "/Users/fon" };
    g.__manutAppServers!.list.servers[1] = { ...g.__manutAppServers!.list.servers[1]!, withheld: "agent_folder", heldIn: "/Users/fon/shop" };
    expect(await shell.forgetFolder("/nowhere")).toEqual({ ok: false, refusal: { field: "form", why: "not_listed" } });
    const out = await shell.forgetFolder("/Users/fon");
    expect(out.ok && out.list.servers.map((s) => [s.name, s.withheld, s.heldIn])).toEqual([["shop-db", undefined, undefined], ["shop-api", "agent_folder", "/Users/fon/shop"]]);
    expect(g.__manutAppServers!.calls.filter((c) => c.op === "forget").map((c) => c.folder)).toEqual(["/nowhere", "/Users/fon"]);
    expect(await shell.forgetFolder("/Users/fon")).toEqual({ ok: false, refusal: { field: "form", why: "not_listed" } });
  });

  it("refuses as the real one does: a name already listed, a name not listed, a new secret with no value", async () => {
    const { g, shell } = fresh();
    await shell.save(draft());
    expect(await shell.save(draft())).toEqual({ ok: false, refusal: { field: "name", why: "listed" } });
    expect(await shell.save(draft({ adding: false, name: "nobody" }))).toEqual({ ok: false, refusal: { field: "form", why: "not_listed" } });
    expect(await shell.save(edit(g, { secrets: [{ name: "NEW_ONE", value: "" }] }))).toEqual({ ok: false, refusal: { field: "secrets", why: "value_missing", with: "1" } });
    expect(await shell.switch("nobody", true)).toEqual({ ok: false, refusal: { field: "form", why: "not_listed" } });
    expect(await shell.remove("nobody")).toEqual({ ok: false, refusal: { field: "form", why: "not_listed" } });
  });

  it("asks for each kept value again for a server changed outside the app or saved earlier, and a save mends it", async () => {
    for (const withheld of ["changed", "earlier"] as const) {
      const { g, shell } = fresh();
      g.__manutAppServers!.list.servers.push({ ...SERVER, kind: "program", withheld });
      const kept = edit(g, { secrets: [{ name: "SHOP_KEY", value: "" }] });
      expect(await shell.check(kept), withheld).toEqual({ ok: true });
      expect(await shell.save(kept), withheld).toEqual({ ok: false, refusal: { field: "secrets", why: "value_again", with: "1" } });
      const typed = await shell.save(edit(g, { secrets: [{ name: "SHOP_KEY", value: SECRET }] }));
      expect(typed.ok && typed.list.servers[0], withheld).not.toHaveProperty("withheld");
      expect(JSON.stringify(typed)).not.toContain(SECRET);
    }
  });

  it("changes how an address signs in with nothing kept across the change, and a bearer token is the one secret named bearer", async () => {
    const { g, shell } = fresh();
    await shell.save(draft({ name: "shop-api", kind: "address", program: "", args: [], address: "https://mcp.shop.example/mcp", secrets: [{ name: "X-Key", value: "header" }] }));
    // a header's value was not the bearer token: with no value there is nothing to keep
    expect(await shell.save(edit(g, { name: "shop-api", kind: "address", program: "", args: [], address: "https://mcp.shop.example/mcp", bearer: true, secrets: [{ name: "", value: "" }] }))).toEqual({
      ok: false,
      refusal: { field: "secrets", why: "value_missing", with: "1" },
    });
    const ok = await shell.save(edit(g, { name: "shop-api", kind: "address", program: "", args: [], address: "https://mcp.shop.example/mcp", bearer: true, secrets: [{ name: "anything", value: "tok.en" }] }));
    expect(ok.ok && ok.list.servers[0]).toMatchObject({ bearer: true, secrets: [{ name: "bearer", kept: true }] });
  });

  it("refuses a header named bearer, in any case, with its row: that name is the bearer token's one secret", async () => {
    const { g, shell } = fresh();
    const address = { name: "shop-api", kind: "address" as const, program: "", args: [], address: "https://mcp.shop.example/mcp" };
    for (const name of ["bearer", "Bearer"]) {
      expect(await shell.save(draft({ ...address, secrets: [{ name: "X-Key", value: "v" }, { name, value: "w" }] }))).toEqual({ ok: false, refusal: { field: "secrets", why: "header_reserved", with: "2" } });
    }
    expect(g.__manutAppServers!.list.servers).toEqual([]);
    // the token itself is saved under that name, and a program's variable of that name is not a header
    const token = await shell.save(draft({ ...address, bearer: true, secrets: [{ name: "", value: "tok.en" }] }));
    expect(token.ok && token.list.servers[0]!.secrets).toEqual([{ name: "bearer", kept: true }]);
    const variable = await shell.save(draft({ name: "shop-db", secrets: [{ name: "bearer", value: "v" }] }));
    expect(variable.ok).toBe(true);
  });

  // The lead's call on CodeRabbit's second review of #321: a change sent from a form loaded before the server was saved again elsewhere is
  // refused, as the shell refuses it, and nothing changes; a switch elsewhere leaves the form good, since it changes nothing a form sends.
  it("refuses a change whose digest is not the server's now, and gives the server a new digest at each save", async () => {
    const { g, shell } = fresh();
    const added = await shell.save(draft({ secrets: [{ name: "SHOP_KEY", value: SECRET }] }));
    const first = added.ok ? added.list.servers[0]!.digest : "";
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    const loaded = edit(g, { secrets: [{ name: "SHOP_KEY", value: "" }] });
    // another window saves the server
    const elsewhere = await shell.save(edit(g, { args: ["--elsewhere"], secrets: [{ name: "SHOP_KEY", value: "" }] }));
    expect(elsewhere.ok && elsewhere.list.servers[0]!.digest).not.toBe(first);
    const before = structuredClone(g.__manutAppServers!.list);
    expect(await shell.save(loaded)).toEqual({ ok: false, refusal: { field: "form", why: "list_changed" } });
    expect(g.__manutAppServers!.list).toEqual(before);
    // a form loaded now, then a switch elsewhere: the form still saves
    const now = edit(g, { secrets: [{ name: "SHOP_KEY", value: "" }] });
    await shell.switch("shop-db", false);
    expect((await shell.save(now)).ok).toBe(true);
    // a server a spec lists with no digest has the empty one, which a form sends back
    g.__manutAppServers!.list.servers.push({ ...SERVER, kind: "program", name: "from-a-spec", digest: undefined as unknown as string });
    const listed = await shell.list();
    expect(listed.ok && listed.list.servers.find((s) => s.name === "from-a-spec")!.digest).toBe("");
    expect((await shell.save(draft({ adding: false, name: "from-a-spec", secrets: [{ name: "SHOP_KEY", value: "" }] }))).ok).toBe(true);
  });

  // CodeRabbit on #398: two shells on one list must not hand out the same digest, or a stale form passes the other's check
  it("gives distinct digests to saves made through two shells on one list", async () => {
    const { g, shell } = fresh();
    const other = mockAppServersShell(g);
    const added = await shell.save(draft({ secrets: [{ name: "SHOP_KEY", value: SECRET }] }));
    const loaded = edit(g, { secrets: [{ name: "SHOP_KEY", value: "" }] });
    const changed = await other.save(edit(g, { args: ["--other"], secrets: [{ name: "SHOP_KEY", value: "" }] }));
    expect(changed.ok && added.ok && changed.list.servers[0]!.digest).not.toBe(added.ok && added.list.servers[0]!.digest);
    expect(await shell.save(loaded)).toEqual({ ok: false, refusal: { field: "form", why: "list_changed" } });
  });

  it("refuses the next call with what a spec set, once", async () => {
    const { g, shell } = fresh();
    g.__manutAppServers!.refuse = { field: "name", why: "agent", with: "claude" };
    expect(await shell.save(draft())).toEqual({ ok: false, refusal: { field: "name", why: "agent", with: "claude" } });
    expect((await shell.save(draft())).ok).toBe(true);
  });

  it("makes the next call wait for what a spec set, once, and does the call when it settles", async () => {
    const { g, shell } = fresh();
    let release = () => {};
    g.__manutAppServers!.hold = new Promise<void>((resolve) => (release = resolve));
    let answered = false;
    const pending = shell.save(draft()).then((o) => {
      answered = true;
      return o;
    });
    // the call is noted at once, and the list is not changed until it is answered
    await Promise.resolve();
    expect(g.__manutAppServers!.calls.map((c) => c.op)).toEqual(["save"]);
    expect(answered).toBe(false);
    expect(g.__manutAppServers!.list.servers).toEqual([]);
    release();
    expect((await pending).ok).toBe(true);
    expect(g.__manutAppServers!.hold).toBeUndefined();
    // a second call is not held
    expect((await shell.switch("shop-db", false)).ok).toBe(true);
  });

  it("checks a draft through the stand-in without mutating the list or calling save or switch", async () => {
    const { g, shell } = fresh();
    const before = structuredClone(g.__manutAppServers!.list);
    expect(await shell.check(draft({ secrets: [{ name: "SHOP_KEY", value: SECRET }] }))).toEqual({ ok: true });
    expect(g.__manutAppServers!.list).toEqual(before);
    expect(await shell.check(draft({ address: "http://evil.example/mcp", kind: "address", program: "", args: [] }))).toEqual({
      ok: false,
      refusal: { field: "address", why: "plain_http" },
    });
    expect(g.__manutAppServers!.list).toEqual(before);
    expect(g.__manutAppServers!.calls.map((c) => c.op)).toEqual(["check", "check"]);
  });

  it("never answers with a value, however many a save carried", async () => {
    const { g, shell } = fresh();
    const out = await shell.save(draft({ secrets: [{ name: "A", value: SECRET }, { name: "B", value: `${SECRET}-2` }] }));
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(JSON.stringify((await shell.list()))).not.toContain(SECRET);
    // the spec can see what the page sent: the value is in the save and in no list
    expect(JSON.stringify(g.__manutAppServers!.calls)).toContain(SECRET);
    expect(JSON.stringify(g.__manutAppServers!.list)).not.toContain(SECRET);
  });
});

describe("the shell the page uses", () => {
  it("offers nothing in a plain browser with no stand-in, and refuses every change", async () => {
    const shell = getAppServersShell();
    expect(await shell.list()).toEqual({ ok: true, list: { available: false, readable: true, keychain: true, servers: [] } });
    for (const out of [await shell.save(draft()), await shell.check(draft()), await shell.switch("x", true), await shell.remove("x")]) {
      expect(out).toEqual({ ok: false, refusal: { field: "form", why: "unavailable" } });
    }
  });
});
