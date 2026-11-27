import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONFIG_FILE_NAME,
  ConfigError,
  DEFAULT_MAX_TURNS,
  loadConfig,
} from './config.js';

const SECRET = 'sk-test-secret-value-1234';

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(path.join(tmpdir(), 'devagent-config-'));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function writeConfigFile(data: unknown): void {
  writeFileSync(path.join(workspace, CONFIG_FILE_NAME), JSON.stringify(data));
}

async function loadError(
  ...args: Parameters<typeof loadConfig>
): Promise<ConfigError> {
  try {
    await loadConfig(...args);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error('expected loadConfig to throw');
}

describe('loadConfig: valid config', () => {
  it('reads everything from env and defaults maxTurns', async () => {
    const config = await loadConfig({
      workspaceRoot: workspace,
      env: { OPENAI_API_KEY: SECRET, DEVAGENT_MODEL: 'gpt-test' },
    });

    expect(config).toEqual({
      apiKey: SECRET,
      model: 'gpt-test',
      maxTurns: DEFAULT_MAX_TURNS,
      workspaceRoot: workspace,
    });
  });

  it('reads .devagent.json, with env vars taking precedence', async () => {
    writeConfigFile({ model: 'file-model', maxTurns: 10 });

    const fromFile = await loadConfig({
      workspaceRoot: workspace,
      env: { OPENAI_API_KEY: SECRET },
    });
    expect(fromFile.model).toBe('file-model');
    expect(fromFile.maxTurns).toBe(10);

    const overridden = await loadConfig({
      workspaceRoot: workspace,
      env: {
        OPENAI_API_KEY: SECRET,
        DEVAGENT_MODEL: 'env-model',
        DEVAGENT_MAX_TURNS: '40',
      },
    });
    expect(overridden.model).toBe('env-model');
    expect(overridden.maxTurns).toBe(40);
  });

  it('uses cwd as the workspace root when no CLI arg is given', async () => {
    const config = await loadConfig({
      cwd: workspace,
      env: { OPENAI_API_KEY: SECRET, DEVAGENT_MODEL: 'gpt-test' },
    });
    expect(config.workspaceRoot).toBe(workspace);
  });
});

describe('loadConfig: missing API key', () => {
  it('reports the missing key', async () => {
    const error = await loadError({
      workspaceRoot: workspace,
      env: { DEVAGENT_MODEL: 'gpt-test' },
    });
    expect(error.issues).toEqual(['OPENAI_API_KEY: is required']);
    expect(error.message).toContain('OPENAI_API_KEY: is required');
  });

  it('treats an empty key as missing', async () => {
    const error = await loadError({
      workspaceRoot: workspace,
      env: { OPENAI_API_KEY: '   ', DEVAGENT_MODEL: 'gpt-test' },
    });
    expect(error.issues).toEqual(['OPENAI_API_KEY: is required']);
  });

  it('lists every problem at once', async () => {
    const error = await loadError({
      workspaceRoot: workspace,
      env: { DEVAGENT_MAX_TURNS: 'lots' },
    });
    expect(error.issues).toEqual([
      'OPENAI_API_KEY: is required',
      'DEVAGENT_MAX_TURNS: must be a whole number greater than 0 (got "lots")',
      'DEVAGENT_MODEL: is required (or set "model" in .devagent.json)',
    ]);
  });

  it('refuses an API key in the workspace file', async () => {
    writeConfigFile({ apiKey: SECRET, model: 'gpt-test' });
    const error = await loadError({ workspaceRoot: workspace, env: {} });
    expect(error.issues).toEqual([
      'OPENAI_API_KEY: is required',
      '.devagent.json "apiKey": the API key must be set with the OPENAI_API_KEY environment variable, not in a workspace file',
    ]);
    expect(error.message).not.toContain(SECRET);
  });
});

describe('loadConfig: bad number', () => {
  const env = { OPENAI_API_KEY: SECRET, DEVAGENT_MODEL: 'gpt-test' };

  it.each(['abc', '2.5', '0', '-3', '0x10', '1e2', ' 25 ', '025'])(
    'rejects DEVAGENT_MAX_TURNS=%j',
    async (value) => {
      const error = await loadError({
        workspaceRoot: workspace,
        env: { ...env, DEVAGENT_MAX_TURNS: value },
      });
      expect(error.issues).toEqual([
        `DEVAGENT_MAX_TURNS: must be a whole number greater than 0 (got ${JSON.stringify(value)})`,
      ]);
    },
  );

  it.each([
    ['twelve', 'must be a number (got "twelve")'],
    ['12', 'must be a number (got "12")'],
    [2.5, 'must be a whole number (got 2.5)'],
    [0, 'must be greater than 0 (got 0)'],
  ])('rejects .devagent.json maxTurns=%j', async (value, message) => {
    writeConfigFile({ maxTurns: value });
    const error = await loadError({ workspaceRoot: workspace, env });
    expect(error.issues).toEqual([
      `${CONFIG_FILE_NAME} "maxTurns": ${message}`,
    ]);
  });

  it('reports a bad file value even when env overrides it', async () => {
    writeConfigFile({ maxTurns: 'abc' });
    const error = await loadError({
      workspaceRoot: workspace,
      env: { ...env, DEVAGENT_MAX_TURNS: '10' },
    });
    expect(error.issues).toEqual([
      `${CONFIG_FILE_NAME} "maxTurns": must be a number (got "abc")`,
    ]);
  });

  it('never includes the API key in the error', async () => {
    const error = await loadError({
      workspaceRoot: workspace,
      env: { ...env, DEVAGENT_MAX_TURNS: 'abc' },
    });
    expect(error.message).not.toContain(SECRET);
    expect(JSON.stringify(error.issues)).not.toContain(SECRET);
  });
});

describe('loadConfig: workspace problems', () => {
  const env = { OPENAI_API_KEY: SECRET, DEVAGENT_MODEL: 'gpt-test' };

  it('reports invalid JSON and unknown keys', async () => {
    writeFileSync(path.join(workspace, CONFIG_FILE_NAME), '{ not json');
    expect(
      (await loadError({ workspaceRoot: workspace, env })).issues[0],
    ).toMatch(/^\.devagent\.json: is not valid JSON/);

    writeConfigFile({ modle: 'typo' });
    expect((await loadError({ workspaceRoot: workspace, env })).issues).toEqual(
      ['.devagent.json "modle": unknown option (allowed: model, maxTurns)'],
    );
  });

  it('reports a workspace root that does not exist', async () => {
    const missing = path.join(workspace, 'nope');
    expect((await loadError({ workspaceRoot: missing, env })).issues).toEqual([
      `workspace root: directory does not exist: ${missing}`,
    ]);
  });
});
