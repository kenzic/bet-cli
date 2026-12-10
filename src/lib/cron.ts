import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ensureConfigDir } from "./config.js";
import { shellQuote } from "../utils/shell.js";

const CRON_MARKER = "# bet:update";
const WRAPPER_SCRIPT_NAME = "bet-update-cron.sh";
const LOG_FILE_NAME = "cron-update.log";

const SCHEDULE_REGEX = /^(\d+)(m|h|d)$/i;

export type CronScheduleUnit = "m" | "h" | "d";

export type ParsedCronSchedule = {
  value: number;
  unit: CronScheduleUnit;
};

const MINUTES_MIN = 1;
const MINUTES_MAX = 59;
const HOURS_MIN = 1;
const HOURS_MAX = 24;
const DAYS_MIN = 1;
const DAYS_MAX = 31;

/**
 * Parses a schedule string (e.g. "5m", "2h", "7d") and validates ranges.
 * @throws Error if format is invalid or value is out of range (m: 1-59, h: 1-24, d: 1-31).
 */
export function parseCronSchedule(schedule: string): ParsedCronSchedule {
  const trimmed = schedule.trim().toLowerCase();
  const match = trimmed.match(SCHEDULE_REGEX);
  if (!match) {
    throw new Error(
      `Invalid cron schedule "${schedule}". Use Nm (1-59), Nh (1-24), or Nd (1-31). Examples: 5m, 1h, 7d. Use 0 or false to disable.`,
    );
  }
  const value = parseInt(match[1], 10);
  const unit = match[2] as CronScheduleUnit;

  if (unit === "m" && (value < MINUTES_MIN || value > MINUTES_MAX)) {
    throw new Error(
      `Invalid minutes: ${value}. Use 1-59 for Nm (e.g. 5m, 30m).`,
    );
  }
  if (unit === "h" && (value < HOURS_MIN || value > HOURS_MAX)) {
    throw new Error(
      `Invalid hours: ${value}. Use 1-24 for Nh (e.g. 1h, 12h). Use 24h for once per day.`,
    );
  }
  if (unit === "d" && (value < DAYS_MIN || value > DAYS_MAX)) {
    throw new Error(
      `Invalid days: ${value}. Use 1-31 for Nd (e.g. 1d, 7d).`,
    );
  }

  return { value, unit };
}

/**
 * Converts a parsed schedule to a 5-field cron expression (minute hour dom month dow).
 */
export function scheduleToCronExpression(parsed: ParsedCronSchedule): string {
  const { value, unit } = parsed;
  if (unit === "m") {
    return `*/${value} * * * *`;
  }
  if (unit === "h") {
    if (value === 24) {
      return "0 0 * * *";
    }
    return `0 */${value} * * *`;
  }
  // unit === "d"
  return `0 0 */${value} * *`;
}

export type InstallUpdateCronOptions = {
  /** Absolute path to the Node binary (e.g. process.execPath). */
  nodePath: string;
  /** Absolute path to the bet CLI entry script (e.g. dist/index.js). */
  entryScriptPath: string;
  /** Schedule string: Nm (1-59), Nh (1-24), Nd (1-31). Example: "5m", "1h", "7d". */
  schedule: string;
};

function readCrontab(): string {
  const result = spawnSync("crontab", ["-l"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    throw new Error(`crontab -l failed: ${result.error.message}`);
  }
  if (result.status === 0) return result.stdout ?? "";
  // A user without a crontab yet is not an error.
  if (!result.stderr || result.stderr.includes("no crontab")) return "";
  throw new Error(`crontab -l failed: ${result.stderr}`);
}

function writeCrontab(content: string, action: string): void {
  const result = spawnSync("crontab", ["-"], {
    encoding: "utf8",
    input: content,
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.status !== 0) {
    const err =
      result.stderr || result.stdout || result.error?.message || "unknown";
    throw new Error(`crontab ${action} failed: ${err}`);
  }
}

/**
 * Removes the bet block (marker line plus the schedule line bet wrote after
 * it) and, when `replacement` is given, puts it where the first block was, or
 * at the end.
 *
 * The line after a marker is removed only if it runs bet's wrapper script. In
 * a crontab edited by hand, something else may have ended up there.
 */
function replaceBetBlock(crontab: string, replacement?: string): string {
  const lines = crontab.split("\n");
  const out: string[] = [];
  let placed = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== CRON_MARKER) {
      out.push(lines[i]);
      continue;
    }
    if (lines[i + 1]?.includes(WRAPPER_SCRIPT_NAME)) {
      i++; // skip the schedule line that follows the marker
    }
    if (replacement && !placed) {
      out.push(replacement);
      placed = true;
    }
  }
  const body = out.join("\n").trimEnd();
  if (replacement && !placed) {
    return (body ? `${body}\n${replacement}` : replacement) + "\n";
  }
  return body ? body + "\n" : "";
}

/**
 * Writes a wrapper script and installs/updates a per-user crontab entry
 * so that `bet update` runs at the given schedule. Idempotent: re-running
 * replaces the existing bet cron block (single cron only).
 * @throws Error if schedule is invalid (see parseCronSchedule).
 * @returns Paths to the wrapper script and log file for user reference.
 */
export async function installUpdateCron(
  options: InstallUpdateCronOptions,
): Promise<{ wrapperPath: string; logPath: string }> {
  const { nodePath, entryScriptPath, schedule } = options;
  const cronExpression = scheduleToCronExpression(parseCronSchedule(schedule));

  const configDir = await ensureConfigDir();

  const wrapperPath = path.join(configDir, WRAPPER_SCRIPT_NAME);
  const logPath = path.join(configDir, LOG_FILE_NAME);

  const scriptBody = [
    "#!/bin/sh",
    `${shellQuote(nodePath)} ${shellQuote(entryScriptPath)} update >> ${shellQuote(logPath)} 2>&1`,
  ].join("\n");

  // cron runs it as this user; nobody else needs to read or run it.
  await fs.writeFile(wrapperPath, scriptBody + "\n", "utf8");
  await fs.chmod(wrapperPath, 0o700);

  const betBlock = `${CRON_MARKER}\n${cronExpression} ${shellQuote(wrapperPath)}`;
  writeCrontab(replaceBetBlock(readCrontab(), betBlock), "install");

  return { wrapperPath, logPath };
}

/**
 * Removes the bet update cron entry from the user's crontab (if present).
 */
export async function uninstallUpdateCron(): Promise<void> {
  const newCrontab = replaceBetBlock(readCrontab());
  if (newCrontab === "") {
    spawnSync("crontab", ["-r"], { stdio: "pipe" });
    return;
  }
  writeCrontab(newCrontab, "update");
}

/**
 * Returns a human-readable label for a parsed schedule (e.g. "every 5 minutes").
 */
export function formatScheduleLabel(parsed: ParsedCronSchedule): string {
  const { value, unit } = parsed;
  if (unit === "m") {
    return value === 1 ? "every minute" : `every ${value} minutes`;
  }
  if (unit === "h") {
    return value === 1 ? "every hour" : `every ${value} hours`;
  }
  return value === 1 ? "every day" : `every ${value} days`;
}
