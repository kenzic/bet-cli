import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bashScript, zshScript } from "../src/commands/completion.js";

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
    expect(zshScript()).toContain("skill) compadd show install; return ;;");
  });

  it("does not complete slugs for other commands", () => {
    expect(bashComplete(["bet", "update", "je"])).toEqual([]);
  });

  it("treats slugs as data: no command substitution, no word splitting", () => {
    expect(bashComplete(["bet", "go", "odd"])).toEqual([MALICIOUS_SLUG]);
    expect(fs.existsSync(path.join(dir, "PWNED"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "PWNED2"))).toBe(false);
  });

  it("zsh script lists edit and checks slug commands by exact membership", () => {
    const script = zshScript();
    expect(script).toContain("'edit:Open a project in your editor'");
    expect(script).toContain("slug_commands=(go path info edit)");
    expect(script).toContain("${slug_commands[(Ie)$words[2]]}");
    expect(script).toContain('${(f)"$(command bet completion --list');
  });
});
