import { stdoutColor as chalk } from "../utils/color.js";
import { Command } from "commander";
import React from "react";
import { renderToString, Box, Text } from "ink";
import { getDirtyStatus, isInsideGitRepo } from "../lib/git.js";
import { isPathTrusted } from "../lib/trust.js";
import { shellQuote } from "../utils/shell.js";
import {
  stripControlCharacters as clean,
  toOutputJson,
} from "../utils/terminal.js";
import { formatDate } from "../utils/format.js";
import { pickProjectBySlug } from "../ui/pick-project.js";
import { readReadmeContent } from "../lib/readme.js";
import Markdown from "../ui/markdown.js";

type MetaRowProps = {
  label: string;
  value: string;
  valueColor?:
    | "green"
    | "red"
    | "yellow"
    | "blue"
    | "cyan"
    | "magenta"
    | "gray";
};

const MetaRow: React.FC<MetaRowProps> = ({ label, value, valueColor }) => (
  <Box>
    {/* Keep the label intact; long values (paths) wrap instead. */}
    <Box flexShrink={0} marginRight={1}>
      <Text bold color="gray">{`${label}:`}</Text>
    </Box>
    <Text color={valueColor} bold={!!valueColor}>
      {value}
    </Text>
  </Box>
);

export function registerInfo(program: Command): void {
  program
    .command("info <slug>")
    .description("Show project details")
    .option("--json", "Print JSON output")
    .option("--full", "Show full README content")
    .action(
      async (slug: string, options: { json?: boolean; full?: boolean }) => {
        const picked = await pickProjectBySlug(slug);
        if (!picked) return;
        const { project, config } = picked;

        if (options.json) {
          process.stdout.write(`${toOutputJson(project)}\n`);
          return;
        }

        const description =
          project.user?.description ?? project.auto.description ?? "—";
        // Git status is computed live, but only where the user has said the
        // folder is theirs: git obeys the config inside the folder it runs in.
        const hasGit = await isInsideGitRepo(project.path);
        const gitSkipped =
          hasGit && !isPathTrusted(project.path, config.trustedPaths);
        const dirty =
          hasGit && !gitSkipped ? await getDirtyStatus(project.path) : undefined;
        const dirtyLabel = gitSkipped
          ? "not checked"
          : dirty === undefined
            ? "unknown"
            : dirty
              ? "yes"
              : "no";
        const trustCommand = `bet trust add ${shellQuote(project.path)}`;

        if (process.stdin.isTTY) {
          const readme = options.full
            ? await readReadmeContent(project.path, { full: true })
            : null;
          const markdown = readme ?? description;

          const view = (
            <Box flexDirection="column" width="100%">
              <Box
                width="100%"
                borderStyle="single"
                borderColor="green"
                paddingX={1}
                paddingY={1}
                marginBottom={1}
                flexDirection="column"
              >
                <Box width="100%" paddingBottom={1}>
                  <Text color="green" bold>
                    {project.slug}
                  </Text>
                </Box>
                <Box width="100%">
                  <Text color="cyan">{project.path}</Text>
                </Box>
              </Box>
              <Box
                borderStyle="round"
                borderColor="cyan"
                padding={1}
                flexDirection="column"
                marginBottom={1}
              >
                <Box marginBottom={1}>
                  <Text bold color="magenta">
                    Details
                  </Text>
                </Box>
                <Box flexDirection="column">
                  <MetaRow
                    label="Git"
                    value={hasGit ? "yes" : "no"}
                    valueColor={hasGit ? "green" : "yellow"}
                  />
                  <MetaRow
                    label="Git dirty"
                    value={dirtyLabel}
                    valueColor={
                      dirty === undefined ? "yellow" : dirty ? "red" : "green"
                    }
                  />
                  <MetaRow
                    label="README"
                    value={project.hasReadme ? "yes" : "no"}
                    valueColor={project.hasReadme ? "green" : "yellow"}
                  />
                  <MetaRow
                    label="Started"
                    value={formatDate(project.auto.startedAt)}
                  />
                  <MetaRow
                    label="Last modified"
                    value={formatDate(project.auto.lastModifiedAt)}
                  />
                  <MetaRow
                    label="Last indexed"
                    value={formatDate(project.auto.lastIndexedAt)}
                  />

                  <MetaRow label="Root" value={project.rootName} />
                  <MetaRow label="Root path" value={project.root} />
                  {project.user?.tags?.length ? (
                    <MetaRow
                      label="Tags"
                      value={project.user.tags.join(", ")}
                      valueColor="magenta"
                    />
                  ) : null}
                  {project.user?.onEnter ? (
                    <MetaRow
                      label="On enter"
                      value={project.user.onEnter}
                      valueColor="blue"
                    />
                  ) : null}
                </Box>
              </Box>
              <Box
                borderStyle="round"
                borderColor="magenta"
                padding={1}
                flexDirection="column"
              >
                <Box marginBottom={1}>
                  <Text bold color="magenta">
                    Description
                  </Text>
                </Box>
                <Markdown>{markdown}</Markdown>
              </Box>
              {!options.full && project.hasReadme ? (
                <Box marginTop={1}>
                  <Text color="yellow">
                    Tip: Run <Text bold>bet info {project.slug} --full</Text> to
                    read the full README.
                  </Text>
                </Box>
              ) : null}
              {gitSkipped ? (
                <Box marginTop={1}>
                  <Text color="yellow">
                    Git status is only checked in folders you have trusted. If
                    this project is yours: <Text bold>{trustCommand}</Text>
                  </Text>
                </Box>
              ) : null}
            </Box>
          );

          // A one-shot view: print it once. A live render() redraws frames
          // taller than the terminal on exit, leaving a second copy behind.
          const columns = process.stdout.columns ?? process.stderr.columns ?? 80;
          process.stdout.write(`${renderToString(view, { columns })}\n`);
          return;
        }

        // Plain text goes to the terminal as it is, so everything that comes
        // from the project folder (names, README text) is cleaned first.
        process.stdout.write(`${chalk.bold(clean(project.slug))}\n`);
        process.stdout.write(`${chalk.dim(clean(project.path))}\n\n`);

        process.stdout.write(
          `${chalk.bold("Root:")} ${clean(project.rootName)}\n`,
        );
        process.stdout.write(
          `${chalk.bold("Root path:")} ${clean(project.root)}\n`,
        );
        process.stdout.write(
          `${chalk.bold("Git:")} ${hasGit ? "yes" : "no"}\n`,
        );
        process.stdout.write(
          `${chalk.bold("README:")} ${project.hasReadme ? "yes" : "no"}\n\n`,
        );

        const descToShow =
          options.full && project.hasReadme
            ? ((await readReadmeContent(project.path, { full: true })) ??
              description)
            : description;
        process.stdout.write(
          `${chalk.bold("Description:")} ${clean(descToShow)}\n`,
        );
        process.stdout.write(
          `${chalk.bold("Started:")} ${formatDate(project.auto.startedAt)}\n`,
        );
        process.stdout.write(
          `${chalk.bold("Last modified:")} ${formatDate(project.auto.lastModifiedAt)}\n`,
        );
        process.stdout.write(
          `${chalk.bold("Last indexed:")} ${formatDate(project.auto.lastIndexedAt)}\n`,
        );
        process.stdout.write(
          `${chalk.bold("Dirty:")} ${dirtyLabel}${gitSkipped ? ` (folder not trusted; if it is yours: ${clean(trustCommand)})` : ""}\n`,
        );

        if (project.user?.tags?.length) {
          process.stdout.write(
            `${chalk.bold("Tags:")} ${clean(project.user.tags.join(", "))}\n`,
          );
        }

        if (project.user?.onEnter) {
          process.stdout.write(
            `${chalk.bold("On enter:")} ${clean(project.user.onEnter)}\n`,
          );
        }
      },
    );
}
