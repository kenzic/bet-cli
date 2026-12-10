import os from 'node:os';
import path from 'node:path';

export function expandHome(inputPath: string): string {
  if (!inputPath) return inputPath;
  if (inputPath === '~') return os.homedir();
  if (inputPath.startsWith('~/')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function normalizeAbsolute(inputPath: string): string {
  return path.resolve(expandHome(inputPath));
}

/** True when `candidate` is `parent` itself or lies anywhere inside it. */
export function isSameOrSubpath(candidate: string, parent: string): boolean {
  return candidate === parent || isSubpath(candidate, parent);
}

export function isSubpath(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  // Check for a ".." segment, not a ".." prefix: "..cache" is a valid child dir.
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  );
}
