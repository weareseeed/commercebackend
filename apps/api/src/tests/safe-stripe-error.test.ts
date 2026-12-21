import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  CHECKOUT_SESSION_CREATION_FAILED,
  logStripeCheckoutSessionFailure,
  safeStripeErrorFields,
} from '../services/safe-stripe-error';

// Short synthetic tokens. They match the redactor and are not Stripe keys.
const SECRET_KEY = 'sk_test_example';
const LIVE_KEY = 'sk_live_example';
const RESTRICTED_KEY = 'rk_test_example';
const PUBLISHABLE_KEY = 'pk_live_example';
const WEBHOOK_SECRET = 'whsec_example';
const AGENT_KEY = 'cb_test_0123456789abcdef.mock_key_supersecret';
const CLIENT_SECRET = 'pi_3ex_secret_example';
const EMAIL = 'buyer.secret@example.com';
const PAN = '4242424242424242';
const SPACED_PAN = '4242 4242 4242 4242';
const CARDHOLDER = 'Secret Buyer';

function stripeLikeError() {
  return Object.assign(
    new Error(
      `Invalid API Key provided: ${SECRET_KEY}. Customer ${EMAIL} card ${PAN} also ${SPACED_PAN}. Bearer ${LIVE_KEY}`
    ),
    {
      type: 'StripeInvalidRequestError',
      code: 'api_key_expired',
      requestId: 'req_test_logging_123',
      statusCode: 401,
      param: 'line_items[0][price_data][currency]',
      decline_code: 'expired_api_key',
      headers: {
        'request-id': 'req_from_header_ignored',
        authorization: `Bearer ${SECRET_KEY}`,
        'stripe-signature': WEBHOOK_SECRET,
      },
      raw: {
        message: `raw secret ${RESTRICTED_KEY}`,
        payment_method: {
          card: { brand: 'visa', last4: '4242', number: PAN },
          billing_details: { email: EMAIL, name: CARDHOLDER },
        },
      },
      payment_method: {
        id: 'pm_secretpaymentmethod',
        card: { number: PAN, cvc: '123' },
      },
      payment_intent: { client_secret: CLIENT_SECRET },
      charge: 'ch_should_not_be_copied',
    }
  );
}

