// Context-gated `@` file mentions and fail-closed workspace confinement for coding chats.
// Adversarial cases verify that traversal, escaping symlinks, absolute/home/drive paths, hidden
// environment/secret files, and missing workspace roots are strictly rejected.
import { describe, expect, it } from "vitest";
import {
  AT_FILES_MAX_RESULTS,
  fileMentionAt,
  isSafeWorkspaceFile,
  isSecretFilePath,
  matchWorkspaceFiles,
  putFileMention,
  sanitizeWorkspaceFiles,
  type WorkspaceFileCandidate,
} from "./atFiles";

const WORKSPACE = "/Users/dev/projects/manut-ai";

describe("context-gated @ trigger for coding chats", () => {
  it("triggers at start of text, start of line, or after whitespace", () => {
    expect(fileMentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(fileMentionAt("@src/app.ts", 11)).toEqual({ start: 0, query: "src/app.ts" });
    expect(fileMentionAt("check @README.md", 16)).toEqual({ start: 6, query: "README.md" });
    expect(fileMentionAt("first line\n@apps/desktop/src/keys.ts", 36)).toEqual({
      start: 11,
      query: "apps/desktop/src/keys.ts",
    });
    expect(fileMentionAt("check\t@package.json", 19)).toEqual({ start: 6, query: "package.json" });
  });

  it("never fires inside emails, URLs, scoped paths, code spans, or traversal queries", () => {
    // Emails
    expect(fileMentionAt("email alice@example.com", 23)).toBeNull();
    expect(fileMentionAt("a@b", 3)).toBeNull();
    expect(fileMentionAt("@alice@example.com", 18)).toBeNull();
    // URLs
    expect(fileMentionAt("https://user@example.com/repo", 29)).toBeNull();
    expect(fileMentionAt("https://example.com/@handle", 27)).toBeNull();
    expect(fileMentionAt("@https://example.com", 20)).toBeNull();
    // Paths & scoped packages
    expect(fileMentionAt("node_modules/@manut/ui-kit", 26)).toBeNull();
    expect(fileMentionAt("see ~/foo@bar/baz", 17)).toBeNull();
    expect(fileMentionAt("src/file@2x.png", 15)).toBeNull();
    // After whitespace closes the token
    expect(fileMentionAt("@README.md explain", 18)).toBeNull();
    // Inside inline code or fenced code block
    expect(fileMentionAt("run `@src/app.ts", 16)).toBeNull();
    expect(fileMentionAt("```ts\n@src/app.ts", 17)).toBeNull();
    // Adversarial traversal / root / home / drive queries do not even open the trigger
    expect(fileMentionAt("@../etc/passwd", 14)).toBeNull();
    expect(fileMentionAt("@/etc/passwd", 12)).toBeNull();
    expect(fileMentionAt("@~/.ssh/id_rsa", 14)).toBeNull();
    expect(fileMentionAt("@C:\\Windows\\win.ini", 19)).toBeNull();
    expect(fileMentionAt("@a/../../secret", 15)).toBeNull();
  });
});

describe("fail-closed workspace confinement and secret exclusion", () => {
  it("fails closed when workspace root is missing, relative, or malformed", () => {
    const candidates = ["README.md", "src/index.ts"];
    expect(sanitizeWorkspaceFiles(null, candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("   ", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("relative/folder", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("/Users/dev/../etc", candidates)).toEqual([]);
    expect(sanitizeWorkspaceFiles("/Users/dev\0/proj", candidates)).toEqual([]);
  });

  it("allows strictly relative non-secret files inside the opened folder", () => {
    const ok = [
      "README.md",
      "apps/desktop/src/sessions/SessionView.tsx",
      "apps/desktop/src/chat/box/keys.ts",
      ".env.example",
      ".env.sample",
      ".env.template",
      "docs/guide.md",
      { path: "src/linked-inside.ts", isSymlink: true, realPath: `${WORKSPACE}/src/real.ts` },
    ] satisfies WorkspaceFileCandidate[];

    expect(sanitizeWorkspaceFiles(WORKSPACE, ok)).toEqual([
      "README.md",
      "apps/desktop/src/sessions/SessionView.tsx",
      "apps/desktop/src/chat/box/keys.ts",
      ".env.example",
      ".env.sample",
      ".env.template",
      "docs/guide.md",
      "src/linked-inside.ts",
    ]);
  });

  it("rejects .. traversal, absolute paths, drive letters, tilde paths, NUL/control bytes, and .git", () => {
    const bad = [
      "../outside.ts",
      "src/../../etc/passwd",
      "..\\windows.ini",
      "/etc/passwd",
      `${WORKSPACE}/README.md`,
      "//server/share/file.ts",
      "~/Documents/secret.txt",
      "C:/Users/dev/file.ts",
      "D:file.ts",
      "src//double.ts",
      "./src/dot.ts",
      "src/./dot.ts",
      "src/trailing/",
      "src/nul\0byte.ts",
      "src/ctrl\nline.ts",
      ".git/config",
      "apps/.GIT/HEAD",
      "node_modules/pkg/index.js",
    ];
    for (const candidate of bad) {
      expect(isSafeWorkspaceFile(WORKSPACE, candidate), candidate).toBe(false);
    }
    expect(sanitizeWorkspaceFiles(WORKSPACE, bad)).toEqual([]);
  });

  it("rejects symlinks escaping the workspace root, prefix-spoofed sibling folders, and unverified symlinks", () => {
    const adversarial: WorkspaceFileCandidate[] = [
      // Escapes directly to /etc/passwd
      { path: "src/link-etc.ts", isSymlink: true, realPath: "/etc/passwd" },
      // Prefix spoof: sibling directory sharing workspace prefix (`/Users/dev/projects/manut-ai-secret/key.txt`)
      { path: "src/link-sibling.ts", isSymlink: true, realPath: `${WORKSPACE}-secret/key.txt` },
      // Symlink pointing to workspace root itself (not a file inside it)
      { path: "src/link-root", isSymlink: true, realPath: WORKSPACE },
      // Symlink with traversal inside realPath
      { path: "src/link-trav.ts", isSymlink: true, realPath: `${WORKSPACE}/src/../../outside.ts` },
      // Symlink marked as symlink with missing realPath (fail closed!)
      { path: "src/link-unknown.ts", isSymlink: true },
      // Symlink inside workspace pointing to a secret file (.env)
      { path: "src/link-env.txt", isSymlink: true, realPath: `${WORKSPACE}/.env` },
      // Symlink inside workspace pointing to .git/config
      { path: "src/link-git.txt", isSymlink: true, realPath: `${WORKSPACE}/.git/config` },
    ];
    expect(sanitizeWorkspaceFiles(WORKSPACE, adversarial)).toEqual([]);
  });

  it("rejects hidden environment files, credentials, private keys, and secret-bearing paths", () => {
    // Assemble synthetic token shape at runtime so no secret-looking literal appears in test source.
    const syntheticSecretPath = `src/${["sk", "ant", "api03", "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0u1v2w3x4"].join("-")}.txt`;
    const secrets = [
      ".env",
      ".ENV",
      ".env.local",
      ".env.production",
      ".env.development",
      ".env.staging",
      ".env.test",
      ".env.example.local",
      "apps/api/.env",
      "apps/api/.dev.vars",
      "apps/api/.dev.vars.local",
      ".envrc",
      ".npmrc",
      ".pypirc",
      ".netrc",
      ".pgpass",
      ".htpasswd",
      ".ssh/id_rsa",
      ".aws/credentials",
      ".gnupg/secring.gpg",
      ".kube/config",
      "certs/server.pem",
      "certs/private.key",
      "keys/signing.p12",
      "keys/app.pfx",
      "keys/id_ed25519",
      "config/credentials.json",
      "config/service-account-prod.json",
      "config/secrets.yaml",
      "config/secrets.json",
      syntheticSecretPath,
    ];
    for (const p of secrets) {
      expect(isSecretFilePath(p) || !isSafeWorkspaceFile(WORKSPACE, p), p).toBe(true);
      expect(isSafeWorkspaceFile(WORKSPACE, p), p).toBe(false);
    }
    expect(sanitizeWorkspaceFiles(WORKSPACE, secrets)).toEqual([]);
  });

  it("ranks matches within the bounded limit and refuses unsafe queries or insertions", () => {
    const many = Array.from({ length: 30 }, (_, i) => `src/file-${String(i).padStart(2, "0")}.ts`);
    const top = matchWorkspaceFiles(WORKSPACE, [...many, ".env", "../escape.ts"], "", ["src/file-09.ts"]);
    expect(top).toHaveLength(AT_FILES_MAX_RESULTS);
    expect(top[0]).toBe("src/file-09.ts");
    expect(top).not.toContain(".env");
    expect(top).not.toContain("../escape.ts");

    expect(matchWorkspaceFiles(WORKSPACE, many, "../etc")).toEqual([]);
    expect(matchWorkspaceFiles(WORKSPACE, many, "/etc/passwd")).toEqual([]);
    expect(matchWorkspaceFiles(WORKSPACE, many, "file-12")).toEqual(["src/file-12.ts"]);

    // Safe insertion replaces @query cleanly and preserves surrounding text
    expect(putFileMention("inspect @fil please", 8, 12, "src/file-12.ts", WORKSPACE)).toEqual({
      text: "inspect @src/file-12.ts please",
      caret: 24,
    });
    // Unsafe path insertion is refused (returns null)
    expect(putFileMention("inspect @", 8, 9, "../secret.txt", WORKSPACE)).toBeNull();
    expect(putFileMention("inspect @", 8, 9, ".env", WORKSPACE)).toBeNull();
  });
});
