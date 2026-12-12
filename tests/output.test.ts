import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emitSelection } from "../src/utils/output.js";
import type { Project } from "../src/lib/types.js";

const makeProject = (overrides: Partial<Project>): Project => ({
  id: "/root/a",
  slug: "a",
  name: "a",
  path: "/path/to/project",
  root: "/root",
  rootName: "root",
  hasGit: true,
  hasReadme: true,
  auto: { lastIndexedAt: new Date().toISOString() },
  ...overrides,
});

describe("output", () => {
  let writeSpy: ReturnType<typeof vi.spyOn>;
  const stdout = () => writeSpy.mock.calls.map((c) => c[0]).join("");

  beforeEach(() => {
    vi.stubEnv("BET_EVAL", undefined);
    vi.stubEnv("BET_NAV_FILE", undefined);
    writeSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    writeSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("writes path only when printOnly is true", () => {
    const project = makeProject({ path: "/my/project" });
    emitSelection(project, { printOnly: true });
    expect(writeSpy).toHaveBeenCalledWith("/my/project\n");
  });

  it("writes path only when there is no shell integration", () => {
    vi.stubEnv("BET_EVAL", "0");
    const project = makeProject({ path: "/my/project" });
    emitSelection(project, {});
    expect(writeSpy).toHaveBeenCalledWith("/my/project\n");
  });

  // The current `bet` shell function: the selection goes to a private file
  // it created, and nothing is printed for the shell to interpret.
  describe("with the shell function (BET_NAV_FILE)", () => {
    let tmp: string;
    let navFile: string;

    beforeEach(() => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bet-output-"));
      navFile = path.join(tmp, "bet-nav.abc123");
      fs.writeFileSync(navFile, "");
      vi.stubEnv("BET_NAV_FILE", navFile);
    });

    afterEach(() => {
      fs.rmSync(tmp, { recursive: true, force: true });
    });

    const navigation = () => fs.readFileSync(navFile, "utf8");

    it("writes the folder and an empty onEnter, NUL-terminated, and prints nothing", () => {
      emitSelection(makeProject({ path: "/my/project" }), {});
      expect(navigation()).toBe("/my/project\0\0");
      expect(writeSpy).not.toHaveBeenCalled();
    });

    it("writes the folder name as it is, whatever characters it holds", () => {
      const hostile = "/code/__BET_EVAL__$(touch pwned)/`id`/it's\nnew line";
      emitSelection(makeProject({ path: hostile }), {});
      expect(navigation()).toBe(`${hostile}\0\0`);
      expect(writeSpy).not.toHaveBeenCalled();
    });

    it("includes onEnter as the second field", () => {
      emitSelection(makeProject({ path: "/my/project", user: { onEnter: "nvm use" } }), {});
      expect(navigation()).toBe("/my/project\0nvm use\0");
    });

    it("omits onEnter when noEnter is true", () => {
      emitSelection(makeProject({ path: "/my/project", user: { onEnter: "nvm use" } }), {
        noEnter: true,
      });
      expect(navigation()).toBe("/my/project\0\0");
    });

    it("drops NUL from onEnter so it cannot end the field early", () => {
      emitSelection(makeProject({ path: "/p", user: { onEnter: "echo a\0; echo b" } }), {});
      expect(navigation()).toBe("/p\0echo a; echo b\0");
    });

    it("prints the path and leaves the file alone when printOnly is true", () => {
      emitSelection(makeProject({ path: "/my/project" }), { printOnly: true });
      expect(navigation()).toBe("");
      expect(writeSpy).toHaveBeenCalledWith("/my/project\n");
    });

    it("takes precedence over BET_EVAL from an older function", () => {
      vi.stubEnv("BET_EVAL", "1");
      emitSelection(makeProject({ path: "/my/project" }), {});
      expect(navigation()).toBe("/my/project\0\0");
      expect(stdout()).toBe("");
    });

    it("never creates a file at the path it was given", () => {
      const missing = path.join(tmp, "not-created-by-the-shell");
      vi.stubEnv("BET_NAV_FILE", missing);
      emitSelection(makeProject({ path: "/my/project" }), {});
      expect(fs.existsSync(missing)).toBe(false);
      expect(writeSpy).toHaveBeenCalledWith("/my/project\n");
    });

    it.skipIf(process.platform === "win32")("never writes through a symlink", () => {
      const target = path.join(tmp, "someone-elses-file");
      fs.writeFileSync(target, "keep me");
      const link = path.join(tmp, "bet-nav.link");
      fs.symlinkSync(target, link);
      vi.stubEnv("BET_NAV_FILE", link);

      emitSelection(makeProject({ path: "/my/project" }), {});

      expect(fs.readFileSync(target, "utf8")).toBe("keep me");
      expect(writeSpy).toHaveBeenCalledWith("/my/project\n");
    });
  });

  // The function printed by bet 0.4.1 and earlier, still loaded in shells
  // that have not restarted. See src/utils/legacy-shell.ts.
  describe("with the old shell function (BET_EVAL=1)", () => {
    beforeEach(() => {
      vi.stubEnv("BET_EVAL", "1");
    });

    it("writes __BET_EVAL__ cd snippet when there is no onEnter", () => {
      emitSelection(makeProject({ path: "/my/project" }), {});
      expect(stdout()).toBe("__BET_EVAL__cd '/my/project'");
    });

    it("single-quotes the path so shell metacharacters are not evaluated", () => {
      const project = makeProject({ path: "/code/$(touch pwned)/`id`/it's" });
      emitSelection(project, {});
      expect(stdout()).toBe("__BET_EVAL__cd '/code/$(touch pwned)/`id`/it'\\''s'");
    });

    it("includes onEnter in the snippet", () => {
      const project = makeProject({
        path: "/my/project",
        user: { onEnter: "npm run dev" },
      });
      emitSelection(project, {});
      expect(stdout()).toBe("__BET_EVAL__cd '/my/project'\nnpm run dev");
    });

    it("omits onEnter when noEnter is true", () => {
      const project = makeProject({
        path: "/my/project",
        user: { onEnter: "npm run dev" },
      });
      emitSelection(project, { noEnter: true });
      expect(stdout()).not.toContain("npm run dev");
    });
  });
});
