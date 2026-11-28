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
import {
  READ_FILE_MAX_BYTES,
  READ_FILE_MAX_LINES,
  readFileTool,
} from './read-file.js';
import { ToolRegistry } from './registry.js';

let base: string;
let root: string;
const registry = new ToolRegistry().register(readFileTool);

function numbered(from: number, to: number, text = (n: number) => `line ${n}`) {
  const lines: string[] = [];
  for (let n = from; n <= to; n += 1) {
    lines.push(`${String(n).padStart(6)}\t${text(n)}`);
  }
  return lines.join('\n');
}

function lines(count: number, text = (n: number) => `line ${n}`) {
  return Array.from({ length: count }, (_, i) => text(i + 1)).join('\n') + '\n';
}

function read(input: Record<string, unknown>) {
  return registry.execute('read_file', input, {
    workspaceRoot: root,
    signal: new AbortController().signal,
  });
}

beforeAll(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'devagent-read-')));
  root = path.join(base, 'workspace');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(path.join(base, 'outside'));
  await writeFile(path.join(base, 'outside', 'secret.txt'), 'secret\n');
  await symlink(
    path.join(base, 'outside'),
    path.join(root, 'escape'),
    'junction',
  );
  await writeFile(path.join(root, 'ten.txt'), lines(10));
  await writeFile(path.join(root, 'crlf.txt'), '\uFEFFfirst\r\nsecond\r\n');
  await writeFile(path.join(root, 'empty.txt'), '');
  await writeFile(
    path.join(root, 'image.png'),
    Buffer.from([0x89, 0x50, 0x00, 0x47]),
  );
  await writeFile(path.join(root, 'long.txt'), lines(2500));
  await writeFile(
    path.join(root, 'wide.txt'),
    lines(300, () => 'x'.repeat(1000)),
  );
  await writeFile(
    path.join(root, 'one-huge-line.txt'),
    'y'.repeat(300 * 1024) + '\nnext\n',
  );
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('read_file: reading', () => {
  it('returns the whole file with line numbers', async () => {
    await expect(read({ path: 'ten.txt' })).resolves.toEqual({
      content: numbered(1, 10),
    });
  });

  it('returns exactly the requested line range', async () => {
    await expect(
      read({ path: 'ten.txt', startLine: 3, endLine: 5 }),
    ).resolves.toEqual({ content: numbered(3, 5) });
  });

  it('reads from startLine to the end', async () => {
    await expect(read({ path: 'ten.txt', startLine: 8 })).resolves.toEqual({
      content: numbered(8, 10),
    });
  });

  it('reads a single line', async () => {
    await expect(
      read({ path: 'ten.txt', startLine: 7, endLine: 7 }),
    ).resolves.toEqual({ content: numbered(7, 7) });
  });

  it('stops at the end of the file when endLine is past it', async () => {
    await expect(
      read({ path: 'ten.txt', startLine: 9, endLine: 50 }),
    ).resolves.toEqual({ content: numbered(9, 10) });
  });

  it('handles CRLF line endings and strips a BOM', async () => {
    await expect(read({ path: 'crlf.txt' })).resolves.toEqual({
      content: `     1\tfirst\n     2\tsecond`,
    });
  });

  it('says when a file is empty', async () => {
    await expect(read({ path: 'empty.txt' })).resolves.toEqual({
      content: '"empty.txt" is empty',
    });
  });
});

describe('read_file: truncation', () => {
  it(`stops after ${READ_FILE_MAX_LINES} lines and says how to read the rest`, async () => {
    const first = await read({ path: 'long.txt' });
    expect(first.isError).toBeUndefined();
    expect(first.content).toBe(
      `${numbered(1, 2000)}\n\n[Showing lines 1-2000 of 2500. Output is limited to 2000 lines per call. To read more, call read_file again with startLine=2001.]`,
    );

    const rest = await read({ path: 'long.txt', startLine: 2001 });
    expect(rest).toEqual({ content: numbered(2001, 2500) });
  });

  it(`stops before ${READ_FILE_MAX_BYTES / 1024} KB`, async () => {
    const result = await read({ path: 'wide.txt' });
    const [body, note] = result.content.split('\n\n');
    const shown = body!.split('\n').length;

    expect(Buffer.byteLength(body!)).toBeLessThanOrEqual(READ_FILE_MAX_BYTES);
    expect(shown).toBeLessThan(300);
    expect(note).toBe(
      `[Showing lines 1-${shown} of 300. Output is limited to 200 KB per call. To read more, call read_file again with startLine=${shown + 1}.]`,
    );
  });

  it('cuts a single line longer than the limit instead of returning nothing', async () => {
    const result = await read({ path: 'one-huge-line.txt' });
    const [body, note] = result.content.split('\n\n');

    expect(body!.startsWith('     1\tyyy')).toBe(true);
    expect(Buffer.byteLength(body!)).toBeLessThanOrEqual(READ_FILE_MAX_BYTES);
    expect(note).toBe(
      '[Showing lines 1-1 of 2. Line 1 is longer than 200 KB, so only its start is shown. To read more, call read_file again with startLine=2.]',
    );
  });
});

describe('read_file: refusals', () => {
  it.each(['../outside/secret.txt', 'escape/secret.txt'])(
    'refuses %j because it is outside the workspace',
    async (requested) => {
      await expect(read({ path: requested })).resolves.toEqual({
        content: `Tool "read_file" failed: "${requested}" is outside the workspace`,
        isError: true,
      });
    },
  );

  it('refuses an absolute path outside the workspace', async () => {
    const result = await read({
      path: path.join(base, 'outside', 'secret.txt'),
    });
    expect(result.isError).toBe(true);
    expect(result.content).toContain('is outside the workspace');
  });

  it('refuses a binary file', async () => {
    await expect(read({ path: 'image.png' })).resolves.toEqual({
      content: '"image.png" looks like a binary file, so it was not read',
      isError: true,
    });
  });

  it('reports a missing file', async () => {
    await expect(read({ path: 'nope.txt' })).resolves.toEqual({
      content: 'File not found: "nope.txt"',
      isError: true,
    });
  });

  it('refuses a directory', async () => {
    await expect(read({ path: 'src' })).resolves.toEqual({
      content: '"src" is not a file',
      isError: true,
    });
  });

  it('reports a startLine past the end', async () => {
    await expect(read({ path: 'ten.txt', startLine: 11 })).resolves.toEqual({
      content: 'startLine 11 is past the end of "ten.txt", which has 10 lines',
      isError: true,
    });
  });

  it('rejects an endLine before startLine as invalid input', async () => {
    const result = await read({ path: 'ten.txt', startLine: 5, endLine: 2 });
    expect(result.isError).toBe(true);
    expect(result.content).toContain('endLine must not be before startLine');
  });

  it('describes its input as JSON Schema', () => {
    expect(registry.toDefinitions()[0]!.inputSchema).toMatchObject({
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1 },
        startLine: { type: 'integer', minimum: 1 },
        endLine: { type: 'integer', minimum: 1 },
      },
      required: ['path'],
    });
  });
});
