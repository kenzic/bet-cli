import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Keep the log file in memory: a real file stream opens asynchronously and
// can outlive a temp dir cleaned up after the tests.
const fileWrite = vi.fn();
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    default: {
      ...actual,
      mkdirSync: vi.fn(),
      chmodSync: vi.fn(),
      createWriteStream: vi.fn(() => ({ write: fileWrite })),
    },
  };
});

/** Loads a fresh logger, since it reads BET_LOG_LEVEL at import time. */
async function loadLogger(level?: string) {
  vi.resetModules();
  vi.stubEnv("BET_LOG_LEVEL", level);
  return (await import("../src/lib/logger.js")).log;
}

describe("logger", () => {
  let stderrWrite: ReturnType<typeof vi.spyOn>;
  const isTTY = process.stderr.isTTY;

  beforeEach(() => {
    fileWrite.mockClear();
    process.stderr.isTTY = true;
    stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    process.stderr.isTTY = isTTY;
    stderrWrite.mockRestore();
    vi.unstubAllEnvs();
  });

  it("writes to the log file but keeps log lines out of the terminal by default", async () => {
    const log = await loadLogger();
    log.info("update completed");
    log.warn("something odd");
    expect(fileWrite).toHaveBeenCalledWith(expect.stringContaining("INFO update completed"));
    expect(stderrWrite).not.toHaveBeenCalled();
  });

  it("echoes log lines to the terminal when BET_LOG_LEVEL is set", async () => {
    const log = await loadLogger("debug");
    log.debug("scanning roots");
    expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("DEBUG scanning roots"));
  });
});
