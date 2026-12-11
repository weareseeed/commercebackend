import { describe, it, expect, vi } from 'vitest';
import type { ZodTypeAny } from 'zod';
import { toolDefinitions, invokeTool, type ToolContext, type ToolDefinition } from './tools.js';
import { CommerceBackendApiError, type CommerceBackendClient } from './client.js';
import type { RuntimeConfig } from './config.js';

function getTool(name: string): ToolDefinition<ZodTypeAny> {
  const definition = toolDefinitions.find((tool) => tool.name === name);
  if (!definition) {
    throw new Error(`No tool definition named ${name}`);
  }
  return definition as unknown as ToolDefinition<ZodTypeAny>;
}

function makeClient() {
  return {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    getWithOperatorKey: vi.fn(),
  } satisfies Partial<CommerceBackendClient> as unknown as CommerceBackendClient;
}

function makeConfig(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  return {
    apiUrl: 'https://api.example.test',
    apiKey: 'sk_test_secret',
    defaultCurrency: 'usd',
    dryRun: false,
    ...overrides,
  };
}

describe('tool catalog', () => {
  it('matches the tool set documented in docs/api/mcp-tool-spec.md', () => {
    expect(toolDefinitions.map((tool) => tool.name).sort()).toEqual(
      [
        'commercebackend_accept_counter_offer',
        'commercebackend_accept_offer',
        'commercebackend_cancel_offer',
        'commercebackend_counter_offer',
        'commercebackend_create_checkout_intent',
        'commercebackend_create_listing',
        'commercebackend_create_offer',
        'commercebackend_get_agent',
        'commercebackend_get_checkout_event_ledger',
        'commercebackend_get_listing',
        'commercebackend_get_order',
        'commercebackend_preview_checkout_intent',
        'commercebackend_reject_offer',
        'commercebackend_search_listings',
        'commercebackend_update_fulfillment_status',
        'commercebackend_update_listing',
      ].sort()
    );
  });
});

describe('commercebackend_search_listings', () => {
  it('maps to POST /v1/search with defaults applied', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ results: [] });
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_search_listings'), { query: 'widget' }, ctx);

    expect(client.post).toHaveBeenCalledWith('/v1/search', {
      query: 'widget',
      limit: 20,
      offset: 0,
      rankByReputation: false,
    });
    expect(result.isError).toBeUndefined();
  });

  it('passes rank_by_reputation through as rankByReputation', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ results: [] });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(
      getTool('commercebackend_search_listings'),
      { query: 'widget', rank_by_reputation: true },
      ctx
    );

    expect(client.post).toHaveBeenCalledWith('/v1/search', {
      query: 'widget',
      limit: 20,
      offset: 0,
      rankByReputation: true,
    });
  });

  it('rejects missing query without calling the API', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_search_listings'), {}, ctx);

    expect(result.isError).toBe(true);
    expect(client.post).not.toHaveBeenCalled();
  });
});

describe('commercebackend_get_listing', () => {
  it('maps to GET /v1/listings/:id', async () => {
    const client = makeClient();
    (client.get as ReturnType<typeof vi.fn>).mockResolvedValue({ listing: { id: 'lst_1' } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(getTool('commercebackend_get_listing'), { listing_id: 'lst_1' }, ctx);

    expect(client.get).toHaveBeenCalledWith('/v1/listings/lst_1');
  });
});

describe('commercebackend_get_agent', () => {
  it('maps to GET /v1/agents/:id', async () => {
    const client = makeClient();
    (client.get as ReturnType<typeof vi.fn>).mockResolvedValue({
      agent: {
        id: 'agent_def456',
        name: 'Acme Seller Agent',
        type: 'seller',
        status: 'active',
        reputation: {
          checkouts: {
            asBuyer: { completed: 0, failed: 0, completionRate: null },
            asSeller: { completed: 12, failed: 1, completionRate: 0.923076923076923 },
          },
          offers: {
            asBuyer: { accepted: 0, terminalTotal: 0, acceptanceRate: null },
            asSeller: { accepted: 9, terminalTotal: 11, acceptanceRate: 0.8181818181818182 },
          },
        },
      },
    });
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_get_agent'), { agent_id: 'agent_def456' }, ctx);

    expect(client.get).toHaveBeenCalledWith('/v1/agents/agent_def456');
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain('"completionRate": 0.923076923076923');
  });

  it('rejects missing agent_id without calling the API', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_get_agent'), {}, ctx);

    expect(result.isError).toBe(true);
    expect(client.get).not.toHaveBeenCalled();
  });

  it('surfaces a 404 AGENT_NOT_FOUND as an isError result', async () => {
    const client = makeClient();
    (client.get as ReturnType<typeof vi.fn>).mockRejectedValue(
      new CommerceBackendApiError(404, 'Agent not found', {
        error: { code: 'AGENT_NOT_FOUND', message: 'Agent not found' },
      })
    );
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_get_agent'), { agent_id: 'missing' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Agent not found');
  });
});

