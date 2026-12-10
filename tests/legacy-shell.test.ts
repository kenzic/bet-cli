import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The `bet` function printed by 0.4.1 and earlier evaluates any output that
// starts with this marker. See src/utils/legacy-shell.ts.
const MARKER = "__BET_EVAL__";

describe("output guard for the old shell function", () => {
  const realStdoutWrite = process.stdout.write;
  let written: string[];
  let notices: string[];

  beforeEach(() => {
    vi.resetModules();
    written = [];
    notices = [];
    // Stand-ins for the real streams; the guard wraps whatever is installed.
    process.stdout.write = ((chunk: string | Uint8Array) => {
      written.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stdout.write;
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      notices.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    process.stdout.write = realStdoutWrite;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  async function loadWithOldFunction() {
    vi.stubEnv("BET_EVAL", "1");
    vi.stubEnv("BET_NAV_FILE", undefined);
    const legacy = await import("../src/utils/legacy-shell.js");
    legacy.guardLegacyShellOutput();
    return legacy;
  }

  const output = () => written.join("");

  it("stops a folder name from starting the output with the marker", async () => {
    await loadWithOldFunction();

    process.stdout.write(`${MARKER}touch PWNED;#payments [code] x\n`);
    process.stdout.write("second [code] y\n");

    expect(output().startsWith(MARKER)).toBe(false);
    expect(output()).toBe(` ${MARKER}touch PWNED;#payments [code] x\nsecond [code] y\n`);
  });

  it("stops the marker from being assembled across several writes", async () => {
    await loadWithOldFunction();

    process.stdout.write("");
    process.stdout.write("__BET_");
    process.stdout.write("EVAL__touch PWNED\n");

    expect(output().startsWith(MARKER)).toBe(false);
  });

  it("also guards output written as bytes", async () => {
    await loadWithOldFunction();

    process.stdout.write(Buffer.from(`${MARKER}touch PWNED\n`));

    expect(output().startsWith(MARKER)).toBe(false);
  });

  it("leaves ordinary output alone, including names starting with an underscore", async () => {
    await loadWithOldFunction();

    process.stdout.write("_archive [code] old/_archive\n");
    process.stdout.write(`${MARKER}later lines cannot start the output\n`);

    expect(output()).toBe(
      `_archive [code] old/_archive\n${MARKER}later lines cannot start the output\n`,
    );
  });

  it("lets bet's own selection through with the marker", async () => {
    const legacy = await loadWithOldFunction();

    legacy.writeLegacySelection("cd '/code/api'");

    expect(output()).toBe(`${MARKER}cd '/code/api'`);
  });

  it("asks the user to reload the shell integration", async () => {
    await loadWithOldFunction();

    expect(notices.join("")).toContain('eval "$(bet shell)"');
  });

  it("does nothing when bet was not started by the old function", async () => {
    vi.stubEnv("BET_EVAL", undefined);
    const legacy = await import("../src/utils/legacy-shell.js");
    const before = process.stdout.write;

    legacy.guardLegacyShellOutput();

    expect(process.stdout.write).toBe(before);
    expect(notices).toEqual([]);
  });

  it("does nothing under the current function, which sets BET_NAV_FILE", async () => {
    vi.stubEnv("BET_EVAL", "1");
    vi.stubEnv("BET_NAV_FILE", "/tmp/bet-nav.abc");
    const legacy = await import("../src/utils/legacy-shell.js");
    const before = process.stdout.write;

    legacy.guardLegacyShellOutput();

    expect(legacy.isLegacyShellFunction()).toBe(false);
    expect(process.stdout.write).toBe(before);
  });
});
