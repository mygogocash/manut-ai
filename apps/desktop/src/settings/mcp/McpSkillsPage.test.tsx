// Settings › MCP and Skills, drawn with react-dom/server: each agent's servers and skills by name with where each comes from,
// what a chat said of a server, plugin skills counted per plugin, what changes them, the page in a browser, and every language.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../../i18n";
import { readAgentConfig, type AgentConfig, type SeenStatus } from "./agentConfig";
import { McpSkillsView, type McpSkillsViewProps } from "./McpSkillsPage";
import { withoutTags } from "../../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const noop = () => {};
const SECRET = "sk-SECRET-never-on-the-page";

const LIST: AgentConfig[] = [
  {
    agent: "claude",
    found: true,
    servers: [
      { name: "github", from: "home", state: "on" },
      { name: "local-db", from: "local", state: "on" },
      { name: "waiting", from: "project", state: "ask" },
      { name: "helper-db", from: "plugin", plugin: "helper", state: "on" },
    ],
    skills: [
      { name: "promptpay-qr", from: "home", state: "on" },
      { name: "shop-copy", from: "project", state: "on" },
      ...Array.from({ length: 10 }, (_, i) => ({ name: `helping-${i}`, from: "plugin" as const, plugin: "helper", state: "on" as const })),
    ],
  },
  { agent: "codex", found: true, servers: [{ name: "old", from: "home", state: "off" }], skills: [] },
];

/** Gemini CLI with a folder it does not trust (every server waits, its own skills too, one of the person's is turned off) and
 *  Grok with nothing waiting. */
const OTHERS: AgentConfig[] = [
  {
    agent: "gemini",
    found: true,
    servers: [
      { name: "u-alpha", from: "home", state: "ask" },
      { name: "p-one", from: "project", state: "ask" },
      { name: "u-gamma", from: "home", state: "off" },
    ],
    skills: [
      { name: "alpha-skill", from: "home", state: "on" },
      { name: "off-skill", from: "home", state: "off" },
      { name: "p-skill", from: "project", state: "ask" },
    ],
  },
  { agent: "grok", found: true, servers: [{ name: "g-http", from: "home", state: "on" }], skills: [{ name: "agents-skill", from: "home", state: "on" }] },
];