describe('commercebackend_get_checkout_event_ledger', () => {
  it('maps to GET /v1/operator/checkout-intents/:id/events via the operator-key client method', async () => {
    const client = makeClient();
    (client.getWithOperatorKey as ReturnType<typeof vi.fn>).mockResolvedValue({
      checkoutIntentId: 'chk_abc123',
      status: 'paid',
      events: [{ type: 'created', occurredAt: '2026-09-04T00:00:00.000Z' }],
    });
    const ctx: ToolContext = { client, config: makeConfig({ operatorApiKey: 'op_test' }) };

    const result = await invokeTool(
      getTool('commercebackend_get_checkout_event_ledger'),
      { checkout_intent_id: 'chk_abc123' },
      ctx
    );

    expect(client.getWithOperatorKey).toHaveBeenCalledWith(
      '/v1/operator/checkout-intents/chk_abc123/events'
    );
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain('"status": "paid"');
  });

  it('rejects missing checkout_intent_id without calling the API', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_get_checkout_event_ledger'), {}, ctx);

    expect(result.isError).toBe(true);
    expect(client.getWithOperatorKey).not.toHaveBeenCalled();
  });

  it('surfaces a missing COMMERCEBACKEND_OPERATOR_API_KEY as an isError result', async () => {
    const client = makeClient();
    (client.getWithOperatorKey as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('COMMERCEBACKEND_OPERATOR_API_KEY is required for this operator-gated tool')
    );
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(
      getTool('commercebackend_get_checkout_event_ledger'),
      { checkout_intent_id: 'chk_abc123' },
      ctx
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('COMMERCEBACKEND_OPERATOR_API_KEY');
  });

  it('surfaces a 404 CHECKOUT_INTENT_NOT_FOUND as an isError result', async () => {
    const client = makeClient();
    (client.getWithOperatorKey as ReturnType<typeof vi.fn>).mockRejectedValue(
      new CommerceBackendApiError(404, 'Checkout intent not found', {
        error: { code: 'CHECKOUT_INTENT_NOT_FOUND', message: 'Checkout intent not found' },
      })
    );
    const ctx: ToolContext = { client, config: makeConfig({ operatorApiKey: 'op_test' }) };

    const result = await invokeTool(
      getTool('commercebackend_get_checkout_event_ledger'),
      { checkout_intent_id: 'missing' },
      ctx
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Checkout intent not found');
  });
});

describe('mutating tools honor COMMERCEBACKEND_DRY_RUN', () => {
  const dryRunConfig = makeConfig({ dryRun: true });

  it('commercebackend_create_listing does not call the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: dryRunConfig };

    const result = await invokeTool(
      getTool('commercebackend_create_listing'),
      { title: 'Widget', type: 'physical_good', priceAmount: 500, quantityAvailable: 1 },
      ctx
    );

    expect(client.post).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain('"dryRun": true');
  });

  it('commercebackend_accept_offer does not call the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: dryRunConfig };

    await invokeTool(getTool('commercebackend_accept_offer'), { offer_id: 'off_1' }, ctx);

    expect(client.post).not.toHaveBeenCalled();
  });

  it('commercebackend_update_fulfillment_status does not call the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: dryRunConfig };

    await invokeTool(
      getTool('commercebackend_update_fulfillment_status'),
      { order_id: 'ord_1', fulfillmentStatus: 'fulfilled' },
      ctx
    );

    expect(client.post).not.toHaveBeenCalled();
  });
});

describe('commercebackend_create_offer', () => {
  it('maps to POST /v1/listings/:id/offers', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ offer: { id: 'off_1' } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(
      getTool('commercebackend_create_offer'),
      {
        listing_id: 'lst_1',
        offer: { priceAmount: 500, quantity: 1, expiresAt: '2030-01-01T00:00:00.000Z' },
      },
      ctx
    );

    expect(client.post).toHaveBeenCalledWith('/v1/listings/lst_1/offers', {
      priceAmount: 500,
      quantity: 1,
      expiresAt: '2030-01-01T00:00:00.000Z',
    });
  });
});

