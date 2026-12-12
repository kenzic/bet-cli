/**
 * scanRoots against a real directory tree (tests/scan.test.ts stubs the
 * directory walker; these cover how it is driven).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanRoots } from "../src/lib/scan.js";
import { computeMetadata } from "../src/lib/metadata.js";
import { DEFAULT_IGNORES } from "../src/lib/ignore.js";

// Permission bits do not stop root, and Windows has no equivalent of mode 000.
const cannotRevokeAccess = process.platform === "win32" || process.getuid?.() === 0;

describe("scanRoots on disk", () => {
  let root: string;
  const locked: string[] = [];

  beforeEach(() => {
    // realpath: on macOS the temp dir is reached through a symlink.
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bet-scan-")));
  });

  afterEach(() => {
    for (const dir of locked.splice(0)) fs.chmodSync(dir, 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  });

  function gitProject(...segments: string[]): string {
    const dir = path.join(root, ...segments);
    fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
    return dir;
  }

  function readmeProject(...segments: string[]): string {
    const dir = path.join(root, ...segments);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "README.md"), "# Readme\n");
    return dir;
  }

  function lock(dir: string): void {
    fs.chmodSync(dir, 0o000);
    locked.push(dir);
  }

  const found = async (ignoredPaths?: string[]) =>
    (await scanRoots([root], DEFAULT_IGNORES, ignoredPaths)).map((c) => c.path).sort();

  it("finds git and README projects", async () => {
    const api = gitProject("api");
    const notes = readmeProject("notes");
    expect(await found()).toEqual([api, notes]);
  });

  it.skipIf(cannotRevokeAccess)(
    "skips a folder it cannot read instead of failing the whole scan",
    async () => {
      const api = gitProject("api");
      const secret = path.join(root, "locked");
      gitProject("locked", "inside");
      lock(secret);

      expect(await found()).toEqual([api]);
    },
  );

  it.skipIf(cannotRevokeAccess)(
    "computes metadata for a project with an unreadable subfolder",
    async () => {
      const api = gitProject("api");
      fs.writeFileSync(path.join(api, "index.js"), "");
      fs.mkdirSync(path.join(api, "private"));
      lock(path.join(api, "private"));

      const metadata = await computeMetadata(api, false, DEFAULT_IGNORES);

      expect(metadata.lastModifiedAt).toBeDefined();
    },
  );

  describe("ignored paths", () => {
    it("does not return projects inside an ignored path", async () => {
      const api = gitProject("api");
      gitProject("vendor-drop", "tool");
      readmeProject("vendor-drop", "docs");

      expect(await found([path.join(root, "vendor-drop")])).toEqual([api]);
    });

    it("does not return an ignored project itself", async () => {
      const api = gitProject("api");
      const old = gitProject("old");

      expect(await found([old])).toEqual([api]);
    });

    it("does not ignore a sibling whose name merely starts the same", async () => {
      gitProject("app");
      const appTwo = gitProject("app-two");

      expect(await found([path.join(root, "app")])).toEqual([appTwo]);
    });

    it("treats glob characters in an ignored folder's name literally", async () => {
      const odd = "we(i)rd [x] {y} a+b @c !d *e";
      gitProject(odd, "inner");
      // Would match the ignored name if it were read as a glob.
      const lookalike = gitProject("weird x y ab c d e");

      expect(await found([path.join(root, odd)])).toEqual([lookalike]);
    });

    it("returns nothing for a root that is itself ignored", async () => {
      gitProject("api");
      expect(await found([root])).toEqual([]);
    });

    it.skipIf(cannotRevokeAccess)("never enters an ignored folder", async () => {
      const api = gitProject("api");
      const ignored = path.join(root, "keep-out");
      gitProject("keep-out", "inner");
      lock(ignored);

      // Unreadable and ignored: either reason alone is enough to skip it.
      expect(await found([ignored])).toEqual([api]);
    });
  });
});
