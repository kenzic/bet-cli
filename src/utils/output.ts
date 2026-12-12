import fs, { constants as fsConstants } from "node:fs";
import { Project } from "../lib/types.js";
import { isLegacyShellFunction, writeLegacySelection } from "./legacy-shell.js";
import { shellQuote } from "./shell.js";
import { pathForStdout } from "./terminal.js";

export type OutputMode = {
  printOnly?: boolean;
  noEnter?: boolean;
};

/**
 * Hands the selection to the `bet` shell function through the temp file it
 * created and named in BET_NAV_FILE, as two NUL-terminated fields:
 * the folder, then the onEnter command (possibly empty).
 *
 * NUL cannot occur in a path, so the function can read the folder back
 * exactly, whatever characters its name contains, and pass it to `cd` as data.
 *
 * The file must already exist and be a regular file: bet never creates one
 * at a path taken from the environment, and never writes through a symlink.
 * Returns false when the selection could not be handed over.
 */
function writeNavigation(
  navFile: string,
  dir: string,
  onEnter: string | undefined,
): boolean {
  const noFollow: number = fsConstants.O_NOFOLLOW ?? 0;
  const nonBlock: number = fsConstants.O_NONBLOCK ?? 0;
  let fd: number | undefined;
  try {
    fd = fs.openSync(
      navFile,
      fsConstants.O_WRONLY | fsConstants.O_TRUNC | noFollow | nonBlock,
    );
    if (!fs.fstatSync(fd).isFile()) return false;
    fs.writeSync(fd, `${dir}\0${(onEnter ?? "").replaceAll("\0", "")}\0`);
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function emitSelection(project: Project, mode: OutputMode = {}): void {
  if (mode.printOnly) {
    process.stdout.write(`${pathForStdout(project.path)}\n`);
    return;
  }

  const onEnter = mode.noEnter ? undefined : project.user?.onEnter;

  const navFile = process.env.BET_NAV_FILE;
  if (navFile && writeNavigation(navFile, project.path, onEnter)) {
    return;
  }

  // The shell function from bet 0.4.1 and earlier: see utils/legacy-shell.ts.
  if (!navFile && isLegacyShellFunction()) {
    const lines: string[] = [`cd ${shellQuote(project.path)}`];
    if (onEnter) lines.push(onEnter);
    writeLegacySelection(lines.join("\n"));
    return;
  }

  // No shell integration: print the path for the caller to use.
  process.stdout.write(`${pathForStdout(project.path)}\n`);
}
