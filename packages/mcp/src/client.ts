import type { RuntimeConfig } from './config.js';

/**
 * Error returned by the CommerceBackend API. The message never includes the
 * Authorization header or raw API key (see docs/api/mcp-tool-spec.md#safety-boundaries).
 */
export class CommerceBackendApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body?: unknown
  ) {
    super(message);
    this.name = 'CommerceBackendApiError';
  }
}

function describeApiError(status: number, body: unknown): string {
  if (body && typeof body === 'object' && 'error' in body) {
    const error = (body as { error?: unknown }).error;
    if (typeof error === 'string') {
      return error;
    }
    if (error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string') {
      return (error as { message: string }).message;
    }
  }
  return `CommerceBackend API request failed with status ${status}`;
}

/**
 * Thin HTTP adapter over the CommerceBackend native API. Every mutating call
 * goes through this class so dry-run and auth handling stay centralized.
 */
export class CommerceBackendClient {
  constructor(private readonly config: RuntimeConfig) {}

  /**
   * Resolves `path` against the configured API origin and rejects anything
   * that would resolve to a different host — every tool path is built from a
   * fixed template plus encodeURIComponent'd segments, but this closes off
   * `//host/...`-style tool-argument tricks that could otherwise redirect
   * the request to an unintended server (CWE-918).
   */
  private buildUrl(path: string): string {
    const base = new URL(this.config.apiUrl);
    const url = new URL(path, base);
    if (url.origin !== base.origin) {
      throw new Error('Refusing to send a CommerceBackend API request to an unexpected host');
    }
    return url.toString();
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
    authHeaders?: Record<string, string>,
    extraHeaders?: Record<string, string>
  ): Promise<T> {
    const url = this.buildUrl(path);
    const headers: Record<string, string> = {
      ...(authHeaders ?? { authorization: `Bearer ${this.config.apiKey}` }),
      // Request-scoped headers such as `Idempotency-Key`. Applied after auth so
      // they can add to it but the bearer/operator key is never dropped.
      ...(extraHeaders ?? {}),
    };
    // Only set a JSON content-type when a body is actually sent: Fastify's default
    // JSON body parser rejects an empty body with `content-type: application/json`
    // (FST_ERR_CTP_EMPTY_JSON_BODY), which would otherwise 400 every bodiless
    // mutating call (accept/reject/cancel/accept-counter offer, etc.) before it
    // reaches the route handler.
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const text = await response.text();
    const data = text.length > 0 ? JSON.parse(text) : undefined;

    if (!response.ok) {
      throw new CommerceBackendApiError(response.status, describeApiError(response.status, data), data);
    }

    return data as T;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  /**
   * `extraHeaders` carries request-scoped headers such as `Idempotency-Key`.
   * They are sent in addition to the agent bearer key and never replace it.
   */
  post<T>(path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
    return this.request<T>('POST', path, body, undefined, extraHeaders);
  }

  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }

  /**
   * GET for operator-gated endpoints (`X-Operator-Key`, not the agent bearer
   * key). Throws a plain `Error` — never a `CommerceBackendApiError` — when
   * `COMMERCEBACKEND_OPERATOR_API_KEY` is not configured, so callers can tell
   * "misconfigured tool" apart from "the API rejected the request".
   */
  async getWithOperatorKey<T>(path: string): Promise<T> {
    if (!this.config.operatorApiKey) {
      throw new Error(
        'COMMERCEBACKEND_OPERATOR_API_KEY is required for this operator-gated tool'
      );
    }
    return this.request<T>('GET', path, undefined, { 'x-operator-key': this.config.operatorApiKey });
  }
}
