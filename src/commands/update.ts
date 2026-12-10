import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { Command } from "commander";
import { readConfig, resolveRoots, writeConfig } from "../lib/config.js";
import { normalizeAbsolute } from "../utils/paths.js";
import {
  installUpdateCron,
  uninstallUpdateCron,
  parseCronSchedule,
  formatScheduleLabel,
} from "../lib/cron.js";
import { scanRoots } from "../lib/scan.js";
import { computeMetadata } from "../lib/metadata.js";
import { getEffectiveIgnores, isPathIgnored } from "../lib/ignore.js";
import { isPathTrusted } from "../lib/trust.js";
import { Config, Project, RootConfig } from "../lib/types.js";
import { log } from "../lib/logger.js";

export const DEFAULT_SLUG_PARENT_FOLDERS = ["src", "app"];
const DEFAULT_CRON_SCHEDULE = "1h";

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function parseRoots(value?: string): string[] | undefined {
  if (!value) return undefined;
  return value
    .split(",")
    .map((root) => root.trim())
    .filter(Boolean);
}

/** Builds root configs for --roots, keeping display names of roots already in config. */
function pathsToRootConfigs(
  paths: string[],
  configRoots: RootConfig[],
): RootConfig[] {
  return paths.map((p) => {
    const abs = normalizeAbsolute(p);
    const existing = configRoots.find((r) => r.path === abs);
    return { path: abs, name: existing?.name ?? path.basename(abs) };
  });
}

/**
 * True when --roots would replace a different, non-empty set of configured
 * roots. Re-passing the same roots (in any order) is not an override.
 */
export function willOverrideRoots(
  providedRootConfigs: RootConfig[] | undefined,
  configRoots: RootConfig[],
): boolean {
  if (providedRootConfigs === undefined || configRoots.length === 0) {
    return false;
  }
  const provided = new Set(providedRootConfigs.map((r) => r.path));
  const configured = new Set(configRoots.map((r) => r.path));
  return (
    provided.size !== configured.size ||
    [...provided].some((p) => !configured.has(p))
  );
}

export function projectSlug(
  pathName: string,
  slugParentFolders: string[],
): string {
  const folderName = path.basename(pathName);
  if (slugParentFolders.includes(folderName)) {
    return path.basename(path.dirname(pathName));
  }
  return folderName;
}

async function promptYesNo(
  question: string,
  defaultNo = true,
): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  return new Promise((resolve) => {
    const defaultHint = defaultNo ? "y/N" : "Y/n";
    rl.question(`${question} [${defaultHint}] `, (answer) => {
      rl.close();
      const trimmed = answer.trim().toLowerCase();
      if (!trimmed) {
        resolve(!defaultNo);
        return;
      }
      resolve(trimmed === "y" || trimmed === "yes");
    });
  });
}

/**
 * Roots that are missing or not directories. Scanning one would quietly drop
 * all of its projects (and their hand-edited metadata) from the index.
 */
export async function findMissingRoots(roots: RootConfig[]): Promise<string[]> {
  const missing: string[] = [];
  for (const root of roots) {
    const stat = await fs.stat(root.path).catch(() => undefined);
    if (!stat?.isDirectory()) missing.push(root.path);
  }
  return missing;
}

function formatRootPaths(roots: RootConfig[]): string {
  return roots.map((r) => r.path).join(", ");
}

/** Returns false if the user declined (or could not confirm) the override. */
async function confirmRootOverride(
  configRoots: RootConfig[],
  providedRoots: RootConfig[],
  force: boolean | undefined,
): Promise<boolean> {
  const configured = formatRootPaths(configRoots);
  const provided = formatRootPaths(providedRoots);
  log.warn(
    "--roots overrides configured roots",
    `configured: ${configured}`,
    `provided: ${provided}`,
  );
  process.stderr.write(
    "Warning: --roots will override your configured roots.\n" +
      `  Configured: ${configured}\n` +
      `  Provided:   ${provided}\n`,
  );

  if (process.stdin.isTTY) {
    const confirmed = await promptYesNo("Continue?", true);
    if (!confirmed) {
      log.info("update aborted by user");
      process.stderr.write("Aborted.\n");
    }
    return confirmed;
  }

  if (force) return true;
  log.error(
    "update failed: refusing to override roots without confirmation (use --force when not in TTY)",
  );
  process.stderr.write(
    "Error: Refusing to override without confirmation. Run interactively or use --force.\n",
  );
  process.exitCode = 1;
  return false;
}

async function buildProjectIndex(
  config: Config,
  roots: RootConfig[],
): Promise<Record<string, Project>> {
  const rootPaths = roots.map((r) => r.path);
  log.info("update started", `roots=${rootPaths.join(", ")}`);
  log.debug("scanning roots", rootPaths.length, "root(s)");

  const ignores = getEffectiveIgnores(config);
  const ignoredPaths = config.ignoredPaths ?? [];
  const candidates = (
    await scanRoots(rootPaths, ignores, ignoredPaths)
  ).filter((c) => !isPathIgnored(c.path, ignoredPaths));
  log.debug("found", candidates.length, "candidate(s) after ignoring paths");

  const slugParentFolders =
    config.slugParentFolders ?? DEFAULT_SLUG_PARENT_FOLDERS;
  const projects: Record<string, Project> = {};

  for (const candidate of candidates) {
    // git obeys the config inside the folder it runs in, so it only runs in
    // folders the user has marked as their own.
    const useGit =
      candidate.hasGit && isPathTrusted(candidate.path, config.trustedPaths);
    const auto = await computeMetadata(candidate.path, useGit, ignores);
    const slug = projectSlug(candidate.path, slugParentFolders);
    const rootConfig = roots.find((r) => r.path === candidate.root);

    projects[candidate.path] = {
      id: candidate.path,
      slug,
      name: slug,
      path: candidate.path,
      root: candidate.root,
      rootName: rootConfig?.name ?? path.basename(candidate.root),
      hasGit: candidate.hasGit,
      hasReadme: candidate.hasReadme,
      auto,
      // Preserve hand-edited metadata (tags, description, onEnter) across rescans.
      user: config.projects[candidate.path]?.user,
    };
  }

  return projects;
}

