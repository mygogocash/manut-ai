// Context-gated `@` file mentions and fail-closed workspace confinement for coding chats.
// Covers Unicode/Thai/CJK/spaced filenames, Windows workspace roots, prefix-gated Enter defaults,
// and adversarial traversal/control/secret filename rejections.
import { describe, expect, it } from "vitest";
import {
  AT_FILES_MAX_RESULTS,
  defaultActiveFileIndex,
  fileMentionAt,
  isSafeWorkspaceFile,
  isSecretFilePath,
  matchSanitizedWorkspaceFiles,
  matchWorkspaceFiles,
  putFileMention,
  sanitizeWorkspaceFiles,
} from "./atFiles";

const WORKSPACE = "/Users/dev/projects/manut-ai";
const WIN_WORKSPACE = "C:\\Users\\dev\\projects\\manut-ai";

describe("context-gated @ trigger for coding chats", () => {
  it("triggers at start of text, start of line, or after whitespace, including Thai, CJK, and quoted spaced names", () => {
    expect(fileMentionAt("@", 1)).toEqual({ start: 0, query: "", quoted: false });
    expect(fileMentionAt("@src/app.ts", 11)).toEqual({ start: 0, query: "src/app.ts", quoted: false });
    expect(fileMentionAt("check @README.md", 16)).toEqual({ start: 6, query: "README.md", quoted: false });
    expect(fileMentionAt("first line\n@apps/desktop/src/keys.ts", 36)).toEqual({
      start: 11,
      query: "apps/desktop/src/keys.ts",
      quoted: false,
    });
    expect(fileMentionAt("check\t@package.json", 19)).toEqual({ start: 6, query: "package.json", quoted: false });
    // Thai (with combining vowels & tone marks), Japanese, Korean, Chinese
    expect(fileMentionAt("ดู @รายการราคา.csv", 18)).toEqual({ start: 3, query: "รายการราคา.csv", quoted: false });
    expect(fileMentionAt("ดู @บันทึกสินค้า", 16)).toEqual({ start: 3, query: "บันทึกสินค้า", quoted: false });
    expect(fileMentionAt("@設計書.md", 7)).toEqual({ start: 0, query: "設計書.md", quoted: false });
    expect(fileMentionAt("@설정파일.ts", 8)).toEqual({ start: 0, query: "설정파일.ts", quoted: false });
    expect(fileMentionAt("@说明文档.md", 8)).toEqual({ start: 0, query: "说明文档.md", quoted: false });
    // Quoted mention with spaces
    expect(fileMentionAt('check @"docs/ราคา 2026', 22)).toEqual({ start: 6, query: "docs/ราคา 2026", quoted: true });
    expect(fileMentionAt('@"My Report', 11)).toEqual({ start: 0, query: "My Report", quoted: true });
  });

  it("never fires inside emails, URLs, scoped paths, code spans, or traversal queries", () => {
    expect(fileMentionAt("email alice@example.com", 23)).toBeNull();
    expect(fileMentionAt("a@b", 3)).toBeNull();
    expect(fileMentionAt("@alice@example.com", 18)).toBeNull();
    expect(fileMentionAt("https://user@example.com/repo", 29)).toBeNull();
    expect(fileMentionAt("https://example.com/@handle", 27)).toBeNull();
    expect(fileMentionAt("@https://example.com", 20)).toBeNull();
    expect(fileMentionAt("node_modules/@manut/ui-kit", 26)).toBeNull();
    expect(fileMentionAt("see ~/foo@bar/baz", 17)).toBeNull();
    expect(fileMentionAt("src/file@2x.png", 15)).toBeNull();
    expect(fileMentionAt("@README.md explain", 18)).toBeNull();
    expect(fileMentionAt("run `@src/app.ts", 16)).toBeNull();
    expect(fileMentionAt("```ts\n@src/app.ts", 17)).toBeNull();
    expect(fileMentionAt("@../etc/passwd", 14)).toBeNull();
    expect(fileMentionAt("@/etc/passwd", 12)).toBeNull();
    expect(fileMentionAt("@~/.ssh/id_rsa", 14)).toBeNull();
    expect(fileMentionAt("@C:\\Windows\\win.ini", 19)).toBeNull();
    expect(fileMentionAt("@a/../../secret", 15)).toBeNull();
  });
});

