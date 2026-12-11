import { FastifyInstance } from 'fastify';
import {
  CreateCheckoutIntentSchema,
  IdempotencyKeySchema,
  PreviewCheckoutIntentSchema,
  RejectCheckoutIntentApprovalSchema,
} from '@commercebackend/schemas';
import { CheckoutService } from '../services/checkout.service';
import { authenticateAgent, authenticateOperator } from '../plugins/auth';
import { AppError } from '../plugins/error-handler';

// `Idempotency-Key` is optional. When present it must be a single value that
// matches IdempotencyKeySchema; anything else is rejected rather than ignored,
// so a malformed key never silently turns into a non-idempotent request.
function parseIdempotencyKey(header: string | string[] | undefined): string | undefined {
  if (header === undefined) {
    return undefined;
  }
  const parsed = typeof header === 'string' ? IdempotencyKeySchema.safeParse(header) : null;
  if (!parsed || !parsed.success) {
    throw new AppError(
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency-Key must be one value of 1-255 characters from A-Z, a-z, 0-9, underscore, dot, colon, or hyphen',
      400
    );
  }
  return parsed.data;
}

export async function checkoutRoutes(fastify: FastifyInstance) {
  fastify.post('/v1/checkout-intents', { preHandler: authenticateAgent }, async (request, reply) => {
    const agent = request.agent!;
    if (agent.type !== 'buyer' && agent.type !== 'both') {
      throw new AppError('FORBIDDEN', 'Only buyer agents can create checkout intents', 403);
    }

    const input = CreateCheckoutIntentSchema.parse(request.body);
    const idempotencyKey = parseIdempotencyKey(request.headers['idempotency-key']);
    const { checkoutIntent, replayed } = await CheckoutService.createCheckoutIntentWithResult(agent.id, input, {
      idempotencyKey,
    });
    if (replayed) {
      // The original request already created this intent. Say so, and return
      // its current state rather than a fresh 201.
      return reply.status(200).header('Idempotent-Replayed', 'true').send({ checkoutIntent });
    }
    return reply.status(201).send({ checkoutIntent });
  });

  // Read-only: what would creating this checkout decide right now? Writes
  // nothing, holds nothing, calls no Stripe API. The result is not binding.
  fastify.post(
    '/v1/checkout-intents/preview',
    {
      preHandler: authenticateAgent,
      config: {
        rateLimit: {
          max: 60,
          timeWindow: '1 minute',
        },
      },
    },
    async (request) => {
      const agent = request.agent!;
      if (agent.type !== 'buyer' && agent.type !== 'both') {
        throw new AppError('FORBIDDEN', 'Only buyer agents can preview checkout intents', 403);
      }

      const input = PreviewCheckoutIntentSchema.parse(request.body);
      const preview = await CheckoutService.previewCheckoutIntent(agent.id, input);
      return { preview };
    }
  );

  fastify.post('/v1/checkout-intents/:id/approve', { preHandler: authenticateOperator }, async (request) => {
    const params = request.params as { id: string };
    const checkoutIntent = await CheckoutService.approveCheckoutIntent(params.id);
    return { checkoutIntent };
  });

  fastify.post('/v1/checkout-intents/:id/reject', { preHandler: authenticateOperator }, async (request) => {
    const params = request.params as { id: string };
    const input = RejectCheckoutIntentApprovalSchema.parse(request.body ?? {});
    const checkoutIntent = await CheckoutService.rejectCheckoutIntent(params.id, input.reason);
    return { checkoutIntent };
  });
}
