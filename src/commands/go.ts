import { Command } from 'commander';
import { emitSelection } from '../utils/output.js';
import { pickProjectBySlug } from '../ui/pick-project.js';

export function registerGo(program: Command): void {
  program
    .command('go <slug>')
    .description('Print a shell snippet to cd into a project')
    .option('--print', 'Print selected path only')
    .option('--no-enter', 'Do not run onEnter command')
    .action(async (slug: string, options: { print?: boolean; enter?: boolean }) => {
      const picked = await pickProjectBySlug(slug);
      if (!picked) return;
      emitSelection(picked.project, {
        printOnly: options.print,
        noEnter: options.enter === false,
      });
    });
}
