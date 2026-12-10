/**
 * Support for the `bet` shell function printed by bet 0.4.1 and earlier.
 *
 * That function captures everything bet prints and, if the output starts with
 * `__BET_EVAL__`, evaluates the rest as shell code. Any command whose output
 * can begin with a folder name was therefore a way to run code: a project
 * folder named `__BET_EVAL__<command>;#...` only had to be the first line of
 * `bet search --plain`.
 *
 * The current function (commands/shell.ts) does not evaluate output at all.
 * But a shell that loaded the old one keeps it until it restarts, and a copy
 * pasted into an rc file stays until it is replaced. For those, this module:
 *
 * - makes sure output can begin with the marker only when bet itself emits a
 *   selection, by prefixing a space to anything else that would;
 * - asks the user, on stderr, to reload the shell integration.
 *
 * Remove this module, and the legacy branch in utils/output.ts, once the old
 * function is no longer in use.
 */
export const LEGACY_EVAL_MARKER = "__BET_EVAL__";

const RELOAD_NOTICE =
  "bet: this shell is using the `bet` function from an older version.\n" +
  '     Restart the shell, or run:  eval "$(bet shell)"\n';

type StdoutWrite = typeof process.stdout.write;

let unguardedWrite: StdoutWrite | undefined;

/** True when bet was started by the old shell function, which sets BET_EVAL=1. */
export function isLegacyShellFunction(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.BET_EVAL === "1" && !env.BET_NAV_FILE;
}

/**
 * Whether output beginning with `firstChunk` could go on to begin with the
 * marker: either it already does, or it is a shorter prefix of it that later
 * writes could complete.
 */
function couldBecomeMarker(firstChunk: string): boolean {
  return LEGACY_EVAL_MARKER.startsWith(
    firstChunk.slice(0, LEGACY_EVAL_MARKER.length),
  );
}

/** Call once at startup, before any command writes to stdout. */
export function guardLegacyShellOutput(): void {
  if (!isLegacyShellFunction() || unguardedWrite) return;

  const original = process.stdout.write.bind(process.stdout) as StdoutWrite;
  unguardedWrite = original;

  let atStart = true;
  const guarded = (chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
    if (atStart) {
      const text =
        typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      if (text.length > 0) {
        atStart = false;
        if (couldBecomeMarker(text)) {
          return (original as (...args: unknown[]) => boolean)(` ${text}`, ...rest);
        }
      }
    }
    return (original as (...args: unknown[]) => boolean)(chunk, ...rest);
  };
  process.stdout.write = guarded as StdoutWrite;

  process.stderr.write(RELOAD_NOTICE);
}

/** Writes a selection for the old shell function, bypassing the guard. */
export function writeLegacySelection(snippet: string): void {
  const write = unguardedWrite ?? process.stdout.write.bind(process.stdout);
  write(`${LEGACY_EVAL_MARKER}${snippet}`);
}
