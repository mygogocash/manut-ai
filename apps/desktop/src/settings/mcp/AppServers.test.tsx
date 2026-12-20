// Settings › MCP and Skills › Manut AI's servers (docs/mcp-servers.md), drawn with react-dom/server: at the top of the page with no switch to turn
// it on, then each state of the list (being read, a failed read, a build that keeps no list, an unreadable file, none yet, some, a keychain that
// did not answer), which agents get each server, a row's switch, Edit and Remove, the one question before a removal, the form to add or change a
// server with each refusal, and every language. The page is only ever told a secret's name and whether a value is kept, so none is drawn; a
// value typed into the form is in a password field and nowhere else.
import { afterEach, describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../../i18n";
import { AppServers, AppServersView, type AppServersViewProps } from "./AppServers";
import { createFormatChecker } from "./appServersCheck";
import { emptyForm, formFrom, withBearer, withKind, type FormState } from "./appServersForm";
import type { AppServer, AppServersList } from "./appServersShell";
import { McpSkillsView } from "./McpSkillsPage";
import { withoutTags } from "../../withoutTags";

// `&amp;` is read last: the text `&quot;` is drawn as `&amp;quot;`, and read first it would come out as `"` (item 203).
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};
// Made-up values in every place a real one could come from, so a leak says where it was.
const SECRET = "sk-SECRET-never-on-the-page";
const IN_THE_PATH = "PATH-KEY-never-on-a-row";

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
  digest: "a1".repeat(32),
};
const HEADERS: AppServer = {
  name: "shop-api",
  kind: "address",
  program: "",
  args: [],
  address: `https://mcp.shop.example:8443/mcp?api_key=${IN_THE_PATH}`,
  bearer: false,
  secrets: [{ name: "X-Api-Key", kept: true }],
  on: false,
  added: 1000,
  changed: 1002,
  digest: "b2".repeat(32),
};
const BEARER: AppServer = { ...HEADERS, name: "shop-token", address: "https://mcp.other.example/mcp", secrets: [{ name: "bearer", kept: true }], bearer: true, on: true };

const LIST: AppServersList = { available: true, readable: true, keychain: true, servers: [PROGRAM, HEADERS, BEARER] };

function draw(over: Partial<AppServersViewProps> = {}) {
  return renderToString(
    <AppServersView
      state={{ kind: "list", list: LIST }}
      form={null}
      refusal={null}
      check={{ kind: "idle", gen: 0 }}
      line={null}
      removing={null}
      busy={false}
      onAdd={noop}
      onEdit={noop}
      onForm={noop}
      onCheck={noop}
      onSave={noop}
      onCancel={noop}
      onSwitch={noop}
      onAskRemove={noop}
      onRemove={noop}
      onForget={noop}
      {...over}
    />,
  );
}

afterEach(() => setLang("en"));

