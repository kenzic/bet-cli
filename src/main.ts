import { createRequire } from "node:module";
import { Command } from "commander";
import { registerUpdate } from "./commands/update.js";
import { registerList } from "./commands/list.js";
import { registerSearch } from "./commands/search.js";
import { registerInfo } from "./commands/info.js";
import { registerGo } from "./commands/go.js";
import { registerPath } from "./commands/path.js";
import { registerShell } from "./commands/shell.js";
import { registerCompletion } from "./commands/completion.js";
import { registerIgnore } from "./commands/ignore.js";
import { registerEdit } from "./commands/edit.js";

const { version } = createRequire(import.meta.url)("../package.json") as {
  version: string;
};

const ASCII_HEADER = `
                            ░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░
                        ░░░░░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░
                    ░░░░░░░░░░░░░   ░░░░░░                                 ░░░░░░
                ░░░░░░░░░░░░░░░░░   ░░░░░░                                 ░░░░░░
            ░░░░░░░░░░░░░   ░░░░░   ░░░░░░                                 ░░░░░░
        ░░░░░░░░░░░░░       ░░░░░   ░░░░░░                                 ░░░░░░
      ░░░░░░░░░░░░          ░░░░░   ░░░░░░                                 ░░░░░░
         ░░░░░░░░░░░░░░░░   ░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░             ░░░░░░
              ░░░░░░░░░░░░░░░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░             ░░░░░░
                   ░░░░░░░░░░░░░░   ░░░░░░                                 ░░░░░░
                        ░░░░░░░░░   ░░░░░░                                 ░░░░░░
                            ░░░░░   ░░░░░░                                 ░░░░░░
                            ░░░░░   ░░░░░░                                 ░░░░░░
                            ░░░░░   ░░░░░░                                 ░░░░░░
       ░░░░░░░░░░░░░░░░░░░░░░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░             ░░░░░░
       ░░░░░░░░░░░░░░░░░░░░░░░░░░   ░░░░░░░░░░░░░░░░░░░░░░░░░░             ░░░░░░
`;

const AGENT_SKILL_HELP = `
AI agent skill:
  bet ships an agent skill that teaches AI coding agents (Claude Code,
  Cursor, etc.) how to drive this CLI from natural-language requests.
  Install it to supercharge your agent — drop the skills/bet/ folder
  into your harness's skills directory (e.g. ~/.claude/skills/bet/).

    https://github.com/kenzic/bet-cli/tree/main/skills/bet
`;

const program = new Command();

program
  .name("bet")
  .description("Explore and jump between local projects.")
  .version(version);

// Help groups are listed in the order commands are registered.
program.commandsGroup("Projects:");
registerList(program);
registerSearch(program);
registerInfo(program);
registerGo(program);
registerEdit(program);
registerPath(program);

program.commandsGroup("Shell integration:");
registerShell(program);
registerCompletion(program);

program.commandsGroup("Index & config:");
registerUpdate(program);
registerIgnore(program);
program.helpCommand(true);

program.addHelpText("before", ASCII_HEADER);
program.addHelpText("after", AGENT_SKILL_HELP);

program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
