import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { resolveInWorkspace } from '../workspace.js';
import { defineTool, type ToolResult } from './types.js';

export const READ_FILE_MAX_LINES = 2000;
export const READ_FILE_MAX_BYTES = 200 * 1024;
const BINARY_SNIFF_BYTES = 8000;

const inputSchema = z
  .object({
    path: z
      .string()
      .min(1)
      .describe('Path of the file, relative to the workspace root'),
    startLine: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('First line to read, counting from 1'),
    endLine: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Last line to read, inclusive'),
  })
  .refine(
    ({ startLine, endLine }) =>
      startLine === undefined || endLine === undefined || endLine >= startLine,
    { message: 'endLine must not be before startLine', path: ['endLine'] },
  );

export const readFileTool = defineTool({
  name: 'read_file',
  description:
    'Read a text file in the workspace. Each line is prefixed with its line number. ' +
    `Returns at most ${READ_FILE_MAX_LINES} lines or ${READ_FILE_MAX_BYTES / 1024} KB per call; ` +
    'use startLine and endLine to read other parts of a large file.',
  inputSchema,
  async execute({ path, startLine = 1, endLine }, ctx): Promise<ToolResult> {
    ctx.signal.throwIfAborted();
    const file = await resolveInWorkspace(ctx.workspaceRoot, path);

    const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;
    });
    if (info === null) {
      return { content: `File not found: "${path}"`, isError: true };
    }
    if (!info.isFile()) {
      return { content: `"${path}" is not a file`, isError: true };
    }
    if (await looksBinary(file)) {
      return {
        content: `"${path}" looks like a binary file, so it was not read`,
        isError: true,
      };
    }

    const page = await readPage(file, startLine, endLine, ctx.signal);
    if (page.totalLines === 0) {
      return { content: `"${path}" is empty` };
    }
    if (startLine > page.totalLines) {
      return {
        content: `startLine ${startLine} is past the end of "${path}", which has ${page.totalLines} lines`,
        isError: true,
      };
    }

    const body = page.lines.join('\n');
    const note = truncationNote(page, startLine);
    return { content: note === null ? body : `${body}\n\n${note}` };
  },
});

interface Page {
  lines: string[];
  totalLines: number;
  lastShown: number;
  stoppedBy: 'lines' | 'bytes' | 'long_line' | null;
}

async function readPage(
  file: string,
  startLine: number,
  endLine: number | undefined,
  signal: AbortSignal,
): Promise<Page> {
  const stream = createReadStream(file, { encoding: 'utf8', signal });
  const reader = createInterface({ input: stream, crlfDelay: Infinity });
  const page: Page = {
    lines: [],
    totalLines: 0,
    lastShown: 0,
    stoppedBy: null,
  };
  let bytes = 0;

  try {
    for await (const raw of reader) {
      page.totalLines += 1;
      const lineNumber = page.totalLines;
      if (lineNumber < startLine || page.stoppedBy !== null) continue;
      if (endLine !== undefined && lineNumber > endLine) continue;

      const text = lineNumber === 1 ? raw.replace(/^\uFEFF/, '') : raw;
      const numbered = `${String(lineNumber).padStart(6)}\t${text}`;
      const size = Buffer.byteLength(numbered) + 1;

      if (page.lines.length >= READ_FILE_MAX_LINES) {
        page.stoppedBy = 'lines';
      } else if (bytes + size > READ_FILE_MAX_BYTES) {
        if (page.lines.length === 0) {
          page.lines.push(cutToBytes(numbered, READ_FILE_MAX_BYTES));
          page.lastShown = lineNumber;
          page.stoppedBy = 'long_line';
        } else {
          page.stoppedBy = 'bytes';
        }
      } else {
        page.lines.push(numbered);
        page.lastShown = lineNumber;
        bytes += size;
      }
    }
  } finally {
    reader.close();
    stream.destroy();
  }
  return page;
}

function truncationNote(page: Page, startLine: number): string | null {
  if (page.stoppedBy === null) return null;
  const reason =
    page.stoppedBy === 'lines'
      ? `Output is limited to ${READ_FILE_MAX_LINES} lines per call.`
      : page.stoppedBy === 'bytes'
        ? `Output is limited to ${READ_FILE_MAX_BYTES / 1024} KB per call.`
        : `Line ${page.lastShown} is longer than ${READ_FILE_MAX_BYTES / 1024} KB, so only its start is shown.`;
  const next =
    page.lastShown < page.totalLines
      ? ` To read more, call read_file again with startLine=${page.lastShown + 1}.`
      : '';
  return `[Showing lines ${startLine}-${page.lastShown} of ${page.totalLines}. ${reason}${next}]`;
}

function cutToBytes(text: string, maxBytes: number): string {
  return Buffer.from(text)
    .subarray(0, maxBytes)
    .toString('utf8')
    .replace(/\uFFFD$/, '');
}

async function looksBinary(file: string): Promise<boolean> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(BINARY_SNIFF_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, BINARY_SNIFF_BYTES, 0);
    return buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}
