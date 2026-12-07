import chalk, { Chalk } from "chalk";

/**
 * Chalk for text written to stdout. index.ts forces color on for the
 * interactive UI, which renders on stderr; stdout that is piped or captured
 * (scripts, agents, `bet list --plain | grep`) must stay plain text.
 */
export const stdoutColor = process.stdout.isTTY ? chalk : new Chalk({ level: 0 });
