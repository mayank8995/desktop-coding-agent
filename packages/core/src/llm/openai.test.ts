import type OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { LlmError } from './errors.js';
import {
  fromOpenAIResponse,
  toOpenAIMessages,
  toOpenAITools,
} from './openai.js';
import type { Message } from './types.js';

function completion(
  message: Record<string, unknown>,
  finishReason = 'stop',
  usage: Record<string, number> | null = {
    prompt_tokens: 12,
    completion_tokens: 3,
    total_tokens: 15,
  },
): OpenAI.Chat.Completions.ChatCompletion {
  return {
    id: 'cmpl_1',
    object: 'chat.completion',
    created: 0,
    model: 'some-openai-model',
    choices: [
      {
        index: 0,
        finish_reason: finishReason,
        logprobs: null,
        message: {
          role: 'assistant',
          content: null,
          refusal: null,
          ...message,
        },
      },
    ],
    usage: usage ?? undefined,
  } as unknown as OpenAI.Chat.Completions.ChatCompletion;
}

describe('toOpenAIMessages', () => {
  it('puts the system prompt first and maps a tool round trip', () => {
    const messages: Message[] = [
      { role: 'user', content: [{ type: 'text', text: 'list files' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Looking.' },
          { type: 'tool_use', id: 'call_1', name: 'ls', input: { dir: '.' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: 'call_1', content: 'a.ts' },
          { type: 'text', text: 'and now?' },
        ],
      },
    ];

    expect(toOpenAIMessages(messages, 'Be brief.')).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'list files' },
      {
        role: 'assistant',
        content: 'Looking.',
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'ls', arguments: '{"dir":"."}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'a.ts' },
      { role: 'user', content: 'and now?' },
    ]);
  });

  it('marks failed tool results and sends null content for tool-only turns', () => {
    const messages: Message[] = [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call_1', name: 'ls', input: {} }],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            toolUseId: 'call_1',
            content: 'no such dir',
            isError: true,
          },
        ],
      },
    ];

    expect(toOpenAIMessages(messages)).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'ls', arguments: '{}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'Error: no such dir' },
    ]);
  });
});

describe('toOpenAITools', () => {
  it('wraps tools as functions', () => {
    const schema = { type: 'object' as const, properties: {} };
    expect(
      toOpenAITools([{ name: 'ls', description: 'List', inputSchema: schema }]),
    ).toEqual([
      {
        type: 'function',
        function: { name: 'ls', description: 'List', parameters: schema },
      },
    ]);
  });
});

describe('fromOpenAIResponse', () => {
  it('maps text, tool calls and usage', () => {
    const response = fromOpenAIResponse(
      completion(
        {
          content: 'Looking.',
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'ls', arguments: '{"dir":"."}' },
            },
          ],
        },
        'tool_calls',
      ),
    );

    expect(response).toEqual({
      content: [
        { type: 'text', text: 'Looking.' },
        { type: 'tool_use', id: 'call_1', name: 'ls', input: { dir: '.' } },
      ],
      stopReason: 'tool_use',
      providerStopReason: 'tool_calls',
      usage: { inputTokens: 12, outputTokens: 3 },
      model: 'some-openai-model',
    });
  });

  it.each([
    ['stop', 'end_turn'],
    ['tool_calls', 'tool_use'],
    ['length', 'max_tokens'],
    ['content_filter', 'refusal'],
  ])('maps finish_reason %s to %s', (reason, expected) => {
    expect(
      fromOpenAIResponse(completion({ content: 'x' }, reason)).stopReason,
    ).toBe(expected);
  });

  it('reports a refusal with its text', () => {
    const response = fromOpenAIResponse(
      completion({ refusal: 'I can’t help with that.' }),
    );
    expect(response.stopReason).toBe('refusal');
    expect(response.content).toEqual([
      { type: 'text', text: 'I can’t help with that.' },
    ]);
  });

  it('reports zero usage when the API omits it', () => {
    const response = fromOpenAIResponse(
      completion({ content: 'x' }, 'stop', null),
    );
    expect(response.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it('throws an LlmError on invalid tool arguments', () => {
    const bad = completion(
      {
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'ls', arguments: '{"dir":' },
          },
        ],
      },
      'length',
    );
    expect(() => fromOpenAIResponse(bad)).toThrow(LlmError);
    expect(() => fromOpenAIResponse(bad)).toThrow(
      'openai returned invalid JSON arguments for tool "ls"',
    );
  });
});
