import { describe, expect, it } from "vitest";
import { readCommand } from "./command";
import { lex } from "./command/shell";

const where = { cwd: "/project", root: "/project", home: "/home/person", branch: "kit/fuzz" };

describe("item 177: exact findings from seed 24625374", () => {
  it("removes a double-quoted line continuation before checking a redirect's path", () => {
    const line = "'c'\\\n'at'\t'src/a.txt' <\"..\\\n/private.txt\"";
    expect(readCommand(line, where)).toMatchObject({ action: "read", outside: ["../private.txt"] });
    expect(lex(line).cmds[0].redirects).toEqual(["../private.txt"]);
  });

  it("also sees a writing option split by a double-quoted line continuation", () => {
    const line = "sort \"--out\\\nput=out.txt\" src/a.txt";
    expect(readCommand(line, where).action).toBe("change");
  });

  it("does not treat an executable by its path as the wrapper of the same basename", () => {
    const line = "./scripts/nice 'vitest' 'run'";
    expect(readCommand(line, where).action).toBe("unknown");
    for (const wrapper of ["time", "nohup", "command", "builtin", "exec", "stdbuf", "caffeinate", "nice", "npx", "bunx", "uv", "poetry", "pipenv", "bundle", "timeout"])
      expect([wrapper, readCommand(`./scripts/${wrapper} vitest run`, where).action]).toEqual([wrapper, "unknown"]);
  });

  it("keeps a quoted or escaped digit as a program word before a redirect", () => {
    for (const line of ["\\2>out.txt", "'6'>out.txt", '"2">out.txt']) {
      expect(readCommand(line, where).action).toBe("unknown");
      expect(lex(line).cmds[0].words).toHaveLength(1);
    }
    expect(lex("echo hi 2>out.txt").cmds[0].words).toEqual(["echo", "hi"]);
  });

  // Found by the raw lines read against zsh's tokenizer, same seed.
  it("does not read more than one digit before a redirect as a stream's number, which zsh hands on as a word", () => {
    // `22>ls` runs a program named `22` in zsh, its output in `ls`; bash opens stream 22 and runs nothing
    for (const line of ["22>ls ", "22> @ ", "<> --output= echo 22> src/a.txt-o "]) {
      expect([line, readCommand(line, where).action]).toEqual([line, "unknown"]);
      expect(lex(line).opaque).toBe(true);
    }
    expect(lex("echo hi 2>out.txt").opaque).toBe(false);
    expect(lex("echo hi >&22").opaque).toBe(false);
  });
});
