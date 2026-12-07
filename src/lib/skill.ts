import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeAbsolute } from "../utils/paths.js";

export const SKILL_NAME = "bet";

/**
 * The skill folder shipped with this package (`skills/bet`). Resolved from
 * this module's location, so it works from both `src/lib` and `dist/lib`, and
 * always matches the installed version of bet.
 */
export function getBundledSkillDir(): string {
  return fileURLToPath(new URL(`../../skills/${SKILL_NAME}`, import.meta.url));
}

export async function readBundledSkill(): Promise<string> {
  return fs.readFile(path.join(getBundledSkillDir(), "SKILL.md"), "utf8");
}

export type SkillInstallTarget = {
  /** Install into `<cwd>/.claude/skills` instead of the user's home. */
  project?: boolean;
  /** Install into `<dir>/bet`, for agents with a different skills directory. */
  dir?: string;
};

/** Resolves the folder `bet skill install` writes to (the `bet` folder itself). */
export function resolveSkillInstallDir(
  target: SkillInstallTarget = {},
  cwd: string = process.cwd(),
  home: string = os.homedir(),
): string {
  if (target.dir) return path.join(normalizeAbsolute(target.dir), SKILL_NAME);
  return path.join(target.project ? cwd : home, ".claude", "skills", SKILL_NAME);
}

export type SkillInstallResult = {
  status: "installed" | "updated" | "unchanged";
  dir: string;
  /** Files written, relative to `dir`. */
  written: string[];
};

/** Thrown when an installed copy differs and `force` was not given. */
export class SkillConflictError extends Error {
  constructor(
    readonly dir: string,
    readonly files: string[],
  ) {
    super(
      `The skill installed at ${dir} differs from this version of bet (${files.join(", ")}).`,
    );
    this.name = "SkillConflictError";
  }
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

async function readIfExists(file: string): Promise<Buffer | undefined> {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Copies the bundled skill into `targetDir`. Files already identical are left
 * alone; files that differ are only overwritten with `force`, so local edits
 * are never discarded silently. Extra files in `targetDir` are left untouched.
 */
export async function installSkill(
  targetDir: string,
  options: { force?: boolean } = {},
): Promise<SkillInstallResult> {
  const sourceDir = getBundledSkillDir();
  const toWrite: { rel: string; content: Buffer }[] = [];
  const conflicts: string[] = [];
  let anyExisting = false;

  for (const rel of await listFiles(sourceDir)) {
    const [content, existing] = await Promise.all([
      fs.readFile(path.join(sourceDir, rel)),
      readIfExists(path.join(targetDir, rel)),
    ]);
    if (existing !== undefined) anyExisting = true;
    if (existing !== undefined && content.equals(existing)) continue;
    if (existing !== undefined) conflicts.push(rel);
    toWrite.push({ rel, content });
  }

  if (toWrite.length === 0) {
    return { status: "unchanged", dir: targetDir, written: [] };
  }
  if (conflicts.length > 0 && !options.force) {
    throw new SkillConflictError(targetDir, conflicts);
  }

  for (const { rel, content } of toWrite) {
    const dest = path.join(targetDir, rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, content);
  }
  return {
    status: anyExisting ? "updated" : "installed",
    dir: targetDir,
    written: toWrite.map((file) => file.rel),
  };
}
