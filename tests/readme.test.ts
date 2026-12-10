import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import nodeFs from "node:fs";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import {
  MAX_README_BYTES,
  readReadmeContent,
  readReadmeDescription,
  readReadmePath,
} from "../src/lib/readme.js";

// Symlinks and named pipes need a POSIX filesystem to set up.
const isWindows = process.platform === "win32";

describe("readme", () => {
  let project: string;
  let outside: string;

  beforeEach(() => {
    const tmp = nodeFs.mkdtempSync(path.join(os.tmpdir(), "bet-readme-"));
    project = path.join(tmp, "project");
    outside = path.join(tmp, "outside");
    nodeFs.mkdirSync(project);
    nodeFs.mkdirSync(outside);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    nodeFs.rmSync(path.dirname(project), { recursive: true, force: true });
  });

  function withReadme(content: string, name = "README.md"): void {
    nodeFs.writeFileSync(path.join(project, name), content);
  }

  describe("readReadmePath", () => {
    // Listed names are stubbed: a case-insensitive filesystem cannot hold both.
    it("finds README.md regardless of filename case", async () => {
      vi.spyOn(fs, "readdir").mockResolvedValue(["src", "ReadMe.MD"] as never);
      expect(await readReadmePath("/p")).toBe(path.join("/p", "ReadMe.MD"));
    });

    it("prefers README.md when several casings exist", async () => {
      vi.spyOn(fs, "readdir").mockResolvedValue(["readme.md", "README.md"] as never);
      expect(await readReadmePath("/p")).toBe(path.join("/p", "README.md"));
    });

    it("returns undefined when the directory cannot be read", async () => {
      vi.spyOn(fs, "readdir").mockRejectedValue(new Error("EACCES"));
      expect(await readReadmePath("/p")).toBeUndefined();
    });
  });

  describe("readReadmeDescription", () => {
    it("returns title when only heading present", async () => {
      withReadme("# My Project\n");
      expect(await readReadmeDescription(project)).toBe("My Project");
    });

    it("returns first paragraph after title", async () => {
      withReadme("# Title\n\nFirst paragraph here.\n\nSecond.\n");
      expect(await readReadmeDescription(project)).toBe("First paragraph here.");
    });

    it("skips content inside code fences", async () => {
      withReadme("# Title\n\nReal paragraph.\n\n```\ncode block\n```\n\nAfter.\n");
      expect(await readReadmeDescription(project)).toBe("Real paragraph.");
    });

    it("returns undefined when no readme", async () => {
      expect(await readReadmeDescription(project)).toBeUndefined();
    });
  });

  describe("readReadmeContent", () => {
    it("strips HTML tags and comments", async () => {
      withReadme('<p align="center"><img src="logo.png"/></p>\n<!-- badge -->\n# Title');
      expect(await readReadmeContent(project, { full: true })).toBe("\n\n# Title");
    });

    it("keeps a bare < in prose instead of treating it as a tag", async () => {
      const text = "Requires node < 22.\n\nMore docs here.\n\n> A quote";
      withReadme(text);
      expect(await readReadmeContent(project, { full: true })).toBe(text);
    });

    it("truncates to a preview unless full is requested", async () => {
      withReadme("x".repeat(600));
      expect(await readReadmeContent(project)).toBe(`${"x".repeat(500)}...`);
      expect(await readReadmeContent(project, { full: true })).toHaveLength(600);
    });
  });

  // A project folder is content the user did not write. Its README must not
  // be able to pull in another file, hang the scan, or exhaust memory.
  describe("untrusted README files", () => {
    it.skipIf(isWindows)("does not follow a symlink to a file outside the project", async () => {
      const secret = path.join(outside, "secrets.txt");
      nodeFs.writeFileSync(secret, "# Secrets\n\nAPI_KEY=do-not-index-me\n");
      nodeFs.symlinkSync(secret, path.join(project, "README.md"));

      expect(await readReadmeDescription(project)).toBeUndefined();
      expect(await readReadmeContent(project, { full: true })).toBeUndefined();
    });

    it.skipIf(isWindows)("does not follow a symlink even to a file inside the project", async () => {
      nodeFs.writeFileSync(path.join(project, "notes.md"), "# Notes\n\nInside.\n");
      nodeFs.symlinkSync("notes.md", path.join(project, "README.md"));

      expect(await readReadmeDescription(project)).toBeUndefined();
    });

    it.skipIf(isWindows)(
      "returns at once for a named pipe instead of waiting for a writer",
      { timeout: 5_000 },
      async () => {
        execFileSync("mkfifo", [path.join(project, "README.md")]);

        expect(await readReadmeDescription(project)).toBeUndefined();
        expect(await readReadmeContent(project, { full: true })).toBeUndefined();
      },
    );

    it("ignores a directory named README.md", async () => {
      nodeFs.mkdirSync(path.join(project, "README.md"));
      expect(await readReadmeDescription(project)).toBeUndefined();
      expect(await readReadmeContent(project)).toBeUndefined();
    });

    it("reads at most MAX_README_BYTES of a huge file", async () => {
      withReadme("a".repeat(MAX_README_BYTES + 50_000));
      const content = await readReadmeContent(project, { full: true });
      expect(content).toHaveLength(MAX_README_BYTES);
    });
  });
});
