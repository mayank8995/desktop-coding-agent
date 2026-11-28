import { readFileTool, ToolRegistry } from '@devagent/core';

const [path = '', startLine, endLine] = process.argv.slice(2);

const input: Record<string, unknown> = { path };
if (startLine !== undefined) input.startLine = Number(startLine);
if (endLine !== undefined) input.endLine = Number(endLine);

const registry = new ToolRegistry().register(readFileTool);
const result = await registry.execute('read_file', input, {
  workspaceRoot: process.cwd(),
  signal: new AbortController().signal,
});

console.log(result.isError ? `ERROR: ${result.content}` : result.content);
