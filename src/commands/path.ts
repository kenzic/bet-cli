import { Command } from 'commander';
import { pickProjectBySlug } from '../ui/pick-project.js';
import { pathForStdout } from '../utils/terminal.js';

export function registerPath(program: Command): void {
  program
    .command('path <slug>')
    .description('Print the absolute path of a project by name')
    .action(async (slug: string) => {
      const picked = await pickProjectBySlug(slug);
      if (!picked) return;
      process.stdout.write(`${pathForStdout(picked.project.path)}\n`);
    });
}
