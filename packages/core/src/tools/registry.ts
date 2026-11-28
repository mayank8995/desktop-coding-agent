import { z } from 'zod';
import type { JsonSchemaObject, ToolDefinition } from '../llm/types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

const TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

interface Entry {
  tool: Tool;
  definition: ToolDefinition;
}

export class ToolRegistry {
  readonly #entries = new Map<string, Entry>();

  register<I>(tool: Tool<I>): this {
    if (!TOOL_NAME.test(tool.name)) {
      throw new Error(
        `Invalid tool name "${tool.name}": use 1-64 letters, digits, "_" or "-"`,
      );
    }
    if (this.#entries.has(tool.name)) {
      throw new Error(`A tool named "${tool.name}" is already registered`);
    }
    this.#entries.set(tool.name, {
      tool: tool as Tool,
      definition: {
        name: tool.name,
        description: tool.description,
        inputSchema: toJsonSchema(tool.name, tool.inputSchema),
      },
    });
    return this;
  }

  get(name: string): Tool | undefined {
    return this.#entries.get(name)?.tool;
  }

  list(): Tool[] {
    return [...this.#entries.values()].map((entry) => entry.tool);
  }

  toDefinitions(): ToolDefinition[] {
    return [...this.#entries.values()].map((entry) => entry.definition);
  }

  async execute(
    name: string,
    input: unknown,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    const tool = this.get(name);
    if (tool === undefined) {
      const known = [...this.#entries.keys()].join(', ') || 'none';
      return {
        content: `Unknown tool "${name}". Available tools: ${known}.`,
        isError: true,
      };
    }

    const parsed = tool.inputSchema.safeParse(input);
    if (!parsed.success) {
      return {
        content: `Invalid input for tool "${name}":\n${z.prettifyError(parsed.error)}`,
        isError: true,
      };
    }

    try {
      return await tool.execute(parsed.data, ctx);
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      return {
        content: `Tool "${name}" failed: ${error instanceof Error ? error.message : String(error)}`,
        isError: true,
      };
    }
  }
}

function toJsonSchema(toolName: string, schema: z.ZodType): JsonSchemaObject {
  const json: Record<string, unknown> = z.toJSONSchema(schema, {
    io: 'input',
  });
  delete json.$schema;
  if (json.type !== 'object') {
    throw new Error(
      `Tool "${toolName}" must take an object as input (its schema converts to type ${JSON.stringify(json.type)})`,
    );
  }
  return json as JsonSchemaObject;
}
