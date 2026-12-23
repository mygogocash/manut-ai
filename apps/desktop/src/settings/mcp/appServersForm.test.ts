// The form for Manut AI's own MCP servers, as pure functions: what it holds, what is sent from it, which secret shows as kept, and the words of
// every refusal the shell can give, in the four languages. The refusal codes are held to the shell's own source, so a code added there without
// words fails here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DICT, LANGS, setLang, t } from "../../i18n";
import { agentLabel } from "../../sessions/agents";
import {
  addRow,
  answers,
  dropRow,
  emptyForm,
  formFrom,
  isKept,
  lines,
  MAX_ROWS,
  NAMES_AGENT,
  NAMES_ROW,
  REFUSAL_CODES,
  refusalRow,
  refusalWords,
  setRow,
  toDraft,
  withBearer,
  withKind,
  type FormState,
} from "./appServersForm";
import type { AppServer } from "./appServersShell";

// A made-up value in every place a real one could come from, so a leak says where it was.
const SECRET = "sk-SECRET-never-in-a-refusal";
const DIGEST = "cd".repeat(32);

const PROGRAM: AppServer = {
  name: "shop-db",
  kind: "program",
  program: "npx",
  args: ["-y", "shop-mcp"],
  address: "",
  bearer: false,
  secrets: [
    { name: "SHOP_KEY", kept: true },
    { name: "OTHER_KEY", kept: false },
  ],
  on: true,
  added: 1000,
  changed: 1001,
  digest: DIGEST,
};

const BEARER: AppServer = { ...PROGRAM, name: "shop-api", kind: "address", program: "", args: [], address: "https://mcp.shop.example/mcp", bearer: true, secrets: [{ name: "bearer", kept: true }] };

afterEach(() => setLang("en"));

describe("the lines of the arguments", () => {
  it("is none for nothing or for blanks, and drops the blank lines at the end", () => {
    expect(lines("")).toEqual([]);
    expect(lines("  \n ")).toEqual([]);
    expect(lines("-y\nshop-mcp\n")).toEqual(["-y", "shop-mcp"]);
    expect(lines("-y\r\nshop-mcp\r\n\r\n")).toEqual(["-y", "shop-mcp"]);
  });

  it("keeps a blank line between two, so the shell can name it by its number", () => {
    expect(lines("a\n\nb")).toEqual(["a", "", "b"]);
    expect(lines("\na")).toEqual(["", "a"]);
  });
});

describe("what is sent for the form", () => {
  const filled = (over: Partial<FormState> = {}): FormState => ({ ...emptyForm(), name: "  shop-db  ", program: " npx ", args: "-y\nshop-mcp\n", ...over });

  it("trims a name, a program and an address, and sends the arguments one to a line", () => {
    expect(toDraft(filled())).toEqual({ adding: true, digest: "", name: "shop-db", kind: "program", program: "npx", args: ["-y", "shop-mcp"], address: "", bearer: false, secrets: [] });
    expect(toDraft(filled({ kind: "address", address: " https://mcp.shop.example/mcp ", program: "left-over", args: "left-over" }))).toEqual({
      adding: true,
      digest: "",
      name: "shop-db",
      kind: "address",
      // what was typed for the other kind is not sent
      program: "",
      args: [],
      address: "https://mcp.shop.example/mcp",
      bearer: false,
      secrets: [],
    });
    expect(toDraft(filled({ address: "https://left-over.example" })).address).toBe("");
  });

  it("sends a secret's name trimmed and its value as typed, every row, an empty one too, so a refusal's row is the row the person sees", () => {
    const f = filled({
      secrets: [
        { name: " SHOP_KEY ", value: " has spaces at the ends " },
        { name: "", value: "" },
        { name: "KEPT_ONE", value: "" },
      ],
    });
    expect(toDraft(f).secrets).toEqual([
      { name: "SHOP_KEY", value: " has spaces at the ends " },
      { name: "", value: "" },
      { name: "KEPT_ONE", value: "" },
    ]);
  });

  it("sends a bearer token as the one secret named bearer, whatever the row says, and none left over from the headers", () => {
    const f = filled({ kind: "address", address: "https://mcp.shop.example/mcp", bearer: true, secrets: [{ name: "X-Api-Key", value: "tok.en" }, { name: "Other", value: "no" }] });
    expect(toDraft(f)).toMatchObject({ kind: "address", bearer: true, secrets: [{ name: "bearer", value: "tok.en" }] });
    expect(toDraft({ ...f, secrets: [] }).secrets).toEqual([{ name: "bearer", value: "" }]);
    // a program has no bearer token, whatever a stale flag says
    expect(toDraft(filled({ bearer: true })).bearer).toBe(false);
  });

  it("says whether it adds or changes", () => {
    expect(toDraft(filled()).adding).toBe(true);
    expect(toDraft({ ...formFrom(PROGRAM) }).adding).toBe(false);
  });

  // The shell refuses a change whose digest is not the server's now (`form.list_changed`), so a form loaded before another window saved the
  // server cannot seal that save's values to what the stale form still shows.
  it("sends back, for a change, what the server was when the form opened, and nothing for an addition", () => {
    expect(formFrom(PROGRAM).digest).toBe(DIGEST);
    expect(toDraft(formFrom(PROGRAM)).digest).toBe(DIGEST);
    expect(toDraft(setRow(formFrom(PROGRAM), 0, { value: "typed" })).digest).toBe(DIGEST);
    expect(toDraft(filled()).digest).toBe("");
    expect(toDraft({ ...formFrom(PROGRAM), adding: true }).digest).toBe("");
  });
});