type CronAction =
  | { remove: true }
  | { remove: false; schedule: string; label: string };

/** Validates --cron up front, so a bad value fails before a full scan. */
function parseCronOption(cron: true | string): CronAction {
  const schedule = cron === true ? DEFAULT_CRON_SCHEDULE : cron;
  const normalized = schedule.trim().toLowerCase();
  if (normalized === "0" || normalized === "false") return { remove: true };
  return {
    remove: false,
    schedule,
    label: formatScheduleLabel(parseCronSchedule(schedule)),
  };
}

async function applyCronOption(action: CronAction): Promise<void> {
  if (action.remove) {
    await uninstallUpdateCron();
    process.stdout.write("Removed cron for bet update.\n");
    return;
  }

  const entryScriptPath = path.resolve(process.argv[1] ?? "dist/index.js");
  const { wrapperPath, logPath } = await installUpdateCron({
    nodePath: process.execPath,
    entryScriptPath,
    schedule: action.schedule,
  });
  process.stdout.write(
    `Installed cron for bet update (${action.label}).\n` +
      `  Wrapper script: ${wrapperPath}\n` +
      `  Log file: ${logPath}\n` +
      "  To view or edit crontab: crontab -l  /  crontab -e\n",
  );
}

export function registerUpdate(program: Command): void {
  program
    .command("update")
    .description("Scan roots and update the project index")
    .option("--roots <paths>", "Comma-separated list of roots to scan")
    .option("--force", "Allow overriding configured roots when not in TTY")
    .option(
      "--cron [frequency]",
      "Run update on a schedule: Nm/Nh/Nd e.g. 5m, 1h, 2d (default 1h), or 0/false to disable",
    )
    .action(
      async (options: {
        roots?: string;
        force?: boolean;
        cron?: true | string;
      }) => {
        try {
          const cronAction =
            options.cron === undefined ? undefined : parseCronOption(options.cron);
          if (cronAction?.remove) {
            // Turning the schedule off must not run the update it turns off.
            await applyCronOption(cronAction);
            return;
          }
          const config = await readConfig();
          const providedPaths = parseRoots(options.roots);
          const providedRoots = providedPaths
            ? pathsToRootConfigs(providedPaths, config.roots)
            : undefined;
          const rootsToUse = providedRoots ?? config.roots;

          if (rootsToUse.length === 0) {
            log.error("update failed: no roots specified");
            process.stderr.write(
              "Error: No roots specified. Please provide roots using --roots option.\n" +
                "Example: bet update --roots /path/to/your/code\n",
            );
            process.exitCode = 1;
            return;
          }

          const missingRoots = await findMissingRoots(rootsToUse);
          if (missingRoots.length > 0) {
            log.error("update failed: missing roots", missingRoots.join(", "));
            process.stderr.write(
              `Error: Root folder not found: ${missingRoots.join(", ")}\n` +
                "Check the path, or pass the roots to index with --roots.\n",
            );
            process.exitCode = 1;
            return;
          }

          if (
            willOverrideRoots(providedRoots, config.roots) &&
            !(await confirmRootOverride(config.roots, rootsToUse, options.force))
          ) {
            return;
          }

          const roots = resolveRoots(rootsToUse);
          const projects = await buildProjectIndex(config, roots);

          // A scan can take a while. Settings changed while it ran, such as
          // `bet ignore add` in another terminal, must not be overwritten
          // with the copy read before it started.
          const latest = await readConfig();
          for (const projectPath of Object.keys(projects)) {
            if (isPathIgnored(projectPath, latest.ignoredPaths ?? [])) {
              delete projects[projectPath];
            } else if (projectPath in latest.projects) {
              projects[projectPath].user = latest.projects[projectPath].user;
            }
          }

          const nextConfig: Config = {
            ...latest,
            roots,
            projects,
            updatedAt: new Date().toISOString(),
          };
          await writeConfig(nextConfig);

          const projectCount = Object.keys(projects).length;
          log.info(
            "update completed",
            `projects=${projectCount}`,
            `roots=${roots.length}`,
          );
          process.stdout.write(
            `Indexed ${plural(projectCount, "project")} from ${plural(roots.length, "root")}.\n`,
          );

          const gitSkipped = Object.values(projects).filter(
            (p) => p.hasGit && !isPathTrusted(p.path, config.trustedPaths),
          ).length;
          if (gitSkipped > 0) {
            log.info("git status skipped", `untrusted=${gitSkipped}`);
            process.stdout.write(
              `Git status was not checked for ${plural(gitSkipped, "project")}: bet only runs git in folders you have trusted.\n` +
                "  For a folder (or a whole root) you created or cloned yourself: bet trust add <path>\n",
            );
          }

          if (cronAction) {
            await applyCronOption(cronAction);
          }
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          log.error(error);
          process.stderr.write(`Error: ${error.message}\n`);
          process.exitCode = 1;
        }
      },
    );
}
