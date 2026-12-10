import { describe, it, expect, vi, beforeEach } from "vitest";
import path from "node:path";
import { Command } from "commander";
import { isPathTrusted } from "../src/lib/trust.js";
import * as config from "../src/lib/config.js";

vi.mock("../src/lib/config.js", () => ({
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
}));

import { registerTrust } from "../src/commands/trust.js";

type ConfigValue = Awaited<ReturnType<typeof config.readConfig>>;

describe("isPathTrusted", () => {
  const mine = path.resolve("/code/mine");

  it("trusts nothing by default", () => {
    expect(isPathTrusted(mine, undefined)).toBe(false);
    expect(isPathTrusted(mine, [])).toBe(false);
  });

  it("trusts a listed folder and everything inside it", () => {
    expect(isPathTrusted(mine, [mine])).toBe(true);
    expect(isPathTrusted(path.join(mine, "api"), [mine])).toBe(true);
    expect(isPathTrusted(path.join(mine, "api", "src"), [mine])).toBe(true);
  });

  it("does not trust siblings, parents, or names that merely share a prefix", () => {
    expect(isPathTrusted(path.resolve("/code/downloaded"), [mine])).toBe(false);
    expect(isPathTrusted(path.resolve("/code"), [mine])).toBe(false);
    expect(isPathTrusted(path.resolve("/code/mine-but-not"), [mine])).toBe(false);
  });
});

describe("trust command", () => {
  const codeRoot = path.resolve("/code");

  beforeEach(() => {
    vi.mocked(config.readConfig).mockReset();
    vi.mocked(config.writeConfig).mockReset();
    process.exitCode = undefined;
  });

  function givenConfig(overrides: Partial<ConfigValue> = {}): void {
    vi.mocked(config.readConfig).mockResolvedValue({
      version: 1,
      roots: [{ path: codeRoot, name: "code" }],
      projects: {},
      ...overrides,
    } as ConfigValue);
  }

  async function runTrust(args: string[]): Promise<string> {
    const chunks: string[] = [];
    const capture = (chunk: string | Uint8Array) => {
      chunks.push(typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk));
      return true;
    };
    const out = vi.spyOn(process.stdout, "write").mockImplementation(capture);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(capture);
    try {
      const program = new Command();
      registerTrust(program);
      await program.parseAsync(["node", "bet", "trust", ...args]);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
    return chunks.join("");
  }

  it("add records a path under a root", async () => {
    givenConfig();
    const project = path.join(codeRoot, "api");

    const out = await runTrust(["add", project]);

    expect(vi.mocked(config.writeConfig).mock.calls[0][0].trustedPaths).toEqual([project]);
    expect(out).toContain(`Trusted: ${project}`);
  });

  it("add --this uses the current folder", async () => {
    givenConfig();
    const cwd = path.join(codeRoot, "here");
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(cwd);

    await runTrust(["add", "--this"]);

    cwdSpy.mockRestore();
    expect(vi.mocked(config.writeConfig).mock.calls[0][0].trustedPaths).toEqual([cwd]);
  });

  it("add says so when a whole root is trusted", async () => {
    givenConfig();

    const out = await runTrust(["add", codeRoot]);

    expect(vi.mocked(config.writeConfig).mock.calls[0][0].trustedPaths).toEqual([codeRoot]);
    expect(out).toContain("every project under it is trusted");
  });

  it("add refuses a path outside every root", async () => {
    givenConfig();

    await runTrust(["add", "/elsewhere/project"]);

    expect(config.writeConfig).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("add needs a path or --this", async () => {
    givenConfig();

    await runTrust(["add"]);

    expect(config.writeConfig).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("add does nothing when the path is already covered", async () => {
    givenConfig({ trustedPaths: [codeRoot] });

    const out = await runTrust(["add", path.join(codeRoot, "api")]);

    expect(config.writeConfig).not.toHaveBeenCalled();
    expect(out).toContain("Already trusted");
    expect(out).toContain(`inside ${codeRoot}`);
  });

  it("rm removes a path and drops the key when the list is empty", async () => {
    const project = path.join(codeRoot, "api");
    givenConfig({ trustedPaths: [project] });

    await runTrust(["rm", project]);

    expect(vi.mocked(config.writeConfig).mock.calls[0][0].trustedPaths).toBeUndefined();
  });

  it("rm reports a path that was never trusted", async () => {
    givenConfig();

    const out = await runTrust(["rm", path.join(codeRoot, "api")]);

    expect(config.writeConfig).not.toHaveBeenCalled();
    expect(out).toContain("Not in trust list");
  });

  it("list prints each trusted path", async () => {
    const a = path.join(codeRoot, "a");
    const b = path.join(codeRoot, "b");
    givenConfig({ trustedPaths: [a, b] });

    expect(await runTrust(["list"])).toBe(`${a}\n${b}\n`);
  });
});
