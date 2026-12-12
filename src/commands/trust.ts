import { Command } from "commander";
import { readConfig, writeConfig } from "../lib/config.js";
import { isSameOrSubpath, normalizeAbsolute } from "../utils/paths.js";

/**
 * `bet trust` records which folders are the user's own. bet runs git only in
 * those (see lib/trust.ts for why). It is the one place trust is granted, and
 * only by an explicit command naming a path.
 */
export function registerTrust(program: Command): void {
  const trustCmd = program
    .command("trust")
    .description("Manage folders bet may run git in (for git status)");

  trustCmd
    .command("add [filepath]")
    .description(
      "Trust a project folder, or a whole root, that you created or cloned yourself",
    )
    .option("--this", "Trust the current folder")
    .action(async (filepath: string | undefined, options: { this?: boolean }) => {
      const pathToAdd = options.this ? process.cwd() : filepath;
      if (pathToAdd === undefined || pathToAdd === "") {
        process.stderr.write(
          "Error: Provide a path or use --this to trust the current folder.\n",
        );
        process.exitCode = 1;
        return;
      }
      const normalized = normalizeAbsolute(pathToAdd);
      const config = await readConfig();

      if (!config.roots.length) {
        process.stderr.write(
          "Error: No roots configured. Add roots first (e.g. bet update --roots /path/to/code).\n",
        );
        process.exitCode = 1;
        return;
      }

      const rootPaths = config.roots.map((r) => r.path);
      if (!rootPaths.some((rootPath) => isSameOrSubpath(normalized, rootPath))) {
        process.stderr.write(
          `Error: Path must be under a configured root. Use an absolute path (e.g. /path/to/project), not a project slug.\n  Path: ${normalized}\n  Roots: ${rootPaths.join(", ")}\n`,
        );
        process.exitCode = 1;
        return;
      }

      const trustedPaths = config.trustedPaths ?? [];
      const coveredBy = trustedPaths.find((trusted) =>
        isSameOrSubpath(normalized, trusted),
      );
      if (coveredBy !== undefined) {
        process.stdout.write(
          coveredBy === normalized
            ? `Already trusted: ${normalized}\n`
            : `Already trusted: ${normalized} (inside ${coveredBy})\n`,
        );
        return;
      }

      await writeConfig({
        ...config,
        trustedPaths: [...trustedPaths, normalized],
      });
      process.stdout.write(`Trusted: ${normalized}\n`);
      if (rootPaths.includes(normalized)) {
        process.stdout.write(
          "  This is a root: every project under it is trusted, including ones added later.\n",
        );
      }
      process.stdout.write("  Run bet update to refresh git status.\n");
    });

  trustCmd
    .command("rm <filepath>")
    .description("Stop trusting a path")
    .action(async (filepath: string) => {
      const normalized = normalizeAbsolute(filepath);
      const config = await readConfig();
      const trustedPaths = config.trustedPaths ?? [];

      if (!trustedPaths.includes(normalized)) {
        process.stdout.write(`Not in trust list: ${normalized}\n`);
        return;
      }

      const nextTrustedPaths = trustedPaths.filter((p) => p !== normalized);
      await writeConfig({
        ...config,
        trustedPaths: nextTrustedPaths.length > 0 ? nextTrustedPaths : undefined,
      });
      process.stdout.write(`Removed from trust list: ${normalized}\n`);
    });

  trustCmd
    .command("list")
    .description("List trusted paths")
    .action(async () => {
      const config = await readConfig();
      for (const p of config.trustedPaths ?? []) {
        process.stdout.write(`${p}\n`);
      }
    });
}
