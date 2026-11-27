import OpenAI from 'openai';
import { LlmError, toLlmError } from './errors.js';
import {
  DEFAULT_MAX_TOKENS,
  type ContentBlock,
  type LlmClient,
  type LlmClientConfig,
  type LlmResponse,
  type Message,
  type StopReason,
  type TextBlock,
  type ToolDefinition,
  type ToolResultBlock,
  type ToolUseBlock,
} from './types.js';

type SdkMessageParam = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type SdkTool = OpenAI.Chat.Completions.ChatCompletionFunctionTool;
type SdkCompletion = OpenAI.Chat.Completions.ChatCompletion;

export function createOpenAIClient(config: LlmClientConfig): LlmClient {
  const sdk = new OpenAI({ apiKey: config.apiKey });

  return {
    provider: 'openai',
    async send(messages, tools = [], system) {
      try {
        const completion = await sdk.chat.completions.create({
          model: config.model,
          max_completion_tokens: config.maxTokens ?? DEFAULT_MAX_TOKENS,
          messages: toOpenAIMessages(messages, system),
          ...(tools.length === 0 ? {} : { tools: toOpenAITools(tools) }),
        });
        return fromOpenAIResponse(completion);
      } catch (error) {
        throw toLlmError('openai', 'OPENAI_API_KEY', error, OpenAI);
      }
    },
  };
}

export function toOpenAIMessages(
  messages: readonly Message[],
  system?: string,
): SdkMessageParam[] {
  const result: SdkMessageParam[] = [];
  if (system !== undefined) result.push({ role: 'system', content: system });

  for (const message of messages) {
    const text = message.content
      .filter((block): block is TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('\n');

    if (message.role === 'assistant') {
      const toolCalls = message.content
        .filter((block): block is ToolUseBlock => block.type === 'tool_use')
        .map((block) => ({
          id: block.id,
          type: 'function' as const,
          function: {
            name: block.name,
            arguments: JSON.stringify(block.input),
          },
        }));
      result.push({
        role: 'assistant',
        content: text === '' ? null : text,
        ...(toolCalls.length === 0 ? {} : { tool_calls: toolCalls }),
      });
      continue;
    }

    for (const block of message.content) {
      if (block.type === 'tool_result') result.push(toToolMessage(block));
    }
    if (text !== '') result.push({ role: 'user', content: text });
  }

  return result;
}

function toToolMessage(block: ToolResultBlock): SdkMessageParam {
  return {
    role: 'tool',
    tool_call_id: block.toolUseId,
    content: block.isError ? `Error: ${block.content}` : block.content,
  };
}

export function toOpenAITools(tools: readonly ToolDefinition[]): SdkTool[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }));
}

export function fromOpenAIResponse(completion: SdkCompletion): LlmResponse {
  const choice = completion.choices[0];
  if (choice === undefined) {
    throw new LlmError(
      'openai',
      'invalid_response',
      'openai returned no choices',
    );
  }

  const content: ContentBlock[] = [];
  const reply = choice.message.content ?? choice.message.refusal;
  if (reply) content.push({ type: 'text', text: reply });

  for (const call of choice.message.tool_calls ?? []) {
    if (call.type !== 'function') continue;
    content.push({
      type: 'tool_use',
      id: call.id,
      name: call.function.name,
      input: parseArguments(call.function.name, call.function.arguments),
    });
  }

  return {
    content,
    stopReason: choice.message.refusal
      ? 'refusal'
      : mapStopReason(choice.finish_reason),
    providerStopReason: choice.finish_reason,
    usage: {
      inputTokens: completion.usage?.prompt_tokens ?? 0,
      outputTokens: completion.usage?.completion_tokens ?? 0,
    },
    model: completion.model,
  };
}

function parseArguments(
  toolName: string,
  json: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new LlmError(
      'openai',
      'invalid_response',
      `openai returned invalid JSON arguments for tool "${toolName}"`,
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new LlmError(
      'openai',
      'invalid_response',
      `openai returned non-object arguments for tool "${toolName}"`,
    );
  }
  return parsed as Record<string, unknown>;
}

function mapStopReason(
  reason: SdkCompletion['choices'][number]['finish_reason'],
): StopReason {
  switch (reason) {
    case 'stop':
      return 'end_turn';
    case 'tool_calls':
    case 'function_call':
      return 'tool_use';
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    default:
      return 'other';
  }
}
