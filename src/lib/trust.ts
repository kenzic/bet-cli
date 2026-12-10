import { isSameOrSubpath } from "../utils/paths.js";

/**
 * Whether bet may run git inside `projectPath`.
 *
 * git obeys the configuration stored in the folder it runs in, and that
 * configuration can name commands to run (fsmonitor, filters, hooks, the gpg
 * program). A folder that arrived as an archive, a copy or a sync can carry
 * such configuration, so indexing it must not run git there.
 *
 * bet therefore runs git only in folders the user has marked as their own
 * with `bet trust add`. Trust comes from bet's own config file and from
 * nowhere else: nothing inside a scanned folder can grant it, and neither
 * `bet update` nor the scheduled update ever adds to it.
 *
 * Trusting a folder covers everything inside it, so trusting a root covers
 * every project under that root, including ones added later.
 */
export function isPathTrusted(
  projectPath: string,
  trustedPaths: string[] | undefined,
): boolean {
  if (!trustedPaths || trustedPaths.length === 0) return false;
  return trustedPaths.some((trusted) => isSameOrSubpath(projectPath, trusted));
}
