import { spawn } from "node:child_process";

export type LaunchCommand = {
  command: string;
  args: string[];
};

function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (const char of input) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }

    if (char === "\\") {
      escaped = true;
      continue;
    }

    if (char === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }

    if (char === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }

    if (!inSingle && !inDouble && /\s/.test(char)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }

    current += char;
  }

  if (escaped || inSingle || inDouble) {
    throw new Error("Invalid editor command in config.");
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

export function parseEditorCommand(editor: string): LaunchCommand {
  const trimmed = editor.trim();
  if (!trimmed) {
    throw new Error("Config editor must not be empty.");
  }

  const tokens = tokenizeCommand(trimmed);
  if (tokens.length === 0) {
    throw new Error("Config editor must not be empty.");
  }

  const [command, ...args] = tokens;
  return { command, args };
}

export const NO_EDITOR_MESSAGE =
  'No editor configured. Set "editor" in config.json, or $VISUAL or $EDITOR.';

/**
 * What `bet edit` runs when no editor is configured: show the project folder
 * in the file manager. The folder is never *opened*, because its name is not
 * something the user chose: macOS launches a folder called `*.app` as an
 * application when it is opened.
 *
 * Returns undefined where there is no safe way to do this. On Windows the
 * usual `cmd /c start` re-parses the path as a command line.
 */
export function getRevealCommand(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): LaunchCommand | undefined {
  if (platform === "darwin") {
    return { command: "open", args: ["-R", targetPath] };
  }

  if (platform === "win32") {
    return undefined;
  }

  return { command: "xdg-open", args: [targetPath] };
}

function getEnvEditor(env: NodeJS.ProcessEnv): string | undefined {
  const visual = env.VISUAL?.trim();
  if (visual) return visual;

  const editor = env.EDITOR?.trim();
  if (editor) return editor;

  return undefined;
}

const IGNORED_SIGNALS = ["SIGINT", "SIGQUIT"] as const;

/**
 * Runs the editor in the foreground on the user's terminal and waits for it,
 * like git does. GUI launchers (code, cursor, open) hand off and return at
 * once; terminal editors (vim, nano) need the terminal until they exit.
 */
function runEditor(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    // stdout may be captured (the `bet` shell function of 0.4.1 and earlier
    // did so for every command). Hand the editor stderr's terminal instead:
    // terminal editors refuse to draw into a pipe.
    const child = spawn(command, args, {
      stdio: ["inherit", process.stdout.isTTY ? "inherit" : 2, "inherit"],
    });

    // Ctrl+C belongs to the editor; bet must not exit out from under it.
    const ignore = () => {};
    for (const signal of IGNORED_SIGNALS) process.on(signal, ignore);
    const cleanup = () => {
      for (const signal of IGNORED_SIGNALS) process.off(signal, ignore);
    };

    child.once("error", (error: NodeJS.ErrnoException) => {
      cleanup();
      reject(
        error.code === "ENOENT"
          ? new Error(`Editor command not found: ${command}`)
          : error,
      );
    });

    child.once("exit", (code, signal) => {
      cleanup();
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `Editor "${command}" exited with ${signal ? `signal ${signal}` : `code ${code}`}.`,
        ),
      );
    });
  });
}

export async function openProjectInEditor(
  projectPath: string,
  configuredEditor?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const preferredEditor = configuredEditor?.trim() || getEnvEditor(env);
  if (preferredEditor) {
    const parsed = parseEditorCommand(preferredEditor);
    await runEditor(parsed.command, [...parsed.args, projectPath]);
    return;
  }

  const fallback = getRevealCommand(projectPath, platform);
  if (!fallback) {
    throw new Error(NO_EDITOR_MESSAGE);
  }
  await runEditor(fallback.command, fallback.args);
}
