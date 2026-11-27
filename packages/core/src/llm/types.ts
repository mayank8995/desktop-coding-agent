export type ProviderName = 'openai';

export type Role = 'user' | 'assistant';

export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResultBlock {
  type: 'tool_result';
  toolUseId: string;
  content: string;
  isError?: boolean;
}

export type ContentBlock = TextBlock | ToolUseBlock | ToolResultBlock;

export interface Message {
  role: Role;
  content: ContentBlock[];
}

export interface JsonSchemaObject {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  [keyword: string]: unknown;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
}

export type StopReason =
  'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmResponse {
  content: ContentBlock[];
  stopReason: StopReason;
  providerStopReason: string | null;
  usage: Usage;
  model: string;
}

export interface LlmClient {
  readonly provider: ProviderName;
  send(
    messages: readonly Message[],
    tools?: readonly ToolDefinition[],
    system?: string,
  ): Promise<LlmResponse>;
}

export interface LlmClientConfig {
  apiKey: string;
  model: string;
  maxTokens?: number;
}

export const DEFAULT_MAX_TOKENS = 16000;
