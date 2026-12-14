/**
 * Safe diagnostics for a failed Stripe Checkout Session create.
 *
 * The API turns that failure into an AppError, and the error handler does not
 * log AppError. Callers log the object returned here instead of the raw
 * Stripe error: Stripe errors carry request headers, the raw payload, and
 * payment objects that must not be written to logs or returned to clients.
 */

export const CHECKOUT_SESSION_CREATION_FAILED = 'CHECKOUT_SESSION_CREATION_FAILED';

const MESSAGE_MAX = 500;
const TOKEN_MAX = 80;
const PARAM_MAX = 200;
const FALLBACK_MESSAGE = 'Stripe checkout session creation failed';

export interface SafeStripeErrorFields {
  type: string;
  code: string | null;
  message: string;
  requestId: string | null;
  statusCode: number | null;
  param: string | null;
  declineCode: string | null;
}

export interface StripeSessionFailureContext {
  checkoutIntentId: string;
  listingId: string;
  offerId: string | null;
  error: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === 'object') {
    return value as Record<string, unknown>;
  }
  return null;
}

function stripControls(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    out += code < 32 || code === 127 ? ' ' : char;
  }
  return out;
}

/**
 * Replace secret and customer/payment material. Patterns are created per call
 * so global regex lastIndex cannot leak across log lines.
 */
export function redactSensitiveText(value: string): string {
  const replacements: Array<[RegExp, string]> = [
    [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, '[REDACTED]'],
    [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9*]+/g, '[REDACTED]'],
    [/\bwhsec_[A-Za-z0-9*]+/g, '[REDACTED]'],
    [/\bcb_(?:live|test)_[A-Za-z0-9]+\.[A-Za-z0-9._-]+/g, '[REDACTED]'],
    [/\b(?:pi|seti)_[A-Za-z0-9]+_secret_[A-Za-z0-9]+/g, '[REDACTED]'],
    [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]'],
    [/(?<![A-Za-z0-9])(?:\d[ -]?){12,18}\d(?![A-Za-z0-9])/g, '[REDACTED_PAN]'],
  ];

  let out = value;
  for (const [pattern, replacement] of replacements) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function bounded(value: string, max: number): string {
  const cleaned = stripControls(redactSensitiveText(value)).trim();
  if (cleaned.length <= max) return cleaned;
  return cleaned.slice(0, max);
}

function readMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  const record = asRecord(error);
  if (record && typeof record.message === 'string') return record.message;
  return '';
}

/**
 * Identifier-like field (Stripe type, code, request id). Brackets are excluded
 * so a redacted secret (`[REDACTED]`) is dropped instead of stored as an id.
 */
function readToken(value: unknown, max = TOKEN_MAX): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = bounded(value, max);
  if (!cleaned || !/^[A-Za-z0-9_.:-]+$/.test(cleaned)) return null;
  return cleaned;
}

function readRequestId(error: Record<string, unknown> | null): string | null {
  if (!error) return null;
  const direct = readToken(error.requestId, 128) ?? readToken(error.request_id, 128);
  if (direct) return direct;
  const headers = asRecord(error.headers);
  if (!headers) return null;
  // Only this one header value is read. The rest of `headers` is never copied.
  return readToken(headers['request-id'] ?? headers.request_id ?? headers.requestId, 128);
}

function readStatusCode(error: Record<string, unknown> | null): number | null {
  if (!error) return null;
  const status = error.statusCode ?? error.status;
  if (typeof status !== 'number' || !Number.isInteger(status)) return null;
  if (status < 100 || status > 599) return null;
  return status;
}

function safeId(value: string | null): string | null {
  if (value === null) return null;
  // Identifier charset alone is not enough: a Stripe secret key is alphanumeric.
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) return '[REDACTED]';
  if (redactSensitiveText(value) !== value) return '[REDACTED]';
  return value;
}

export function safeStripeErrorFields(error: unknown): SafeStripeErrorFields {
  const record = asRecord(error);
  const type =
    readToken(record?.type) ??
    (error instanceof Error ? readToken(error.name) : null) ??
    'UnknownError';
  const param = record && typeof record.param === 'string' ? bounded(record.param, PARAM_MAX) : '';

  return {
    type,
    code: readToken(record?.code),
    message: bounded(readMessage(error), MESSAGE_MAX) || FALLBACK_MESSAGE,
    requestId: readRequestId(record),
    statusCode: readStatusCode(record),
    param: param || null,
    declineCode: readToken(record?.decline_code ?? record?.declineCode),
  };
}

export function logStripeCheckoutSessionFailure(
  input: StripeSessionFailureContext
): SafeStripeErrorFields {
  const stripe = safeStripeErrorFields(input.error);
  console.error(
    JSON.stringify({
      level: 'error',
      code: CHECKOUT_SESSION_CREATION_FAILED,
      checkoutIntentId: safeId(input.checkoutIntentId),
      listingId: safeId(input.listingId),
      offerId: safeId(input.offerId),
      stripe,
    })
  );
  return stripe;
}
