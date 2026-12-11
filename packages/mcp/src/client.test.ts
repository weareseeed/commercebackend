import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CommerceBackendClient, CommerceBackendApiError } from './client.js';
import type { RuntimeConfig } from './config.js';

const config: RuntimeConfig = {
  apiUrl: 'https://api.example.test',
  apiKey: 'sk_test_secret',
  defaultCurrency: 'usd',
  dryRun: false,
};

describe('CommerceBackendClient', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends a bearer-authenticated GET request', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ listing: { id: 'lst_1' } }), { status: 200 })
    );

    const client = new CommerceBackendClient(config);
    const result = await client.get('/v1/listings/lst_1');

    expect(result).toEqual({ listing: { id: 'lst_1' } });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/v1/listings/lst_1',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ authorization: 'Bearer sk_test_secret' }),
      })
    );
  });

  it('sends a JSON body on POST', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const client = new CommerceBackendClient(config);
    await client.post('/v1/listings', { title: 'Widget' });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ title: 'Widget' });
  });

  it('does not send a content-type header on a bodiless POST', async () => {
    // Regression test: Fastify's default JSON body parser rejects an empty body
    // sent with `content-type: application/json` (FST_ERR_CTP_EMPTY_JSON_BODY),
    // which would 400 every bodiless mutating call (accept/reject/cancel/
    // accept-counter offer) before it reached the route handler.
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const client = new CommerceBackendClient(config);
    await client.post('/v1/offers/off_1/accept');

    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBeUndefined();
    expect(init.headers['content-type']).toBeUndefined();
  });

  it('throws CommerceBackendApiError with the API error message on failure', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Listing not found' } }), {
        status: 404,
      })
    );

    const client = new CommerceBackendClient(config);
    await expect(client.get('/v1/listings/missing')).rejects.toMatchObject({
      status: 404,
      message: 'Listing not found',
    });
  });

  it('never includes the API key in a thrown error', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'nope' } }), { status: 403 })
    );

    const client = new CommerceBackendClient(config);
    try {
      await client.get('/v1/listings/x');
      expect.fail('expected request to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(CommerceBackendApiError);
      expect(JSON.stringify(error)).not.toContain(config.apiKey);
      expect((error as Error).message).not.toContain(config.apiKey);
    }
  });

  it('refuses to send a request whose path would resolve to a different host', async () => {
    const client = new CommerceBackendClient(config);

    await expect(client.get('//evil.test/steal')).rejects.toThrow(/unexpected host/);
    await expect(client.get('https://evil.test/steal')).rejects.toThrow(/unexpected host/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('getWithOperatorKey', () => {
    it('sends X-Operator-Key instead of the agent bearer key', async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ checkoutIntentId: 'chk_1', status: 'paid', events: [] }), {
          status: 200,
        })
      );

      const client = new CommerceBackendClient({ ...config, operatorApiKey: 'op_secret' });
      const result = await client.getWithOperatorKey('/v1/operator/checkout-intents/chk_1/events');

      expect(result).toEqual({ checkoutIntentId: 'chk_1', status: 'paid', events: [] });
      const [, init] = fetchMock.mock.calls[0];
      expect(init.headers).toEqual({ 'x-operator-key': 'op_secret' });
      expect(init.headers.authorization).toBeUndefined();
    });

    it('throws without calling fetch when operatorApiKey is not configured', async () => {
      const client = new CommerceBackendClient(config);

      await expect(client.getWithOperatorKey('/v1/operator/checkout-intents/chk_1/events')).rejects.toThrow(
        /COMMERCEBACKEND_OPERATOR_API_KEY/
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('never includes the operator key in a thrown API error', async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'CHECKOUT_INTENT_NOT_FOUND', message: 'not found' } }), {
          status: 404,
        })
      );

      const client = new CommerceBackendClient({ ...config, operatorApiKey: 'op_secret' });
      try {
        await client.getWithOperatorKey('/v1/operator/checkout-intents/missing/events');
        expect.fail('expected request to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(CommerceBackendApiError);
        expect(JSON.stringify(error)).not.toContain('op_secret');
        expect((error as Error).message).not.toContain('op_secret');
      }
    });
  });
});
