import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

export const CONFIG_FILE_NAME = '.devagent.json';
export const DEFAULT_MAX_TURNS = 25;

const API_KEY_VAR = 'OPENAI_API_KEY';

const nonEmptyString = z
  .string({
    error: (issue) =>
      issue.input === undefined ? 'is required' : 'must be a string',
  })
  .trim()
  .min(1, { error: 'must not be empty' });

const envSchema = z.object({
  [API_KEY_VAR]: nonEmptyString,
  DEVAGENT_MODEL: nonEmptyString.optional(),
  DEVAGENT_MAX_TURNS: z
    .string()
    .regex(/^[1-9]\d*$/, { error: 'must be a whole number greater than 0' })
    .transform(Number)
    .optional(),
});

const fileSchema = z.strictObject({
  model: nonEmptyString.optional(),
  maxTurns: z
    .number({ error: 'must be a number' })
    .int({ error: 'must be a whole number' })
    .positive({ error: 'must be greater than 0' })
    .optional(),
});

const FILE_KEYS = Object.keys(fileSchema.shape);

export interface Config {
  apiKey: string;
  model: string;
  maxTurns: number;
  workspaceRoot: string;
}

export interface LoadConfigOptions {
  workspaceRoot?: string;
  env?: Readonly<Record<string, string | undefined>>;
  cwd?: string;
}

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(
      `Invalid devagent configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`,
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export async function loadConfig(
  options: LoadConfigOptions = {},
): Promise<Config> {
  const env = options.env ?? process.env;
  const workspaceRoot = path.resolve(
    options.cwd ?? process.cwd(),
    options.workspaceRoot ?? '.',
  );
  const issues: string[] = [];

  if (!(await isDirectory(workspaceRoot))) {
    issues.push(`workspace root: directory does not exist: ${workspaceRoot}`);
  }

  const envInput = {
    [API_KEY_VAR]: readEnv(env, API_KEY_VAR),
    DEVAGENT_MODEL: readEnv(env, 'DEVAGENT_MODEL'),
    DEVAGENT_MAX_TURNS: readEnv(env, 'DEVAGENT_MAX_TURNS'),
  };
  const envResult = envSchema.safeParse(envInput);
  if (!envResult.success) {
    issues.push(...describeIssues(envResult.error, envInput, envLabel));
  }

  const fileInput = await readConfigFile(workspaceRoot, issues);
  const fileResult = fileSchema.safeParse(fileInput);
  if (!fileResult.success) {
    issues.push(...describeIssues(fileResult.error, fileInput, fileLabel));
  }

  const envData = envResult.success ? envResult.data : undefined;
  const fileData = fileResult.success ? fileResult.data : undefined;
  const model = envData?.DEVAGENT_MODEL ?? fileData?.model;
  const modelGiven =
    envInput.DEVAGENT_MODEL !== undefined || fileInput.model !== undefined;
  if (!modelGiven) {
    issues.push(
      `DEVAGENT_MODEL: is required (or set "model" in ${CONFIG_FILE_NAME})`,
    );
  }

  if (!envData || !fileData || model === undefined || issues.length > 0) {
    throw new ConfigError(issues);
  }

  return {
    apiKey: envData[API_KEY_VAR],
    model,
    maxTurns:
      envData.DEVAGENT_MAX_TURNS ?? fileData.maxTurns ?? DEFAULT_MAX_TURNS,
    workspaceRoot,
  };
}

function envLabel(key: string): string {
  return key;
}

function fileLabel(key: string): string {
  return `${CONFIG_FILE_NAME} "${key}"`;
}

function describeIssues(
  error: z.ZodError,
  input: Record<string, unknown>,
  label: (key: string) => string,
): string[] {
  return error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) =>
        key === 'apiKey' || key === API_KEY_VAR
          ? `${label(key)}: the API key must be set with the ${API_KEY_VAR} environment variable, not in a workspace file`
          : `${label(key)}: unknown option (allowed: ${FILE_KEYS.join(', ')})`,
      );
    }
    const key = String(issue.path[0]);
    const value = input[key];
    const shown =
      key !== API_KEY_VAR && value !== undefined
        ? ` (got ${JSON.stringify(value)})`
        : '';
    return [`${label(key)}: ${issue.message}${shown}`];
  });
}

function readEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const value = env[name];
  return value === undefined || value.trim() === '' ? undefined : value;
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

async function readConfigFile(
  workspaceRoot: string,
  issues: string[],
): Promise<Record<string, unknown>> {
  const filePath = path.join(workspaceRoot, CONFIG_FILE_NAME);
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    issues.push(
      `${CONFIG_FILE_NAME}: could not be read (${(error as Error).message})`,
    );
    return {};
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    issues.push(
      `${CONFIG_FILE_NAME}: is not valid JSON (${(error as Error).message})`,
    );
    return {};
  }

  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    issues.push(`${CONFIG_FILE_NAME}: must contain a JSON object`);
    return {};
  }

  return data as Record<string, unknown>;
}
