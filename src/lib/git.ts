import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** A healthy `status` or `log` is far quicker; a stuck one must not stall the scan. */
const GIT_TIMEOUT_MS = 15_000;

/**
 * Switches off the ways a repository's own files can make `git status` and
 * `git log` run a command: the fsmonitor hook, hooks fired by an index
 * refresh, and the gpg program used to show signatures.
 *
 * This is a second layer. The first is that callers run git only in folders
 * the user trusts (see lib/trust.ts): these options do not cover everything a
 * repository's configuration can do. A clean/smudge filter, for one, still
 * runs.
 */
const HARDENING_OPTIONS = [
  "--no-pager",
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "log.showSignature=false",
];

async function runGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      [...HARDENING_OPTIONS, "-C", cwd, ...args],
      { encoding: "utf8", timeout: GIT_TIMEOUT_MS },
    );
    return stdout.trim();
  } catch {
    return null;
  }
}

/** Only call for a folder the user trusts: git obeys that folder's config. */
export async function getFirstCommitDate(
  cwd: string,
): Promise<string | undefined> {
  const output = await runGit(cwd, [
    "log",
    "--no-show-signature",
    "--max-parents=0",
    "--format=%cd",
    "--date=iso-strict",
    "HEAD",
  ]);
  return output || undefined;
}

/**
 * Only call for a folder the user trusts: git obeys that folder's config.
 *
 * Nested repositories are not inspected. `git status` would otherwise run a
 * second git inside each one, under that nested repository's configuration.
 */
export async function getDirtyStatus(
  cwd: string,
): Promise<boolean | undefined> {
  const output = await runGit(cwd, [
    "status",
    "--porcelain",
    "--ignore-submodules=all",
  ]);
  if (output === null) return undefined;
  return output.length > 0;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.lstat(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether `dir` is inside a git work tree, judged from the filesystem alone:
 * `dir` or one of its parents holds a `.git` entry.
 *
 * This deliberately does not ask git. Asking means running git in a folder
 * that may not be trusted, and git decides from that folder's contents what
 * counts as a repository (a folder laid out like a bare repository, say).
 */
export async function isInsideGitRepo(dir: string): Promise<boolean> {
  let current = path.resolve(dir);
  for (;;) {
    if (await exists(path.join(current, ".git"))) return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}
