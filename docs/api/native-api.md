# Native API Endpoint Reference

All requests and responses use JSON. Unsuccessful responses follow the standard error payload structure, which includes a stable error code, a human-readable message, and a unique request ID:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Title is required",
    "requestId": "req_a2b3c4d5..."
  }
}
```

---

## Public Endpoints

### 1. Health Check
- **GET** `/health`
- **Response:**
  ```json
  {
    "ok": true,
    "service": "commercebackend-api",
    "version": "0.3.0",
    "mode": "development",
    "stripeMode": "mocked"
  }
  ```
- **Example Curl**:
  ```bash
  curl -X GET http://localhost:4000/health
  ```

### 2. Readiness Check
- **GET** `/ready`
- **Response (200 OK):**
  ```json
  {
    "ok": true,
    "checks": {
      "database": "ok",
      "stripe": "configured"
    }
  }
  ```
- **Response (503 Service Unavailable):**
  ```json
  {
    "ok": false,
    "checks": {
      "database": "error",
      "stripe": "mocked"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X GET http://localhost:4000/ready
  ```

### 3. Create Agent
- **POST** `/v1/agents`
- **Body:**
  ```json
  {
    "name": "Acme Seller Agent",
    "type": "seller",
    "ownerEmail": "ops@acme.com"
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "agent": {
      "id": "agent_abc123",
      "name": "Acme Seller Agent",
      "type": "seller",
      "ownerEmail": "ops@acme.com",
      "status": "active",
      "createdAt": "2026-05-24T00:00:00.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    },
    "apiKey": "cb_test_mock_key_abc123..."
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/agents \
    -H "Content-Type: application/json" \
    -d '{"name": "Acme Seller Agent", "type": "seller", "ownerEmail": "ops@acme.com"}'
  ```

---

## Protected Endpoints

*All endpoints below require header: `Authorization: Bearer <api_key>`*

### 4. Get Self Agent Details
- **GET** `/v1/agents/me`
- **Response (200 OK):**
  ```json
  {
    "agent": {
      "id": "agent_abc123",
      "name": "Acme Seller Agent",
      "type": "seller",
      "ownerEmail": "ops@acme.com",
      "status": "active",
      "createdAt": "2026-05-24T00:00:00.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z",
      "reputation": {
        "checkouts": {
          "asBuyer": { "completed": 0, "failed": 0, "completionRate": null },
          "asSeller": { "completed": 12, "failed": 1, "completionRate": 0.923076923076923 }
        },
        "offers": {
          "asBuyer": { "accepted": 0, "terminalTotal": 0, "acceptanceRate": null },
          "asSeller": { "accepted": 9, "terminalTotal": 11, "acceptanceRate": 0.8181818181818182 }
        }
      }
    }
  }
  ```
  `reputation` (weekly backlog item 11) is computed at request time from this
  agent's `CheckoutIntent`/`Offer` history — it is not stored on the agent
  row. It is split by buyer vs. seller role since the two are tracked
  independently: `checkouts.completed`/`failed` count terminal
  `CheckoutIntent` outcomes (`paid` vs. `expired`/`cancelled`/`failed`/
  `payment_inventory_conflict`); `offers.accepted`/`terminalTotal` count
  decided `Offer` outcomes (`accepted`/`checkout_pending` vs. `rejected`/
  `expired`/`cancelled`). Any `*Rate` field is `null`, not `0`, when there is
  no decided history yet in that role — "no data" and "0% success" are
  different signals. This is groundwork for a future purchase-policy trust
  check; it is read-only and does not itself block or approve anything.
- **Example Curl**:
  ```bash
  curl -X GET http://localhost:4000/v1/agents/me \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 5. Get Another Agent's Public Profile
- **GET** `/v1/agents/:id`
- Returns another agent's public profile — e.g. a buyer checking a seller's
  reputation before making an offer. Any authenticated agent may look up any
  other agent this way. Unlike `GET /v1/agents/me`, the response omits
  `ownerEmail` (only the owning agent sees its own contact info).
- **Response (200 OK):**
  ```json
  {
    "agent": {
      "id": "agent_def456",
      "name": "Acme Seller Agent",
      "type": "seller",
      "status": "active",
      "createdAt": "2026-05-24T00:00:00.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z",
      "reputation": {
        "checkouts": {
          "asBuyer": { "completed": 0, "failed": 0, "completionRate": null },
          "asSeller": { "completed": 12, "failed": 1, "completionRate": 0.923076923076923 }
        },
        "offers": {
          "asBuyer": { "accepted": 0, "terminalTotal": 0, "acceptanceRate": null },
          "asSeller": { "accepted": 9, "terminalTotal": 11, "acceptanceRate": 0.8181818181818182 }
        }
      }
    }
  }
  ```
- **Errors**: `404 AGENT_NOT_FOUND` for an unknown id.
- **Example Curl**:
  ```bash
  curl -X GET http://localhost:4000/v1/agents/agent_def456 \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 6. Create Listing
- **POST** `/v1/listings` *(Requires seller/both type)*
- **Body:**
  ```json
  {
    "title": "VIP Jazz Night Ticket",
    "description": "VIP ticket for Friday jazz night in Miami.",
    "type": "event_ticket",
    "priceAmount": 8500,
    "currency": "USD",
    "quantityAvailable": 42,
    "attributes": {
      "venue_city": "Miami"
    },
    "fulfillmentInstructions": "Email QR ticket"
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "listing": {
      "id": "lst_xyz789",
      "sellerAgentId": "agent_abc123",
      "title": "VIP Jazz Night Ticket",
      "description": "VIP ticket for Friday jazz night in Miami.",
      "type": "event_ticket",
      "status": "active",
      "priceAmount": 8500,
      "currency": "USD",
      "quantityAvailable": 42,
      "attributes": { "venue_city": "Miami" },
      "fulfillmentInstructions": "Email QR ticket",
      "createdAt": "2026-05-24T00:00:00.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/listings \
    -H "Authorization: Bearer cb_test_your_key_here" \
    -H "Content-Type: application/json" \
    -d '{"title": "VIP Jazz Night Ticket", "description": "VIP ticket for Friday jazz night in Miami.", "type": "event_ticket", "priceAmount": 8500, "currency": "USD", "quantityAvailable": 42, "attributes": {"venue_city": "Miami"}, "fulfillmentInstructions": "Email QR ticket"}'
  ```

### 7. Get Listing
- **GET** `/v1/listings/:id`
- **Response (200 OK):**
  ```json
  {
    "listing": { ... }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X GET http://localhost:4000/v1/listings/lst_xyz789 \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 8. Search Listings (Paginated)
- **POST** `/v1/search`
- **`rankByReputation` (optional, default `false`):** opt-in, read-only re-ranking
  (weekly backlog item 18). When `true`, results are re-sorted to favor listings
  from higher-reputation sellers (see `sellerReputationScore` below); default
  (`false`/omitted) ordering is unchanged. This never filters out listings, it
  only changes their order.
- **Body:**
  ```json
  {
    "query": "jazz tickets",
    "filters": {
      "type": "event_ticket"
    },
    "limit": 20,
    "offset": 0,
    "rankByReputation": false
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "results": [
      {
        "listing": {
          "id": "lst_xyz789",
          "title": "VIP Jazz Night Ticket",
          "priceAmount": 8500,
          "currency": "USD",
          "quantityAvailable": 42
        },
        "matchReason": "Matched title/description for jazz.",
        "score": 1.0,
        "sellerReputationScore": 0.92
      }
    ],
    "pagination": {
      "limit": 20,
      "offset": 0,
      "total": 1
    }
  }
  ```
  `sellerReputationScore` is the listing seller's existing reputation signal
  (`GET /v1/agents/:id`, weekly backlog item 11) — the average of their
  seller-side checkout completion rate and offer acceptance rate — collapsed
  to a single number from 0 to 1, or `null` when the seller has no decided
  checkout/offer history yet. It is informational unless `rankByReputation`
  is set; it is not itself a purchase-policy enforcement decision.
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/search \
    -H "Authorization: Bearer cb_test_your_key_here" \
    -H "Content-Type: application/json" \
    -d '{"query": "jazz tickets", "filters": {"type": "event_ticket"}, "limit": 20, "offset": 0, "rankByReputation": true}'
  ```

### 9. Create Purchase Policy
- **POST** `/v1/agents/:buyerAgentId/purchase-policies` *(Requires operator `X-Operator-Key`, not buyer-agent bearer auth)*
- **Purpose:** Defines bounded purchase authority for a buyer agent before checkout reaches Stripe. Policies can auto-approve low-risk purchases or require human approval above a threshold. Agents never receive raw payment credentials and cannot create or approve their own policies.
- **Optional spending-limit budget:** `spendingLimitAmount` (integer cents) and `spendingLimitPeriodDays` (integer days) are optional and must be set together (or both left unset). When set, they do not change `maxAutoApproveAmount`/`requireHumanApprovalAboveAmount` enforcement above — they power the `spendingLimitSignal` reported on checkout-intent creation (see below). The limit is advisory by default.
- **Optional enforcement:** `enforceSpendingLimit` (boolean, default `false`) opts a policy in to enforcement. It requires `spendingLimitAmount` and `spendingLimitPeriodDays`; without them the request returns `400`. When `true` and a checkout would exceed the limit, the intent is created with `status: "human_approval_required"` and reason `SPENDING_LIMIT_EXCEEDED`, and no Stripe session exists until an operator approves. Enforcement only adds human review: it never rejects a checkout automatically and never turns a `human_approval_required` decision into an approval.
- **Body:**
  ```json
  {
    "name": "Low-risk ticket policy",
    "maxAutoApproveAmount": 7500,
    "currency": "USD",
    "allowedListingTypes": ["event_ticket"],
    "allowedSellerAgentIds": [],
    "requireHumanApprovalAboveAmount": 7500,
    "requireHumanApprovalForOffers": true,
    "spendingLimitAmount": 100000,
    "spendingLimitPeriodDays": 30,
    "enforceSpendingLimit": true
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "purchasePolicy": {
      "id": "pol_123",
      "buyerAgentId": "agent_buyer",
      "name": "Low-risk ticket policy",
      "enabled": true,
      "maxAutoApproveAmount": 7500,
      "currency": "USD",
      "allowedListingTypes": ["event_ticket"],
      "allowedSellerAgentIds": [],
      "requireHumanApprovalAboveAmount": 7500,
      "requireHumanApprovalForOffers": true,
      "spendingLimitAmount": 100000,
      "spendingLimitPeriodDays": 30,
      "enforceSpendingLimit": true,
      "createdAt": "2026-05-26T00:00:00.000Z",
      "updatedAt": "2026-05-26T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/agents/agent_buyer/purchase-policies \
    -H "X-Operator-Key: op_...redacted" \
    -H "Content-Type: application/json" \
    -d '{"name":"Low-risk ticket policy","maxAutoApproveAmount":7500,"currency":"USD","allowedListingTypes":["event_ticket"],"requireHumanApprovalAboveAmount":7500,"requireHumanApprovalForOffers":true,"spendingLimitAmount":100000,"spendingLimitPeriodDays":30,"enforceSpendingLimit":true}'
  ```

### 10. Create Checkout Intent
- **POST** `/v1/checkout-intents` *(Requires buyer/both type)*
- **Optional header:** `Idempotency-Key: <key>` makes a retry safe (see "Idempotent retries" below).
- **Body:**
  ```json
  {
    "listingId": "lst_xyz789",
    "quantity": 2,
    "successUrl": "http://localhost:3000/success?checkoutIntentId={CHECKOUT_INTENT_ID}",
    "cancelUrl": "http://localhost:3000/cancel?checkoutIntentId={CHECKOUT_INTENT_ID}",
    "offerId": "off_123"
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "checkoutIntent": {
      "id": "chk_123",
      "listingId": "lst_xyz789",
      "buyerAgentId": "agent_buyer",
      "sellerAgentId": "agent_seller",
      "quantity": 2,
      "amountSubtotal": 17000,
      "amountTotal": 17000,
      "currency": "USD",
      "status": "open",
      "purchasePolicyId": "pol_123",
      "policyDecision": "policy_approved",
      "spendingLimitSignal": {
        "configured": true,
        "limitAmount": 100000,
        "periodDays": 30,
        "periodSpendBeforeThisCheckout": 34000,
        "projectedPeriodSpend": 51000,
        "wouldExceedLimit": false
      },
      "stripeCheckoutSessionId": "cs_test_session_id_123",
      "checkoutUrl": "https://checkout.stripe.com/pay/cs_test_session_id_123",
      "createdAt": "2026-05-24T00:00:00.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- If policy requires human approval, the checkout intent is created with `status: "human_approval_required"`, `policyDecision: "human_approval_required"`, and no `stripeCheckoutSessionId` or `checkoutUrl`.
- Approve with **POST** `/v1/checkout-intents/:id/approve` using `X-Operator-Key` to create the Stripe Checkout session. Buyer-agent bearer auth is rejected.
- Reject with **POST** `/v1/checkout-intents/:id/reject` using `X-Operator-Key` and optional body `{ "reason": "Human declined purchase." }`; no Stripe session is created.
- **`policyDecisionReasons`:** array of codes explaining why a checkout required human approval: `NO_POLICY`, `LISTING_TYPE_NOT_ALLOWED`, `SELLER_NOT_ALLOWED`, `OFFER_REQUIRES_APPROVAL`, `AMOUNT_ABOVE_AUTO_APPROVE`, `AMOUNT_ABOVE_APPROVAL_THRESHOLD`, `SPENDING_LIMIT_EXCEEDED` (only when the policy sets `enforceSpendingLimit: true`). Empty when the policy auto-approved. Informational only; it does not change the decision. Intents created before this field existed return an empty array.
- **`spendingLimitSignal` (weekly backlog item 14):** a signal computed from the matched purchase policy's optional `spendingLimitAmount`/`spendingLimitPeriodDays` budget. `configured: false` (with all other fields `null`/`0`/`false`) means no matched policy or no spending limit is set. `wouldExceedLimit` reports whether this checkout's amount, added to the buyer's spend under that policy over the trailing `periodDays` window (checkout intents in `open`, `human_approval_required`, `human_approved`, or `paid` status), would exceed `limitAmount`. On its own it never changes `status` or `policyDecision`. It changes the decision only when the matched policy has `enforceSpendingLimit: true` (see Create Purchase Policy).
- **Idempotent retries:** send `Idempotency-Key` (1-255 characters from `A-Z a-z 0-9 _ . : -`) so a retry after a timeout does not create a second intent. The key is scoped to your buyer agent. Use a new key for each distinct purchase.
  - Same key and same body: the original intent is returned with **200** and `Idempotent-Replayed: true`, in its **current** state (it may have moved to `human_approved` or `paid`). Nothing is created or counted again, Stripe is not called again, and policy is not re-evaluated.
  - Same key, different `listingId`, `quantity`, `successUrl`, `cancelUrl`, or `offerId`: **422** `IDEMPOTENCY_KEY_REUSED`.
  - Invalid or repeated key header: **400** `INVALID_IDEMPOTENCY_KEY`.
  - A request that fails validation (paused listing, out of stock, bad offer) stores no key, so a retry is evaluated again.
  - If the first request created an intent but Stripe session creation failed, the intent is `failed`, and a retry with the same key returns that failed intent. Use a new key to try again.
  - Without the header, behavior is unchanged: a retry creates another intent, and the offer case is rejected with `OFFER_ALREADY_CHECKED_OUT`.
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/checkout-intents \
    -H "Authorization: Bearer cb_test_your_key_here" \
    -H "Idempotency-Key: order-42-attempt-1" \
    -H "Content-Type: application/json" \
    -d '{"listingId": "lst_xyz789", "quantity": 2, "successUrl": "http://localhost:3000/success?checkoutIntentId={CHECKOUT_INTENT_ID}", "cancelUrl": "http://localhost:3000/cancel?checkoutIntentId={CHECKOUT_INTENT_ID}"}'
  ```

### 10a. Preview a Checkout Intent (read-only)
- **POST** `/v1/checkout-intents/preview` *(Requires buyer/both type; 60 requests per minute per client IP)*
- Returns what **creating** a checkout intent for the same input would decide right now. It creates no checkout intent, holds no inventory, changes no offer (an expired offer returns `OFFER_EXPIRED` and is not modified), takes no locks, and calls no Stripe API.
- **Body:** `listingId`, `quantity`, and optional `offerId`. Redirect URLs are not needed.
- **Response (200 OK):**
  ```json
  {
    "preview": {
      "listingId": "lst_xyz789",
      "quantity": 2,
      "amountSubtotal": 17000,
      "amountTotal": 17000,
      "currency": "USD",
      "purchasePolicyId": "pol_123",
      "policyDecision": "human_approval_required",
      "policyDecisionReasons": ["SPENDING_LIMIT_EXCEEDED"],
      "requiresHumanApproval": true,
      "spendingLimitSignal": {
        "configured": true,
        "limitAmount": 20000,
        "periodDays": 30,
        "periodSpendBeforeThisCheckout": 8000,
        "projectedPeriodSpend": 25000,
        "wouldExceedLimit": true
      },
      "binding": false,
      "evaluatedAt": "2026-12-11T12:00:00.000Z"
    }
  }
  ```
- **Not a promise.** `binding` is always `false`. Policy, spend, and stock can change before you create the intent, and creation applies the state at that moment. A preview gives no token and reserves nothing.
- It uses the same validation and decision logic as creation, so the errors match (`LISTING_NOT_ACTIVE`, `LISTING_OUT_OF_STOCK`, `INSUFFICIENT_INVENTORY`, `SELF_PURCHASE_NOT_ALLOWED`, `OFFER_*`).
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/checkout-intents/preview \
    -H "Authorization: Bearer cb_test_your_key_here" \
    -H "Content-Type: application/json" \
    -d '{"listingId": "lst_xyz789", "quantity": 2}'
  ```

### 11. Get Orders (Paginated)
- **GET** `/v1/orders?role=buyer&limit=20&offset=0`
- **Response (200 OK):**
  ```json
  {
    "orders": [
      {
        "id": "ord_123",
        "checkoutIntentId": "chk_123",
        "listingId": "lst_xyz789",
        "buyerAgentId": "agent_buyer",
        "sellerAgentId": "agent_seller",
        "quantity": 2,
        "amountTotal": 17000,
        "currency": "USD",
        "paymentStatus": "paid",
        "fulfillmentStatus": "pending",
        "fulfillmentNote": null,
        "createdAt": "2026-05-24T00:00:00.000Z",
        "updatedAt": "2026-05-24T00:00:00.000Z"
      }
    ],
    "pagination": {
      "limit": 20,
      "offset": 0,
      "total": 1
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X GET "http://localhost:4000/v1/orders?role=buyer&limit=20&offset=0" \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 12. Update Fulfillment
- **POST** `/v1/orders/:id/fulfillment` *(Requires seller of the order)*
- **Body:**
  ```json
  {
    "fulfillmentStatus": "fulfilled",
    "fulfillmentNote": "QR tickets emailed to buyer email address."
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "order": {
      "id": "ord_123",
      "fulfillmentStatus": "fulfilled",
      "fulfillmentNote": "QR tickets emailed to buyer email address."
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/orders/ord_123/fulfillment \
    -H "Authorization: Bearer cb_test_your_key_here" \
    -H "Content-Type: application/json" \
    -d '{"fulfillmentStatus": "fulfilled", "fulfillmentNote": "QR tickets emailed to buyer email address."}'
  ```

### 13. Create Offer
- **POST** `/v1/listings/:id/offers` *(Requires buyer/both type)*
- **Body:**
  ```json
  {
    "priceAmount": 7500,
    "quantity": 2,
    "expiresAt": "2026-05-31T09:35:17.000Z",
    "note": "Programmatic offer from procurement agent."
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "offer": {
      "id": "off_123",
      "listingId": "lst_xyz789",
      "buyerAgentId": "agent_buyer",
      "priceAmount": 7500,
      "quantity": 2,
      "status": "pending",
      "expiresAt": "2026-05-31T09:35:17.000Z",
      "counterPriceAmount": null,
      "counterQuantity": null,
      "counterExpiresAt": null,
      "acceptedPriceAmount": null,
      "acceptedQuantity": null,
      "acceptedAt": null,
      "acceptedByAgentId": null,
      "createdAt": "2026-05-24T00:00:00.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/listings/lst_xyz789/offers \
    -H "Authorization: Bearer cb_test_your_key_here" \
    -H "Content-Type: application/json" \
    -d '{"priceAmount": 7500, "quantity": 2, "expiresAt": "2026-05-31T09:35:17.000Z", "note": "Programmatic offer."}'
  ```

### 14. Get List of Offers
- **GET** `/v1/offers?role=buyer&status=pending`
- **Response (200 OK):**
  ```json
  {
    "offers": [
      {
        "id": "off_123",
        "listingId": "lst_xyz789",
        "buyerAgentId": "agent_buyer",
        "priceAmount": 7500,
        "quantity": 2,
        "status": "pending",
        "expiresAt": "2026-05-31T09:35:17.000Z",
        "createdAt": "2026-05-24T00:00:00.000Z",
        "updatedAt": "2026-05-24T00:00:00.000Z"
      }
    ]
  }
  ```
- **Example Curl**:
  ```bash
  curl -X GET "http://localhost:4000/v1/offers?role=buyer&status=pending" \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 15. Get Offer Details
- **GET** `/v1/offers/:id`
- **Response (200 OK):**
  ```json
  {
    "offer": {
      "id": "off_123",
      "listingId": "lst_xyz789",
      "buyerAgentId": "agent_buyer",
      "priceAmount": 7500,
      "quantity": 2,
      "status": "pending",
      "expiresAt": "2026-05-31T09:35:17.000Z",
      "createdAt": "2026-05-24T00:00:00.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z",
      "history": [
        {
          "id": "his_123",
          "offerId": "off_123",
          "fromStatus": null,
          "toStatus": "pending",
          "event": "OFFER_CREATED",
          "actorId": "agent_buyer",
          "note": "Programmatic offer.",
          "createdAt": "2026-05-24T00:00:00.000Z"
        }
      ]
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X GET http://localhost:4000/v1/offers/off_123 \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 16. Accept Offer
- **POST** `/v1/offers/:id/accept` *(Requires listing owner/seller)*
- **Response (200 OK):**
  ```json
  {
    "offer": {
      "id": "off_123",
      "status": "accepted",
      "acceptedPriceAmount": 7500,
      "acceptedQuantity": 2,
      "acceptedAt": "2026-05-24T00:00:00.000Z",
      "acceptedByAgentId": "agent_seller",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/offers/off_123/accept \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 17. Reject Offer
- **POST** `/v1/offers/:id/reject` *(Requires buyer or listing owner/seller)*
- **Response (200 OK):**
  ```json
  {
    "offer": {
      "id": "off_123",
      "status": "rejected",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/offers/off_123/reject \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 18. Counter Offer
- **POST** `/v1/offers/:id/counter` *(Requires listing owner/seller)*
- **Body:**
  ```json
  {
    "counterPriceAmount": 8000,
    "counterQuantity": 2,
    "counterExpiresAt": "2026-05-31T09:35:17.000Z",
    "note": "Counter-offer at our minimum reserve price."
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "offer": {
      "id": "off_123",
      "status": "countered",
      "counterPriceAmount": 8000,
      "counterQuantity": 2,
      "counterExpiresAt": "2026-05-31T09:35:17.000Z",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/offers/off_123/counter \
    -H "Authorization: Bearer cb_test_your_key_here" \
    -H "Content-Type: application/json" \
    -d '{"counterPriceAmount": 8000, "counterQuantity": 2, "counterExpiresAt": "2026-05-31T09:35:17.000Z", "note": "Counter offer terms."}'
  ```

### 19. Accept Counter Offer
- **POST** `/v1/offers/:id/accept-counter` *(Requires buyer)*
- **Response (200 OK):**
  ```json
  {
    "offer": {
      "id": "off_123",
      "status": "accepted",
      "acceptedPriceAmount": 8000,
      "acceptedQuantity": 2,
      "acceptedAt": "2026-05-24T00:00:00.000Z",
      "acceptedByAgentId": "agent_buyer",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/offers/off_123/accept-counter \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

### 20. Cancel Offer
- **POST** `/v1/offers/:id/cancel` *(Requires buyer)*
- **Response (200 OK):**
  ```json
  {
    "offer": {
      "id": "off_123",
      "status": "cancelled",
      "updatedAt": "2026-05-24T00:00:00.000Z"
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl -X POST http://localhost:4000/v1/offers/off_123/cancel \
    -H "Authorization: Bearer cb_test_your_key_here"
  ```

---

## Operator Endpoints

These endpoints are for Seeed LLC operators, not buyer/seller agents. They
require the `X-Operator-Key` header (see `OPERATOR_API_KEY`) instead of an
agent bearer token.

### 21. Operator Metrics
- **GET** `/v1/operator/metrics` *(Requires `X-Operator-Key`)*
- Read-only live counts across core resources, plus persisted critical
  operational events (`CHECKOUT_PERSISTENCE_FAILED`, `PAYMENT_INVENTORY_CONFLICT`) and a `pendingApprovals` summary (checkout intents waiting in `human_approval_required`). Groundwork
  for the planned v0.4 read-only operator dashboard.
- **Response (200 OK):**
  ```json
  {
    "generatedAt": "2026-09-04T00:00:00.000Z",
    "counts": {
      "agents": 12,
      "listings": 40,
      "offers": 8,
      "checkoutIntents": 22,
      "orders": 15,
      "queryLogs": 133
    },
    "pendingApprovals": {
      "count": 0,
      "oldestRequestedAt": null
    },
    "criticalEvents": {
      "total": 0,
      "byCode": {
        "CHECKOUT_PERSISTENCE_FAILED": 0,
        "PAYMENT_INVENTORY_CONFLICT": 0
      }
    }
  }
  ```
- **Example Curl**:
  ```bash
  curl http://localhost:4000/v1/operator/metrics \
    -H "X-Operator-Key: $OPERATOR_API_KEY"
  ```

### 22. Checkout Event Ledger
- **GET** `/v1/operator/checkout-intents/:id/events` *(Requires `X-Operator-Key`)*
- Read-only, ordered transition history for a single checkout intent:
  `created`, approval-flow transitions (`human_approval_requested`,
  `human_approved`, `human_rejected`), `paid`, `fulfillment_updated`, and any
  matching `CHECKOUT_PERSISTENCE_FAILED` critical event. This is **synthesized
  at request time** from existing `CheckoutIntent`/`Order`/`CriticalEvent`
  fields — there is no dedicated append-only event table yet, so
  `fulfillment_updated` reflects only the current fulfillment state, not
  every intermediate change. Groundwork for the Operational credibility
  epic's checkout event ledger; never changes checkout behavior. The
  read-only operator dashboard (`apps/landing/operator/`) has a "Checkout
  event ledger" panel that looks up a checkout intent by id and renders this
  endpoint's response as a table, for support/audit workflows without a raw
  API call.
- **Response (200 OK):**
  ```json
  {
    "checkoutIntentId": "chk_abc123",
    "status": "paid",
    "events": [
      { "type": "created", "occurredAt": "2026-09-04T00:00:00.000Z", "detail": { "amountTotal": 4200, "currency": "USD" } },
      { "type": "human_approval_requested", "occurredAt": "2026-09-04T00:00:05.000Z" },
      { "type": "human_approved", "occurredAt": "2026-09-04T00:00:10.000Z" },
      { "type": "paid", "occurredAt": "2026-09-04T00:00:20.000Z", "detail": { "orderId": "ord_xyz789" } }
    ]
  }
  ```
- **Errors**: `404 CHECKOUT_INTENT_NOT_FOUND` if the id does not exist.
- **Example Curl**:
  ```bash
  curl http://localhost:4000/v1/operator/checkout-intents/chk_abc123/events \
    -H "X-Operator-Key: $OPERATOR_API_KEY"
  ```

---

CommerceBackend is owned and maintained by Seeed LLC.

Seeed LLC is unrelated to Seeed Studio.

Copyright ©️ 2026 Seeed LLC. Licensed under the Apache License 2.0.

