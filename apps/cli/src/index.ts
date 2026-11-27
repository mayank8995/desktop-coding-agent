#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import {
  ConfigError,
  Conversation,
  createOpenAIClient,
  LlmError,
  loadConfig,
} from '@devagent/core';

async function main(): Promise<number> {
  let conversation: Conversation;
  try {
    const config = await loadConfig({ workspaceRoot: process.argv[2] });
    conversation = new Conversation(
      createOpenAIClient({ apiKey: config.apiKey, model: config.model }),
    );
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      return 1;
    }
    throw error;
  }

  const rl = createInterface({ input: stdin, output: stdout, prompt: 'you> ' });
  let closed = false;
  rl.on('close', () => {
    closed = true;
  });
  rl.on('SIGINT', () => rl.close());

  let typedExit = false;
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === 'exit') {
      typedExit = true;
      break;
    }
    if (text !== '') {
      try {
        console.log(`agent> ${await conversation.send(text)}`);
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        console.error(`error: ${error.message}`);
      }
    }
    if (!closed) rl.prompt();
  }

  if (!typedExit) stdout.write('\n');
  return 0;
}

process.exitCode = await main();
