import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type {
  AppConfig,
  Config,
  Project,
  ProjectsConfig,
  RootConfig,
} from "./types.js";
import { normalizeAbsolute } from "../utils/paths.js";

const CONFIG_DIR = process.env.XDG_CONFIG_HOME
  ? path.join(process.env.XDG_CONFIG_HOME, "bet")
  : path.join(os.homedir(), ".config", "bet");

const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");
const PROJECTS_PATH = path.join(CONFIG_DIR, "projects.json");

export function getConfigPath(): string {
  return CONFIG_PATH;
}

export function getProjectsPath(): string {
  return PROJECTS_PATH;
}

function rootConfigFor(rootPath: string, name?: string): RootConfig {
  const abs = normalizeAbsolute(rootPath);
  return { path: abs, name: name?.trim() || path.basename(abs) };
}

function normalizeRoots(parsedRoots: unknown): RootConfig[] {
  if (!Array.isArray(parsedRoots)) return [];
  const result: RootConfig[] = [];
  for (const r of parsedRoots) {
    if (typeof r === "string") {
      result.push(rootConfigFor(r));
    } else if (r && typeof r === "object" && "path" in r && typeof r.path === "string") {
      const name = "name" in r && typeof r.name === "string" ? r.name : undefined;
      result.push(rootConfigFor(r.path, name));
    }
  }
  return result;
}

function normalizeIgnores(parsed: unknown): string[] | undefined {
  if (!Array.isArray(parsed)) return undefined;
  return parsed.filter((x): x is string => typeof x === "string");
}

function normalizeSlugParentFolders(parsed: unknown): string[] | undefined {
  if (!Array.isArray(parsed)) return undefined;
  const list = parsed
    .filter((x): x is string => typeof x === "string" && x.trim() !== "")
    .map((x) => x.trim());
  return list.length === 0 ? undefined : list;
}

/** Used for `ignoredPaths` and `trustedPaths`: absolute paths, or undefined when empty. */
function normalizePathList(parsed: unknown): string[] | undefined {
  if (!Array.isArray(parsed)) return undefined;
  const list = parsed
    .filter((x): x is string => typeof x === "string")
    .map((x) => normalizeAbsolute(x));
  return list.length === 0 ? undefined : list;
}

function normalizeEditor(parsed: unknown): string | undefined {
  if (typeof parsed !== "string") return undefined;
  const trimmed = parsed.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/**
 * Reads a JSON object from disk. A missing or empty file yields `undefined`.
 * Unreadable or malformed files throw: silently falling back to defaults
 * would let the next write clobber the user's real configuration.
 */
async function readJsonObject(
  filePath: string,
): Promise<Record<string, unknown> | undefined> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (raw.trim() === "") return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not parse ${filePath}: ${reason}. Fix or remove the file and try again.`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Expected a JSON object in ${filePath}.`);
  }
  return parsed as Record<string, unknown>;
}

async function readAppConfig(): Promise<AppConfig> {
  const parsed = await readJsonObject(CONFIG_PATH);
  if (!parsed) return { version: 1, roots: [] };

  const editor = normalizeEditor(parsed.editor);
  const ignores = normalizeIgnores(parsed.ignores);
  const ignoredPaths = normalizePathList(parsed.ignoredPaths);
  const trustedPaths = normalizePathList(parsed.trustedPaths);
  const slugParentFolders = normalizeSlugParentFolders(parsed.slugParentFolders);
  return {
    version: typeof parsed.version === "number" ? parsed.version : 1,
    roots: normalizeRoots(parsed.roots),
    ...(editor !== undefined && { editor }),
    ...(ignores !== undefined && { ignores }),
    ...(ignoredPaths !== undefined && { ignoredPaths }),
    ...(trustedPaths !== undefined && { trustedPaths }),
    ...(slugParentFolders !== undefined && { slugParentFolders }),
  };
}

