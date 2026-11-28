import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

export class WorkspaceError extends Error {
  override name = 'WorkspaceError';
}

export async function resolveInWorkspace(
  root: string,
  requested: string,
): Promise<string> {
  const realRoot = await realpath(root);
  const target = await realpathAllowingMissing(
    path.resolve(root, requested),
    requested,
  );
  if (!isInside(realRoot, target)) {
    throw new WorkspaceError(`"${requested}" is outside the workspace`);
  }
  return target;
}

async function realpathAllowingMissing(
  target: string,
  requested: string,
): Promise<string> {
  const missing: string[] = [];
  let current = target;
  for (;;) {
    try {
      return path.join(await realpath(current), ...missing.reverse());
    } catch (error) {
      if (!isMissing(error)) throw error;
      if (await existsAsLink(current)) {
        throw new WorkspaceError(
          `"${requested}" goes through a broken symbolic link`,
        );
      }
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

async function existsAsLink(entry: string): Promise<boolean> {
  try {
    await lstat(entry);
    return true;
  } catch {
    return false;
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}
