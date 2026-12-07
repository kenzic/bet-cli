import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "bet-log-"));

vi.mock("../src/lib/log-dir.js", () => ({
  getLogDir: () => logDir,
  getLogFilePath: () => path.join(logDir, "bet.log"),
}));

/** Loads a fresh logger, since it reads BET_LOG_LEVEL at import time. */
async function loadLogger(level?: string) {
  vi.resetModules();
  if (level === undefined) vi.stubEnv("BET_LOG_LEVEL", undefined);
  else vi.stubEnv("BET_LOG_LEVEL", level);
  return (await import("../src/lib/logger.js")).log;
}

describe("logger", () => {
  let stderrWrite: ReturnType<typeof vi.spyOn>;
  const isTTY = process.stderr.isTTY;

  beforeEach(() => {
    process.stderr.isTTY = true;
    stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    process.stderr.isTTY = isTTY;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterAll(() => fs.rmSync(logDir, { recursive: true, force: true }));

  it("keeps log lines out of the terminal by default", async () => {
    const log = await loadLogger();
    log.info("update completed");
    log.warn("something odd");
    expect(stderrWrite).not.toHaveBeenCalled();
  });

  it("echoes log lines to the terminal when BET_LOG_LEVEL is set", async () => {
    const log = await loadLogger("debug");
    log.debug("scanning roots");
    expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("DEBUG scanning roots"));
  });
});