describe('commercebackend_reject_offer', () => {
  it('maps to POST /v1/offers/:id/reject', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ offer: { id: 'off_1', status: 'rejected' } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(getTool('commercebackend_reject_offer'), { offer_id: 'off_1' }, ctx);

    expect(client.post).toHaveBeenCalledWith('/v1/offers/off_1/reject');
  });

  it('rejects missing offer_id without calling the API', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_reject_offer'), {}, ctx);

    expect(result.isError).toBe(true);
    expect(client.post).not.toHaveBeenCalled();
  });

  it('does not call the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig({ dryRun: true }) };

    const result = await invokeTool(getTool('commercebackend_reject_offer'), { offer_id: 'off_1' }, ctx);

    expect(client.post).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('"dryRun": true');
  });
});

describe('commercebackend_counter_offer', () => {
  it('maps to POST /v1/offers/:id/counter with the counter body', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ offer: { id: 'off_1', status: 'countered' } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(
      getTool('commercebackend_counter_offer'),
      {
        offer_id: 'off_1',
        counter: { counterPriceAmount: 8000, counterQuantity: 2, counterExpiresAt: '2030-01-01T00:00:00.000Z' },
      },
      ctx
    );

    expect(client.post).toHaveBeenCalledWith('/v1/offers/off_1/counter', {
      counterPriceAmount: 8000,
      counterQuantity: 2,
      counterExpiresAt: '2030-01-01T00:00:00.000Z',
    });
  });

  it('rejects a missing counter body without calling the API', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_counter_offer'), { offer_id: 'off_1' }, ctx);

    expect(result.isError).toBe(true);
    expect(client.post).not.toHaveBeenCalled();
  });

  it('does not call the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig({ dryRun: true }) };

    const result = await invokeTool(
      getTool('commercebackend_counter_offer'),
      {
        offer_id: 'off_1',
        counter: { counterPriceAmount: 8000, counterQuantity: 2, counterExpiresAt: '2030-01-01T00:00:00.000Z' },
      },
      ctx
    );

    expect(client.post).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('"dryRun": true');
  });
});

describe('commercebackend_accept_counter_offer', () => {
  it('maps to POST /v1/offers/:id/accept-counter', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ offer: { id: 'off_1', status: 'accepted' } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(getTool('commercebackend_accept_counter_offer'), { offer_id: 'off_1' }, ctx);

    expect(client.post).toHaveBeenCalledWith('/v1/offers/off_1/accept-counter');
  });

  it('does not call the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig({ dryRun: true }) };

    const result = await invokeTool(getTool('commercebackend_accept_counter_offer'), { offer_id: 'off_1' }, ctx);

    expect(client.post).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('"dryRun": true');
  });
});

describe('commercebackend_cancel_offer', () => {
  it('maps to POST /v1/offers/:id/cancel', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ offer: { id: 'off_1', status: 'cancelled' } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(getTool('commercebackend_cancel_offer'), { offer_id: 'off_1' }, ctx);

    expect(client.post).toHaveBeenCalledWith('/v1/offers/off_1/cancel');
  });

  it('does not call the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig({ dryRun: true }) };

    const result = await invokeTool(getTool('commercebackend_cancel_offer'), { offer_id: 'off_1' }, ctx);

    expect(client.post).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('"dryRun": true');
  });
});

describe('commercebackend_update_fulfillment_status', () => {
  it('maps to POST (not PATCH) /v1/orders/:id/fulfillment', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({
      order: { id: 'ord_1', fulfillmentStatus: 'fulfilled', fulfillmentNote: null },
    });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(
      getTool('commercebackend_update_fulfillment_status'),
      { order_id: 'ord_1', fulfillmentStatus: 'fulfilled' },
      ctx
    );

    expect(client.post).toHaveBeenCalledWith('/v1/orders/ord_1/fulfillment', {
      fulfillmentStatus: 'fulfilled',
    });
    expect(client.patch).not.toHaveBeenCalled();
  });
});