describe("the section is always on the page", () => {
  const page = (appServers?: ReactNode) =>
    renderToString(<McpSkillsView list={null} project="" seen={{}} labels={{ claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", grok: "Grok" }} onChoose={noop} onClear={noop} appServers={appServers} />);

  // Slice b hands the list to the agents, so the Developer switch that hid it while nothing did is gone: no setting kept on this computer
  // decides whether it is drawn.
  it("is drawn at the top of the page, under its intro, with no switch to turn on", () => {
    const html = page(<AppServers project="" />);
    expect(html).toContain('data-testid="app-servers"');
    expect(words(html)).toContain(t("mcp.app.loading"));
    expect(html.indexOf(t("mcp.intro").slice(0, 20))).toBeLessThan(html.indexOf('data-testid="app-servers"'));
    expect(html.indexOf('data-testid="app-servers"')).toBeLessThan(html.indexOf('data-testid="mcp-browser"'));
  });
});

describe("what the section says before there is a list", () => {
  it("says it is being read, and offers nothing to add", () => {
    const html = draw({ state: { kind: "loading" } });
    expect(words(html)).toContain(t("mcp.app.title"));
    expect(words(html)).toContain(t("mcp.app.intro"));
    expect(words(html)).toContain(t("mcp.app.loading"));
    expect(html).not.toContain('data-testid="app-add"');
  });

  it("always says when the agents get these servers, and which ACP agents do", () => {
    for (const state of [{ kind: "loading" }, { kind: "list", list: LIST }] as const) {
      const text = words(draw({ state }));
      expect(text).toContain(t("mcp.app.when"));
      expect(text).toContain(t("mcp.app.acp"));
      // the agents slice b does not hand the list to are named, so the person does not look for these servers there
      for (const left of ["Grok", "OpenCode", "oh-my-pi", "Codex in a terminal"]) expect(text).toContain(left);
    }
  });

  it("says why a first read failed, in words of the page's own", () => {
    const html = draw({ state: { kind: "failed", refusal: { field: "form", why: "failed" } } });
    expect(html).toContain('data-testid="app-servers-failed"');
    expect(words(html)).toContain(t("mcp.app.why.form.failed"));
    expect(html).not.toContain('data-testid="app-add"');
  });

  it("says a build that keeps no list keeps none, with no list and nothing to add", () => {
    const html = draw({ state: { kind: "list", list: { available: false, readable: true, keychain: true, servers: [] } } });
    expect(words(html)).toContain(t("mcp.app.notHere"));
    expect(html).not.toContain('data-testid="app-add"');
    expect(html).not.toContain('data-testid="app-servers-list"');
  });

  it("says an unreadable file is not changed from here, with nothing to add", () => {
    const html = draw({ state: { kind: "list", list: { available: true, readable: false, keychain: true, servers: [] } } });
    expect(html).toContain('data-testid="app-servers-unreadable"');
    expect(words(html)).toContain("~/.manut/mcp/servers.json");
    expect(html).not.toContain('data-testid="app-add"');
  });

  it("says there are none yet, and offers Add", () => {
    const html = draw({ state: { kind: "list", list: { available: true, readable: true, keychain: true, servers: [] } } });
    expect(words(html)).toContain(t("mcp.app.none"));
    expect(html).toContain('data-testid="app-add"');
    expect(html).not.toContain('data-testid="app-form"');
  });
});

describe("the rows", () => {
  it("shows each server's name, what it is, the names of its secrets and a switch that says on or off", () => {
    const html = draw();
    const text = words(html);
    for (const s of [PROGRAM, HEADERS, BEARER]) expect(html).toContain(`data-testid="app-server-${s.name}"`);
    expect(text).toContain("Program: npx");
    expect(text).toContain("Secret values: SHOP_KEY and OTHER_KEY");
    expect(text).toContain("Secret values: X-Api-Key");
    expect(text).toContain("Secret values: a bearer token");
    expect(html).toMatch(/data-testid="app-switch-shop-db"[^>]*>|aria-checked="true"[^>]*data-testid="app-switch-shop-db"/);
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="shop-db: on for every agent"|aria-label="shop-db: on for every agent"[^>]*aria-checked="true"/);
    expect(html).toMatch(/aria-checked="false"[^>]*aria-label="shop-api: on for every agent"|aria-label="shop-api: on for every agent"[^>]*aria-checked="false"/);
    expect(html).toContain('data-testid="app-edit-shop-db"');
    expect(html).toContain('data-testid="app-remove-shop-db"');
  });

  it("shows an address by its host alone, never its path or query, where a key may have been put", () => {
    const html = draw();
    expect(words(html)).toContain("Address: mcp.shop.example:8443");
    expect(html).not.toContain(IN_THE_PATH);
    expect(html).not.toContain("api_key");
  });

  // Which agents get a server is what the shell hands on (`HandOver::for_agent`): a program to every agent that gets the list, an address to the
  // ACP agents that take one besides Claude Code and Codex, nothing while it is off, and nothing while a value of it is missing.
  it("says which agents get each server, or that none does while it is off or a value is missing", () => {
    // the words of one row: from its own test id to the next row's
    const row = (html: string, name: string) => {
      const from = html.indexOf(`data-testid="app-server-${name}"`);
      const next = html.indexOf('data-testid="app-server-', from + 1);
      return words(html.slice(from, next < 0 ? undefined : next));
    };
    const kept = { ...PROGRAM, secrets: [{ name: "SHOP_KEY", kept: true }] };
    const html = draw({ state: { kind: "list", list: { ...LIST, servers: [kept, HEADERS, BEARER] } } });
    expect(row(html, "shop-db")).toContain("For Claude Code, Codex and the ACP agents");
    expect(row(html, "shop-db")).not.toContain("that take an address");
    expect(row(html, "shop-token")).toContain("For Claude Code, Codex and the ACP agents that take an address");
    expect(row(html, "shop-api")).toContain("Off: no agent gets it");
    expect(row(html, "shop-api")).not.toContain("For Claude Code");
    // a value missing: the missing line says no agent gets it, and the row names none
    const missing = row(draw(), "shop-db");
    expect(missing).toContain("No value is kept for OTHER_KEY, so no agent gets it.");
    expect(missing).not.toContain("For Claude Code");
  });

  it("says which secret has no value kept, and says nothing of it when the keychain did not answer", () => {
    expect(words(draw())).toContain("No value is kept for OTHER_KEY, so no agent gets it. Choose Edit to add one.");
    const silent = draw({ state: { kind: "list", list: { ...LIST, keychain: false } } });
    expect(silent).toContain('data-testid="app-servers-keychain"');
    expect(words(silent)).toContain(t("mcp.app.keychainSilent"));
    expect(words(silent)).not.toContain("No value is kept");
  });

  // The shell holds back a server whose values were not sealed to it (CodeRabbit's review of #321): changed outside the app, saved by an earlier
  // version, or holding `${`; and one whose program runs from a folder an agent works in (its second review). The row says so in place of the
  // agents that would get it, and that line wins over a missing value's.
  it("says why a held-back server goes to no agent", () => {
    const row = (html: string, name: string) => {
      const from = html.indexOf(`data-testid="app-server-${name}"`);
      const next = html.indexOf('data-testid="app-server-', from + 1);
      return html.slice(from, next < 0 ? undefined : next);
    };
    for (const [withheld, says] of [
      ["changed", "changed outside the app, so no agent gets it"],
      ["earlier", "saved by an earlier version of the app, so no agent gets it"],
      ["reference", "hold ${, which an agent would fill in"],
      ["agent_folder", "runs from a folder an agent works in"],
      ["unmarked", "added or changed outside the app (switched on included)"],
    ] as const) {
      const html = draw({ state: { kind: "list", list: { ...LIST, servers: [{ ...PROGRAM, withheld }, BEARER] } } });
      const held = row(html, "shop-db");
      expect(words(held), withheld).toContain(says);
      expect(held, withheld).toContain(`data-withheld="${withheld}"`);
      expect(words(held), withheld).not.toContain("For Claude Code");
      expect(words(held), withheld).not.toContain("No value is kept");
      expect(words(row(html, "shop-token")), withheld).toContain("For Claude Code, Codex and the ACP agents that take an address");
    }
    expect(draw()).not.toContain("data-withheld");
  });

  // item 298c: a row held back by a noted folder names it, and "Forget this folder" asks the shell to let it go; a folder only a lane holds
  // (no `heldIn`) has no button, since a person cannot forget a lane's folder
  it("names the noted folder that holds a server back, with Forget this folder, and only then", () => {
    const html = draw({ state: { kind: "list", list: { ...LIST, servers: [{ ...PROGRAM, withheld: "agent_folder", heldIn: "/Users/fon" }, { ...HEADERS, withheld: "agent_folder" }, BEARER] } } });
    const held = html.slice(html.indexOf('data-testid="app-server-shop-db"'), html.indexOf(`data-testid="app-server-${HEADERS.name}"`));
    expect(words(held)).toContain("The folder that holds it back: /Users/fon.");
    expect(words(held)).toContain("Forget this folder");
    expect(held).toContain('data-testid="app-forget-shop-db"');
    expect(held).toContain('aria-label="Forget the folder /Users/fon"');
    expect(html).not.toContain(`data-testid="app-forget-${HEADERS.name}"`);
    expect(html).not.toContain('data-testid="app-forget-shop-token"');
    expect(draw()).not.toContain("app-forget-");
  });

  // item 298d: a server held back only by a lane's folder (or the project a lane was made from) names it and has no button
  it("names the lane folder that holds a server back, with no Forget button", () => {
    const html = draw({ state: { kind: "list", list: { ...LIST, servers: [{ ...PROGRAM, withheld: "agent_folder", heldBy: "/Users/fon/lanes/kit-a" }, BEARER] } } });
    const held = html.slice(html.indexOf('data-testid="app-server-shop-db"'), html.indexOf('data-testid="app-server-shop-token"'));
    expect(words(held)).toContain("A lane's folder holds it back: /Users/fon/lanes/kit-a.");
    expect(held).not.toContain("app-forget-");
    expect(words(held)).not.toContain("The folder that holds it back");
  });

  it("asks once before a removal, under the row it is about, and for no other row", () => {
    const html = draw({ removing: "shop-db" });
    expect(html.match(/data-testid="app-remove-confirm"/g)).toHaveLength(1);
    expect(words(html)).toMatch(/Remove\s+shop-db\s*\?\s+Agents stop getting it from their next chat\./);
    expect(html).toContain('data-testid="app-remove-yes"');
    expect(html).toContain('data-testid="app-remove-no"');
    expect(html.indexOf('data-testid="app-server-shop-db"')).toBeLessThan(html.indexOf('data-testid="app-remove-confirm"'));
    expect(html.indexOf('data-testid="app-remove-confirm"')).toBeLessThan(html.indexOf('data-testid="app-server-shop-api"'));
    expect(draw()).not.toContain('data-testid="app-remove-confirm"');
  });

  it("says why a switch or a removal was refused, above the list", () => {
    const html = draw({ line: { field: "form", why: "keychain" } });
    expect(html).toContain('data-testid="app-servers-line"');
    expect(words(html)).toContain(t("mcp.app.why.form.keychain"));
    expect(html.indexOf('data-testid="app-servers-line"')).toBeLessThan(html.indexOf('data-testid="app-servers-list"'));
  });

  // A save from a form loaded before another window saved the server: the form is closed and the list read again (AppServers), and the line
  // above it says why nothing was saved.
  it("says above the list that a server changed in another window, with no form open", () => {
    const html = draw({ line: { field: "form", why: "list_changed" } });
    expect(words(html)).toContain("changed in another window of the app after you opened it, so nothing was saved");
    expect(html).not.toContain('data-testid="app-form"');
  });

  it("holds the switch, Edit, Remove and Add while a command is under way", () => {
    const html = draw({ busy: true });
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="app-edit-shop-db"/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="app-remove-shop-db"/);
    // Add would open a new form while a save is still being answered, and that save's answer would then close it
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="app-add"/);
    expect(draw()).not.toMatch(/<button[^>]*disabled[^>]*data-testid="app-add"/);
  });
});

