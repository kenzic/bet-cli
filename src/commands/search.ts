import { Command, InvalidArgumentError } from 'commander';
import { readConfig } from '../lib/config.js';
import { listProjects, projectListLabel } from '../lib/projects.js';
import { searchProjects } from '../lib/search.js';
import type { Project } from '../lib/types.js';
import { emitSelection } from '../utils/output.js';
import { promptSearch } from '../ui/prompt.js';
import { SelectEntry } from '../ui/select.js';
import { stripControlCharacters, toOutputJson } from '../utils/terminal.js';

const MAX_ROWS = 18;
const DEFAULT_LIMIT = 50;

function parseLimit(value: string): number {
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1) {
    throw new InvalidArgumentError('Must be a positive integer.');
  }
  return limit;
}

export function registerSearch(program: Command): void {
  program
    .command('search [query...]')
    .description('Search projects')
    .option('--plain', 'Print a non-interactive list')
    .option('--json', 'Print JSON output')
    .option('--print', 'Print selected path only')
    .option('--limit <n>', 'Limit non-interactive results', parseLimit, DEFAULT_LIMIT)
    .action(
      async (
        queryWords: string[],
        options: { plain?: boolean; json?: boolean; print?: boolean; limit: number },
      ) => {
        const query = queryWords.join(' ');
        const config = await readConfig();
        const projects = listProjects(config);

        if (options.json || options.plain || !process.stdin.isTTY) {
          const results = searchProjects(projects, query).slice(0, options.limit);
          if (options.json) {
            process.stdout.write(`${toOutputJson(results)}\n`);
          } else if (results.length === 0) {
            process.stdout.write('No matches.\n');
          } else {
            for (const project of results) {
              process.stdout.write(
                `${stripControlCharacters(projectListLabel(project))}\n`,
              );
            }
          }
          return;
        }

        const entryByPath = new Map<string, SelectEntry<Project>>(
          projects.map((project) => [
            project.path,
            { type: 'item', label: projectListLabel(project), value: project },
          ]),
        );

        const selected = await promptSearch([...entryByPath.values()], {
          title: 'Search',
          initialQuery: query,
          maxRows: MAX_ROWS,
          // Keep Fuse's relevance order so the best match is at the top.
          filter: (items, q) =>
            q.trim()
              ? searchProjects(projects, q).map((p) => entryByPath.get(p.path)!)
              : items,
        });
        if (!selected) return;

        emitSelection(selected.value, { printOnly: options.print });
      },
    );
}
