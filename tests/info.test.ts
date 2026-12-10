import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Command } from "commander";
import { registerInfo } from "../src/commands/info.js";
import { getDirtyStatus, isInsideGitRepo } from "../src/lib/git.js";
import { pickProjectBySlug } from "../src/ui/pick-project.js";
import type { Config, Project } from "../src/lib/types.js";

vi.mock("../src/lib/git.js", () => ({
  getDirtyStatus: vi.fn(),
  isInsideGitRepo: vi.fn(),
}));
vi.mock("../src/ui/pick-project.js", () => ({ pickProjectBySlug: vi.fn() }));

const project: Project = {
  id: "/code/api",
  slug: "api",
  name: "api",
  path: "/code/api",
  root: "/code",
  rootName: "code",
  hasGit: true,
  hasReadme: false,
  auto: { lastIndexedAt: "2026-01-01T00:00:00.000Z" },
};

// Runs the plain-text branch: stdin is not a terminal under the test runner.
describe("info command and git status", () => {
  let out: string;

  beforeEach(() => {
    out = "";
    vi.mocked(getDirtyStatus).mockReset().mockResolvedValue(true);
    vi.mocked(isInsideGitRepo).mockReset().mockResolvedValue(true);
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function runInfo(config: Partial<Config>, args: string[] = []): Promise<void> {
    vi.mocked(pickProjectBySlug).mockResolvedValue({
      project,
      config: { version: 1, roots: [{ path: "/code", name: "code" }], projects: {}, ...config },
    });
    const program = new Command();
    registerInfo(program);
    await program.parseAsync(["node", "bet", "info", "api", ...args]);
  }

  it("does not run git in a folder that has not been trusted", async () => {
    await runInfo({});

    expect(getDirtyStatus).not.toHaveBeenCalled();
    expect(out).toContain("Dirty: not checked");
    expect(out).toContain("bet trust add '/code/api'");
  });

  it("runs git status in a trusted folder", async () => {
    await runInfo({ trustedPaths: ["/code/api"] });

    expect(getDirtyStatus).toHaveBeenCalledWith("/code/api");
    expect(out).toContain("Dirty: yes");
    expect(out).not.toContain("bet trust add");
  });

  it("trusts a project through a trusted root", async () => {
    await runInfo({ trustedPaths: ["/code"] });

    expect(getDirtyStatus).toHaveBeenCalledWith("/code/api");
  });

  it("reports unknown, without a trust hint, when the folder is not a git project", async () => {
    vi.mocked(isInsideGitRepo).mockResolvedValue(false);

    await runInfo({});

    expect(getDirtyStatus).not.toHaveBeenCalled();
    expect(out).toContain("Dirty: unknown");
    expect(out).not.toContain("bet trust add");
  });

  it("--json prints the index entry without touching git", async () => {
    await runInfo({ trustedPaths: ["/code"] }, ["--json"]);

    expect(isInsideGitRepo).not.toHaveBeenCalled();
    expect(getDirtyStatus).not.toHaveBeenCalled();
    expect(JSON.parse(out)).toEqual(project);
  });
});
