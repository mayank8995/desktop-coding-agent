import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveInWorkspace, WorkspaceError } from './workspace.js';

let base: string;
let root: string;
let outside: string;

beforeAll(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'devagent-ws-')));
  root = path.join(base, 'workspace');
  outside = path.join(base, 'outside');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(root, 'src', 'a.txt'), 'inside');
  await writeFile(path.join(root, '..notes.txt'), 'inside');
  await writeFile(path.join(outside, 'secret.txt'), 'secret');
  await symlink(outside, path.join(root, 'escape'), 'junction');
  await symlink(
    path.join(root, 'src'),
    path.join(root, 'src-link'),
    'junction',
  );
  await symlink(
    path.join(outside, 'not-there'),
    path.join(root, 'dangling'),
    'junction',
  );
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

async function expectRejected(requested: string) {
  await expect(resolveInWorkspace(root, requested)).rejects.toBeInstanceOf(
    WorkspaceError,
  );
}

describe('resolveInWorkspace: allowed paths', () => {
  it('resolves a relative path against the root', async () => {
    await expect(resolveInWorkspace(root, 'src/a.txt')).resolves.toBe(
      path.join(root, 'src', 'a.txt'),
    );
  });

  it('allows the root itself', async () => {
    await expect(resolveInWorkspace(root, '.')).resolves.toBe(root);
  });

  it('allows ../ that stays inside', async () => {
    await expect(resolveInWorkspace(root, 'src/../src/a.txt')).resolves.toBe(
      path.join(root, 'src', 'a.txt'),
    );
  });

  it('allows an absolute path inside the root', async () => {
    const inside = path.join(root, 'src', 'a.txt');
    await expect(resolveInWorkspace(root, inside)).resolves.toBe(inside);
  });

  it('allows a name that merely starts with two dots', async () => {
    await expect(resolveInWorkspace(root, '..notes.txt')).resolves.toBe(
      path.join(root, '..notes.txt'),
    );
  });

  it('allows a path that does not exist yet', async () => {
    await expect(resolveInWorkspace(root, 'new/dir/file.txt')).resolves.toBe(
      path.join(root, 'new', 'dir', 'file.txt'),
    );
  });

  it('follows a symlink that points inside to its real location', async () => {
    await expect(resolveInWorkspace(root, 'src-link/a.txt')).resolves.toBe(
      path.join(root, 'src', 'a.txt'),
    );
  });
});

describe('resolveInWorkspace: rejected paths', () => {
  it.each([
    '..',
    '../outside/secret.txt',
    'src/../../outside/secret.txt',
    '../outside/does-not-exist.txt',
  ])('rejects the ../ escape %j', async (requested) => {
    await expectRejected(requested);
  });

  it('rejects an absolute path outside the root', async () => {
    await expectRejected(path.join(outside, 'secret.txt'));
  });

  it('rejects an absolute path on the filesystem root', async () => {
    await expectRejected(path.parse(root).root);
  });

  it('rejects a directory symlink that points outside', async () => {
    await expectRejected('escape');
    await expectRejected('escape/secret.txt');
    await expectRejected(path.join(root, 'escape', 'secret.txt'));
  });

  it('rejects a broken symlink that points outside', async () => {
    await expectRejected('dangling');
    await expectRejected('dangling/new.txt');
  });

  it('rejects a file symlink that points outside', async (ctx) => {
    const link = path.join(root, 'secret-link.txt');
    try {
      await symlink(path.join(outside, 'secret.txt'), link, 'file');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') {
        ctx.skip('creating file symlinks needs Developer Mode on Windows');
      }
      throw error;
    }
    await expectRejected('secret-link.txt');
  });

  it('names the requested path, not the real target, in the error', async () => {
    await expect(resolveInWorkspace(root, 'escape/secret.txt')).rejects.toThrow(
      '"escape/secret.txt" is outside the workspace',
    );
  });
});
