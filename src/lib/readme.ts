import fs from "node:fs/promises";
import path from "node:path";

const README_NAME = "readme.md";
const PREVIEW_LENGTH = 500;
// Real tags (<div>, </p>, <img .../>) and comments, but not a bare "<" in prose.
const HTML_TAG_REGEX = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^<>]*>/g;

/**
 * Finds the project's README.md regardless of filename case (the scanner
 * matches case-insensitively, so this must too on case-sensitive filesystems).
 */
export async function readReadmePath(
  projectPath: string,
): Promise<string | undefined> {
  let entries: string[];
  try {
    entries = await fs.readdir(projectPath);
  } catch {
    return undefined;
  }
  const name =
    entries.find((entry) => entry === "README.md") ??
    entries.find((entry) => entry.toLowerCase() === README_NAME);
  return name ? path.join(projectPath, name) : undefined;
}

export async function readReadmeContent(
  projectPath: string,
  options?: { full?: boolean },
): Promise<string | undefined> {
  const readmePath = await readReadmePath(projectPath);
  if (!readmePath) return undefined;

  const content = (await fs.readFile(readmePath, "utf8")).replace(
    HTML_TAG_REGEX,
    "",
  );

  if (options?.full || content.length <= PREVIEW_LENGTH) {
    return content;
  }
  return `${content.slice(0, PREVIEW_LENGTH)}...`;
}

export async function readReadmeDescription(
  projectPath: string,
): Promise<string | undefined> {
  const readmePath = await readReadmePath(projectPath);
  if (!readmePath) return undefined;

  const raw = await fs.readFile(readmePath, "utf8");
  const lines = raw.split(/\r?\n/);

  let title: string | undefined;
  let paragraph: string[] = [];
  let inCodeBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }

    if (inCodeBlock) continue;

    if (!title && trimmed.startsWith("#")) {
      title = trimmed.replace(/^#+\s*/, "").trim();
      continue;
    }

    if (title) {
      if (trimmed.length === 0) {
        if (paragraph.length > 0) break;
        continue;
      }
      if (trimmed.startsWith("#")) {
        if (paragraph.length > 0) break;
        continue;
      }
      paragraph.push(trimmed);
    }
  }

  const description = paragraph.join(" ").trim();
  if (description) return description;
  return title || undefined;
}
