import { z, ZodTypeAny } from 'zod';
import {
  CreateCounterOfferSchema,
  CreateCheckoutIntentSchema,
  CreateListingSchema,
  CreateOfferSchema,
  IdempotencyKeySchema,
  PreviewCheckoutIntentSchema,
  UpdateFulfillmentSchema,
  UpdateListingSchema,
} from '@commercebackend/schemas';
import type { CommerceBackendClient } from './client.js';
import { CommerceBackendApiError } from './client.js';
import type { RuntimeConfig } from './config.js';

export interface ToolTextResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

function jsonResult(data: unknown): ToolTextResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function errorResult(message: string): ToolTextResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function dryRunResult(method: string, path: string, body?: unknown): ToolTextResult {
  return jsonResult({
    dryRun: true,
    note: 'COMMERCEBACKEND_DRY_RUN is enabled; no request was sent to the CommerceBackend API.',
    intendedRequest: { method, path, body: body ?? null },
  });
}

async function runMutation(
  config: RuntimeConfig,
  method: 'POST' | 'PATCH',
  path: string,
  body: unknown | undefined,
  send: () => Promise<unknown>
): Promise<ToolTextResult> {
  if (config.dryRun) {
    return dryRunResult(method, path, body);
  }
  const data = await send();
  return jsonResult(data);
}

// Input schemas. Where CommerceBackend already publishes a shared Zod schema in
// @commercebackend/schemas, reuse it directly instead of re-declaring fields
// (see docs/api/mcp-tool-spec.md#tool-set).
const SearchListingsInput = z.object({
  query: z.string().min(1, 'query is required'),
  limit: z.number().int().min(1).max(50).optional(),
  offset: z.number().int().min(0).optional(),
  rank_by_reputation: z.boolean().optional(),
});

const GetListingInput = z.object({
  listing_id: z.string().min(1, 'listing_id is required'),
});

const UpdateListingInput = z.object({
  listing_id: z.string().min(1, 'listing_id is required'),
  patch: UpdateListingSchema,
});

const CreateOfferInput = z.object({
  listing_id: z.string().min(1, 'listing_id is required'),
  offer: CreateOfferSchema,
});

const AcceptOfferInput = z.object({
  offer_id: z.string().min(1, 'offer_id is required'),
});

// The idempotency key travels as the `Idempotency-Key` header, not in the body.
const CreateCheckoutIntentInput = CreateCheckoutIntentSchema.extend({
  idempotencyKey: IdempotencyKeySchema.optional(),
});

const RejectOfferInput = z.object({
  offer_id: z.string().min(1, 'offer_id is required'),
});

const CounterOfferInput = z.object({
  offer_id: z.string().min(1, 'offer_id is required'),
  counter: CreateCounterOfferSchema,
});

const AcceptCounterOfferInput = z.object({
  offer_id: z.string().min(1, 'offer_id is required'),
});

const CancelOfferInput = z.object({
  offer_id: z.string().min(1, 'offer_id is required'),
});

const GetOrderInput = z.object({
  order_id: z.string().min(1, 'order_id is required'),
});

const GetAgentInput = z.object({
  agent_id: z.string().min(1, 'agent_id is required'),
});

const GetCheckoutEventLedgerInput = z.object({
  checkout_intent_id: z.string().min(1, 'checkout_intent_id is required'),
});

const UpdateFulfillmentInput = UpdateFulfillmentSchema.extend({
  order_id: z.string().min(1, 'order_id is required'),
});

export interface ToolDefinition<Input extends ZodTypeAny> {
  name: string;
  title: string;
  description: string;
  inputSchema: Input;
  mutating: boolean;
  handler: (args: z.infer<Input>, ctx: ToolContext) => Promise<ToolTextResult>;
}

export interface ToolContext {
  client: CommerceBackendClient;
  config: RuntimeConfig;
}

