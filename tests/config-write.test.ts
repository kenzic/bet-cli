/**
 * writeConfig against a real directory: what lands on disk, with which
 * permissions, and what a concurrent reader can observe.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Config } from "../src/lib/types.js";

const isWindows = process.platform === "win32";
const mode = (file: string) => fs.statSync(file).mode & 0o777;

describe("writeConfig", () => {
  let tmp: string;
  let configDir: string;
  let configPath: string;
  let projectsPath: string;
  let writeConfig: (config: Config) => Promise<void>;
  let readConfig: () => Promise<Config>;

  const base: Config = { version: 1, roots: [], projects: {} };

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bet-config-"));
    // The config location is fixed when the module loads.
    vi.resetModules();
    vi.stubEnv("XDG_CONFIG_HOME", tmp);
    const lib = await import("../src/lib/config.js");
    ({ writeConfig, readConfig } = lib);
    configDir = path.join(tmp, "bet");
    configPath = lib.getConfigPath();
    projectsPath = lib.getProjectsPath();
    expect(configPath).toBe(path.join(configDir, "config.json"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("writes settings to config.json and the index to projects.json", async () => {
    await writeConfig({
      ...base,
      editor: "cursor",
      ignoredPaths: ["/code/foo", "/code/bar"],
      trustedPaths: ["/code/mine"],
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({
      version: 1,
      roots: [],
      editor: "cursor",
      ignoredPaths: ["/code/foo", "/code/bar"],
      trustedPaths: ["/code/mine"],
    });
    expect(JSON.parse(fs.readFileSync(projectsPath, "utf8"))).toEqual({
      projects: {},
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("round-trips through readConfig", async () => {
    const written: Config = { ...base, trustedPaths: [path.resolve("/code/mine")] };
    await writeConfig(written);
    expect(await readConfig()).toEqual(written);
  });

  it.skipIf(isWindows)("keeps the directory and both files private to the user", async () => {
    await writeConfig(base);

    expect(mode(configDir)).toBe(0o700);
    expect(mode(configPath)).toBe(0o600);
    expect(mode(projectsPath)).toBe(0o600);
  });

  it.skipIf(isWindows)("tightens a directory and files left world-readable by an older version", async () => {
    fs.mkdirSync(configDir, { mode: 0o755 });
    fs.writeFileSync(configPath, "{}", { mode: 0o644 });
    fs.writeFileSync(projectsPath, "{}", { mode: 0o644 });
    fs.chmodSync(configDir, 0o755);

    await writeConfig(base);

    expect(mode(configDir)).toBe(0o700);
    expect(mode(configPath)).toBe(0o600);
    expect(mode(projectsPath)).toBe(0o600);
  });

  it("leaves no temp files behind", async () => {
    await writeConfig(base);
    await writeConfig({ ...base, editor: "vim" });

    expect(fs.readdirSync(configDir).sort()).toEqual(["config.json", "projects.json"]);
  });

  it("replaces the file in one step, so a reader never sees it half-written", async () => {
    await writeConfig({ ...base, editor: "first" });
    const before = fs.statSync(configPath).ino;

    await writeConfig({ ...base, editor: "second" });

    // A rename swaps in a new file; an in-place rewrite would keep the inode
    // and expose a truncated file while it is being written.
    expect(fs.statSync(configPath).ino).not.toBe(before);
    expect(JSON.parse(fs.readFileSync(configPath, "utf8")).editor).toBe("second");
  });

  it.skipIf(isWindows)("writes through a symlinked config.json and keeps the link", async () => {
    const dotfiles = path.join(tmp, "dotfiles");
    fs.mkdirSync(dotfiles);
    fs.mkdirSync(configDir);
    const realFile = path.join(dotfiles, "bet-config.json");
    fs.writeFileSync(realFile, JSON.stringify({ version: 1, roots: [] }));
    fs.symlinkSync(realFile, configPath);

    await writeConfig({ ...base, editor: "nvim" });

    expect(fs.lstatSync(configPath).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(realFile, "utf8")).editor).toBe("nvim");
    expect(fs.readdirSync(dotfiles)).toEqual(["bet-config.json"]);
  });
});
