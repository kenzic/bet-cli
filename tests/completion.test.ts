import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bashScript, zshScript } from "../src/commands/completion.js";

const MALICIOUS_SLUG = "odd $(touch PWNED) `touch PWNED2` dir";

describe("completion scripts", () => {
  let dir: string;

  beforeAll(() => {
    // A stub `bet` on PATH that lists slugs, honouring --prefix like the real CLI.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bet-completion-"));
    fs.mkdirSync(path.join(dir, "bin"));
    fs.writeFileSync(
      path.join(dir, "bin", "bet"),
      [
        "#!/bin/sh",
        'prefix=""',
        'if [ "$3" = "--prefix" ]; then prefix="$4"; fi',
        `printf '%s\\n' 'api-server' 'jekyll-blog' '${MALICIOUS_SLUG}' | grep -i "^$prefix" || true`,
      ].join("\n"),
      { mode: 0o755 },
    );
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
      env: { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}` },
    });
    return out.split("\n").filter(Boolean);
  }

  it("completes subcommands, including edit", () => {
    expect(bashComplete(["bet", "ed"])).toEqual(["edit"]);
  });

  it("completes slugs for every slug-taking command", () => {
    for (const cmd of ["go", "path", "info", "edit"]) {
      expect(bashComplete(["bet", cmd, "je"])).toEqual(["jekyll-blog"]);
    }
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
