import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mockExecFile = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({
  execFile: mockExecFile,
}));

vi.mock("node:util", () => ({
  promisify: (fn: (...args: unknown[]) => Promise<{ stdout: string; stderr: string }>) => fn,
}));

/** The arguments and options of the only git call made. */
function gitCall(): { args: string[]; options: { timeout?: number } } {
  expect(mockExecFile).toHaveBeenCalledTimes(1);
  const [command, args, options] = mockExecFile.mock.calls[0];
  expect(command).toBe("git");
  return { args, options };
}

describe("git", () => {
  beforeEach(() => {
    mockExecFile.mockReset();
    vi.resetModules();
  });

  describe("getFirstCommitDate", () => {
    it("returns first commit date when git succeeds", async () => {
      mockExecFile.mockResolvedValueOnce({ stdout: "2020-01-15T10:00:00Z\n", stderr: "" });
      const { getFirstCommitDate } = await import("../src/lib/git.js");
      const result = await getFirstCommitDate("/some/repo");
      expect(result).toBe("2020-01-15T10:00:00Z");
    });

    it("returns undefined when git fails", async () => {
      mockExecFile.mockRejectedValueOnce(new Error("not a repo"));
      const { getFirstCommitDate } = await import("../src/lib/git.js");
      const result = await getFirstCommitDate("/not/repo");
      expect(result).toBeUndefined();
    });

    it("never asks git to verify signatures, which would run the repo's gpg program", async () => {
      mockExecFile.mockResolvedValueOnce({ stdout: "", stderr: "" });
      const { getFirstCommitDate } = await import("../src/lib/git.js");
      await getFirstCommitDate("/repo");
      const { args } = gitCall();
      expect(args).toContain("log.showSignature=false");
      expect(args).toContain("--no-show-signature");
    });
  });

  describe("getDirtyStatus", () => {
    it("returns true when porcelain output non-empty", async () => {
      mockExecFile.mockResolvedValueOnce({ stdout: " M file\n", stderr: "" });
      const { getDirtyStatus } = await import("../src/lib/git.js");
      const result = await getDirtyStatus("/repo");
      expect(result).toBe(true);
    });

    it("returns false when porcelain output empty", async () => {
      mockExecFile.mockResolvedValueOnce({ stdout: "", stderr: "" });
      const { getDirtyStatus } = await import("../src/lib/git.js");
      const result = await getDirtyStatus("/repo");
      expect(result).toBe(false);
    });

    it("returns undefined when git fails", async () => {
      mockExecFile.mockRejectedValueOnce(new Error("not a repo"));
      const { getDirtyStatus } = await import("../src/lib/git.js");
      const result = await getDirtyStatus("/repo");
      expect(result).toBeUndefined();
    });

    it("switches off fsmonitor, hooks and nested repositories, and sets a timeout", async () => {
      mockExecFile.mockResolvedValueOnce({ stdout: "", stderr: "" });
      const { getDirtyStatus } = await import("../src/lib/git.js");
      await getDirtyStatus("/repo");
      const { args, options } = gitCall();
      expect(args).toEqual(
        expect.arrayContaining([
          "--no-optional-locks",
          "core.fsmonitor=false",
          "core.hooksPath=/dev/null",
          "--ignore-submodules=all",
        ]),
      );
      // Options that apply to git itself must come before -C and the subcommand.
      expect(args.indexOf("core.fsmonitor=false")).toBeLessThan(args.indexOf("-C"));
      expect(args.slice(args.indexOf("-C"), args.indexOf("-C") + 3)).toEqual([
        "-C",
        "/repo",
        "status",
      ]);
      expect(options.timeout).toBeGreaterThan(0);
    });
  });

  // Decided from the filesystem alone: asking git would mean running it in a
  // folder that may not be trusted.
  describe("isInsideGitRepo", () => {
    let tmp: string;

    beforeEach(() => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bet-git-"));
    });

    afterEach(() => {
      fs.rmSync(tmp, { recursive: true, force: true });
    });

    it("is true for a folder holding .git and for folders below it", async () => {
      fs.mkdirSync(path.join(tmp, "repo", ".git"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "repo", "docs", "guide"), { recursive: true });
      const { isInsideGitRepo } = await import("../src/lib/git.js");
      expect(await isInsideGitRepo(path.join(tmp, "repo"))).toBe(true);
      expect(await isInsideGitRepo(path.join(tmp, "repo", "docs", "guide"))).toBe(true);
    });

    it("is true when .git is a file, as in a worktree or submodule", async () => {
      fs.mkdirSync(path.join(tmp, "worktree"));
      fs.writeFileSync(path.join(tmp, "worktree", ".git"), "gitdir: /elsewhere\n");
      const { isInsideGitRepo } = await import("../src/lib/git.js");
      expect(await isInsideGitRepo(path.join(tmp, "worktree"))).toBe(true);
    });

    it("is false when no parent holds .git", async () => {
      fs.mkdirSync(path.join(tmp, "plain"));
      const { isInsideGitRepo } = await import("../src/lib/git.js");
      expect(await isInsideGitRepo(path.join(tmp, "plain"))).toBe(false);
    });

    it("is false for a folder merely laid out like a bare repository", async () => {
      const bare = path.join(tmp, "bare-layout");
      fs.mkdirSync(path.join(bare, "objects"), { recursive: true });
      fs.mkdirSync(path.join(bare, "refs"));
      fs.writeFileSync(path.join(bare, "HEAD"), "ref: refs/heads/main\n");
      fs.writeFileSync(path.join(bare, "config"), "[core]\n\tbare = false\n\tworktree = .\n");
      const { isInsideGitRepo } = await import("../src/lib/git.js");
      expect(await isInsideGitRepo(bare)).toBe(false);
    });

    it("never runs git", async () => {
      fs.mkdirSync(path.join(tmp, "repo", ".git"), { recursive: true });
      const { isInsideGitRepo } = await import("../src/lib/git.js");
      await isInsideGitRepo(path.join(tmp, "repo"));
      await isInsideGitRepo(tmp);
      expect(mockExecFile).not.toHaveBeenCalled();
    });
  });
});
