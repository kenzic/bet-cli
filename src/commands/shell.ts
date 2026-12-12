import { Command } from "commander";

/**
 * The `bet` shell function. A CLI cannot change its parent shell's directory,
 * so for the commands that can pick a project the function hands bet a
 * private temp file, and bet writes the chosen folder there (see
 * utils/output.ts).
 *
 * What the function must never do is evaluate text bet prints: project and
 * folder names are not chosen by the user, and they are part of that output.
 * So stdout is left alone, the folder is passed to `cd` as data, and the only
 * thing evaluated is `onEnter`, which the user wrote in their own
 * projects.json and which arrives in the private file.
 *
 * Only `go`, `search` and `list` can select a project; every other command
 * runs untouched. The file holds <dir>\0<onEnter>\0.
 *
 * The snippet carries no comments: zsh does not accept them at an
 * interactive prompt, where some users paste it.
 */
export const SHELL_SNIPPET = [
  "bet() {",
  '  case "${1-}" in',
  "    go|search|list|ls) ;;",
  '    *) command bet "$@"; return ;;',
  "  esac",
  "",
  "  local bet_nav bet_rc bet_dir bet_enter",
  '  bet_nav="$(mktemp "${TMPDIR:-/tmp}/bet-nav.XXXXXX")" || { command bet "$@"; return; }',
  '  BET_NAV_FILE="$bet_nav" command bet "$@"',
  "  bet_rc=$?",
  '  bet_dir="" bet_enter=""',
  '  if [[ $bet_rc -eq 0 && -s "$bet_nav" ]]; then',
  "    { IFS= read -r -d '' bet_dir; IFS= read -r -d '' bet_enter; } < \"$bet_nav\"",
  "  fi",
  '  rm -f -- "$bet_nav"',
  "",
  '  if [[ -n "$bet_dir" ]]; then',
  '    cd -- "$bet_dir" || return',
  '    if [[ -n "$bet_enter" ]]; then',
  '      eval "$bet_enter"',
  "    fi",
  "  fi",
  "  return $bet_rc",
  "}",
].join("\n");

export function registerShell(program: Command): void {
  program
    .command("shell")
    .description("Print shell integration for cd support")
    .action(() => {
      process.stdout.write(`${SHELL_SNIPPET}\n`);
    });
}
