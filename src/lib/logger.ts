import fs from "node:fs";
import { getLogDir, getLogFilePath } from "./log-dir.js";

const LEVELS = ["debug", "info", "warn", "error"] as const;
type LogLevel = (typeof LEVELS)[number];

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

function parseLogLevel(): LogLevel {
  const raw = process.env.BET_LOG_LEVEL?.trim().toLowerCase();
  if (raw && LEVELS.includes(raw as LogLevel)) {
    return raw as LogLevel;
  }
  return "info";
}

const minLevelOrder: number = LEVEL_ORDER[parseLogLevel()];
// Commands print their own user-facing messages; log lines only reach the
// terminal when the user asks for them while troubleshooting.
const mirrorToTerminal = Boolean(process.env.BET_LOG_LEVEL?.trim());
let fileStream: fs.WriteStream | null = null;

function ensureStream(): fs.WriteStream {
  if (fileStream != null) {
    return fileStream;
  }
  // The log names project paths and roots: readable by the user only.
  const logDir = getLogDir();
  fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
  const logPath = getLogFilePath();
  for (const [target, mode] of [
    [logDir, 0o700],
    [logPath, 0o600],
  ] as const) {
    try {
      // Tightens a directory or log file created by an older version.
      fs.chmodSync(target, mode);
    } catch {
      // The log file may not exist yet.
    }
  }
  fileStream = fs.createWriteStream(logPath, { flags: "a", mode: 0o600 });
  return fileStream;
}

function formatLine(level: LogLevel, message: string, stack?: string): string {
  const ts = new Date().toISOString();
  let line = `${ts} ${level.toUpperCase()} ${message}`;
  if (stack) {
    line += "\n" + stack;
  }
  return line + "\n";
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= minLevelOrder;
}

function write(level: LogLevel, message: string, stack?: string): void {
  if (!shouldLog(level)) {
    return;
  }
  const line = formatLine(level, message, stack);
  try {
    ensureStream().write(line);
  } catch {
    // Avoid throwing from logger; best-effort only
  }
  if (mirrorToTerminal && process.stderr.isTTY) {
    process.stderr.write(line);
  }
}

function joinArgs(msg: string, args: unknown[]): string {
  return args.length > 0 ? `${msg} ${args.map(String).join(" ")}` : msg;
}

export const log = {
  debug(msg: string, ...args: unknown[]): void {
    write("debug", joinArgs(msg, args));
  },

  info(msg: string, ...args: unknown[]): void {
    write("info", joinArgs(msg, args));
  },

  warn(msg: string, ...args: unknown[]): void {
    write("warn", joinArgs(msg, args));
  },

  error(errOrMsg: Error | string, ...args: unknown[]): void {
    if (errOrMsg instanceof Error) {
      write("error", errOrMsg.message, errOrMsg.stack);
      return;
    }
    write("error", joinArgs(errOrMsg, args));
  },
};
