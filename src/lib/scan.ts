import path from "node:path";
import fg from "fast-glob";
import { ProjectCandidate } from "./types.js";
import { isSubpath } from "../utils/paths.js";
import { isInsideGitRepo } from "./git.js";

const README_PATTERNS = ["**/README.md", "**/readme.txt"];

/** Escapes glob syntax so a folder name is matched literally. */
function escapeGlob(value: string): string {
  return value.replace(/[\\()[\]{}*?!+@|^$]/g, "\\$&");
}

/**
 * Glob patterns that keep the scan out of the ignored paths under `root`:
 * each folder and everything below it. Without these, `bet ignore add` only
 * hid a project from the index after its folder had been walked anyway.
 */
function ignoredPathPatterns(root: string, ignoredPaths: string[]): string[] {
  const patterns: string[] = [];
  for (const ignored of ignoredPaths) {
    if (!isSubpath(ignored, root)) continue;
    const relative = path.relative(root, ignored).split(path.sep).join("/");
    const escaped = escapeGlob(relative);
    patterns.push(escaped, `${escaped}/**`);
  }
  return patterns;
}

function addCandidate(
  map: Map<string, ProjectCandidate>,
  projectPath: string,
  root: string,
  flags: Partial<Pick<ProjectCandidate, "hasGit" | "hasReadme">>,
): void {
  const existing = map.get(projectPath);
  const base: ProjectCandidate = existing ?? {
    path: projectPath,
    root,
    hasGit: false,
    hasReadme: false,
  };

  const next: ProjectCandidate = {
    ...base,
    ...flags,
  };

  if (existing && root.length > existing.root.length) {
    next.root = root;
  }

  map.set(projectPath, next);
}

export async function scanRoots(
  roots: string[],
  ignores: string[],
  ignoredPaths: string[] = [],
): Promise<ProjectCandidate[]> {
  const candidates = new Map<string, ProjectCandidate>();

  // Exclude .git/** from ignores when scanning for .git directories
  const gitIgnores = ignores.filter((pattern) => pattern !== "**/.git/**");

  for (const root of roots) {
    if (ignoredPaths.includes(root)) continue;
    const skipIgnoredPaths = ignoredPathPatterns(root, ignoredPaths);

    const gitMatches = await fg("**/.git", {
      cwd: root,
      dot: true,
      onlyDirectories: false,
      onlyFiles: false,
      followSymbolicLinks: false,
      ignore: [...gitIgnores, ...skipIgnoredPaths],
      // One folder that cannot be read must not fail the whole update.
      suppressErrors: true,
    });

    // Matches are relative to `root`, so the containing dir is always inside it.
    for (const match of gitMatches) {
      addCandidate(candidates, path.dirname(path.join(root, match)), root, {
        hasGit: true,
      });
    }

    const readmeMatches = await fg(README_PATTERNS, {
      cwd: root,
      dot: true,
      onlyFiles: true,
      followSymbolicLinks: false,
      ignore: [...ignores, ...skipIgnoredPaths],
      caseSensitiveMatch: false,
      suppressErrors: true,
    });

    for (const match of readmeMatches) {
      addCandidate(candidates, path.dirname(path.join(root, match)), root, {
        hasReadme: true,
      });
    }
  }

  const list = Array.from(candidates.values());
  list.sort((a, b) => a.path.length - b.path.length);

  const filtered: ProjectCandidate[] = [];
  for (const candidate of list) {
    const nested = filtered.some((kept) =>
      isSubpath(candidate.path, kept.path),
    );
    if (!nested) {
      filtered.push(candidate);
    }
  }

  // Candidates found via README may still live inside a parent git repo.
  for (const candidate of filtered) {
    if (!candidate.hasGit && (await isInsideGitRepo(candidate.path))) {
      candidate.hasGit = true;
    }
  }

  return filtered;
}
