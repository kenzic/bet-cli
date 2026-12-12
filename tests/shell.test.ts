/**
 * Runs the function printed by `bet shell` in real shells, against a stub CLI
 * (tests/fixtures/shell-bin/bet) that plays bet's side of the protocol.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SHELL_SNIPPET } from "../src/commands/shell.js";

const STUB_BIN = fileURLToPath(new URL("./fixtures/shell-bin", import.meta.url));

// Folder names bet could be asked to enter. None of this is ever shell code.
const HOSTILE_NAME = "it's $(touch NOPE) `touch NOPE2`; dir";
const NEWLINE_NAME = "line1\ntouch PWNED_NEWLINE";

function shellAvailable(shell: string): boolean {
  try {
    execFileSync(shell, ["-c", "exit 0"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const SHELLS = [
  { name: "bash", args: ["--norc", "--noprofile"] },
  { name: "zsh", args: ["-f"] },
].filter((shell) => shellAvailable(shell.name));

describe.skipIf(process.platform === "win32" || SHELLS.length === 0)(
  "bet shell function",
  { timeout: 20_000 },
  () => {
    let tmp: string;
    let projects: string;
    let cwd: string;
    let tmpdir: string;

    beforeAll(() => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bet-shell-"));
      projects = path.join(tmp, "projects");
      cwd = path.join(tmp, "cwd");
      tmpdir = path.join(tmp, "tmp");
      for (const dir of [cwd, tmpdir, path.join(projects, "plain")]) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.mkdirSync(path.join(projects, HOSTILE_NAME));
      fs.mkdirSync(path.join(projects, NEWLINE_NAME));
      fs.writeFileSync(path.join(tmp, "bet.sh"), `${SHELL_SNIPPET}\n`);
    });

    afterAll(() => {
      fs.rmSync(tmp, { recursive: true, force: true });
    });

    /** Files that only exist if something from a name or from stdout was run. */
    function strayFiles(): string[] {
      return fs
        .readdirSync(tmp, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== "bet.sh")
        .map((entry) => entry.name);
    }

    /** Sources the function, runs `commands`, and returns what they printed. */
    function run(shell: (typeof SHELLS)[number], commands: string): string {
      return execFileSync(
        shell.name,
        [...shell.args, "-c", `. "$BET_SH"\n${commands}`],
        {
          cwd,
          encoding: "utf8",
          env: {
            PATH: `${STUB_BIN}:${process.env.PATH}`,
            HOME: tmp,
            TMPDIR: tmpdir,
            NAV_ROOT: projects,
            BET_SH: path.join(tmp, "bet.sh"),
          },
        },
      );
    }

    describe.each(SHELLS)("in $name", (shell) => {
      it("prints output that starts with the old eval marker instead of running it", () => {
        const out = run(shell, "bet search --plain payments");
        expect(out).toBe(
          "__BET_EVAL__touch PWNED_BY_SEARCH;#payments-api [code] unpacked/x\n",
        );
        expect(strayFiles()).toEqual([]);
      });

      it("enters a folder whose name is full of shell syntax, without running any of it", () => {
        const out = run(shell, 'bet go hostile; printf "%s" "$PWD"');
        expect(fs.realpathSync(out)).toBe(
          fs.realpathSync(path.join(projects, HOSTILE_NAME)),
        );
        expect(strayFiles()).toEqual([]);
      });

      it("enters a folder whose name contains a newline", () => {
        const out = run(shell, 'bet go newline; printf "%s" "$PWD"');
        expect(fs.realpathSync(out)).toBe(
          fs.realpathSync(path.join(projects, NEWLINE_NAME)),
        );
        expect(strayFiles()).toEqual([]);
      });

      it("runs the project's onEnter command in the calling shell", () => {
        const out = run(shell, 'bet go hooked; printf "%s|%s" "${PWD##*/}" "$BET_ENTERED"');
        expect(out).toBe("plain|yes");
      });

      it("keeps the exit status and the directory when the command fails", () => {
        const out = run(
          shell,
          'bet go missing 2>/dev/null; printf "%s|%s" "$?" "${PWD##*/}"',
        );
        expect(out).toBe("1|cwd");
      });

      it("passes other commands straight through", () => {
        expect(run(shell, "bet info something")).toBe("plain output for info\n");
      });

      it("removes its temp file", () => {
        run(shell, "bet go hooked; bet go missing 2>/dev/null; bet search x >/dev/null");
        expect(fs.readdirSync(tmpdir)).toEqual([]);
      });
    });

    it("contains no comments, which zsh rejects at an interactive prompt", () => {
      expect(SHELL_SNIPPET).not.toMatch(/(^|\s)#/);
    });

    it("never evaluates what bet prints", () => {
      // The only eval is of the onEnter field read from the private file.
      expect(SHELL_SNIPPET.match(/\beval\b/g)).toHaveLength(1);
      expect(SHELL_SNIPPET).toContain('eval "$bet_enter"');
      expect(SHELL_SNIPPET).not.toContain("$(BET_");
      expect(SHELL_SNIPPET).not.toContain("__BET_EVAL__");
    });
  },
);
