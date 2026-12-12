import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import {
  NO_EDITOR_MESSAGE,
  getRevealCommand,
  openProjectInEditor,
  parseEditorCommand,
} from "../src/lib/editor.js";

vi.mock("node:child_process", () => ({
  spawn: vi.fn(),
}));

import { spawn } from "node:child_process";

type SpawnedProcess = EventEmitter;

function createSpawnedProcess(): SpawnedProcess {
  return new EventEmitter();
}

describe("editor", () => {
  beforeEach(() => {
    vi.mocked(spawn).mockReset();
  });

  describe("parseEditorCommand", () => {
    it("parses command and args", () => {
      expect(parseEditorCommand("code -n")).toEqual({
        command: "code",
        args: ["-n"],
      });
    });

    it("handles quoted args", () => {
      expect(parseEditorCommand('cursor --profile "Work Profile"')).toEqual({
        command: "cursor",
        args: ["--profile", "Work Profile"],
      });
    });

    it("throws for malformed command", () => {
      expect(() => parseEditorCommand('code "unterminated')).toThrow(
        "Invalid editor command in config.",
      );
    });
  });

  describe("getRevealCommand", () => {
    // `open <folder>` launches a folder named *.app; `open -R` only shows it.
    it("reveals the folder in Finder on macOS instead of opening it", () => {
      expect(getRevealCommand("/code/tool.app", "darwin")).toEqual({
        command: "open",
        args: ["-R", "/code/tool.app"],
      });
    });

    it("has no fallback on windows, where the path would pass through cmd", () => {
      expect(getRevealCommand("C:\\code\\a&calc", "win32")).toBeUndefined();
    });

    it("returns xdg-open on linux", () => {
      expect(getRevealCommand("/tmp/project", "linux")).toEqual({
        command: "xdg-open",
        args: ["/tmp/project"],
      });
    });
  });

  describe("openProjectInEditor", () => {
    let child: SpawnedProcess;

    beforeEach(() => {
      child = createSpawnedProcess();
      vi.mocked(spawn).mockReturnValue(child as never);
    });

    /** Opens the editor, lets it exit with `code`, and returns the spawn call. */
    async function openAndExit(
      editor: string | undefined,
      env: NodeJS.ProcessEnv = {},
      code = 0,
    ) {
      const openPromise = openProjectInEditor("/tmp/project", editor, env);
      child.emit("exit", code, null);
      await openPromise;
      return vi.mocked(spawn).mock.calls[0];
    }

    it("uses configured editor command with project path", async () => {
      const [command, args] = await openAndExit("code -n");
      expect(command).toBe("code");
      expect(args).toEqual(["-n", "/tmp/project"]);
    });

    it("waits for the editor to exit, so terminal editors keep the terminal", async () => {
      let settled = false;
      const openPromise = openProjectInEditor("/tmp/project", "vim", {}).then(() => {
        settled = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(settled).toBe(false);

      child.emit("exit", 0, null);
      await openPromise;
      expect(settled).toBe(true);
    });

    it("gives the editor stderr's terminal when stdout is captured", async () => {
      const isTTY = process.stdout.isTTY;
      process.stdout.isTTY = false;
      try {
        const [, , options] = await openAndExit("vim");
        expect(options).toEqual({ stdio: ["inherit", 2, "inherit"] });
      } finally {
        process.stdout.isTTY = isTTY;
      }
    });

    it("ignores Ctrl+C while the editor runs and restores it afterwards", async () => {
      const before = process.listenerCount("SIGINT");
      const openPromise = openProjectInEditor("/tmp/project", "vim", {});
      expect(process.listenerCount("SIGINT")).toBe(before + 1);

      child.emit("exit", 0, null);
      await openPromise;
      expect(process.listenerCount("SIGINT")).toBe(before);
    });

    it("reveals the folder when no editor is configured", async () => {
      const openPromise = openProjectInEditor("/tmp/project", undefined, {}, "darwin");
      child.emit("exit", 0, null);
      await openPromise;
      const [command, args] = vi.mocked(spawn).mock.calls[0];
      expect({ command, args }).toEqual({ command: "open", args: ["-R", "/tmp/project"] });
    });

    it("asks for an editor on windows instead of launching anything", async () => {
      await expect(
        openProjectInEditor("C:\\code\\project", undefined, {}, "win32"),
      ).rejects.toThrow(NO_EDITOR_MESSAGE);
      expect(spawn).not.toHaveBeenCalled();
    });

    it("uses VISUAL when config editor is not set", async () => {
      const [command, args] = await openAndExit(undefined, { VISUAL: "nvim" });
      expect(command).toBe("nvim");
      expect(args).toEqual(["/tmp/project"]);
    });

    it("uses EDITOR when VISUAL is not set", async () => {
      const [command, args] = await openAndExit(undefined, { EDITOR: "vim -p" });
      expect(command).toBe("vim");
      expect(args).toEqual(["-p", "/tmp/project"]);
    });

    it("prefers VISUAL over EDITOR", async () => {
      const [command] = await openAndExit(undefined, {
        VISUAL: "nvim",
        EDITOR: "vim",
      });
      expect(command).toBe("nvim");
    });

    it("reports a missing editor command by name", async () => {
      const openPromise = openProjectInEditor("/tmp/project", "nope-editor", {});
      child.emit("error", Object.assign(new Error("spawn nope-editor ENOENT"), { code: "ENOENT" }));
      await expect(openPromise).rejects.toThrow("Editor command not found: nope-editor");
    });

    it("rejects when the editor exits with an error", async () => {
      await expect(openAndExit("vim", {}, 1)).rejects.toThrow('Editor "vim" exited with code 1.');
    });
  });
});