export const toolDefinitions = [
  {
    name: 'commercebackend_search_listings',
    title: 'Search CommerceBackend listings',
    description: 'Search active CommerceBackend listings. Maps to POST /v1/search.',
    inputSchema: SearchListingsInput,
    mutating: false,
    handler: async (args, { client }) => {
      const data = await client.post('/v1/search', {
        query: args.query,
        limit: args.limit ?? 20,
        offset: args.offset ?? 0,
        rankByReputation: args.rank_by_reputation ?? false,
      });
      return jsonResult(data);
    },
  } satisfies ToolDefinition<typeof SearchListingsInput>,

  {
    name: 'commercebackend_get_listing',
    title: 'Get a CommerceBackend listing',
    description: 'Fetch one CommerceBackend listing by ID. Maps to GET /v1/listings/:id.',
    inputSchema: GetListingInput,
    mutating: false,
    handler: async (args, { client }) => {
      const data = await client.get(`/v1/listings/${encodeURIComponent(args.listing_id)}`);
      return jsonResult(data);
    },
  } satisfies ToolDefinition<typeof GetListingInput>,

  {
    name: 'commercebackend_create_listing',
    title: 'Create a CommerceBackend listing',
    description:
      'Create a seller listing. Requires a seller or both-type agent API key. Maps to POST /v1/listings.',
    inputSchema: CreateListingSchema,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = '/v1/listings';
      return runMutation(config, 'POST', path, args, () => client.post(path, args));
    },
  } satisfies ToolDefinition<typeof CreateListingSchema>,

  {
    name: 'commercebackend_update_listing',
    title: 'Update a CommerceBackend listing',
    description: 'Update a listing owned by the authenticated seller agent. Maps to PATCH /v1/listings/:id.',
    inputSchema: UpdateListingInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = `/v1/listings/${encodeURIComponent(args.listing_id)}`;
      return runMutation(config, 'PATCH', path, args.patch, () => client.patch(path, args.patch));
    },
  } satisfies ToolDefinition<typeof UpdateListingInput>,

  {
    name: 'commercebackend_create_offer',
    title: 'Create a buyer offer',
    description: 'Create a buyer offer for a listing. Maps to POST /v1/listings/:id/offers.',
    inputSchema: CreateOfferInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = `/v1/listings/${encodeURIComponent(args.listing_id)}/offers`;
      return runMutation(config, 'POST', path, args.offer, () => client.post(path, args.offer));
    },
  } satisfies ToolDefinition<typeof CreateOfferInput>,

  {
    name: 'commercebackend_accept_offer',
    title: 'Accept a buyer offer',
    description: 'Accept an offer as the seller agent. Maps to POST /v1/offers/:id/accept.',
    inputSchema: AcceptOfferInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = `/v1/offers/${encodeURIComponent(args.offer_id)}/accept`;
      return runMutation(config, 'POST', path, undefined, () => client.post(path));
    },
  } satisfies ToolDefinition<typeof AcceptOfferInput>,

  {
    name: 'commercebackend_reject_offer',
    title: 'Reject a buyer offer',
    description:
      'Reject an offer as the buyer or the listing owner/seller agent. Maps to POST /v1/offers/:id/reject.',
    inputSchema: RejectOfferInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = `/v1/offers/${encodeURIComponent(args.offer_id)}/reject`;
      return runMutation(config, 'POST', path, undefined, () => client.post(path));
    },
  } satisfies ToolDefinition<typeof RejectOfferInput>,

  {
    name: 'commercebackend_counter_offer',
    title: 'Counter a buyer offer',
    description: 'Counter an offer as the seller agent. Maps to POST /v1/offers/:id/counter.',
    inputSchema: CounterOfferInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = `/v1/offers/${encodeURIComponent(args.offer_id)}/counter`;
      return runMutation(config, 'POST', path, args.counter, () => client.post(path, args.counter));
    },
  } satisfies ToolDefinition<typeof CounterOfferInput>,

  {
    name: 'commercebackend_accept_counter_offer',
    title: 'Accept a counter-offer',
    description: 'Accept a seller counter-offer as the buyer agent. Maps to POST /v1/offers/:id/accept-counter.',
    inputSchema: AcceptCounterOfferInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = `/v1/offers/${encodeURIComponent(args.offer_id)}/accept-counter`;
      return runMutation(config, 'POST', path, undefined, () => client.post(path));
    },
  } satisfies ToolDefinition<typeof AcceptCounterOfferInput>,

  {
    name: 'commercebackend_cancel_offer',
    title: 'Cancel an offer',
    description: 'Cancel an offer as the buyer agent. Maps to POST /v1/offers/:id/cancel.',
    inputSchema: CancelOfferInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = `/v1/offers/${encodeURIComponent(args.offer_id)}/cancel`;
      return runMutation(config, 'POST', path, undefined, () => client.post(path));
    },
  } satisfies ToolDefinition<typeof CancelOfferInput>,

  {
    name: 'commercebackend_create_checkout_intent',
    title: 'Create a checkout intent',
    description:
      'Create a Stripe-backed checkout intent for a listing or accepted offer. Maps to POST /v1/checkout-intents. ' +
      'Pass `idempotencyKey` (1-255 characters: letters, digits, _ . : -) to make retries safe: a retry with the ' +
      'same key and arguments returns the original intent instead of creating a second one, and the same key ' +
      'with different arguments is rejected. Use a new key for each distinct purchase. ' +
      'The response states the checkout intent status and whether a hosted Stripe Checkout URL was returned; it never ' +
      'claims a payment has completed (that requires Stripe webhook reconciliation on the CommerceBackend API).',
    inputSchema: CreateCheckoutIntentInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const path = '/v1/checkout-intents';
      const { idempotencyKey, ...body } = args;
      if (config.dryRun) {
        return dryRunResult('POST', path, idempotencyKey ? { ...body, idempotencyKey } : body);
      }
      const data = (await client.post(
        path,
        body,
        idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined
      )) as {
        checkoutIntent?: { status?: string; checkoutUrl?: string | null };
      };
      const intent = data.checkoutIntent;
      const summary = intent
        ? intent.checkoutUrl
          ? `Checkout intent status "${intent.status}" with a hosted Stripe Checkout URL.`
          : `Checkout intent status "${intent.status}" with no hosted Checkout URL yet (payment not confirmed).`
        : 'CommerceBackend did not return a checkoutIntent object.';
      return jsonResult({ summary, ...data });
    },
  } satisfies ToolDefinition<typeof CreateCheckoutIntentInput>,

  {
    name: 'commercebackend_preview_checkout_intent',
    title: 'Preview a checkout decision without creating anything',
    description:
      'Ask what creating a checkout intent would decide right now: the purchase-policy decision, the reasons, ' +
      'the amount, and the spending-limit signal. Maps to POST /v1/checkout-intents/preview. Read-only: it ' +
      'creates no checkout intent, holds no inventory, changes no offer, and calls no Stripe API. The result is ' +
      'NOT binding: policy, spend, and stock can change before a real creation, and creation applies the state at ' +
      'that moment. Use it to learn whether a purchase will need human approval before you create it.',
    inputSchema: PreviewCheckoutIntentSchema,
    mutating: false,
    handler: async (args, { client }) => {
      const data = (await client.post('/v1/checkout-intents/preview', args)) as {
        preview?: { policyDecision?: string; requiresHumanApproval?: boolean };
      };
      const preview = data.preview;
      const summary = preview
        ? `Preview only, not binding: policy decision "${preview.policyDecision}"` +
          `${preview.requiresHumanApproval ? ' (human approval would be required)' : ''}. ` +
          'Nothing was created and no payment was started.'
        : 'CommerceBackend did not return a preview object.';
      return jsonResult({ summary, ...data });
    },
  } satisfies ToolDefinition<typeof PreviewCheckoutIntentSchema>,

  {
    name: 'commercebackend_get_order',
    title: 'Get a CommerceBackend order',
    description: 'Fetch an order by ID. Maps to GET /v1/orders/:id.',
    inputSchema: GetOrderInput,
    mutating: false,
    handler: async (args, { client }) => {
      const data = await client.get(`/v1/orders/${encodeURIComponent(args.order_id)}`);
      return jsonResult(data);
    },
  } satisfies ToolDefinition<typeof GetOrderInput>,

  {
    name: 'commercebackend_get_agent',
    title: 'Get a CommerceBackend agent profile',
    description:
      'Fetch another agent\'s public profile by ID, including its read-only reputation signal ' +
      '(completed vs. failed checkouts, offer acceptance rate, split by buyer/seller role). Maps to ' +
      'GET /v1/agents/:id. This is groundwork for a future purchase-policy trust check; it is read-only ' +
      'and does not itself block or approve anything.',
    inputSchema: GetAgentInput,
    mutating: false,
    handler: async (args, { client }) => {
      const data = await client.get(`/v1/agents/${encodeURIComponent(args.agent_id)}`);
      return jsonResult(data);
    },
  } satisfies ToolDefinition<typeof GetAgentInput>,

  {
    name: 'commercebackend_get_checkout_event_ledger',
    title: 'Get a checkout intent event ledger',
    description:
      'Fetch the ordered transition history for a checkout intent (created, human-approval-flow steps, ' +
      'paid, fulfillment_updated, and any matching CHECKOUT_PERSISTENCE_FAILED critical event). Maps to ' +
      'GET /v1/operator/checkout-intents/:id/events. Operator-gated: requires ' +
      'COMMERCEBACKEND_OPERATOR_API_KEY to be configured (a Seeed LLC operator key, distinct from the ' +
      'agent bearer key); fails with a clear error otherwise. Read-only audit groundwork for the ' +
      'Operational credibility epic; it never changes checkout behavior.',
    inputSchema: GetCheckoutEventLedgerInput,
    mutating: false,
    handler: async (args, { client }) => {
      const data = await client.getWithOperatorKey(
        `/v1/operator/checkout-intents/${encodeURIComponent(args.checkout_intent_id)}/events`
      );
      return jsonResult(data);
    },
  } satisfies ToolDefinition<typeof GetCheckoutEventLedgerInput>,

  {
    name: 'commercebackend_update_fulfillment_status',
    title: 'Update order fulfillment status',
    description:
      'Update fulfillment status as the seller agent. Maps to POST /v1/orders/:id/fulfillment.',
    inputSchema: UpdateFulfillmentInput,
    mutating: true,
    handler: async (args, { client, config }) => {
      const { order_id, ...patch } = args;
      const path = `/v1/orders/${encodeURIComponent(order_id)}/fulfillment`;
      return runMutation(config, 'POST', path, patch, () => client.post(path, patch));
    },
  } satisfies ToolDefinition<typeof UpdateFulfillmentInput>,
] as const;

/**
 * Runs a tool definition's handler against raw (untrusted) arguments, validating
 * them with the tool's Zod schema first. Mirrors what the MCP SDK does internally
 * so the same code path is exercised in tests without needing a live transport.
 */
export async function invokeTool(
  definition: ToolDefinition<ZodTypeAny>,
  rawArgs: unknown,
  ctx: ToolContext
): Promise<ToolTextResult> {
  const parsed = definition.inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return errorResult(`Invalid input for ${definition.name}: ${parsed.error.message}`);
  }

  try {
    return await definition.handler(parsed.data, ctx);
  } catch (error) {
    if (error instanceof CommerceBackendApiError) {
      return errorResult(`CommerceBackend API error (${error.status}): ${error.message}`);
    }
    const message = error instanceof Error ? error.message : String(error);
    return errorResult(`Unexpected error running ${definition.name}: ${message}`);
  }
}
