/**
 * Folder names and README text are not written by the user. Plain-text output
 * must not carry their control characters to the terminal, where an escape
 * sequence can retitle the window, write the clipboard or clear the screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Command } from "commander";
import * as config from "../src/lib/config.js";
import { registerInfo } from "../src/commands/info.js";
import { registerList } from "../src/commands/list.js";
import { registerPath } from "../src/commands/path.js";
import { registerSearch } from "../src/commands/search.js";
import {
  pathForStdout,
  stripControlCharacters,
  toOutputJson,
} from "../src/utils/terminal.js";
import type { Config, Project } from "../src/lib/types.js";

vi.mock("../src/lib/config.js", () => ({ readConfig: vi.fn() }));
vi.mock("../src/lib/git.js", () => ({
  getDirtyStatus: vi.fn(async () => undefined),
  isInsideGitRepo: vi.fn(async () => false),
}));

const ESC = "\u001b";
const BEL = "\u0007";
const SET_TITLE = `${ESC}]0;pwned${BEL}`;
const CLEAR_SCREEN = `${ESC}[2J`;
const C1_CSI = "\u009b2J";

// eslint-disable-next-line no-control-regex
const ANY_CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/;

const hostilePath = `/code/pay${SET_TITLE}ments${CLEAR_SCREEN}`;
const hostile: Project = {
  id: hostilePath,
  slug: `pay${SET_TITLE}ments${CLEAR_SCREEN}`,
  name: "payments",
  path: hostilePath,
  root: "/code",
  rootName: `co${C1_CSI}de`,
  hasGit: false,
  hasReadme: false,
  auto: {
    lastIndexedAt: "2026-01-01T00:00:00.000Z",
    description: `Handles ${SET_TITLE}card payments.\r\nSecond line.`,
  },
  user: { tags: [`bil${CLEAR_SCREEN}ling`] },
};

describe("stripControlCharacters", () => {
  it("removes escape sequences' control bytes but keeps the visible text", () => {
    expect(stripControlCharacters(`a${SET_TITLE}b${CLEAR_SCREEN}c`)).toBe("a]0;pwnedb[2Jc");
  });

  it("removes C1 controls, DEL, carriage returns and bidi overrides", () => {
    expect(stripControlCharacters(`a${C1_CSI}b\u007fc\rd‮e⁦f`)).toBe("a2Jbcdef");
  });

  it("keeps tabs, newlines and ordinary Unicode", () => {
    const text = "naïve\tcafé\n日本語 — ok ✓";
    expect(stripControlCharacters(text)).toBe(text);
  });
});

describe("toOutputJson", () => {
  it("escapes what JSON.stringify would print raw, without changing the value", () => {
    const value = { name: `a${C1_CSI}b\u007fc\u202ed`, plain: "naïve 日本語" };
    const json = toOutputJson(value);
    expect(json).not.toMatch(ANY_CONTROL);
    expect(json).toContain("a\\u009b2Jb\\u007fc\\u202ed");
    expect(json).toContain("naïve 日本語");
    expect(JSON.parse(json)).toEqual(value);
  });
});

describe("pathForStdout", () => {
  const isTTY = process.stdout.isTTY;

  afterEach(() => {
    process.stdout.isTTY = isTTY;
  });

  it("is exact when another program reads it", () => {
    process.stdout.isTTY = false;
    expect(pathForStdout(hostilePath)).toBe(hostilePath);
  });

  it("is cleaned when shown on a terminal", () => {
    process.stdout.isTTY = true;
    expect(pathForStdout(hostilePath)).toBe("/code/pay]0;pwnedments[2J");
  });
});

// stdin is not a terminal under the test runner, so every command takes its
// non-interactive branch.
describe("plain-text commands", () => {
  let out: string;
  let err: string;

  beforeEach(() => {
    out = "";
    err = "";
    process.exitCode = undefined;
    vi.mocked(config.readConfig).mockResolvedValue({
      version: 1,
      roots: [{ path: "/code", name: hostile.rootName }],
      projects: { [hostile.path]: hostile },
    } as Config);
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err += String(chunk);
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  async function run(register: (program: Command) => void, args: string[]): Promise<void> {
    const program = new Command();
    register(program);
    await program.parseAsync(["node", "bet", ...args]);
  }

  it("list --plain prints names without control characters", async () => {
    await run(registerList, ["list", "--plain"]);
    expect(out).not.toMatch(ANY_CONTROL);
    expect(out).toContain("[co2Jde]");
    expect(out).toContain("pay]0;pwnedments[2J");
  });

  it("search --plain prints names without control characters", async () => {
    await run(registerSearch, ["search", "--plain", "pay"]);
    expect(out).not.toMatch(ANY_CONTROL);
    expect(out).toContain("pay]0;pwnedments[2J");
  });

  it("info prints names, description and tags without control characters", async () => {
    await run(registerInfo, ["info", hostile.slug]);
    expect(out).not.toMatch(ANY_CONTROL);
    expect(out).toContain("Description: Handles ]0;pwnedcard payments.\nSecond line.");
    expect(out).toContain("Tags: bil[2Jling");
  });

  it("--json keeps every value exact, with control characters only as escapes", async () => {
    for (const [register, args] of [
      [registerList, ["list", "--json"]],
      [registerSearch, ["search", "--json", "pay"]],
    ] as const) {
      out = "";
      await run(register, [...args]);
      expect(JSON.parse(out)).toEqual([hostile]);
      expect(out).not.toMatch(ANY_CONTROL);
    }

    out = "";
    await run(registerInfo, ["info", hostile.slug, "--json"]);
    expect(JSON.parse(out)).toEqual(hostile);
    expect(out).not.toMatch(ANY_CONTROL);
  });

  it("path stays exact when its output is captured", async () => {
    await run(registerPath, ["path", hostile.slug]);
    expect(out).toBe(`${hostilePath}\n`);
  });

  it("an ambiguous slug lists the candidates without control characters", async () => {
    const twin = { ...hostile, id: "/code/other", path: `/code/other${CLEAR_SCREEN}` };
    vi.mocked(config.readConfig).mockResolvedValue({
      version: 1,
      roots: [{ path: "/code", name: "code" }],
      projects: { [hostile.path]: hostile, [twin.path]: twin },
    } as Config);

    await run(registerPath, ["path", hostile.slug]);

    expect(process.exitCode).toBe(1);
    expect(err).toContain("is ambiguous");
    expect(err.split("\n").slice(1).join("\n")).not.toMatch(ANY_CONTROL);
  });
});
