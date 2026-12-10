import { Command } from "commander";
import { getProjectSlugs } from "../lib/completion.js";

/** Subcommands offered at the first position, with zsh descriptions. */
const SUBCOMMANDS: [name: string, description: string][] = [
  ["update", "Scan roots and rebuild project index"],
  ["list", "List projects"],
  ["search", "Fuzzy-search projects"],
  ["info", "Show project details"],
  ["go", "Jump to a project"],
  ["edit", "Open a project in your editor"],
  ["path", "Print project path"],
  ["shell", "Print shell integration"],
  ["completion", "Print shell completion script"],
  ["skill", "Print or install the AI agent skill"],
  ["ignore", "Manage ignored project paths"],
  ["trust", "Manage folders bet may run git in"],
];

/** Subcommands whose first argument is a project slug. */
const SLUG_COMMANDS = ["go", "path", "info", "edit"];

/** Commands with their own subcommands, completed at the second position. */
const NESTED_SUBCOMMANDS: Record<string, string[]> = {
  skill: ["show", "install"],
  ignore: ["add", "rm", "list"],
  trust: ["add", "rm", "list"],
};

function nestedCases(body: (names: string) => string): string {
  return Object.entries(NESTED_SUBCOMMANDS)
    .map(([command, names]) => `      ${command}) ${body(names.join(" "))} ;;`)
    .join("\n");
}

export function zshScript(): string {
  const subcommands = SUBCOMMANDS.map(
    ([name, description]) => `    '${name}:${description}'`,
  ).join("\n");
  return `#compdef bet
_bet() {
  local -a subcommands slug_commands
  subcommands=(
${subcommands}
  )
  slug_commands=(${SLUG_COMMANDS.join(" ")})

  if (( CURRENT == 2 )); then
    _describe 'bet commands' subcommands
    return
  fi

  if (( CURRENT == 3 )); then
    case \$words[2] in
${nestedCases((names) => `compadd ${names}; return`)}
    esac
  fi

  if (( \${slug_commands[(Ie)\$words[2]]} )); then
    if (( CURRENT == 3 )); then
      local -a slugs expl
      # One slug per line; (f) splits on newlines only, so nothing is expanded.
      slugs=(\${(f)"\$(command bet completion --list 2>/dev/null)"})
      _wanted projects expl 'project' compadd -a slugs
    fi
    return
  fi

  _default
}
compdef _bet bet
`;
}

export function bashScript(): string {
  const subcommands = SUBCOMMANDS.map(([name]) => name).join(" ");
  return `_bet_completions() {
  local cur="\${COMP_WORDS[COMP_CWORD]}"

  if (( COMP_CWORD == 1 )); then
    COMPREPLY=(\$(compgen -W "${subcommands}" -- "\$cur"))
    return
  fi

  if (( COMP_CWORD == 2 )); then
    case "\${COMP_WORDS[1]}" in
${nestedCases((names) => `COMPREPLY=(\$(compgen -W "${names}" -- "\$cur")); return`)}
    esac
  fi

  case "\${COMP_WORDS[1]}" in
    ${SLUG_COMMANDS.join("|")})
      if (( COMP_CWORD == 2 )); then
        # Read slugs line by line: compgen -W would shell-expand them.
        # Bash inserts a completion as typed text, so each name is quoted
        # with printf %q: a folder called "a\$(cmd) b" lands on the command
        # line as one literal word instead of running cmd on Enter.
        # The prefix is matched without the backslashes such quoting adds.
        local slug
        COMPREPLY=()
        while IFS= read -r slug; do
          COMPREPLY+=("\$(printf '%q' "\$slug")")
        done < <(command bet completion --list --prefix "\${cur//\\\\/}" --shell bash 2>/dev/null)
      fi
      ;;
  esac
}
complete -F _bet_completions bet
`;
}

/** Names bash can insert unquoted without expanding or splitting them. */
const SAFE_UNQUOTED = /^[A-Za-z0-9._@+:,-]+$/;

/**
 * The bash script printed by bet 0.4.0 and 0.4.1 inserts names unquoted, and
 * a shell that already loaded it keeps it until it restarts. That script is
 * the only caller passing --prefix without --shell, so it is offered only
 * names that are safe unquoted. zsh quotes names itself and never sends
 * --prefix; the current bash script sends --shell.
 */
function isLegacyBashRequest(options: {
  prefix?: string;
  shell?: string;
}): boolean {
  return options.prefix !== undefined && options.shell === undefined;
}

export function registerCompletion(program: Command): void {
  program
    .command("completion [shell]")
    .description("Print shell completion script for project name autocompletion")
    .option("--list", "Print project slugs only (for use by completion script)")
    .option("--prefix <prefix>", "Filter slugs by prefix")
    .option(
      "--shell <shell>",
      "With --list: the shell inserting the names, which quotes them itself",
    )
    .action(
      async (
        shell: string | undefined,
        options: { list?: boolean; prefix?: string; shell?: string },
      ) => {
        if (options.list) {
          let slugs = await getProjectSlugs();
          if (options.prefix?.length) {
            const p = options.prefix.toLowerCase();
            slugs = slugs.filter((s) => s.toLowerCase().startsWith(p));
          }
          if (isLegacyBashRequest(options)) {
            slugs = slugs.filter((s) => SAFE_UNQUOTED.test(s));
          }
          for (const slug of slugs) {
            process.stdout.write(`${slug}\n`);
          }
          return;
        }

        const sh = shell?.toLowerCase() ?? "";
        if (sh === "zsh") {
          process.stdout.write(zshScript());
          return;
        }
        if (sh === "bash") {
          process.stdout.write(bashScript());
          return;
        }

        if (shell !== undefined) {
          process.stderr.write(
            `Unknown shell "${shell}". Use bash or zsh.\n`,
          );
          process.exitCode = 1;
          return;
        }

        process.stderr.write(
          "Usage: bet completion [bash|zsh]\n  eval \"$(bet completion zsh)\"\n",
        );
        process.exitCode = 1;
      },
    );
}