describe("the form for changing a server", () => {
  it("holds everything the page has of it but a secret's value, which it never has", () => {
    const f = formFrom(PROGRAM);
    expect(f).toMatchObject({ adding: false, name: "shop-db", kind: "program", program: "npx", args: "-y\nshop-mcp", address: "", bearer: false });
    expect(f.secrets).toEqual([
      { name: "SHOP_KEY", value: "" },
      { name: "OTHER_KEY", value: "" },
    ]);
    expect(JSON.stringify(f)).not.toContain(SECRET);
  });

  it("shows a value as kept for a secret that has one and has not been renamed, and not for the one that has none", () => {
    const f = formFrom(PROGRAM);
    expect(isKept(f, f.secrets[0])).toBe(true);
    expect(isKept(f, f.secrets[1])).toBe(false);
    // renamed: the shell keeps nothing under a name the server did not have
    expect(isKept(f, { name: "SHOP_KEY_2", value: "" })).toBe(false);
    expect(isKept(f, { name: " SHOP_KEY ", value: "" })).toBe(true);
    // a server being added keeps nothing
    expect(isKept({ ...emptyForm(), secrets: [{ name: "SHOP_KEY", value: "" }] }, { name: "SHOP_KEY", value: "" })).toBe(false);
  });

  // The shell keeps no value of a server changed outside the app or saved by an earlier version (its seal is another entry's), so the form does
  // not say "kept" there; a server held back only for a `${` in its program or arguments, or for where its program is, still has its values.
  it("shows no value as kept for a server held back because its values were sealed to something else", () => {
    for (const withheld of ["changed", "earlier"] as const) {
      const f = formFrom({ ...PROGRAM, withheld });
      expect(isKept(f, f.secrets[0]), withheld).toBe(false);
    }
    for (const withheld of ["reference", "agent_folder", "unmarked"] as const) {
      const f = formFrom({ ...PROGRAM, withheld });
      expect(isKept(f, f.secrets[0]), withheld).toBe(true);
    }
  });

  it("holds a bearer token as one row with no name, kept until the server is made to sign in another way", () => {
    const f = formFrom(BEARER);
    expect(f.bearer).toBe(true);
    expect(f.secrets).toEqual([{ name: "", value: "" }]);
    expect(isKept(f, f.secrets[0])).toBe(true);
    // headers are another way in: the bearer token's value is not theirs, so there is nothing kept for a row named bearer
    const headers = withBearer(f, false);
    expect(headers.secrets).toEqual([]);
    expect(isKept({ ...headers, secrets: [{ name: "bearer", value: "" }] }, { name: "bearer", value: "" })).toBe(false);
  });
});

describe("changing the form", () => {
  it("starts the secret rows over when what the server is changes, and keeps what was typed for each kind", () => {
    const f: FormState = { ...emptyForm(), program: "npx", secrets: [{ name: "SHOP_KEY", value: "v" }] };
    const a = withKind(f, "address");
    expect(a).toMatchObject({ kind: "address", bearer: false, secrets: [], program: "npx" });
    expect(withKind(f, "program")).toBe(f);
  });

  it("makes one row for a bearer token and none for headers", () => {
    const a: FormState = { ...emptyForm(), kind: "address" };
    expect(withBearer(a, true)).toMatchObject({ bearer: true, secrets: [{ name: "", value: "" }] });
    expect(withBearer(withBearer(a, true), false)).toMatchObject({ bearer: false, secrets: [] });
    expect(withBearer(a, false)).toBe(a);
  });

  it("adds, sets and drops a secret row, and offers no more rows than the shell takes", () => {
    let f = emptyForm();
    f = addRow(addRow(f));
    f = setRow(f, 1, { name: "B", value: "v" });
    expect(f.secrets).toEqual([
      { name: "", value: "" },
      { name: "B", value: "v" },
    ]);
    expect(dropRow(f, 0).secrets).toEqual([{ name: "B", value: "v" }]);
    for (let i = 0; i < 40; i++) f = addRow(f);
    expect(f.secrets).toHaveLength(MAX_ROWS);
  });
});

