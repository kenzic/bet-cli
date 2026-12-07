import path from "node:path";
import fg from "fast-glob";
import { ProjectCandidate } from "./types.js";
import { isSubpath } from "../utils/paths.js";
import { isInsideGitRepo } from "./git.js";

const README_PATTERNS = ["**/README.md", "**/readme.txt"];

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

export async function scanRoots(roots: string[], ignores: string[]): Promise<ProjectCandidate[]> {
  const candidates = new Map<string, ProjectCandidate>();

  // Exclude .git/** from ignores when scanning for .git directories
  const gitIgnores = ignores.filter((pattern) => pattern !== "**/.git/**");

  for (const root of roots) {
    const gitMatches = await fg("**/.git", {
      cwd: root,
      dot: true,
      onlyDirectories: false,
      onlyFiles: false,
      followSymbolicLinks: false,
      ignore: gitIgnores,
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
      ignore: ignores,
      caseSensitiveMatch: false,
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