describe('safeStripeErrorFields', () => {
  it('keeps Stripe type, code, message, and request id', () => {
    const fields = safeStripeErrorFields(stripeLikeError());

    expect(fields).toEqual({
      type: 'StripeInvalidRequestError',
      code: 'api_key_expired',
      message: expect.stringContaining('Invalid API Key provided: [REDACTED]'),
      requestId: 'req_test_logging_123',
      statusCode: 401,
      param: 'line_items[0][price_data][currency]',
      declineCode: 'expired_api_key',
    });
    expect(fields.message).toContain('[REDACTED_EMAIL]');
    expect(fields.message).toContain('[REDACTED_PAN]');
    expect(Object.keys(fields).sort()).toEqual([
      'code',
      'declineCode',
      'message',
      'param',
      'requestId',
      'statusCode',
      'type',
    ]);
  });

  it('reads request id from the request-id header without copying other headers', () => {
    const fields = safeStripeErrorFields({
      type: 'StripeAPIError',
      message: 'Stripe is unavailable',
      statusCode: 500,
      headers: {
        'request-id': 'req_header_only',
        authorization: `Bearer ${SECRET_KEY}`,
        'stripe-signature': WEBHOOK_SECRET,
      },
    });

    expect(fields.requestId).toBe('req_header_only');
    expect(JSON.stringify(fields)).not.toContain(SECRET_KEY);
    expect(JSON.stringify(fields)).not.toContain(WEBHOOK_SECRET);
    expect(JSON.stringify(fields)).not.toContain('authorization');
  });

  it('drops a request id that is not an identifier', () => {
    const fields = safeStripeErrorFields({
      message: 'bad',
      requestId: `Bearer ${SECRET_KEY}`,
    });

    expect(fields.requestId).toBeNull();
    expect(JSON.stringify(fields)).not.toContain(SECRET_KEY);
  });

  it('redacts keys, tokens, emails, and card numbers inside the message', () => {
    const fields = safeStripeErrorFields(
      new Error(
        [
          SECRET_KEY,
          LIVE_KEY,
          RESTRICTED_KEY,
          PUBLISHABLE_KEY,
          WEBHOOK_SECRET,
          AGENT_KEY,
          CLIENT_SECRET,
          EMAIL,
          PAN,
          SPACED_PAN,
          '4242-4242-4242-4242',
        ].join(' ')
      )
    );

    const serialized = JSON.stringify(fields);
    for (const secret of [
      SECRET_KEY,
      LIVE_KEY,
      RESTRICTED_KEY,
      PUBLISHABLE_KEY,
      WEBHOOK_SECRET,
      AGENT_KEY,
      CLIENT_SECRET,
      EMAIL,
      PAN,
      SPACED_PAN,
      '4242-4242-4242-4242',
      'buyer.secret',
      'example.com',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(fields.message).toContain('[REDACTED]');
    expect(fields.message).toContain('[REDACTED_EMAIL]');
    expect(fields.message).toContain('[REDACTED_PAN]');
  });

  it('leaves ordinary Stripe diagnostic text intact', () => {
    const fields = safeStripeErrorFields({
      type: 'invalid_request_error',
      code: 'parameter_invalid_integer',
      message: "No such customer: 'cus_NffrFeUfNV2Hib'. Amount must be at least 50 cents.",
      request_id: 'req_ordinary',
      declineCode: 'do_not_honor',
    });

    expect(fields).toMatchObject({
      type: 'invalid_request_error',
      code: 'parameter_invalid_integer',
      message: "No such customer: 'cus_NffrFeUfNV2Hib'. Amount must be at least 50 cents.",
      requestId: 'req_ordinary',
      declineCode: 'do_not_honor',
    });
  });

  it('describes a plain Error and a non-error throw', () => {
    expect(safeStripeErrorFields(new Error('stripe down'))).toMatchObject({
      type: 'Error',
      code: null,
      message: 'stripe down',
      requestId: null,
      statusCode: null,
      param: null,
      declineCode: null,
    });

    expect(safeStripeErrorFields('network reset')).toMatchObject({
      type: 'UnknownError',
      message: 'network reset',
    });

    expect(safeStripeErrorFields(new Error('')).message).toBe(
      'Stripe checkout session creation failed'
    );
  });

  it('ignores a status code outside the HTTP range and truncates long messages', () => {
    const fields = safeStripeErrorFields({
      message: 'x'.repeat(800),
      statusCode: 5000,
    });

    expect(fields.statusCode).toBeNull();
    expect(fields.message).toHaveLength(500);
    expect(fields.message).toBe('x'.repeat(500));
  });
});

describe('logStripeCheckoutSessionFailure', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes one structured line and does not serialize the raw Stripe error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = stripeLikeError();

    const fields = logStripeCheckoutSessionFailure({
      checkoutIntentId: 'chk_logging_1',
      listingId: 'lst_logging_1',
      offerId: null,
      error,
    });

    expect(fields.requestId).toBe('req_test_logging_123');
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0][0]);
    const parsed = JSON.parse(line);

    expect(parsed).toMatchObject({
      level: 'error',
      code: CHECKOUT_SESSION_CREATION_FAILED,
      checkoutIntentId: 'chk_logging_1',
      listingId: 'lst_logging_1',
      offerId: null,
      stripe: {
        type: 'StripeInvalidRequestError',
        code: 'api_key_expired',
        requestId: 'req_test_logging_123',
      },
    });
    expect(Object.keys(parsed).sort()).toEqual([
      'checkoutIntentId',
      'code',
      'level',
      'listingId',
      'offerId',
      'stripe',
    ]);

    for (const secret of [
      SECRET_KEY,
      LIVE_KEY,
      RESTRICTED_KEY,
      WEBHOOK_SECRET,
      CLIENT_SECRET,
      EMAIL,
      PAN,
      SPACED_PAN,
      CARDHOLDER,
      'pm_secretpaymentmethod',
      'ch_should_not_be_copied',
      'authorization',
      'payment_method',
      'payment_intent',
      'client_secret',
      'req_from_header_ignored',
    ]) {
      expect(line).not.toContain(secret);
    }
  });

  it('redacts an id that is not an identifier', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    logStripeCheckoutSessionFailure({
      checkoutIntentId: SECRET_KEY,
      listingId: 'lst_ok',
      offerId: 'off_ok',
      error: new Error('stripe down'),
    });

    const line = String(spy.mock.calls[0][0]);
    expect(line).not.toContain(SECRET_KEY);
    expect(JSON.parse(line).checkoutIntentId).toBe('[REDACTED]');
  });
});
