import { z } from 'zod';

// Read-only, non-blocking "would this checkout violate the buyer's spending
// limit?" signal (weekly backlog item 14). `configured: false` means the
// matched purchase policy (if any) has no spending limit set.
export const SpendingLimitSignalSchema = z.object({
  configured: z.boolean(),
  limitAmount: z.number().nullable(),
  periodDays: z.number().nullable(),
  periodSpendBeforeThisCheckout: z.number(),
  projectedPeriodSpend: z.number(),
  wouldExceedLimit: z.boolean(),
});

export const CheckoutIntentStatusSchema = z.enum([
  'open',
  'human_approval_required',
  'human_approved',
  'human_rejected',
  'paid',
  'expired',
  'cancelled',
  'failed',
  'payment_inventory_conflict',
]);

export const CreateCheckoutIntentSchema = z.object({
  listingId: z.string().min(1, 'Listing ID is required'),
  quantity: z.number().int().positive('Quantity must be a positive integer'),
  successUrl: z.string().url('Invalid success URL'),
  cancelUrl: z.string().url('Invalid cancel URL'),
  offerId: z.string().optional(),
});

// Optional `Idempotency-Key` header on checkout-intent creation. Scoped per
// buyer agent. A retry with the same key and body returns the original intent.
export const IdempotencyKeySchema = z
  .string()
  .regex(
    /^[A-Za-z0-9_.:-]{1,255}$/,
    'Idempotency key must be 1-255 characters from A-Z, a-z, 0-9, underscore, dot, colon, or hyphen'
  );

// Read-only preview input: the same fields as creation that affect the policy
// decision. Redirect URLs are not needed because nothing is created.
export const PreviewCheckoutIntentSchema = CreateCheckoutIntentSchema.pick({
  listingId: true,
  quantity: true,
  offerId: true,
});

// What creating a checkout intent for the same input would decide right now.
// `binding` is always false: policy, spend, and stock can change before a real
// creation, and creation applies the state at that moment.
export const CheckoutPreviewSchema = z.object({
  listingId: z.string(),
  quantity: z.number(),
  amountSubtotal: z.number(),
  amountTotal: z.number(),
  currency: z.string(),
  purchasePolicyId: z.string().nullable(),
  policyDecision: z.enum(['policy_approved', 'human_approval_required', 'no_policy']),
  policyDecisionReasons: z.array(z.string()),
  requiresHumanApproval: z.boolean(),
  spendingLimitSignal: SpendingLimitSignalSchema,
  binding: z.literal(false),
  evaluatedAt: z.string(),
});

export const PreviewCheckoutIntentResponseSchema = z.object({
  preview: CheckoutPreviewSchema,
});

export const CheckoutIntentResponseSchema = z.object({
  id: z.string(),
  listingId: z.string(),
  buyerAgentId: z.string(),
  sellerAgentId: z.string(),
  quantity: z.number(),
  amountSubtotal: z.number(),
  amountTotal: z.number(),
  currency: z.string(),
  status: CheckoutIntentStatusSchema,
  checkoutUrl: z.string().nullable(),
  stripeCheckoutSessionId: z.string().nullable().optional(),
  purchasePolicyId: z.string().nullable().optional(),
  policyDecision: z.enum(['policy_approved', 'human_approval_required', 'no_policy']).nullable().optional(),
  policyDecisionReasons: z.array(z.string()).optional(),
  spendingLimitSignal: SpendingLimitSignalSchema.nullable().optional(),
  approvalRequestedAt: z.date().or(z.string()).nullable().optional(),
  humanApprovedAt: z.date().or(z.string()).nullable().optional(),
  humanRejectedAt: z.date().or(z.string()).nullable().optional(),
  approvalRejectionReason: z.string().nullable().optional(),
  offerId: z.string().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
  createdAt: z.date().or(z.string()),
  updatedAt: z.date().or(z.string()),
});

export const RejectCheckoutIntentApprovalSchema = z.object({
  reason: z.string().max(500).optional(),
});

export const CreateCheckoutIntentResponseSchema = z.object({
  checkoutIntent: CheckoutIntentResponseSchema,
});

export type CreateCheckoutIntentInput = z.infer<typeof CreateCheckoutIntentSchema>;
export type CheckoutIntentResponse = z.infer<typeof CheckoutIntentResponseSchema>;
export type CreateCheckoutIntentResponse = z.infer<typeof CreateCheckoutIntentResponseSchema>;
export type SpendingLimitSignal = z.infer<typeof SpendingLimitSignalSchema>;
export type PreviewCheckoutIntentInput = z.infer<typeof PreviewCheckoutIntentSchema>;
export type CheckoutPreview = z.infer<typeof CheckoutPreviewSchema>;