describe("the words of a refusal", () => {
  it("says an agent's name for a name an agent already has, and a row's number for a row the shell refused", () => {
    expect(refusalWords({ field: "name", why: "agent", with: "claude" })).toContain(agentLabel("claude", null));
    expect(refusalWords({ field: "secrets", why: "env_name", with: "3" })).toContain("3");
    expect(refusalWords({ field: "args", why: "bad", with: "2" })).toContain("2");
    expect(refusalWords({ field: "secrets", why: "header_reserved", with: "2" })).toContain("Row 2");
  });

  it("says the plain did-not-work for a code it has no words for, and for one that should name an agent or a row and does not", () => {
    const plain = t("mcp.app.why.form.failed");
    expect(refusalWords({ field: "form", why: "failed" })).toBe(plain);
    expect(refusalWords({ field: "name", why: "nothing_like_it" })).toBe(plain);
    expect(refusalWords({ field: "name", why: "agent" })).toBe(plain);
    expect(refusalWords({ field: "secrets", why: "duplicate" })).toBe(plain);
    expect(refusalWords({ field: "secrets", why: "header_reserved" })).toBe(plain);
  });

  it("does not promise that nothing changed when a save failed part of the way", () => {
    // `save` in mcp_servers.rs puts values in the keychain before the file is written, and a value that replaced another cannot be put back,
    // so what is true after a keychain or file failure is that the list is as it was and that some secret values may not be
    for (const key of ["mcp.app.why.form.keychain", "mcp.app.why.form.file"] as const) {
      expect(DICT.en[key], key).toContain("some secret values may have been");
      expect(DICT.en[key], key).not.toMatch(/nothing was changed/i);
    }
    // the refusals that come before anything is touched still say so
    expect(DICT.en["mcp.app.why.form.file_unreadable"]).toContain("nothing was changed");
  });

  it("never repeats anything but what the shell names: a refusal is a field, a code and the name of an agent or a row", () => {
    const words = refusalWords({ field: "secrets", why: "value_bad", with: "1" });
    expect(words).not.toContain(SECRET);
    for (const l of LANGS) expect(t("mcp.app.why.secrets.value_bad", { n: 1 }, l)).not.toContain("{");
  });

  it("is in the person's language", () => {
    setLang("ja");
    expect(refusalWords({ field: "form", why: "keychain" })).toBe(DICT.ja["mcp.app.why.form.keychain"]);
    setLang("zh");
    expect(refusalWords({ field: "form", why: "keychain" })).toBe(DICT.zh["mcp.app.why.form.keychain"]);
  });

  it("names the row a refusal is about, counting from zero, and none when it names no row", () => {
    expect(refusalRow({ field: "secrets", why: "duplicate", with: "2" })).toBe(1);
    expect(refusalRow({ field: "secrets", why: "bearer_value", with: "1" })).toBe(0);
    expect(refusalRow({ field: "secrets", why: "header_reserved", with: "2" })).toBe(1);
    expect(refusalRow({ field: "secrets", why: "too_many" })).toBeNull();
    expect(refusalRow({ field: "name", why: "agent", with: "2" })).toBeNull();
    expect(refusalRow({ field: "secrets", why: "duplicate", with: "0" })).toBeNull();
    expect(refusalRow({ field: "secrets", why: "duplicate", with: "x" })).toBeNull();
  });
});

