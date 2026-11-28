export function hello(name = 'devagent'): string {
  return `Hello from ${name}!`;
}

export {
  CONFIG_FILE_NAME,
  ConfigError,
  DEFAULT_MAX_TURNS,
  loadConfig,
} from './config.js';
export type { Config, LoadConfigOptions } from './config.js';
export { Conversation } from './conversation.js';
export * from './tools/index.js';
export { resolveInWorkspace, WorkspaceError } from './workspace.js';

export * from './llm/index.js';
