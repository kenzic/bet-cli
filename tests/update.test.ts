import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import {
  willOverrideRoots,
  projectSlug,
  registerUpdate,
  DEFAULT_SLUG_PARENT_FOLDERS,
} from "../src/commands/update.js";
import * as config from "../src/lib/config.js";
import { installUpdateCron, uninstallUpdateCron } from "../src/lib/cron.js";
import { scanRoots } from "../src/lib/scan.js";
import { computeMetadata } from "../src/lib/metadata.js";
import type { Config, RootConfig } from "../src/lib/types.js";

vi.mock("../src/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/config.js")>()),
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
}));
vi.mock("../src/lib/scan.js", () => ({ scanRoots: vi.fn() }));
vi.mock("../src/lib/cron.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/cron.js")>()),
  installUpdateCron: vi.fn(async () => ({ wrapperPath: "/w", logPath: "/l" })),
  uninstallUpdateCron: vi.fn(),
}));
vi.mock("../src/lib/metadata.js", () => ({
  computeMetadata: vi.fn(async () => ({ lastIndexedAt: "2026-01-01T00:00:00.000Z" })),
}));
vi.mock("../src/lib/logger.js", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const root = (path: string, name: string): RootConfig => ({ path, name });

describe("update", () => {
  describe("willOverrideRoots", () => {
    it("returns true when --roots provided and config has roots", () => {
      expect(
        willOverrideRoots(
          [root("/a", "a")],
          [root("/b", "b")],
        ),
      ).toBe(true);
    });

    it("returns false when --roots not provided", () => {
      expect(willOverrideRoots(undefined, [root("/b", "b")])).toBe(false);
    });

    it("returns false when config has no roots", () => {
      expect(willOverrideRoots([root("/a", "a")], [])).toBe(false);
    });

    it("returns false when neither provided nor config roots", () => {
      expect(willOverrideRoots(undefined, [])).toBe(false);
    });

    it("returns false when --roots matches configured roots in any order", () => {
      expect(
        willOverrideRoots(
          [root("/b", "b"), root("/a", "a")],
          [root("/a", "a"), root("/b", "custom")],
        ),
      ).toBe(false);
    });

    it("returns true when --roots is a subset or superset of configured roots", () => {
      expect(willOverrideRoots([root("/a", "a")], [root("/a", "a"), root("/b", "b")])).toBe(true);
      expect(willOverrideRoots([root("/a", "a"), root("/b", "b")], [root("/a", "a")])).toBe(true);
    });
  });

  describe("projectSlug", () => {
    it("uses parent name when path ends with default slugParentFolders (src, app)", () => {
      expect(projectSlug("/code/my-api/src", DEFAULT_SLUG_PARENT_FOLDERS)).toBe("my-api");
      expect(projectSlug("/code/my-api/app", DEFAULT_SLUG_PARENT_FOLDERS)).toBe("my-api");
    });

    it("uses basename when path does not end with default slugParentFolders", () => {
      expect(projectSlug("/code/my-api/other", DEFAULT_SLUG_PARENT_FOLDERS)).toBe("other");
      expect(projectSlug("/code/my-api", DEFAULT_SLUG_PARENT_FOLDERS)).toBe("my-api");
    });

    it("uses custom slugParentFolders when provided", () => {
      const custom = ["lib"];
      expect(projectSlug("/code/my-api/lib", custom)).toBe("my-api");
      expect(projectSlug("/code/my-api/src", custom)).toBe("src");
      expect(projectSlug("/code/my-api/app", custom)).toBe("app");
    });
  });

  describe("update command", () => {
    // Roots must exist on disk: update refuses to scan missing ones.
    const codeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bet-update-"));
    const projectPath = path.join(codeRoot, "api");

    afterAll(() => fs.rmSync(codeRoot, { recursive: true, force: true }));

    beforeEach(() => {
      vi.mocked(config.writeConfig).mockClear();
      vi.mocked(scanRoots).mockClear();
      vi.mocked(computeMetadata).mockClear();
      vi.mocked(installUpdateCron).mockClear();
      vi.mocked(uninstallUpdateCron).mockClear();
      vi.mocked(config.readConfig).mockReset();
      process.exitCode = undefined;
      vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      vi.mocked(scanRoots).mockResolvedValue([
        { path: projectPath, root: codeRoot, hasGit: true, hasReadme: false },
      ]);
    });

    async function runUpdate(args: string[]): Promise<Config> {
      const program = new Command();
      registerUpdate(program);
      await program.parseAsync(["node", "bet", "update", ...args]);
      expect(config.writeConfig).toHaveBeenCalledTimes(1);
      return vi.mocked(config.writeConfig).mock.calls[0][0];
    }

    it("preserves editor and other settings when rewriting the config", async () => {
      vi.mocked(config.readConfig).mockResolvedValue({
        version: 1,
        roots: [{ path: codeRoot, name: "work" }],
        editor: "code -n",
        ignores: ["**/tmp/**"],
        ignoredPaths: [path.join(codeRoot, "old")],
        slugParentFolders: ["src"],
        projects: {
          [projectPath]: {
            id: projectPath,
            slug: "api",
            name: "api",
            path: projectPath,
            root: codeRoot,
            rootName: "work",
            hasGit: true,
            hasReadme: false,
            auto: { lastIndexedAt: "2020-01-01T00:00:00.000Z" },
            user: { tags: ["backend"], onEnter: "nvm use" },
          },
        },
      });

      const written = await runUpdate([]);

      expect(written.editor).toBe("code -n");
      expect(written.ignores).toEqual(["**/tmp/**"]);
      expect(written.ignoredPaths).toEqual([path.join(codeRoot, "old")]);
      expect(written.slugParentFolders).toEqual(["src"]);
      expect(written.projects[projectPath].user).toEqual({
        tags: ["backend"],
        onEnter: "nvm use",
      });
      expect(written.projects[projectPath].rootName).toBe("work");
      expect(process.exitCode).toBeUndefined();
    });

    it("keeps configured root names when --roots repeats them, without prompting", async () => {
      vi.mocked(config.readConfig).mockResolvedValue({
        version: 1,
        roots: [{ path: codeRoot, name: "work" }],
        projects: {},
      });

      const written = await runUpdate(["--roots", codeRoot]);

      expect(written.roots).toEqual([{ path: codeRoot, name: "work" }]);
      expect(process.exitCode).toBeUndefined();
    });

    describe("git and trusted folders", () => {
      const stdout = () =>
        vi.mocked(process.stdout.write).mock.calls.map((c) => String(c[0])).join("");

      function givenTrustedPaths(trustedPaths?: string[]): void {
        vi.mocked(config.readConfig).mockResolvedValue({
          version: 1,
          roots: [{ path: codeRoot, name: "work" }],
          projects: {},
          ...(trustedPaths && { trustedPaths }),
        });
      }

      /** The `useGit` argument update passed when indexing the one project. */
      const useGitArgument = () => vi.mocked(computeMetadata).mock.calls[0][1];

      it("does not use git for a project in a folder that has not been trusted", async () => {
        givenTrustedPaths();

        const written = await runUpdate([]);

        expect(useGitArgument()).toBe(false);
        expect(written.projects[projectPath].hasGit).toBe(true);
        expect(stdout()).toContain("Git status was not checked for 1 project:");
      });

      it("uses git for a trusted project", async () => {
        givenTrustedPaths([projectPath]);

        await runUpdate([]);

        expect(useGitArgument()).toBe(true);
        expect(stdout()).not.toContain("Git status was not checked");
      });

      it("uses git for every project under a trusted root", async () => {
        givenTrustedPaths([codeRoot]);

        await runUpdate([]);

        expect(useGitArgument()).toBe(true);
      });

      it("does not treat a trusted sibling as trust for this project", async () => {
        givenTrustedPaths([path.join(codeRoot, "api-other"), path.join(codeRoot, "ap")]);

        await runUpdate([]);

        expect(useGitArgument()).toBe(false);
      });

      it("keeps the trust list when rewriting the config, and never extends it", async () => {
        givenTrustedPaths([path.join(codeRoot, "mine")]);

        const written = await runUpdate([]);

        expect(written.trustedPaths).toEqual([path.join(codeRoot, "mine")]);
      });
    });

    it("refuses a root that does not exist instead of emptying the index", async () => {
      vi.mocked(config.readConfig).mockResolvedValue({
        version: 1,
        roots: [{ path: codeRoot, name: "work" }],
        projects: {},
      });
      const missing = path.join(codeRoot, "typo");

      const program = new Command();
      registerUpdate(program);
      await program.parseAsync(["node", "bet", "update", "--roots", missing, "--force"]);

      expect(scanRoots).not.toHaveBeenCalled();
      expect(config.writeConfig).not.toHaveBeenCalled();
      expect(process.stderr.write).toHaveBeenCalledWith(
        expect.stringContaining(`Root folder not found: ${missing}`),
      );
      expect(process.exitCode).toBe(1);
    });

    it("passes ignored paths to the scan, so ignored folders are never walked", async () => {
      const ignored = path.join(codeRoot, "old");
      vi.mocked(config.readConfig).mockResolvedValue({
        version: 1,
        roots: [{ path: codeRoot, name: "work" }],
        ignoredPaths: [ignored],
        projects: {},
      });

      await runUpdate([]);

      expect(vi.mocked(scanRoots).mock.calls[0][2]).toEqual([ignored]);
    });

    it("keeps settings that changed while the scan was running", async () => {
      const before: Config = {
        version: 1,
        roots: [{ path: codeRoot, name: "work" }],
        projects: {},
      };
      const other = path.join(codeRoot, "other");
      vi.mocked(scanRoots).mockResolvedValue([
        { path: projectPath, root: codeRoot, hasGit: false, hasReadme: true },
        { path: other, root: codeRoot, hasGit: false, hasReadme: true },
      ]);
      // First read: before the scan. Second read: just before writing, after
      // `bet ignore add`, `bet trust add` and a hand edit in another terminal.
      vi.mocked(config.readConfig)
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce({
          ...before,
          editor: "nvim",
          ignoredPaths: [other],
          trustedPaths: [projectPath],
          projects: {
            [projectPath]: {
              id: projectPath,
              slug: "api",
              name: "api",
              path: projectPath,
              root: codeRoot,
              rootName: "work",
              hasGit: false,
              hasReadme: true,
              auto: { lastIndexedAt: "2020-01-01T00:00:00.000Z" },
              user: { onEnter: "nvm use" },
            },
          },
        });

      const written = await runUpdate([]);

      expect(written.editor).toBe("nvim");
      expect(written.ignoredPaths).toEqual([other]);
      expect(written.trustedPaths).toEqual([projectPath]);
      expect(Object.keys(written.projects)).toEqual([projectPath]);
      expect(written.projects[projectPath].user).toEqual({ onEnter: "nvm use" });
    });

    it.each(["0", "false"])(
      "--cron %s removes the schedule without running an update",
      async (value) => {
        vi.mocked(config.readConfig).mockResolvedValue({
          version: 1,
          roots: [{ path: codeRoot, name: "work" }],
          projects: {},
        });

        const program = new Command();
        registerUpdate(program);
        await program.parseAsync(["node", "bet", "update", "--cron", value]);

        expect(uninstallUpdateCron).toHaveBeenCalledTimes(1);
        expect(scanRoots).not.toHaveBeenCalled();
        expect(config.writeConfig).not.toHaveBeenCalled();
        expect(process.exitCode).toBeUndefined();
      },
    );

    it("--cron with a schedule still updates first, then installs it", async () => {
      vi.mocked(config.readConfig).mockResolvedValue({
        version: 1,
        roots: [{ path: codeRoot, name: "work" }],
        projects: {},
      });

      await runUpdate(["--cron", "2h"]);

      expect(scanRoots).toHaveBeenCalledTimes(1);
      expect(vi.mocked(installUpdateCron).mock.calls[0][0].schedule).toBe("2h");
    });

    it("rejects an invalid --cron value before scanning", async () => {
      vi.mocked(config.readConfig).mockResolvedValue({
        version: 1,
        roots: [{ path: codeRoot, name: "work" }],
        projects: {},
      });

      const program = new Command();
      registerUpdate(program);
      await program.parseAsync(["node", "bet", "update", "--cron", "90m"]);

      expect(scanRoots).not.toHaveBeenCalled();
      expect(config.writeConfig).not.toHaveBeenCalled();
      expect(process.stderr.write).toHaveBeenCalledWith(
        expect.stringContaining("Invalid minutes: 90"),
      );
      expect(process.exitCode).toBe(1);
    });
  });
});
