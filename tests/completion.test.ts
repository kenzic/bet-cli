import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import {
  bashScript,
  registerCompletion,
  zshScript,
} from "../src/commands/completion.js";
import { getProjectSlugs } from "../src/lib/completion.js";

vi.mock("../src/lib/completion.js", () => ({ getProjectSlugs: vi.fn() }));

// Must match the slug printed by the stub in tests/fixtures/completion-bin/bet.
const MALICIOUS_SLUG = "odd $(touch PWNED) `touch PWNED2` dir";
const STUB_BIN = fileURLToPath(new URL("./fixtures/completion-bin", import.meta.url));

// Spawns real shells, which can be slow when the whole suite runs in parallel.
describe("completion scripts", { timeout: 20_000 }, () => {
  let dir: string;

  beforeAll(() => {
    // Temp cwd, so any command substitution that slipped through would leave a file here.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bet-completion-"));
    fs.writeFileSync(path.join(dir, "bet.bash"), bashScript());
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function bashComplete(words: string[]): string[] {
    const script = [
      `source ${JSON.stringify(path.join(dir, "bet.bash"))}`,
      `COMP_WORDS=(${words.map((w) => `'${w}'`).join(" ")})`,
      `COMP_CWORD=${words.length - 1}`,
      "_bet_completions",
      'printf "%s\\n" "${COMPREPLY[@]}"',
    ].join("\n");
    const out = execFileSync("bash", ["-c", script], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${STUB_BIN}:${process.env.PATH}` },
    });
    return out.split("\n").filter(Boolean);
  }

  /**
   * What `bet` receives when bash inserts the first completion and the user
   * presses Enter: the inserted text is parsed as shell words, like a typed
   * command line. Returns "<word count>:<first word>".
   */
  function bashInsertAndRun(words: string[]): string {
    const script = [
      `source ${JSON.stringify(path.join(dir, "bet.bash"))}`,
      `COMP_WORDS=(${words.map((w) => `'${w}'`).join(" ")})`,
      `COMP_CWORD=${words.length - 1}`,
      "_bet_completions",
      'eval "set -- ${COMPREPLY[0]}"',
      'printf "%s:%s" "$#" "$1"',
    ].join("\n");
    return execFileSync("bash", ["-c", script], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${STUB_BIN}:${process.env.PATH}` },
    });
  }

  it("completes subcommands, including edit and skill", () => {
    expect(bashComplete(["bet", "ed"])).toEqual(["edit"]);
    expect(bashComplete(["bet", "sk"])).toEqual(["skill"]);
  });

  it("completes slugs for every slug-taking command", () => {
    for (const cmd of ["go", "path", "info", "edit"]) {
      expect(bashComplete(["bet", cmd, "je"])).toEqual(["jekyll-blog"]);
    }
  });

  it("completes the subcommands of skill and ignore", () => {
    expect(bashComplete(["bet", "skill", ""])).toEqual(["show", "install"]);
    expect(bashComplete(["bet", "skill", "in"])).toEqual(["install"]);
    expect(bashComplete(["bet", "ignore", ""])).toEqual(["add", "rm", "list"]);
    expect(bashComplete(["bet", "tr"])).toEqual(["trust"]);
    expect(bashComplete(["bet", "trust", ""])).toEqual(["add", "rm", "list"]);
    expect(zshScript()).toContain("skill) compadd show install; return ;;");
  });

  it("does not complete slugs for other commands", () => {
    expect(bashComplete(["bet", "update", "je"])).toEqual([]);
  });

  it("treats slugs as data while completing: no command substitution, no word splitting", () => {
    expect(bashComplete(["bet", "go", "odd"])).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "PWNED"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "PWNED2"))).toBe(false);
  });

  it("inserts a slug quoted, so pressing Enter passes it on as one literal word", () => {
    expect(bashComplete(["bet", "go", "odd"])).not.toEqual([MALICIOUS_SLUG]);
    expect(bashInsertAndRun(["bet", "go", "odd"])).toBe(`1:${MALICIOUS_SLUG}`);
    expect(fs.existsSync(path.join(dir, "PWNED"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "PWNED2"))).toBe(false);
  });

  it("keeps completing after a quoted space has been inserted", () => {
    expect(bashInsertAndRun(["bet", "go", "odd\\ "])).toBe(`1:${MALICIOUS_SLUG}`);
  });

  it("zsh script lists edit and checks slug commands by exact membership", () => {
    const script = zshScript();
    expect(script).toContain("'edit:Open a project in your editor'");
    expect(script).toContain("slug_commands=(go path info edit)");
    expect(script).toContain("${slug_commands[(Ie)$words[2]]}");
    expect(script).toContain('${(f)"$(command bet completion --list');
  });
});

describe("completion --list", () => {
  const SLUGS = ["api-server", "odd $(touch PWNED) dir", "ok.name_2", "o`id`"];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function list(args: string[]): Promise<string[]> {
    vi.mocked(getProjectSlugs).mockResolvedValue(SLUGS);
    let out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    const program = new Command();
    registerCompletion(program);
    await program.parseAsync(["node", "bet", "completion", "--list", ...args]);
    return out.split("\n").filter(Boolean);
  }

  it("lists every slug for zsh, which quotes what it inserts", async () => {
    expect(await list([])).toEqual(SLUGS);
  });

  it("lists every matching slug for the current bash script", async () => {
    expect(await list(["--prefix", "o", "--shell", "bash"])).toEqual([
      "odd $(touch PWNED) dir",
      "ok.name_2",
      "o`id`",
    ]);
  });

  // bet 0.4.0 and 0.4.1 printed a bash script that inserts names unquoted and
  // calls `--list --prefix` without `--shell`. Shells that loaded it keep it.
  it("offers the older bash script only names that are safe unquoted", async () => {
    expect(await list(["--prefix", "o"])).toEqual(["ok.name_2"]);
    expect(await list(["--prefix", ""])).toEqual(["api-server", "ok.name_2"]);
  });
});
