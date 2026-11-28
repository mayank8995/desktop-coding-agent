import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ToolRegistry } from './registry.js';
import { defineTool, type ToolContext } from './types.js';

function context(signal = new AbortController().signal): ToolContext {
  return { workspaceRoot: '/workspace', signal };
}

function echoTool() {
  return defineTool({
    name: 'echo',
    description: 'Repeat the given text.',
    inputSchema: z.object({
      text: z.string().min(1).describe('Text to echo back'),
      times: z.number().int().min(1).max(5).default(1),
    }),
    execute: vi.fn(async ({ text, times }, ctx: ToolContext) => ({
      content: `${Array(times).fill(text).join(' ')} (in ${ctx.workspaceRoot})`,
    })),
  });
}

describe('ToolRegistry: registering', () => {
  it('registers a tool and finds it by name', () => {
    const echo = echoTool();
    const registry = new ToolRegistry().register(echo);

    expect(registry.get('echo')).toBe(echo);
    expect(registry.get('missing')).toBeUndefined();
    expect(registry.list()).toEqual([echo]);
  });

  it('lists tools in registration order', () => {
    const registry = new ToolRegistry()
      .register({ ...echoTool(), name: 'b' })
      .register({ ...echoTool(), name: 'a' });
    expect(registry.list().map((tool) => tool.name)).toEqual(['b', 'a']);
  });

  it('rejects a duplicate name', () => {
    const registry = new ToolRegistry().register(echoTool());
    expect(() => registry.register(echoTool())).toThrow(
      'A tool named "echo" is already registered',
    );
  });

  it.each(['', 'has space', 'dots.not.allowed', 'x'.repeat(65)])(
    'rejects the invalid name %j',
    (name) => {
      expect(() =>
        new ToolRegistry().register({ ...echoTool(), name }),
      ).toThrow(/Invalid tool name/);
    },
  );

  it('rejects a schema that is not an object', () => {
    const tool = defineTool({
      name: 'bad',
      description: 'Takes a bare string.',
      inputSchema: z.string(),
      execute: async () => ({ content: '' }),
    });
    expect(() => new ToolRegistry().register(tool)).toThrow(
      'Tool "bad" must take an object as input (its schema converts to type "string")',
    );
  });
});

describe('ToolRegistry: toDefinitions', () => {
  it('converts the Zod schema to JSON Schema', () => {
    const registry = new ToolRegistry().register(echoTool());

    expect(registry.toDefinitions()).toEqual([
      {
        name: 'echo',
        description: 'Repeat the given text.',
        inputSchema: {
          type: 'object',
          properties: {
            text: {
              type: 'string',
              minLength: 1,
              description: 'Text to echo back',
            },
            times: {
              type: 'integer',
              minimum: 1,
              maximum: 5,
              default: 1,
            },
          },
          required: ['text'],
        },
      },
    ]);
  });
});

describe('ToolRegistry: execute', () => {
  it('validates input, applies defaults and passes the context', async () => {
    const echo = echoTool();
    const registry = new ToolRegistry().register(echo);

    await expect(
      registry.execute('echo', { text: 'hi', times: 2 }, context()),
    ).resolves.toEqual({ content: 'hi hi (in /workspace)' });
    await expect(
      registry.execute('echo', { text: 'once' }, context()),
    ).resolves.toEqual({ content: 'once (in /workspace)' });
  });

  it('turns invalid input into an isError result without running the tool', async () => {
    const echo = echoTool();
    const registry = new ToolRegistry().register(echo);

    const result = await registry.execute(
      'echo',
      { text: 42, times: 9 },
      context(),
    );

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/^Invalid input for tool "echo":/);
    expect(result.content).toContain('at text');
    expect(result.content).toContain('at times');
    expect(echo.execute).not.toHaveBeenCalled();
  });

  it('turns an unknown tool name into an isError result', async () => {
    const registry = new ToolRegistry().register(echoTool());
    await expect(registry.execute('rm', {}, context())).resolves.toEqual({
      content: 'Unknown tool "rm". Available tools: echo.',
      isError: true,
    });
  });

  it('turns a thrown error into an isError result', async () => {
    const registry = new ToolRegistry().register(
      defineTool({
        name: 'broken',
        description: 'Always fails.',
        inputSchema: z.object({}),
        execute: async () => {
          throw new Error('disk on fire');
        },
      }),
    );
    await expect(registry.execute('broken', {}, context())).resolves.toEqual({
      content: 'Tool "broken" failed: disk on fire',
      isError: true,
    });
  });

  it('rethrows when the run was aborted', async () => {
    const controller = new AbortController();
    const registry = new ToolRegistry().register(
      defineTool({
        name: 'slow',
        description: 'Stops when aborted.',
        inputSchema: z.object({}),
        execute: async (_input, ctx) => {
          controller.abort();
          ctx.signal.throwIfAborted();
          return { content: 'never' };
        },
      }),
    );
    await expect(
      registry.execute('slow', {}, context(controller.signal)),
    ).rejects.toThrow();
  });
});