async function readProjectsConfig(): Promise<ProjectsConfig> {
  const parsed = await readJsonObject(PROJECTS_PATH);
  if (!parsed) return { projects: {} };

  const projects =
    parsed.projects && typeof parsed.projects === "object"
      ? (parsed.projects as Record<string, Project>)
      : {};
  return {
    projects,
    ...(typeof parsed.updatedAt === "string" && { updatedAt: parsed.updatedAt }),
  };
}

function normalizeProjectRootName(
  project: { root: string; rootName?: string },
  roots: RootConfig[],
): string {
  if (project.rootName?.trim()) return project.rootName.trim();
  const matched = roots.find((r) => r.path === project.root);
  if (matched) return matched.name;
  return path.basename(project.root);
}

export async function readConfig(): Promise<Config> {
  const [appConfig, projectsConfig] = await Promise.all([
    readAppConfig(),
    readProjectsConfig(),
  ]);
  const projects: Record<string, Project> = {};
  for (const [id, p] of Object.entries(projectsConfig.projects)) {
    // Drop the legacy `group` field, superseded by `rootName`.
    const { group: _group, ...rest } = p as Project & { group?: string };
    projects[id] = { ...rest, rootName: normalizeProjectRootName(p, appConfig.roots) };
  }
  return {
    ...appConfig,
    projects,
    ...(projectsConfig.updatedAt !== undefined && {
      updatedAt: projectsConfig.updatedAt,
    }),
  };
}

// The index lists every project path and README summary on the machine, so
// it is readable by the user only.
export const CONFIG_DIR_MODE = 0o700;
export const CONFIG_FILE_MODE = 0o600;

/** Creates the config directory if needed and makes it private. */
export async function ensureConfigDir(): Promise<string> {
  await fs.mkdir(CONFIG_DIR, { recursive: true, mode: CONFIG_DIR_MODE });
  // mkdir leaves an existing directory's mode alone; tighten older installs.
  await fs.chmod(CONFIG_DIR, CONFIG_DIR_MODE).catch(() => {});
  return CONFIG_DIR;
}

/**
 * Writes JSON through a temp file renamed into place, so a reader (or a
 * second `bet` running at the same moment, such as the scheduled update)
 * never sees a half-written file.
 *
 * If the file is a symlink, for example into a dotfiles repository, the file
 * it points to is replaced and the link is kept.
 */
async function writeJson(filePath: string, value: unknown): Promise<void> {
  await ensureConfigDir();
  const target = await fs.realpath(filePath).catch(() => filePath);
  const temp = `${target}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(value, null, 2), {
      encoding: "utf8",
      mode: CONFIG_FILE_MODE,
    });
    await fs.rename(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

export async function writeConfig(config: Config): Promise<void> {
  const appConfig: AppConfig = {
    version: config.version,
    roots: config.roots,
    ...(config.editor !== undefined && { editor: config.editor }),
    ...(config.ignores !== undefined && { ignores: config.ignores }),
    ...(config.ignoredPaths !== undefined && { ignoredPaths: config.ignoredPaths }),
    ...(config.trustedPaths !== undefined && { trustedPaths: config.trustedPaths }),
    ...(config.slugParentFolders !== undefined && {
      slugParentFolders: config.slugParentFolders,
    }),
  };
  const projectsConfig: ProjectsConfig = {
    projects: config.projects,
    ...(config.updatedAt !== undefined && { updatedAt: config.updatedAt }),
  };
  await Promise.all([
    writeJson(CONFIG_PATH, appConfig),
    writeJson(PROJECTS_PATH, projectsConfig),
  ]);
}

export function resolveRoots(inputRoots: RootConfig[]): RootConfig[] {
  const seen = new Set<string>();
  const resolved: RootConfig[] = [];
  for (const root of inputRoots) {
    const normalized = rootConfigFor(root.path, root.name);
    if (!seen.has(normalized.path)) {
      seen.add(normalized.path);
      resolved.push(normalized);
    }
  }
  return resolved;
}
