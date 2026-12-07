import { Command } from "commander";
import { openProjectInEditor } from "../lib/editor.js";
import { pickProjectBySlug } from "../ui/pick-project.js";

export function registerEdit(program: Command): void {
  program
    .command("edit <slug>")
    .description("Open a project in your editor")
    .action(async (slug: string) => {
      const picked = await pickProjectBySlug(slug);
      if (!picked) return;
      await openProjectInEditor(picked.project.path, picked.config.editor);
    });
}