describe("the form to add a server", () => {
  const adding = (over: Partial<FormState> = {}): FormState => ({ ...emptyForm(), ...over });

  it("asks for a name, what it is, and for a program its path and arguments, with the reason a key goes in the secret values", () => {
    const html = draw({ form: adding() });
    const text = words(html);
    expect(html).toContain('data-testid="app-form"');
    for (const k of ["mcp.app.form.add", "mcp.app.f.name", "mcp.app.f.nameHint", "mcp.app.f.kind", "mcp.app.f.kind.program", "mcp.app.f.kind.address", "mcp.app.f.program", "mcp.app.f.args", "mcp.app.f.secrets", "mcp.app.f.keyHere.program"] as const) {
      expect(text, k).toContain(t(k));
    }
    expect(html).toContain('data-testid="app-f-program"');
    expect(html).toContain('data-testid="app-f-args"');
    expect(html).not.toContain('data-testid="app-f-address"');
    // the name can be typed, and the kind chosen
    expect(html).not.toMatch(/<input[^>]*disabled[^>]*data-testid="app-f-name"/);
    expect(html).toMatch(/aria-checked="true"[^>]*>A program on this Mac</);
    // Add is the form, so it is not offered a second time
    expect(html).not.toContain('data-testid="app-add"');
    // the form offers to add a variable, and has none yet
    expect(html).toContain('data-testid="app-f-add-secret"');
    expect(html).not.toContain('data-testid="app-secret"');
  });

  it("asks for an address, and for headers or one bearer token, when it is an address", () => {
    const html = draw({ form: withKind(adding(), "address") });
    expect(html).toContain('data-testid="app-f-address"');
    expect(html).not.toContain('data-testid="app-f-program"');
    expect(words(html)).toContain(t("mcp.app.f.keyHere.address"));
    expect(words(html)).toContain(t("mcp.app.f.addressHint"));
    expect(html).toContain('data-testid="app-f-auth"');
    expect(words(html)).toContain(t("mcp.app.f.addHeader"));
    const bearer = draw({ form: withBearer(withKind(adding(), "address"), true) });
    expect(bearer).toContain('data-testid="app-secret-value-0"');
    expect(bearer).not.toContain('data-testid="app-secret-name-0"');
    expect(bearer).not.toContain('data-testid="app-f-add-secret"');
  });

  it("draws a typed value in a password field and nowhere else, and never in the words", () => {
    const f = adding({ name: "shop-db", program: "npx", secrets: [{ name: "SHOP_KEY", value: SECRET }] });
    const html = draw({ form: f });
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    const holding = inputs.filter((i) => i.includes(SECRET));
    expect(holding).toHaveLength(1);
    expect(holding[0]).toContain('type="password"');
    expect(words(html)).not.toContain(SECRET);
    expect(html.replace(holding[0]!, "")).not.toContain(SECRET);
  });

  it("says the part of the form a refusal is about, and marks that field", () => {
    const named = draw({ form: adding(), refusal: { field: "name", why: "agent", with: "claude" } });
    expect(named).toContain('data-testid="app-f-refusal"');
    expect(named).toContain('data-why="agent"');
    expect(words(named)).toContain("Claude Code already has a server with this name");
    expect(named).toMatch(/aria-invalid="true"[^>]*data-testid="app-f-name"|data-testid="app-f-name"[^>]*aria-invalid="true"/);
    const program = draw({ form: adding(), refusal: { field: "program", why: "relative" } });
    expect(words(program)).toContain(t("mcp.app.why.program.relative"));
    expect(program).toMatch(/aria-invalid="true"[^>]*data-testid="app-f-program"|data-testid="app-f-program"[^>]*aria-invalid="true"/);
    expect(program).not.toMatch(/aria-invalid="true"[^>]*data-testid="app-f-name"|data-testid="app-f-name"[^>]*aria-invalid="true"/);
  });

  it("marks the secret row a refusal names, and no other", () => {
    const f = adding({ secrets: [{ name: "A", value: "x" }, { name: "A", value: "y" }, { name: "C", value: "z" }] });
    const html = draw({ form: f, refusal: { field: "secrets", why: "duplicate", with: "2" } });
    expect(words(html)).toContain("Row 2: this name is used twice.");
    const rows = html.split('data-testid="app-secret"').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.includes('aria-invalid="true"'))).toEqual([false, true, false]);
  });

  it("says it is saving, and holds Save and Cancel, while the shell is asked", () => {
    const html = draw({ form: adding({ name: "x" }), busy: true });
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="app-f-save"/);
    // Cancel would close the form on a save whose answer has not come, and a refusal of that save would have no form to show on
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="app-f-cancel"/);
    expect(words(html)).toContain(t("mcp.app.saving"));
    const idle = draw({ form: adding() });
    expect(idle).toContain(`>${t("mcp.app.save")}<`);
    expect(idle).not.toMatch(/<button[^>]*disabled[^>]*data-testid="app-f-cancel"/);
  });

  it("offers Cancel", () => {
    expect(draw({ form: adding() })).toContain('data-testid="app-f-cancel"');
  });

  it("renders the Check format button as type=button with the standing note and a single polite status region", () => {
    const html = draw({ form: adding() });
    expect(html).toContain('data-testid="app-f-check"');
    expect(html).toMatch(/<button[^>]*type="button"[^>]*data-testid="app-f-check"|data-testid="app-f-check"[^>]*type="button"/);
    expect(words(html)).toContain(t("mcp.app.check"));
    expect(words(html)).toContain(t("mcp.app.check.note"));
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).not.toContain('role="alert"');
  });

  it.each(["keychain", "failed"])("reports a failed check for form.%s without Save's warning", async (why) => {
    const check = await createFormatChecker().run(async () => ({ ok: false, refusal: { field: "form", why } }));
    expect(check.kind).toBe("failed");
    const text = words(draw({ form: adding(), check }));
    expect(text).toContain(t("mcp.app.check.failed"));
    expect(text).not.toContain(t("mcp.app.why.form.keychain"));
    expect(text).not.toContain(t("mcp.app.why.form.failed"));
  });

  it("renders checking, passed, refused, and failed format-check states without duplicate live regions", () => {
    const checking = draw({ form: adding(), check: { kind: "checking", gen: 1 } });
    expect(checking).toContain('data-state="checking"');
    expect(checking).toMatch(/aria-busy="true"[^>]*data-testid="app-f-check"|data-testid="app-f-check"[^>]*aria-busy="true"/);
    expect(words(checking)).toContain(t("mcp.app.checking"));
    expect(checking.match(/role="status"/g)).toHaveLength(1);

    const passed = draw({ form: adding(), check: { kind: "passed", gen: 1 } });
    expect(passed).toContain('data-state="passed"');
    expect(words(passed)).toContain(t("mcp.app.check.passed"));
    expect(passed.match(/role="status"/g)).toHaveLength(1);

    const refused = draw({ form: adding(), check: { kind: "refused", gen: 1, refusal: { field: "program", why: "relative" } } });
    expect(refused).toContain('data-state="refused"');
    expect(words(refused)).toContain(t("mcp.app.why.program.relative"));
    expect(refused).toMatch(/aria-invalid="true"[^>]*data-testid="app-f-program"|data-testid="app-f-program"[^>]*aria-invalid="true"/);
    expect(refused.match(/role="status"/g)).toHaveLength(1);
    expect(refused).not.toContain('role="alert"');

    const failed = draw({ form: adding(), check: { kind: "failed", gen: 1 } });
    expect(failed).toContain('data-state="failed"');
    expect(words(failed)).toContain(t("mcp.app.check.failed"));
    expect(failed.match(/role="status"/g)).toHaveLength(1);
  });
});