function draw(over: Partial<McpSkillsViewProps> = {}) {
  return renderToString(
    <McpSkillsView list={LIST} project="" seen={{}} labels={{ claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", grok: "Grok" }} onChoose={noop} onClear={noop} {...over} />,
  );
}

afterEach(() => setLang("en"));

describe("Settings › MCP and Skills", () => {
  it("lists each agent's servers and skills by name with where each comes from and its state", () => {
    setLang("en");
    const text = words(draw());
    for (const s of ["github", "local-db", "waiting", "helper-db", "promptpay-qr", "shop-copy", "old"]) expect(text).toContain(s);
    for (const k of ["set.mcp", "mcp.intro", "mcp.from.home", "mcp.from.local", "mcp.from.project", "mcp.state.ask", "mcp.state.off", "mcp.servers", "mcp.skills", "mcp.others"] as const) expect(text, k).toContain(t(k));
    expect(text).toContain("From plugin helper");
    // plugin skills are one row per plugin: how many, and the first names
    expect(text).toContain("10 skills from plugin helper");
    expect(text).toContain("helping-0, helping-1");
    expect(text).not.toContain("helping-9");
    // Codex has no skills: it says so
    expect(text).toContain(t("mcp.none"));
    // each agent's own commands are what change these
    expect(text).toContain("claude mcp add");
    expect(text).toContain("codex mcp remove");
    expect(text).toContain("~/.agents/skills");
  });

  it("names a Codex plugin's servers and skills the same way, and says how a plugin is added or removed only where one is listed", () => {
    setLang("en");
    const codexList: AgentConfig[] = [
      {
        agent: "codex",
        found: true,
        servers: [
          { name: "own-db", from: "home", state: "on" },
          { name: "figma-bridge", from: "plugin", plugin: "figma", state: "on" },
        ],
        skills: [
          { name: "make-frame", from: "plugin", plugin: "figma", state: "on" },
          { name: "export-frame", from: "plugin", plugin: "figma", state: "on" },
        ],
      },
    ];
    const html = draw({ list: codexList });
    const text = words(html);
    expect(text).toContain("figma-bridge");
    expect(text).toContain("From plugin figma");
    expect(text).toContain("2 skills from plugin figma");
    expect(text).toContain("make-frame, export-frame");
    expect(html).toContain('data-testid="mcp-change-plugin-codex"');
    expect(text).toContain("codex plugin add");
    expect(text).toContain("codex plugin remove");
    // Claude Code's own words for the same two things
    expect(words(draw())).toContain("claude plugin install");
    expect(words(draw())).toContain("claude plugin uninstall");
    // an agent with nothing from a plugin is not told how to add one
    const none = draw({ list: [{ agent: "codex", found: true, servers: [{ name: "own-db", from: "home", state: "on" }], skills: [] }] });
    expect(none).not.toContain("mcp-change-plugin-codex");
    expect(words(none)).not.toContain("codex plugin add");
  });

  it("lists Gemini CLI's and Grok's servers and skills with each one's state, and says what a waiting state means", () => {
    setLang("en");
    const html = draw({ list: OTHERS });
    const text = words(html);
    for (const s of ["u-alpha", "p-one", "u-gamma", "alpha-skill", "off-skill", "p-skill", "g-http", "agents-skill"]) expect(text).toContain(s);
    expect(text).toContain("Gemini CLI");
    expect(text).toContain("Grok");
    // a server's state is always said; a skill's only when it is not on
    expect(html).toMatch(/data-testid="mcp-state-gemini-u-alpha"[^>]*>Waits for your yes/);
    expect(html).toMatch(/data-testid="mcp-state-gemini-u-gamma"[^>]*>Turned off/);
    expect(html).toMatch(/data-testid="mcp-state-grok-g-http"[^>]*>On</);
    expect(html).toMatch(/data-testid="mcp-skill-state-gemini-off-skill"[^>]*>Turned off/);
    expect(html).toMatch(/data-testid="mcp-skill-state-gemini-p-skill"[^>]*>Waits for your yes/);
    expect(html).not.toContain("mcp-skill-state-gemini-alpha-skill");
    expect(html).not.toContain("mcp-skill-state-grok-agents-skill");
    // the trust note is there where something waits, for the agent whose waiting is a trust question, and not for Grok here
    expect(html).toContain('data-testid="mcp-trust-gemini"');
    expect(text).toContain(t("mcp.trust.gemini"));
    expect(html).not.toContain("mcp-trust-grok");
    // what each also reads that this page does not list
    expect(html).toContain('data-testid="mcp-unlisted-gemini"');
    expect(text).toContain(t("mcp.unlisted.gemini"));
    expect(text).toContain(t("mcp.unlisted.grok"));
    // each one's own commands, turning a server off or on among them, and no plugin commands: neither lists a plugin's
    for (const c of ["gemini mcp add", "gemini mcp remove", "gemini mcp disable", "gemini mcp enable", "~/.gemini/skills", "grok mcp add", "grok mcp remove", "grok mcp disable", "grok mcp enable", "~/.grok/skills"]) {
      expect(text, c).toContain(c);
    }
    expect(html).not.toContain("mcp-change-plugin-");
  });

  it("explains Grok's waiting in its own words, and gives the toggle, trust and unlisted notes to the agents that have them only", () => {
    setLang("en");
    const grok = draw({ list: [{ agent: "grok", found: true, servers: [{ name: "p-one", from: "project", state: "ask" }], skills: [] }] });
    expect(grok).toContain('data-testid="mcp-trust-grok"');
    expect(words(grok)).toContain(t("mcp.trust.grok"));
    // Claude Code's and Codex's waiting is an approval, as it was: neither note, and neither agent has the toggle commands
    const own = draw();
    for (const id of ["mcp-trust-", "mcp-change-toggle-claude", "mcp-change-toggle-codex", "mcp-unlisted-"]) expect(own, id).not.toContain(id);
    expect(words(own)).not.toContain("claude mcp disable");
    expect(words(own)).not.toContain("codex mcp disable");
  });

  it("says a missing Gemini CLI or Grok is not on this computer", () => {
    setLang("en");
    const text = words(draw({ list: [{ agent: "gemini", found: false, servers: [], skills: [] }, { agent: "grok", found: false, servers: [], skills: [] }] }));
    expect(text).toContain("Gemini CLI is not on this computer.");
    expect(text).toContain("Grok is not on this computer.");
  });

  it("shows what the last chat said of a server that is on, and a server only a chat named", () => {
    setLang("en");
    const seen = new Map<string, SeenStatus>([
      ["github", "connected"],
      ["waiting", "connected"],
      ["claude_ai_Gmail", "needs_auth"],
    ]);
    const html = draw({ seen: { claude: seen } });
    expect(words(html)).toContain(t("mcp.seen.connected"));
    // a server that waits for a yes still says so, whatever a chat said
    expect(html).toMatch(/data-testid="mcp-state-claude-waiting"[^>]*>Waits for your yes/);
    expect(words(html)).toContain("claude_ai_Gmail");
    expect(words(html)).toContain(t("mcp.from.seen"));
    expect(words(html)).toContain(t("mcp.seen.needs_auth"));
  });

  it("says where else the settings reach: lanes, added accounts, ACP agents, and that tools still ask", () => {
    setLang("en");
    const text = words(draw());
    for (const k of ["mcp.where", "mcp.where.lanes", "mcp.where.codex", "mcp.where.claude", "mcp.where.other", "mcp.where.acp", "mcp.where.asks"] as const) expect(text, k).toContain(t(k));
  });

  it("says a missing agent is not on this computer, and in a browser that there is nothing to read", () => {
    setLang("en");
    expect(words(draw({ list: [{ agent: "codex", found: false, servers: [], skills: [] }] }))).toContain("Codex is not on this computer.");
    const browser = draw({ list: null });
    expect(words(browser)).toContain(t("mcp.browser"));
    expect(browser).not.toContain("mcp-project-choose");
    expect(words(draw({ list: "loading" }))).toContain(t("mcp.loading"));
    expect(words(draw({ list: { error: "no home folder" } }))).toContain("Could not read the list: no home folder");
  });

  it("shows the chosen project with a way back to none", () => {
    setLang("en");
    expect(words(draw())).toContain(t("mcp.project.none"));
    const chosen = draw({ project: "/Users/fon/web-app" });
    expect(words(chosen)).toContain("/Users/fon/web-app");
    expect(chosen).toContain("mcp-project-clear");
  });

  it("never draws anything but names, whatever the shell's answer carried", () => {
    setLang("en");
    const raw = [{ agent: "claude", found: true, servers: [{ name: "github", from: "home", state: "on", url: `https://x/?k=${SECRET}`, env: { T: SECRET } }], skills: [] }];
    expect(draw({ list: readAgentConfig(raw) })).not.toContain(SECRET);
  });

  it("is written in every language", () => {
    for (const l of LANGS) {
      setLang(l);
      const text = words(draw({ list: [...LIST, { agent: "codex", found: false, servers: [], skills: [] }] }));
      for (const k of ["set.mcp", "mcp.intro", "mcp.where.claude", "mcp.state.ask"] as const) expect(text, `${l} ${k}`).toContain(words(t(k)));
      expect(text, l).toContain(words(t("mcp.pluginSkills", { n: 10, plugin: "helper" })));
      expect(text, l).toContain(words(t("mcp.changePlugin", { add: "claude plugin install", remove: "claude plugin uninstall" })));
      // Gemini CLI's and Grok's own notes, in each language
      const others = words(draw({ list: OTHERS }));
      for (const k of ["mcp.trust.gemini", "mcp.unlisted.gemini", "mcp.unlisted.grok", "mcp.others"] as const) expect(others, `${l} ${k}`).toContain(words(t(k)));
      expect(others, l).toContain(words(t("mcp.changeToggle", { off: "gemini mcp disable", on: "gemini mcp enable" })));
    }
  });
});
