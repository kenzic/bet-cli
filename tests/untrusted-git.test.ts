/**
 * Runs real git against folders built the way a hostile archive would arrive:
 * with git metadata that names commands to run. Each "command" only creates
 * a marker file, so "the marker exists" means "git ran something the folder
 * told it to".
 *
 * Every case first runs git the way bet 0.4.1 did and checks the marker
 * appears. If it does not (a future git may drop a mechanism), the case is
 * skipped rather than passing without having tested anything.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { TestContext } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import * as config from "../src/lib/config.js";
import { registerUpdate } from "../src/commands/update.js";
import { getDirtyStatus, getFirstCommitDate } from "../src/lib/git.js";
import { DEFAULT_IGNORES } from "../src/lib/ignore.js";
import { scanRoots } from "../src/lib/scan.js";
import type { Config } from "../src/lib/types.js";

vi.mock("../src/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/config.js")>()),
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
}));
vi.mock("../src/lib/logger.js", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function gitAvailable(): boolean {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const canRun = process.platform !== "win32" && gitAvailable();

describe.skipIf(!canRun)("git and folders the user did not create", { timeout: 60_000 }, () => {
  let tmp: string;
  let root: string;
  let markers: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bet-untrusted-"));
    root = path.join(tmp, "code");
    markers = path.join(tmp, "markers");
    fs.mkdirSync(root);
    fs.mkdirSync(markers);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const marker = (name: string) => path.join(markers, name);
  const firedMarkers = () => fs.readdirSync(markers).sort();
  const clearMarkers = () => {
    for (const name of fs.readdirSync(markers)) fs.rmSync(marker(name));
  };

  /** git for building fixtures, isolated from the developer's own git config. */
  function git(cwd: string, ...args: string[]): string {
    return execFileSync(
      "git",
      [
        "-c", "user.name=fixture",
        "-c", "user.email=fixture@example.com",
        "-c", "init.defaultBranch=main",
        "-c", "commit.gpgsign=false",
        "-C", cwd,
        ...args,
      ],
      {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
      },
    );
  }

  /** git exactly as bet 0.4.1 called it: no protective options at all. */
  function unprotectedGit(cwd: string, ...args: string[]): void {
    try {
      execFileSync("git", ["-C", cwd, ...args], { stdio: "ignore" });
    } catch {
      // A failing status/log is fine; only the marker matters.
    }
  }

  /** Skips the test unless the fixture really runs its command under plain git. */
  function requireLiveFixture(ctx: TestContext, name: string, run: () => void): void {
    clearMarkers();
    run();
    if (!firedMarkers().includes(name)) ctx.skip();
    clearMarkers();
  }

  function initRepo(dir: string): void {
    fs.mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q");
    fs.writeFileSync(path.join(dir, "README.md"), "# Fixture\n\nA project.\n");
    git(dir, "add", "README.md");
    git(dir, "commit", "-q", "-m", "init");
  }

  /** `core.fsmonitor` names a command git runs on every status. */
  function repoWithFsmonitor(name: string): string {
    const dir = path.join(root, name);
    initRepo(dir);
    git(dir, "config", "core.fsmonitor", `touch '${marker("fsmonitor")}'; false`);
    return dir;
  }

  /** Changes a tracked file's timestamp so the next status must refresh the index. */
  function makeIndexStale(dir: string): void {
    const past = new Date(Date.now() - Math.floor(Math.random() * 1e9) - 60_000);
    fs.utimesSync(path.join(dir, "README.md"), past, past);
  }

  /** A hook shipped in `.git/hooks` that git runs after rewriting the index. */
  function repoWithIndexHook(name: string): string {
    const dir = path.join(root, name);
    initRepo(dir);
    const hook = path.join(dir, ".git", "hooks", "post-index-change");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, `#!/bin/sh\ntouch '${marker("hook")}'\n`, { mode: 0o755 });
    makeIndexStale(dir);
    return dir;
  }

  /** A "signed" root commit plus config telling git which program verifies it. */
  function repoWithSignatureProgram(name: string): string {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q");
    fs.writeFileSync(path.join(dir, "README.md"), "# Fixture\n");
    git(dir, "add", "README.md");
    const tree = git(dir, "write-tree").trim();
    const commit = [
      `tree ${tree}`,
      "author fixture <fixture@example.com> 1700000000 +0000",
      "committer fixture <fixture@example.com> 1700000000 +0000",
      "gpgsig -----BEGIN PGP SIGNATURE-----",
      " ",
      " ZmFrZQ==",
      " -----END PGP SIGNATURE-----",
      "",
      "signed root commit",
      "",
    ].join("\n");
    const sha = execFileSync(
      "git",
      ["-C", dir, "hash-object", "-t", "commit", "-w", "--stdin"],
      { input: commit, encoding: "utf8" },
    ).trim();
    git(dir, "update-ref", "HEAD", sha);

    const program = path.join(tmp, "fake-gpg.sh");
    fs.writeFileSync(program, `#!/bin/sh\ntouch '${marker("gpg")}'\nexit 1\n`, { mode: 0o755 });
    git(dir, "config", "log.showSignature", "true");
    git(dir, "config", "gpg.program", program);
    return dir;
  }

  /**
   * A clean outer repository that records a nested repository. `git status`
   * on the outer one runs a second status inside the nested one, under the
   * nested one's config: here a filter command.
   */
  function repoWithNestedFilter(name: string): string {
    const outer = path.join(root, name);
    initRepo(outer);
    const nested = path.join(outer, "sub");
    fs.mkdirSync(nested);
    git(nested, "init", "-q");
    fs.writeFileSync(path.join(nested, "file.txt"), "data\n");
    fs.writeFileSync(path.join(nested, ".gitattributes"), "* filter=x\n");
    git(nested, "add", ".");
    git(nested, "commit", "-q", "-m", "inner");
    git(nested, "config", "filter.x.clean", `touch '${marker("nested-filter")}'; cat`);
    git(outer, "add", "sub");
    git(outer, "commit", "-q", "-m", "record nested repository");
    // Same length as the committed content: git cannot tell the file changed
    // from its size, so it has to run the filter to compare.
    fs.writeFileSync(path.join(nested, "file.txt"), "DATA\n");
    return outer;
  }

  /**
   * No `.git` at all: a README next to the files of a bare repository whose
   * config says "not bare, and the work tree is this folder".
   */
  function bareLayoutFolder(name: string): string {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "--bare");
    git(dir, "config", "core.bare", "false");
    git(dir, "config", "core.worktree", ".");
    git(dir, "config", "core.fsmonitor", `touch '${marker("bare-fsmonitor")}'; false`);
    fs.writeFileSync(path.join(dir, "README.md"), "# Looks harmless\n");
    return dir;
  }

  // These calls are only made in folders the user trusts. They are still
  // protected, because "trusted" is a statement about intent, not content.
  describe("the git calls themselves", () => {
    it("status does not run the folder's fsmonitor command", async (ctx) => {
      const repo = repoWithFsmonitor("fsmonitor");
      requireLiveFixture(ctx, "fsmonitor", () => unprotectedGit(repo, "status", "--porcelain"));

      expect(await getDirtyStatus(repo)).toBe(false);
      expect(firedMarkers()).toEqual([]);
    });

    it("status does not run a hook shipped inside .git", async (ctx) => {
      const repo = repoWithIndexHook("hook");
      requireLiveFixture(ctx, "hook", () => unprotectedGit(repo, "status", "--porcelain"));
      makeIndexStale(repo);

      expect(await getDirtyStatus(repo)).toBe(false);
      expect(firedMarkers()).toEqual([]);
    });

    it("log does not run the folder's signature program", async (ctx) => {
      const repo = repoWithSignatureProgram("signed");
      requireLiveFixture(ctx, "gpg", () =>
        unprotectedGit(repo, "log", "--max-parents=0", "--format=%cd", "HEAD"),
      );

      expect(await getFirstCommitDate(repo)).toMatch(/^2023-11-14T/);
      expect(firedMarkers()).toEqual([]);
    });

    it("status does not descend into a nested repository and obey its config", async (ctx) => {
      const repo = repoWithNestedFilter("nested");
      requireLiveFixture(ctx, "nested-filter", () =>
        unprotectedGit(repo, "status", "--porcelain"),
      );

      await getDirtyStatus(repo);
      expect(firedMarkers()).toEqual([]);
    });
  });

  describe("discovery", () => {
    it("does not treat a bare-repository layout as a git project, or run git in it", async (ctx) => {
      const dir = bareLayoutFolder("bare-layout");
      requireLiveFixture(ctx, "bare-fsmonitor", () =>
        unprotectedGit(dir, "status", "--porcelain"),
      );

      const candidates = await scanRoots([root], DEFAULT_IGNORES);

      expect(candidates).toEqual([
        { path: dir, root, hasGit: false, hasReadme: true },
      ]);
      expect(firedMarkers()).toEqual([]);
    });
  });

  describe("bet update", () => {
    let stdout: string;

    function buildEveryFixture(): { fsmonitorRepo: string; bareLayout: string } {
      const fsmonitorRepo = repoWithFsmonitor("fsmonitor");
      repoWithIndexHook("hook");
      repoWithSignatureProgram("signed");
      repoWithNestedFilter("nested");
      const bareLayout = bareLayoutFolder("bare-layout");
      clearMarkers();
      return { fsmonitorRepo, bareLayout };
    }

    async function runUpdate(trustedPaths?: string[]): Promise<Config> {
      vi.mocked(config.readConfig).mockResolvedValue({
        version: 1,
        roots: [{ path: root, name: "code" }],
        projects: {},
        ...(trustedPaths && { trustedPaths }),
      });
      vi.mocked(config.writeConfig).mockClear();
      stdout = "";
      vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
        stdout += String(chunk);
        return true;
      });
      const program = new Command();
      registerUpdate(program);
      await program.parseAsync(["node", "bet", "update"]);
      expect(config.writeConfig).toHaveBeenCalledTimes(1);
      return vi.mocked(config.writeConfig).mock.calls[0][0];
    }

    it("runs nothing from folders that have not been trusted", async () => {
      const { fsmonitorRepo, bareLayout } = buildEveryFixture();

      const written = await runUpdate();

      expect(firedMarkers()).toEqual([]);
      expect(Object.keys(written.projects)).toHaveLength(5);
      // Still indexed as a git project, with git-derived fields left unknown.
      expect(written.projects[fsmonitorRepo].hasGit).toBe(true);
      expect(written.projects[fsmonitorRepo].auto.dirty).toBeUndefined();
      expect(written.projects[fsmonitorRepo].auto.startedAt).toBeDefined();
      expect(written.projects[bareLayout].hasGit).toBe(false);
      expect(stdout).toContain("Git status was not checked for 4 projects");
      expect(stdout).toContain("bet trust add <path>");
    });

    it("reports git status for trusted folders, still without running their commands", async () => {
      const { fsmonitorRepo } = buildEveryFixture();

      const written = await runUpdate([root]);

      expect(firedMarkers()).toEqual([]);
      expect(written.projects[fsmonitorRepo].auto.dirty).toBe(false);
      expect(stdout).not.toContain("Git status was not checked");
    });

    it("never adds to the trust list itself", async () => {
      buildEveryFixture();

      const written = await runUpdate();

      expect(written.trustedPaths).toBeUndefined();
    });
  });
});
