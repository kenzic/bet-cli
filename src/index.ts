#!/usr/bin/env node
/**
 * Force color on before any module (including Ink/chalk) is loaded. chalk
 * detects color support from stdout, but the interactive UI renders on stderr
 * and stdout may be a pipe (the `bet` shell function of 0.4.1 and earlier
 * captured it for every command), so list/search/info would otherwise render
 * without color. ESM hoists static imports, so main.js must be loaded with a
 * dynamic import.
 *
 * Only when stderr (where the interactive UI renders) is a terminal: agents,
 * cron and scripts get plain text. The level comes from stderr because chalk
 * treats a numeric FORCE_COLOR as an exact level. A user-provided FORCE_COLOR
 * or NO_COLOR always wins.
 */
if (
  process.stderr.isTTY &&
  process.env.FORCE_COLOR === undefined &&
  process.env.NO_COLOR === undefined
) {
  const depth = process.stderr.getColorDepth();
  process.env.FORCE_COLOR = depth >= 24 ? "3" : depth >= 8 ? "2" : "1";
}

// Exit quietly when the reader goes away early (e.g. `bet list --plain | head -1`).
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

await import("./main.js");
