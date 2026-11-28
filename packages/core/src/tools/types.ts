import type { z } from 'zod';

export interface ToolContext {
  workspaceRoot: string;
  signal: AbortSignal;
}

export interface ToolResult {
  content: string;
  isError?: boolean;
}

export interface Tool<I = unknown> {
  name: string;
  description: string;
  inputSchema: z.ZodType<I>;
  execute(input: I, ctx: ToolContext): Promise<ToolResult>;
}

export function defineTool<I>(tool: Tool<I>): Tool<I> {
  return tool;
}
