import { Command, Option } from "commander";
import {
  SkillConflictError,
  SkillSymlinkError,
  installSkill,
  readBundledSkill,
  resolveSkillInstallDir,
} from "../lib/skill.js";

export function registerSkill(program: Command): void {
  const skill = program
    .command("skill")
    .description("Print or install the AI agent skill for bet");

  skill
    .command("show", { isDefault: true })
    .description("Print the agent skill (SKILL.md) to stdout (default)")
    .action(async () => {
      process.stdout.write(await readBundledSkill());
    });

  skill
    .command("install")
    .description("Install the agent skill for Claude Code (~/.claude/skills/bet)")
    .addOption(
      new Option(
        "--project",
        "Install into ./.claude/skills/bet for the current project only",
      ).conflicts("dir"),
    )
    .option(
      "--dir <skills-dir>",
      "Install into <skills-dir>/bet, e.g. another agent's skills directory",
    )
    .option("--force", "Overwrite an installed copy that differs from this version")
    .action(
      async (options: { project?: boolean; dir?: string; force?: boolean }) => {
        const target = resolveSkillInstallDir(options);
        try {
          const result = await installSkill(target, {
            force: options.force,
            // A project folder is not necessarily the user's own work: the
            // skill must land inside it, not wherever a link in it points.
            containedIn: options.project ? process.cwd() : undefined,
          });
          const message = {
            installed: `Installed the bet skill to ${result.dir}`,
            updated: `Updated the bet skill at ${result.dir}`,
            unchanged: `The bet skill at ${result.dir} is already up to date`,
          }[result.status];
          process.stdout.write(`${message}\n`);
        } catch (error) {
          if (error instanceof SkillSymlinkError) {
            process.stderr.write(`Error: ${error.message}\n`);
            process.exitCode = 1;
            return;
          }
          if (!(error instanceof SkillConflictError)) throw error;
          process.stderr.write(
            `Error: ${error.message}\n` +
              "Re-run with --force to overwrite it (local edits will be lost).\n",
          );
          process.exitCode = 1;
        }
      },
    );
}