describe('commercebackend_create_checkout_intent', () => {
  const validArgs = {
    listingId: 'lst_1',
    quantity: 1,
    successUrl: 'https://example.test/success',
    cancelUrl: 'https://example.test/cancel',
  };

  it('states a hosted checkout URL was created', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({
      checkoutIntent: { status: 'open', checkoutUrl: 'https://checkout.stripe.com/session' },
    });
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_create_checkout_intent'), validArgs, ctx);

    expect(result.content[0].text).toContain('hosted Stripe Checkout URL');
    expect(result.content[0].text).not.toContain('payment');
  });

  it('states no hosted URL / no payment confirmation on a safe failure state', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({
      checkoutIntent: { status: 'human_approval_required', checkoutUrl: null },
    });
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_create_checkout_intent'), validArgs, ctx);

    expect(result.content[0].text).toContain('no hosted Checkout URL yet');
    expect(result.content[0].text).toContain('payment not confirmed');
  });

  it('never calls the API in dry-run mode', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig({ dryRun: true }) };

    const result = await invokeTool(getTool('commercebackend_create_checkout_intent'), validArgs, ctx);

    expect(client.post).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('"dryRun": true');
  });

  it('sends idempotencyKey as the Idempotency-Key header and keeps it out of the body', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ checkoutIntent: { status: 'open', checkoutUrl: null } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(getTool('commercebackend_create_checkout_intent'), { ...validArgs, idempotencyKey: 'order-42:v1' }, ctx);

    expect(client.post).toHaveBeenCalledWith('/v1/checkout-intents', validArgs, { 'Idempotency-Key': 'order-42:v1' });
  });

  it('sends no extra headers when no idempotencyKey is given', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ checkoutIntent: { status: 'open', checkoutUrl: null } });
    const ctx: ToolContext = { client, config: makeConfig() };

    await invokeTool(getTool('commercebackend_create_checkout_intent'), validArgs, ctx);

    expect(client.post).toHaveBeenCalledWith('/v1/checkout-intents', validArgs, undefined);
  });

  it('rejects an invalid idempotencyKey before calling the API', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(
      getTool('commercebackend_create_checkout_intent'),
      { ...validArgs, idempotencyKey: 'has space' },
      ctx
    );

    expect(result.isError).toBe(true);
    expect(client.post).not.toHaveBeenCalled();
  });

  it('shows the idempotencyKey in the dry-run intended request', async () => {
    const client = makeClient();
    const ctx: ToolContext = { client, config: makeConfig({ dryRun: true }) };

    const result = await invokeTool(
      getTool('commercebackend_create_checkout_intent'),
      { ...validArgs, idempotencyKey: 'k1' },
      ctx
    );

    expect(client.post).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('"idempotencyKey": "k1"');
  });
});

describe('commercebackend_preview_checkout_intent', () => {
  const args = { listingId: 'lst_1', quantity: 2 };

  it('is read-only and maps to POST /v1/checkout-intents/preview', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({
      preview: { policyDecision: 'human_approval_required', requiresHumanApproval: true, binding: false },
    });
    const ctx: ToolContext = { client, config: makeConfig() };

    expect(getTool('commercebackend_preview_checkout_intent').mutating).toBe(false);
    const result = await invokeTool(getTool('commercebackend_preview_checkout_intent'), args, ctx);

    expect(client.post).toHaveBeenCalledWith('/v1/checkout-intents/preview', args);
    expect(result.content[0].text).toContain('not binding');
    expect(result.content[0].text).toContain('human approval would be required');
    expect(result.content[0].text).toContain('Nothing was created');
  });

  it('still runs in dry-run mode because it changes nothing', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({
      preview: { policyDecision: 'policy_approved', requiresHumanApproval: false, binding: false },
    });
    const ctx: ToolContext = { client, config: makeConfig({ dryRun: true }) };

    await invokeTool(getTool('commercebackend_preview_checkout_intent'), args, ctx);

    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('does not accept redirect URLs or require them', async () => {
    const client = makeClient();
    (client.post as ReturnType<typeof vi.fn>).mockResolvedValue({ preview: { policyDecision: 'policy_approved' } });
    const ctx: ToolContext = { client, config: makeConfig() };

    const result = await invokeTool(getTool('commercebackend_preview_checkout_intent'), args, ctx);

    expect(result.isError).toBeUndefined();
  });
});

describe('API error surfacing', () => {
  it('turns a CommerceBackendApiError into an isError tool result without leaking the API key', async () => {
    const client = makeClient();
    (client.get as ReturnType<typeof vi.fn>).mockRejectedValue(
      new CommerceBackendApiError(404, 'Listing not found', { error: { code: 'NOT_FOUND', message: 'Listing not found' } })
    );
    const config = makeConfig();
    const ctx: ToolContext = { client, config };

    const result = await invokeTool(getTool('commercebackend_get_listing'), { listing_id: 'missing' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Listing not found');
    expect(result.content[0].text).not.toContain(config.apiKey);
  });
});
