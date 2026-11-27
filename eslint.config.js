import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,js}'],
    ignores: ['packages/core/src/llm/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['openai', 'openai/*'],
              message:
                'Only packages/core/src/llm may import the OpenAI SDK. Use the types and clients exported from @devagent/core.',
            },
          ],
        },
      ],
    },
  },
);
