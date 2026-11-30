import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { fileActsAlone, skillActsAlone } from "../runtime/skillBundle";
import { linkOnOrigin } from "../settings/mcp/installLink";

const word = fc.array(fc.constantFrom(...Array.from("abcdef0123456789")), { minLength: 1, maxLength: 16 }).map((xs) => xs.join(""));
const token = (length: number) => fc.array(fc.constantFrom(...Array.from("abcdefABCDEF0123456789_-")), {
  minLength: length, maxLength: length,
}).map((xs) => xs.join(""));

// Items 113 and 118 refused settings and load-time commands that otherwise bypass a later tool ask.
describe("skill boundary properties from items 113 and 118", () => {
  it("rejects unknown and permission-bearing frontmatter for every supported line ending", () => {
    fc.assert(fc.property(word, fc.constantFrom("\n", "\r\n", "\r", "\u0085", "\u2028", "\u2029"), (name, nl) => {
      expect(fileActsAlone("SKILL.md", ["---", `description: ${name}`, "---", "Help."].join(nl))).toBeNull();
      for (const field of ["allowed-tools", "hooks", `capability-${name}`]) {
        const text = ["---", "description: Safe skill", `${field}: true`, "---", "Help the owner."].join(nl);
        expect(fileActsAlone("SKILL.md", text)).toEqual({ why: "field", field });
        expect(skillActsAlone({ name: "safe", files: [{ path: "SKILL.md", text }] })).toMatchObject({ path: "SKILL.md", why: "field" });
      }
      expect(fileActsAlone("agents/openai.yaml", `interface:${nl}  display_name: Safe${nl}policy: true`)).toMatchObject({ why: "field", field: "policy" });
    }), propertyOptions);
  });

  it("rejects load-time commands through argument markers, text references and unusual spaces", () => {
    fc.assert(fc.property(word, fc.constantFrom("", " ", "\t", "\u00a0", "\u2003", "\ufeff"),
      fc.constantFrom("SKILL.md", "references/more.md", "references/more.txt", "data/example.json"), (name, space, path) => {
        for (const command of [`!${space}\`printf ${name}\``, `!${space}$ARGUMENTS`, `\`\`\`${space}!printf ${name}\n\`\`\``]) {
          expect(fileActsAlone(path, `Notes before\n${command}\nNotes after`)).toMatchObject({ why: "command" });
        }
      }), propertyOptions);
  });

  it("refuses an indented setting a strict and forgiving YAML reader could read apart", () => {
    fc.assert(fc.property(word, fc.integer({ min: 1, max: 8 }), (name, indent) => {
      const text = `---\ndescription: ${name}\n${" ".repeat(indent)}allowed-tools: Bash\n---\nHelp.`;
      expect(fileActsAlone("SKILL.md", text)).toEqual({ why: "unreadable" });
    }), propertyOptions);
  });

  it("takes only the named HTTPS artifact origin with no credentials, query or fragment", () => {
    fc.assert(fc.property(word, token(43), token(32), (host, shop, key) => {
      const origin = `https://${host}.example`;
      const path = `/a/${shop}.${key}`;
      expect(linkOnOrigin(`${origin}${path}`, origin)).toBe(true);
      expect(linkOnOrigin(`  ${origin}${path}.json `, origin)).toBe(true);
      for (const altered of [
        `http://${host}.example${path}`, `https://${host}.example.evil.example${path}`,
        `https://person:fake@${host}.example${path}`, `https://${host}.example:8443${path}`,
        `${origin}${path}?`, `${origin}${path}#`, `${origin}${path}?x=${key}`, `${origin}${path}#${key}`, `${origin}${path}/more`,
      ]) expect(linkOnOrigin(altered, origin), altered).toBe(false);
      expect(linkOnOrigin(`${origin}${path}`, null)).toBe(false);
    }), propertyOptions);
  });
});
