import type { ProviderName } from './types.js';

export type LlmErrorKind =
  | 'auth'
  | 'rate_limit'
  | 'bad_request'
  | 'not_found'
  | 'server'
  | 'connection'
  | 'invalid_response'
  | 'unknown';

const RETRYABLE: ReadonlySet<LlmErrorKind> = new Set([
  'rate_limit',
  'server',
  'connection',
]);

export class LlmError extends Error {
  readonly provider: ProviderName;
  readonly kind: LlmErrorKind;
  readonly status: number | undefined;
  readonly retryable: boolean;

  constructor(
    provider: ProviderName,
    kind: LlmErrorKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'LlmError';
    this.provider = provider;
    this.kind = kind;
    this.status = options.status;
    this.retryable = RETRYABLE.has(kind);
  }
}

export interface SdkErrorClasses {
  APIError: abstract new (...args: never[]) => Error & { status?: unknown };
  APIConnectionError: abstract new (...args: never[]) => Error;
  AuthenticationError: abstract new (...args: never[]) => Error;
  PermissionDeniedError: abstract new (...args: never[]) => Error;
  RateLimitError: abstract new (...args: never[]) => Error;
  BadRequestError: abstract new (...args: never[]) => Error;
  UnprocessableEntityError: abstract new (...args: never[]) => Error;
  NotFoundError: abstract new (...args: never[]) => Error;
  InternalServerError: abstract new (...args: never[]) => Error;
}

export function toLlmError(
  provider: ProviderName,
  apiKeyVar: string,
  error: unknown,
  sdk: SdkErrorClasses,
): LlmError {
  if (error instanceof LlmError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const status = statusOf(error);
  const is = (cls: SdkErrorClasses[keyof SdkErrorClasses]) =>
    isInstance(error, cls);

  if (is(sdk.AuthenticationError) || is(sdk.PermissionDeniedError)) {
    return new LlmError(
      provider,
      'auth',
      `${provider} rejected the API key. Check ${apiKeyVar}.`,
      { status },
    );
  }

  if (is(sdk.APIConnectionError)) {
    return new LlmError(
      provider,
      'connection',
      `could not reach the ${provider} API: ${message}`,
      { cause: error },
    );
  }

  if (is(sdk.APIError)) {
    const kind: LlmErrorKind = is(sdk.RateLimitError)
      ? 'rate_limit'
      : is(sdk.BadRequestError) || is(sdk.UnprocessableEntityError)
        ? 'bad_request'
        : is(sdk.NotFoundError)
          ? 'not_found'
          : is(sdk.InternalServerError) ||
              (status !== undefined && status >= 500)
            ? 'server'
            : 'unknown';
    return new LlmError(
      provider,
      kind,
      `${provider} API error${status === undefined ? '' : ` ${status}`}: ${message}`,
      { status, cause: error },
    );
  }

  return new LlmError(
    provider,
    'unknown',
    `${provider} request failed: ${message}`,
    { cause: error },
  );
}

function isInstance(
  value: unknown,
  cls: abstract new (...args: never[]) => Error,
): boolean {
  return value instanceof cls;
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}
