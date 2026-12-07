import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import {
  SkillConflictError,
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

  it("rejects --project together with --dir", async () => {
    await expect(run(["install", "--project", "--dir", tmp])).rejects.toThrow(
      /cannot be used with option '--dir/,
    );
  });
});
