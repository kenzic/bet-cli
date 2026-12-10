import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import {
  SkillConflictError,
  SkillSymlinkError,
  getBundledSkillDir,
  installSkill,
  readBundledSkill,
  resolveSkillInstallDir,
} from "../src/lib/skill.js";
import { registerSkill } from "../src/commands/skill.js";

const bundledSkill = fs.readFileSync(
  path.join(getBundledSkillDir(), "SKILL.md"),
  "utf8",
);

describe("skill lib", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bet-skill-"));
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("bundles the skill from the repo's skills/bet folder", async () => {
    expect(getBundledSkillDir()).toBe(path.resolve("skills", "bet"));
    expect(await readBundledSkill()).toMatch(/^---\nname: bet\n/);
  });

  describe("resolveSkillInstallDir", () => {
    it("defaults to the user's Claude Code skills directory", () => {
      expect(resolveSkillInstallDir({}, "/work/repo", "/home/me")).toBe(
        path.join("/home/me", ".claude", "skills", "bet"),
      );
    });

    it("uses the current directory with --project", () => {
      expect(resolveSkillInstallDir({ project: true }, "/work/repo", "/home/me")).toBe(
        path.join("/work/repo", ".claude", "skills", "bet"),
      );
    });

    it("uses <dir>/bet with --dir, expanding ~", () => {
      expect(resolveSkillInstallDir({ dir: "/opt/agent/skills" })).toBe(
        path.join("/opt/agent/skills", "bet"),
      );
      expect(resolveSkillInstallDir({ dir: "~/.agents/skills" })).toBe(
        path.join(os.homedir(), ".agents", "skills", "bet"),
      );
    });
  });

  describe("installSkill", () => {
    it("installs into an empty location, creating parent dirs", async () => {
      const target = path.join(tmp, "a", "b", "bet");
      const result = await installSkill(target);
      expect(result).toEqual({ status: "installed", dir: target, written: ["SKILL.md"] });
      expect(fs.readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe(bundledSkill);
    });

    it("reports unchanged when the installed copy is identical", async () => {
      await installSkill(tmp);
      expect(await installSkill(tmp)).toEqual({ status: "unchanged", dir: tmp, written: [] });
    });

    it("refuses to overwrite a copy that differs, without --force", async () => {
      fs.writeFileSync(path.join(tmp, "SKILL.md"), "my local edits");
      await expect(installSkill(tmp)).rejects.toThrow(SkillConflictError);
      expect(fs.readFileSync(path.join(tmp, "SKILL.md"), "utf8")).toBe("my local edits");
    });

    it("overwrites a differing copy with --force and keeps unrelated files", async () => {
      fs.writeFileSync(path.join(tmp, "SKILL.md"), "old version");
      fs.writeFileSync(path.join(tmp, "notes.md"), "mine");
      const result = await installSkill(tmp, { force: true });
      expect(result.status).toBe("updated");
      expect(fs.readFileSync(path.join(tmp, "SKILL.md"), "utf8")).toBe(bundledSkill);
      expect(fs.readFileSync(path.join(tmp, "notes.md"), "utf8")).toBe("mine");
    });

    it("leaves no temp files behind", async () => {
      await installSkill(tmp);
      expect(fs.readdirSync(tmp)).toEqual(["SKILL.md"]);
    });
  });

  // `bet skill install --project` writes into the current folder, which may
  // be a repository someone else prepared.
  describe.skipIf(process.platform === "win32")("installSkill and symbolic links", () => {
    let repo: string;
    let outside: string;
    let target: string;

    beforeEach(() => {
      repo = path.join(tmp, "repo");
      outside = path.join(tmp, "outside");
      target = path.join(repo, ".claude", "skills", "bet");
      fs.mkdirSync(repo);
      fs.mkdirSync(outside);
    });

    it("does not create a file where a dangling SKILL.md link points", async () => {
      fs.mkdirSync(target, { recursive: true });
      const planted = path.join(outside, "created-elsewhere.txt");
      fs.symlinkSync(planted, path.join(target, "SKILL.md"));

      await expect(installSkill(target, { containedIn: repo })).rejects.toThrow(SkillSymlinkError);
      expect(fs.existsSync(planted)).toBe(false);
    });

    it("does not overwrite the file a SKILL.md link points to, even with --force", async () => {
      fs.mkdirSync(target, { recursive: true });
      const victim = path.join(outside, "existing.txt");
      fs.writeFileSync(victim, "important");
      fs.symlinkSync(victim, path.join(target, "SKILL.md"));

      await expect(
        installSkill(target, { force: true, containedIn: repo }),
      ).rejects.toThrow(SkillSymlinkError);
      expect(fs.readFileSync(victim, "utf8")).toBe("important");
    });

    it("refuses a linked SKILL.md outside project installs too", async () => {
      const victim = path.join(outside, "existing.txt");
      fs.writeFileSync(victim, "important");
      fs.mkdirSync(target, { recursive: true });
      fs.symlinkSync(victim, path.join(target, "SKILL.md"));

      await expect(installSkill(target, { force: true })).rejects.toThrow(SkillSymlinkError);
      expect(fs.readFileSync(victim, "utf8")).toBe("important");
    });

    it.each([".claude", path.join(".claude", "skills"), path.join(".claude", "skills", "bet")])(
      "does not install outside the project when %s is a link",
      async (linked) => {
        fs.mkdirSync(path.dirname(path.join(repo, linked)), { recursive: true });
        fs.symlinkSync(outside, path.join(repo, linked));

        await expect(installSkill(target, { containedIn: repo })).rejects.toThrow(
          /leads outside/,
        );
        expect(fs.readdirSync(outside)).toEqual([]);
      },
    );

    it("installs into an ordinary project folder", async () => {
      const result = await installSkill(target, { containedIn: repo });
      expect(result.status).toBe("installed");
      expect(fs.readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe(bundledSkill);
    });

    it("still follows a skills folder the user linked themselves", async () => {
      const dotfiles = path.join(tmp, "dotfiles-skills");
      fs.mkdirSync(dotfiles);
      const home = path.join(tmp, "home-skills");
      fs.symlinkSync(dotfiles, home);

      const result = await installSkill(path.join(home, "bet"));

      expect(result.status).toBe("installed");
      expect(fs.existsSync(path.join(dotfiles, "bet", "SKILL.md"))).toBe(true);
    });
  });
});

describe("skill command", () => {
  let tmp: string;
  let out: string;
  let err: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bet-skill-cmd-"));
    out = "";
    err = "";
    process.exitCode = undefined;
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err += String(chunk);
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exitCode = undefined;
  });

  async function run(args: string[]): Promise<void> {
    const program = new Command().exitOverride();
    registerSkill(program);
    await program.parseAsync(["node", "bet", "skill", ...args]);
  }

  it("prints the skill by default", async () => {
    await run([]);
    expect(out).toBe(bundledSkill);
  });

  it("installs to --dir and reports the location", async () => {
    await run(["install", "--dir", tmp]);
    expect(out).toBe(`Installed the bet skill to ${path.join(tmp, "bet")}\n`);
    expect(fs.existsSync(path.join(tmp, "bet", "SKILL.md"))).toBe(true);
  });

  it("fails with a --force hint when the installed copy differs", async () => {
    fs.mkdirSync(path.join(tmp, "bet"));
    fs.writeFileSync(path.join(tmp, "bet", "SKILL.md"), "edited");
    await run(["install", "--dir", tmp]);
    expect(process.exitCode).toBe(1);
    expect(err).toContain("differs from this version of bet (SKILL.md)");
    expect(err).toContain("--force");
  });

  it.skipIf(process.platform === "win32")(
    "--project reports a planted link and writes nothing through it",
    async () => {
      const repo = path.join(tmp, "repo");
      const planted = path.join(tmp, "created-elsewhere.txt");
      fs.mkdirSync(path.join(repo, ".claude", "skills", "bet"), { recursive: true });
      fs.symlinkSync(planted, path.join(repo, ".claude", "skills", "bet", "SKILL.md"));
      vi.spyOn(process, "cwd").mockReturnValue(repo);

      await run(["install", "--project", "--force"]);

      expect(process.exitCode).toBe(1);
      expect(err).toContain("Refusing to install the skill");
      expect(err).toContain("is a symbolic link");
      expect(fs.existsSync(planted)).toBe(false);
    },
  );

  it("rejects --project together with --dir", async () => {
    await expect(run(["install", "--project", "--dir", tmp])).rejects.toThrow(
      /cannot be used with option '--dir/,
    );
  });
});