describe("the form to change a server", () => {
  it("holds the name and what it is as they were, and says they cannot change", () => {
    const html = draw({ form: formFrom(PROGRAM) });
    expect(words(html)).toContain("Change shop-db");
    expect(html).toMatch(/<input[^>]*disabled[^>]*data-testid="app-f-name"/);
    expect(words(html)).toContain(t("mcp.app.f.nameFixed"));
    expect(words(html)).toContain(t("mcp.app.f.kindFixed"));
    expect(html).toMatch(/<button[^>]*disabled[^>]*role="radio"|role="radio"[^>]*disabled/);
    // the program and its arguments come back for the form, as the person typed them
    expect(html).toContain('value="npx"');
    expect(html).toContain("-y\nshop-mcp");
  });

  it("shows a secret that has a value as Kept, with the field empty, and one that has none as needing one", () => {
    const html = draw({ form: formFrom(PROGRAM) });
    expect(html).toContain('data-testid="app-secret-kept-0"');
    expect(html).not.toContain('data-testid="app-secret-kept-1"');
    expect(html).toContain(`placeholder="${t("mcp.app.keptPh")}"`);
    expect(html).toContain('value="SHOP_KEY"');
    // a password field with no value, for the kept one and the other alike
    const values = (html.match(/<input[^>]*type="password"[^>]*>/g) ?? []).map((i) => /value="([^"]*)"/.exec(i)?.[1] ?? "");
    expect(values).toEqual(["", ""]);
    expect(words(html)).not.toContain(SECRET);
  });

  it("holds an address's headers, or its one bearer token, with the token kept", () => {
    const headers = draw({ form: formFrom(HEADERS) });
    expect(headers).toContain('value="X-Api-Key"');
    expect(headers).toContain('data-testid="app-secret-kept-0"');
    // the address is back in the field, for the person's own Edit, since they typed it
    expect(headers).toContain(`value="https://mcp.shop.example:8443/mcp?api_key=${IN_THE_PATH}"`);
    const bearer = draw({ form: formFrom(BEARER) });
    expect(bearer).toContain('data-testid="app-secret-kept-0"');
    expect(bearer).not.toContain('data-testid="app-secret-name-0"');
  });

  it("does not offer a second form while one is open, and Edit leaves the rows as they are", () => {
    const html = draw({ form: formFrom(PROGRAM) });
    expect(html.match(/data-testid="app-form"/g)).toHaveLength(1);
    expect(html).toContain('data-testid="app-server-shop-api"');
  });
});

