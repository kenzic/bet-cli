import fs from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";

const README_NAME = "readme.md";
const PREVIEW_LENGTH = 500;
/** READMEs are read into memory and their summary is stored in the index. */
export const MAX_README_BYTES = 256 * 1024;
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

/**
 * Reads a README as text, or returns undefined when it is not a plain file
 * that can be read. Project folders hold content the user did not write, so:
 *
 * - a symlink is refused: it could point at any file the user can read, and
 *   its text would end up in the index and in front of AI agents;
 * - a named pipe or device is never read, and opening one must not block;
 * - at most MAX_README_BYTES are read.
 *
 * The file type is checked on the opened descriptor rather than on the path,
 * so the file cannot be swapped between the check and the read.
 */
async function readReadmeFile(readmePath: string): Promise<string | undefined> {
  // Windows defines neither flag, so the check there is lstat before opening.
  const noFollow: number = fsConstants.O_NOFOLLOW ?? 0;
  const nonBlock: number = fsConstants.O_NONBLOCK ?? 0;

  let handle: FileHandle;
  try {
    if (noFollow === 0 && !(await fs.lstat(readmePath)).isFile()) {
      return undefined;
    }
    handle = await fs.open(
      readmePath,
      fsConstants.O_RDONLY | noFollow | nonBlock,
    );
  } catch {
    return undefined;
  }

  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return undefined;
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_README_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

export async function readReadmeContent(
  projectPath: string,
  options?: { full?: boolean },
): Promise<string | undefined> {
  const readmePath = await readReadmePath(projectPath);
  if (!readmePath) return undefined;

  const raw = await readReadmeFile(readmePath);
  if (raw === undefined) return undefined;
  const content = raw.replace(HTML_TAG_REGEX, "");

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

  const raw = await readReadmeFile(readmePath);
  if (raw === undefined) return undefined;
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
