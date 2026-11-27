import {
  ConfigError,
  createOpenAIClient,
  LlmError,
  loadConfig,
  type TextBlock,
} from '@devagent/core';

try {
  const config = await loadConfig();
  const client = createOpenAIClient({
    apiKey: config.apiKey,
    model: config.model,
  });
  const response = await client.send([
    { role: 'user', content: [{ type: 'text', text: 'Say hi' }] },
  ]);

  const reply = response.content
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');

  console.log(`[${client.provider} · ${response.model}] ${reply}`);
  console.log(
    `input tokens: ${response.usage.inputTokens}, output tokens: ${response.usage.outputTokens}`,
  );
} catch (error) {
  if (error instanceof ConfigError || error instanceof LlmError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
