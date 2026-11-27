import type { LlmClient, Message, TextBlock } from './llm/index.js';

export class Conversation {
  readonly #client: LlmClient;
  readonly #system: string | undefined;
  #messages: Message[] = [];

  constructor(client: LlmClient, system?: string) {
    this.#client = client;
    this.#system = system;
  }

  get history(): readonly Message[] {
    return this.#messages;
  }

  async send(text: string): Promise<string> {
    const userMessage: Message = {
      role: 'user',
      content: [{ type: 'text', text }],
    };
    const outgoing = [...this.#messages, userMessage];

    const response = await this.#client.send(outgoing, [], this.#system);

    this.#messages = [
      ...outgoing,
      { role: 'assistant', content: response.content },
    ];

    return response.content
      .filter((block): block is TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('');
  }
}