describe("fail-closed workspace confinement and secret exclusion", () => {
  it("fails closed when workspace root is missing, relative, or malformed, and accepts POSIX and Windows roots", () => {
    const candidates = ["README.md", "src/index.ts"];
    expect(sanitizeWorkspaceFiles(null, candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("   ", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("relative/folder", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("/Users/dev/../etc", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("/Users/dev\0/proj", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("C:", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("C:\\", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("\\\\server\\share", candidates)).toEqual([]);

    expect(sanitizeWorkspaceFiles(WORKSPACE, candidates)).toEqual(candidates);
    expect(sanitizeWorkspaceFiles(WIN_WORKSPACE, candidates)).toEqual(candidates);
    expect(sanitizeWorkspaceFiles("C:/Users/dev/projects/manut-ai", candidates)).toEqual(candidates);
  });

  it("allows strictly relative non-secret files including Thai, CJK, and spaced names", () => {
    const ok = [
      "README.md",
      "apps/desktop/src/sessions/SessionView.tsx",
      "docs/รายการราคา 2026.csv",
      "docs/設計書.md",
      "docs/설정 파일.ts",
      "docs/说明.md",
      "notes/My Report.txt",
    ];
    expect(sanitizeWorkspaceFiles(WORKSPACE, ok)).toEqual(ok);
  });

  it("rejects traversal, absolute/home/drive paths, C0/C1/bidi controls, .git, and node_modules", () => {
    const bad = [
      "../outside.ts",
      "src/../../etc/passwd",
      "..\\windows.ini",
      "/etc/passwd",
      `${WORKSPACE}/README.md`,
      "//server/share/file.ts",
      "~/Documents/note.txt",
      "C:/Users/dev/file.ts",
      "D:file.ts",
      "src//double.ts",
      "./src/dot.ts",
      "src/./dot.ts",
      "src/trailing/",
      "src/nul\0byte.ts",
      "src/ctrl\nline.ts",
      "src/c1\u0085char.ts",
      "src/bidi\u202eenv.txt",
      "src/bidi\u2066iso.txt",
      ".git/config",
      "apps/.GIT/HEAD",
      "node_modules/pkg/index.js",
    ];
    for (const candidate of bad) {
      expect(isSafeWorkspaceFile(WORKSPACE, candidate), candidate).toBe(false);
    }
    expect(sanitizeWorkspaceFiles(WORKSPACE, bad)).toEqual([]);
  });

  it("rejects every secret, environment, key, and credential filename pattern", () => {
    const syntheticTokenPath = `src/${["sk", "ant", "api03", "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0u1v2w3x4"].join("-")}.txt`;
    const blocked = [
      ".env",
      ".ENV",
      ".env.example",
      ".env.local",
      ".env-local",
      ".env_prod",
      ".env.production",
      ".envrc",
      "apps/api/.env",
      "apps/api/.dev.vars",
      "apps/api/.dev.vars.local",
      "apps/api/.dev.vars-prod",
      ".git-credentials",
      "config/credentials.json",
      "config/credentials.yml",
      "config/my-credential-file.txt",
      "id_rsa",
      "keys/id_ed25519",
      "keys/id_ed25519_work",
      "keys/id_ecdsa",
      "keys/id_dsa",
      "certs/server.pem",
      "certs/server.pem.bak",
      "certs/private.key",
      "certs/private.key.bak",
      "certs/AuthKey.p8",
      "keys/signing.p12",
      "keys/app.pfx",
      "keys/store.jks",
      "keys/app.keystore",
      "secrets/prod.json",
      "ops/secrets/tokens.yaml",
      "credentials/oauth.json",
      "config/credentials/gcp.json",
      "config/secrets.toml",
      "config/secrets.yaml",
      "config/secrets.json",
      "config/app-secret.txt",
      ".npmrc",
      ".netrc",
      ".pypirc",
      ".docker/config.json",
      "sub/.docker/config.json",
      ".ssh/config",
      ".aws/config",
      "config/service-account-prod.json",
      syntheticTokenPath,
    ];
    for (const p of blocked) {
      expect(isSecretFilePath(p) || !isSafeWorkspaceFile(WORKSPACE, p), p).toBe(true);
      expect(isSafeWorkspaceFile(WORKSPACE, p), p).toBe(false);
    }
    expect(sanitizeWorkspaceFiles(WORKSPACE, blocked)).toEqual([]);
  });

  it("ranks matches within limit, quotes spaced paths on insertion, and defaults Enter selection only for prefix matches", () => {
    const many = Array.from({ length: 30 }, (_, i) => `src/file-${String(i).padStart(2, "0")}.ts`);
    const top = matchWorkspaceFiles(WORKSPACE, [...many, ".env", "../escape.ts"], "", ["src/file-09.ts"]);
    expect(top).toHaveLength(AT_FILES_MAX_RESULTS);
    expect(top[0]).toBe("src/file-09.ts");

    expect(matchWorkspaceFiles(WORKSPACE, many, "../etc")).toEqual([]);
    expect(matchWorkspaceFiles(WORKSPACE, many, "/etc/passwd")).toEqual([]);

    // Pre-sanitized fast path matches identical results
    const safe = sanitizeWorkspaceFiles(WORKSPACE, ["src/keys.ts", "src/helper-render.ts", "docs/ราคา 2026.csv"]);
    expect(matchSanitizedWorkspaceFiles(safe, "ราคา")).toEqual(["docs/ราคา 2026.csv"]);

    // Default Enter selection: prefix of basename or path selects 0; empty or non-prefix fuzzy returns -1
    expect(defaultActiveFileIndex(["src/keys.ts"], "keys")).toBe(0);
    expect(defaultActiveFileIndex(["src/keys.ts"], "src/k")).toBe(0);
    expect(defaultActiveFileIndex(["docs/ราคา 2026.csv"], "ราคา")).toBe(0);
    expect(defaultActiveFileIndex(["src/keys.ts"], "")).toBe(-1);
    expect(defaultActiveFileIndex(["src/helper-render.ts"], "here")).toBe(-1);

    // Safe insertion: plain path vs quoted path with spaces
    expect(putFileMention("inspect @fil please", 8, 12, "src/file-12.ts", WORKSPACE)).toEqual({
      text: "inspect @src/file-12.ts please",
      caret: 24,
    });
    expect(putFileMention("ดู @ราคา ต่อ", 3, 8, "docs/ราคา 2026.csv", WORKSPACE)).toEqual({
      text: 'ดู @"docs/ราคา 2026.csv" ต่อ',
      caret: 25,
    });
    expect(putFileMention('ดู @"ราคา 2026" ต่อ', 3, 14, "docs/ราคา 2026.csv", WORKSPACE, true)).toEqual({
      text: 'ดู @"docs/ราคา 2026.csv" ต่อ',
      caret: 25,
    });
    // Unclosed @"query before a separate quoted string on the same line must not eat the later string
    expect(putFileMention('check @"My Rep and "other"', 6, 14, "notes/My Report.txt", WORKSPACE, true)).toEqual({
      text: 'check @"notes/My Report.txt" and "other"',
      caret: 29,
    });

    // Unsafe path insertion is refused
    expect(putFileMention("inspect @", 8, 9, "../secret.txt", WORKSPACE)).toBeNull();
    expect(putFileMention("inspect @", 8, 9, ".env", WORKSPACE)).toBeNull();
  });
});