describe("a refusal goes once the part of the form it was about is changed", () => {
  const before = (): FormState => ({ ...emptyForm(), name: "shop-db", program: "npx", args: "-y", address: "https://mcp.shop.example/mcp", secrets: [{ name: "SHOP_KEY", value: "" }] });

  it("goes when the field it names is changed, and stays when another is", () => {
    const f = before();
    expect(answers({ field: "name", why: "listed" }, f, { ...f, name: "shop-db2" })).toBe(true);
    expect(answers({ field: "name", why: "listed" }, f, { ...f, program: "node" })).toBe(false);
    expect(answers({ field: "program", why: "not_found" }, f, { ...f, program: "node" })).toBe(true);
    expect(answers({ field: "program", why: "not_found" }, f, { ...f, name: "x" })).toBe(false);
    expect(answers({ field: "args", why: "bad", with: "2" }, f, { ...f, args: "-y\n-z" })).toBe(true);
    expect(answers({ field: "address", why: "scheme" }, f, { ...f, address: "https://other.example/mcp" })).toBe(true);
    expect(answers({ field: "address", why: "scheme" }, f, { ...f, args: "-z" })).toBe(false);
  });

  it("goes for a field of the other kind when what the server is changes, since the form no longer shows that field", () => {
    const f = before();
    const address = withKind(f, "address");
    expect(answers({ field: "program", why: "not_found" }, f, address)).toBe(true);
    expect(answers({ field: "args", why: "bad", with: "1" }, f, address)).toBe(true);
    expect(answers({ field: "secrets", why: "env_name", with: "1" }, f, address)).toBe(true);
    // the name belongs to neither kind
    expect(answers({ field: "name", why: "listed" }, f, address)).toBe(false);
  });

  it("goes for a secret when its rows or the way an address signs in change, and not when only the name changes", () => {
    const f = withKind(before(), "address");
    const refused = { field: "secrets", why: "duplicate", with: "2" } as const;
    expect(answers(refused, f, setRow(f, 0, { value: "x" }))).toBe(true);
    expect(answers(refused, f, addRow(f))).toBe(true);
    expect(answers(refused, f, dropRow(f, 0))).toBe(true);
    expect(answers(refused, f, withBearer(f, true))).toBe(true);
    expect(answers(refused, f, { ...f, name: "x" })).toBe(false);
  });

  it("stays for a refusal of the form as a whole, which only the next try settles", () => {
    const f = before();
    for (const why of ["unavailable", "keychain", "file", "failed", "file_unreadable", "too_many", "not_listed", "list_changed", "bad_request"]) {
      expect(answers({ field: "form", why }, f, { ...f, name: "x", program: "y" })).toBe(false);
      expect(answers({ field: "form", why }, f, withKind(f, "address"))).toBe(false);
    }
  });

  it("stays when nothing the refusal is about was changed, such as a row added past the limit", () => {
    let f = withKind(before(), "address");
    while (f.secrets.length < MAX_ROWS) f = addRow(f);
    expect(answers({ field: "secrets", why: "too_many" }, f, addRow(f))).toBe(false);
  });
});

describe("every refusal the shell can give has words", () => {
  const codes = REFUSAL_CODES.map(([field, why]) => `${field}.${why}`);

  it("has words in all four languages for each code, and for no other", () => {
    for (const l of LANGS) {
      const have = Object.keys(DICT[l]).filter((k) => k.startsWith("mcp.app.why."));
      expect(have.sort(), l).toEqual(codes.map((c) => `mcp.app.why.${c}`).sort());
    }
  });

  it("names an agent or a row in the words of exactly the codes that are sent one", () => {
    const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    for (const l of LANGS) {
      for (const c of codes) {
        const found = slots(DICT[l][`mcp.app.why.${c}` as keyof (typeof DICT)["en"]]);
        expect(found, `${l} ${c}`).toEqual(NAMES_AGENT.has(c) ? ["agent"] : NAMES_ROW.has(c) ? ["n"] : []);
      }
    }
  });

  // The shell's refusals as its source writes them. A code added there that is not in REFUSAL_CODES fails here, and so does one taken out. Four
  // writings cover them: `no("field", "why")` and `Refusal::new("field", "why")`, the secret names' choice of env_name or header_name, the
  // keychain's choice of unavailable or keychain, and what `check_value` says of a value.
  it("is the list of the shell's source, both ways", () => {
    const rust = readFileSync(join(__dirname, "..", "..", "..", "src-tauri", "src", "mcp_servers.rs"), "utf8");
    const shell = rust.slice(0, rust.indexOf("#[cfg(test)]"));
    const found = new Set<string>();
    for (const m of shell.matchAll(/\b(?:no|Refusal::new)\(\s*"(\w+)"\s*,\s*"(\w+)"\s*\)/g)) found.add(`${m[1]}.${m[2]}`);
    for (const m of shell.matchAll(/"secrets",\s*if env \{\s*"(\w+)"\s*\}\s*else\s*\{\s*"(\w+)"\s*\}/g)) {
      found.add(`secrets.${m[1]}`);
      found.add(`secrets.${m[2]}`);
    }
    for (const m of shell.matchAll(/Refusal::new\("form",\s*if why == "\w+" \{\s*"(\w+)"\s*\} else \{\s*"(\w+)"\s*\}\)/g)) {
      found.add(`form.${m[1]}`);
      found.add(`form.${m[2]}`);
    }
    const value = /fn check_value[\s\S]*?\n\}\n/.exec(shell)?.[0] ?? "";
    for (const m of value.matchAll(/"(\w+)"/g)) found.add(`secrets.${m[1]}`);
    expect([...found].sort()).toEqual([...codes].sort());
  });
});

describe("the words of this feature", () => {
  it("have no em-dash in any language, and no Thai in non-Thai dictionaries", () => {
    for (const l of LANGS) {
      for (const [k, v] of Object.entries(DICT[l])) {
        if (!k.startsWith("mcp.app.")) continue;
        expect(v, `${l} ${k}`).not.toMatch(/—/);
        if (l !== "th") expect(v, `${l} ${k}`).not.toMatch(/[฀-๿]/);
      }
    }
  });
});
