import { readConfig } from '../lib/config.js';
import { findBySlug, listProjects, projectLabel } from '../lib/projects.js';
import type { Config, Project } from '../lib/types.js';
import { promptSelect } from './prompt.js';
import { stripControlCharacters } from '../utils/terminal.js';

/**
 * Resolves a slug to a single project. When several projects share the slug,
 * prompts interactively (TTY) or lists the candidates and fails (non-TTY).
 * On failure, writes the reason to stderr, sets a non-zero exit code, and
 * returns undefined. Also returns undefined if the user cancels the prompt.
 */
export async function pickProjectBySlug(
  slug: string,
): Promise<{ project: Project; config: Config } | undefined> {
  const config = await readConfig();
  const matches = findBySlug(listProjects(config), slug);

  if (matches.length === 0) {
    process.stderr.write(`No project found for slug "${slug}".\n`);
    process.exitCode = 1;
    return undefined;
  }

  if (matches.length === 1) {
    return { project: matches[0], config };
  }

  if (!process.stdin.isTTY) {
    process.stderr.write(`Slug "${slug}" is ambiguous. Matches:\n`);
    for (const item of matches) {
      process.stderr.write(
        `  ${stripControlCharacters(`${projectLabel(item)} ${item.path}`)}\n`,
      );
    }
    process.exitCode = 1;
    return undefined;
  }

  const selected = await promptSelect(
    matches.map((item) => ({
      type: 'item' as const,
      label: projectLabel(item),
      hint: item.path,
      value: item,
    })),
    { title: `Select ${slug}` },
  );
  return selected ? { project: selected.value, config } : undefined;
}
