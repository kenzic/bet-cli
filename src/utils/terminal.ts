/**
 * Characters a terminal acts on instead of displaying: the C0 and C1 control
 * codes (which start escape sequences that can retitle the window, write the
 * clipboard, move the cursor or clear the screen), DEL, and the Unicode
 * bidirectional overrides (which reorder the text that follows them).
 * Tab and newline are kept.
 */
const CONTROL_CHARACTERS =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;

/**
 * Makes text from a project folder safe to print. Folder names and README
 * text are not written by the user, and plain-text output goes to the
 * terminal as it is. Use this for anything printed for a person to read;
 * leave `--json` and values meant for other programs exact.
 */
export function stripControlCharacters(text: string): string {
  return text.replace(CONTROL_CHARACTERS, "");
}

/**
 * A path as it should be written to stdout: exact when another program is
 * reading it (`cd "$(bet path x)"`), cleaned when it is shown on a terminal.
 */
export function pathForStdout(filePath: string): string {
  return process.stdout.isTTY ? stripControlCharacters(filePath) : filePath;
}

/** What JSON.stringify leaves unescaped but a terminal may still act on. */
const UNESCAPED_BY_JSON = /[\u007F-\u009F‪-‮⁦-⁩]/g;

/**
 * JSON for `--json` output. JSON.stringify escapes the C0 control codes but
 * writes DEL, the C1 control codes and bidirectional overrides as they are.
 * Here they become `\uXXXX` escapes: the parsed value is identical, and
 * nothing a terminal acts on is printed.
 */
export function toOutputJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(
    UNESCAPED_BY_JSON,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}
