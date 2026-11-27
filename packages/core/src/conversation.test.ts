import { describe, expect, it } from 'vitest';
import { Conversation } from './conversation.js';
import { LlmError } from './llm/errors.js';
import type {
  LlmClient,
  LlmResponse,
  Message,
  ToolDefinition,
} from './llm/types.js';

interface Call {
  messages: Message[];
  tools: readonly ToolDefinition[] | undefined;
  system: string | undefined;
}

function reply(text: string): LlmResponse {
  return {
    content: [{ type: 'text', text }],
    stopReason: 'end_turn',
    providerStopReason: 'stop',
    usage: { inputTokens: 1, outputTokens: 1 },
    model: 'fake-model',
  };
}

function fakeClient(replies: Array<LlmResponse | Error>): {
  client: LlmClient;
  calls: Call[];
} {
  const calls: Call[] = [];
  const client: LlmClient = {
    provider: 'openai',
    async send(messages, tools, system) {
      calls.push({ messages: structuredClone([...messages]), tools, system });
      const next = replies.shift();
      if (next === undefined) throw new Error('no more fake replies');
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { client, calls };
}

function user(text: string): Message {
  return { role: 'user', content: [{ type: 'text', text }] };
}

function assistant(text: string): Message {
  return { role: 'assistant', content: [{ type: 'text', text }] };
}

describe('Conversation', () => {
  it('sends the full history every turn, so turn 3 still sees turn 1', async () => {
    const { client, calls } = fakeClient([
      reply('Nice to meet you, Sam.'),
      reply('It is sunny.'),
      reply('Your name is Sam.'),
    ]);
    const conversation = new Conversation(client);

    expect(await conversation.send('My name is Sam.')).toBe(
      'Nice to meet you, Sam.',
    );
    await conversation.send('How is the weather?');
    expect(await conversation.send('What is my name?')).toBe(
      'Your name is Sam.',
    );

    expect(calls.map((call) => call.messages)).toEqual([
      [user('My name is Sam.')],
      [
        user('My name is Sam.'),
        assistant('Nice to meet you, Sam.'),
        user('How is the weather?'),
      ],
      [
        user('My name is Sam.'),
        assistant('Nice to meet you, Sam.'),
        user('How is the weather?'),
        assistant('It is sunny.'),
        user('What is my name?'),
      ],
    ]);
    expect(conversation.history).toHaveLength(6);
  });

  it('passes the system prompt on every call', async () => {
    const { client, calls } = fakeClient([reply('a'), reply('b')]);
    const conversation = new Conversation(client, 'Be brief.');

    await conversation.send('one');
    await conversation.send('two');

    expect(calls.map((call) => call.system)).toEqual([
      'Be brief.',
      'Be brief.',
    ]);
  });

  it('leaves history unchanged when a send fails', async () => {
    const { client, calls } = fakeClient([
      reply('Hello.'),
      new LlmError('openai', 'connection', 'network down'),
      reply('Still here.'),
    ]);
    const conversation = new Conversation(client);

    await conversation.send('hi');
    await expect(conversation.send('lost message')).rejects.toThrow(
      'network down',
    );
    expect(conversation.history).toEqual([user('hi'), assistant('Hello.')]);

    await conversation.send('retry');
    expect(calls[2]?.messages).toEqual([
      user('hi'),
      assistant('Hello.'),
      user('retry'),
    ]);
  });

  it('joins multiple text blocks into one reply', async () => {
    const { client } = fakeClient([
      {
        ...reply(''),
        content: [
          { type: 'text', text: 'Hello ' },
          { type: 'text', text: 'there.' },
        ],
      },
    ]);
    expect(await new Conversation(client).send('hi')).toBe('Hello there.');
  });
});