describe("every language", () => {
  it("draws the list, the question, the form and a refusal in each, with no slot left unfilled and none of the English", () => {
    for (const l of LANGS) {
      setLang(l);
      const states = [
        draw({ removing: "shop-db", line: { field: "form", why: "file" } }),
        draw({ form: formFrom(PROGRAM), refusal: { field: "secrets", why: "value_missing", with: "2" } }),
        draw({ form: formFrom(PROGRAM), check: { kind: "passed", gen: 1 } }),
        draw({ form: formFrom(PROGRAM), check: { kind: "failed", gen: 1 } }),
        draw({ form: withBearer(withKind(emptyForm(), "address"), true), refusal: { field: "name", why: "agent", with: "codex" } }),
        draw({ state: { kind: "list", list: { available: true, readable: true, keychain: true, servers: [] } } }),
        draw({ state: { kind: "list", list: { available: true, readable: false, keychain: true, servers: [] } } }),
      ];
      for (const html of states) {
        const text = words(html);
        expect(text, l).not.toMatch(/\{\w+\}/);
        expect(text, l).toContain(t("mcp.app.title"));
        // the words of the page are the dictionary's, so nothing is English that is not English in every language
        if (l !== "en") expect(text, l).not.toContain(t("mcp.app.when", undefined, "en"));
      }
      expect(words(states[0]!), l).toContain(t("mcp.app.why.form.file"));
      expect(words(states[0]!), l).toContain(t("mcp.app.when"));
      // the list's rows: an address that is on, one that is off, and a program missing a value
      expect(words(states[0]!), l).toContain(t("mcp.app.agents.address"));
      expect(words(states[0]!), l).toContain(t("mcp.app.agents.off"));
      expect(words(states[0]!), l).toContain(t("mcp.app.missing", { names: "OTHER_KEY" }));
    }
  });
});
