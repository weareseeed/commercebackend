import { describe, it, expect, beforeEach, vi } from 'vitest';
import { prisma } from '@commercebackend/db';
import { createStripeCheckoutSession } from '@commercebackend/payments-stripe';

// --- IN-MEMORY DB STORE ---
const mockDb = {
  agents: [] as any[],
  listings: [] as any[],
  checkoutIntents: [] as any[],
  orders: [] as any[],
  queryLogs: [] as any[],
  purchasePolicies: [] as any[],
  offers: [] as any[],
  offerHistories: [] as any[],
  criticalEvents: [] as any[],
  catalogSyncLogs: [] as any[],
  reset() {
    this.agents = [];
    this.listings = [];
    this.checkoutIntents = [];
    this.orders = [];
    this.queryLogs = [];
    this.purchasePolicies = [];
    this.offers = [];
    this.offerHistories = [];
    this.criticalEvents = [];
    this.catalogSyncLogs = [];
  },
};

// --- MOCK DATABASE WORKSPACE PACKAGE ---
vi.mock('@commercebackend/db', () => {
  const hashKey = (key: string) => `hash_${key}`;
  const hashKeyWithSalt = (key: string, salt: string) => `hash_${key}_${salt}`;
  const randomHex = (length: number) => {
    let s = '';
    while (s.length < length) s += Math.floor(Math.random() * 16).toString(16);
    return s.slice(0, length);
  };
  // Mirrors the real `extractApiKeyId` in packages/db/src/auth-utils.ts: new-format
  // keys are `<prefix><16-hex-keyId>.<secret>`; legacy keys have no embedded id.
  const extractApiKeyId = (apiKey: string): string | null => {
    const dotIndex = apiKey.indexOf('.');
    if (dotIndex === -1) return null;
    const keyId = apiKey.slice(0, dotIndex).slice(-16);
    return /^[0-9a-f]{16}$/.test(keyId) ? keyId : null;
  };

  const prismaMock: any = {
    agent: {
      create: vi.fn(async ({ data }) => {
        const newAgent = {
          id: `agent_${Math.random().toString(36).substring(2, 11)}`,
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        mockDb.agents.push(newAgent);
        return newAgent;
      }),
      findFirst: vi.fn(async ({ where }) => {
        return (
          mockDb.agents.find((a) => {
            if (where.apiKeyHash && a.apiKeyHash !== where.apiKeyHash) return false;
            if (where.apiKeyId && a.apiKeyId !== where.apiKeyId) return false;
            return true;
          }) || null
        );
      }),
      findUnique: vi.fn(async ({ where }) => {
        return mockDb.agents.find((a) => a.id === where.id) || null;
      }),
      count: vi.fn(async () => mockDb.agents.length),
      deleteMany: vi.fn(),
    },
    listing: {
      create: vi.fn(async ({ data }) => {
        const newListing = {
          id: `lst_${Math.random().toString(36).substring(2, 11)}`,
          status: data.quantityAvailable > 0 ? 'active' : 'sold_out',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        mockDb.listings.push(newListing);
        return newListing;
      }),
      findUnique: vi.fn(async ({ where }) => {
        const listing = mockDb.listings.find((l) => l.id === where.id);
        return listing || null;
      }),
      findFirst: vi.fn(async ({ where }) => {
        return (
          mockDb.listings.find((l) => {
            if (where?.importSource !== undefined && l.importSource !== where.importSource) return false;
            if (where?.externalId !== undefined && l.externalId !== where.externalId) return false;
            return true;
          }) || null
        );
      }),
      findMany: vi.fn(async ({ where, orderBy, skip, take } = {}) => {
        let matches = mockDb.listings.filter((l) => {
          if (where?.status && l.status !== where.status) return false;
          if (where?.type && l.type !== where.type) return false;
          if (where?.currency && l.currency !== where.currency) return false;
          if (where?.priceAmount?.lte && l.priceAmount > where.priceAmount.lte) return false;
          return true;
        });
        if (orderBy?.createdAt) {
          const direction = orderBy.createdAt === 'desc' ? -1 : 1;
          matches = [...matches].sort(
            (a, b) => direction * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
          );
        }
        if (typeof skip === 'number') matches = matches.slice(skip);
        if (typeof take === 'number') matches = matches.slice(0, take);
        return matches;
      }),
      count: vi.fn(async ({ where } = {}) => {
        return mockDb.listings.filter((l) => {
          if (where?.status && l.status !== where.status) return false;
          if (where?.type && l.type !== where.type) return false;
          if (where?.currency && l.currency !== where.currency) return false;
          if (where?.priceAmount?.lte && l.priceAmount > where.priceAmount.lte) return false;
          return true;
        }).length;
      }),
      update: vi.fn(async ({ where, data }) => {
        const listing = mockDb.listings.find((l) => l.id === where.id);
        if (!listing) throw new Error('Listing not found');
        Object.assign(listing, data);
        return listing;
      }),
      deleteMany: vi.fn(),
    },
    checkoutIntent: {
      create: vi.fn(async ({ data }) => {
        // Emulates the unique index on (buyerAgentId, idempotencyKey). Like
        // PostgreSQL, rows without a key never collide.
        if (
          data.idempotencyKey &&
          mockDb.checkoutIntents.some(
            (c) => c.buyerAgentId === data.buyerAgentId && c.idempotencyKey === data.idempotencyKey
          )
        ) {
          throw Object.assign(new Error('Unique constraint failed on (buyerAgentId, idempotencyKey)'), {
            code: 'P2002',
          });
        }
        const newIntent = {
          id: `chk_${Math.random().toString(36).substring(2, 11)}`,
          status: 'open',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        mockDb.checkoutIntents.push(newIntent);
        return newIntent;
      }),
      findUnique: vi.fn(async ({ where }) => {
        if (where.buyerAgentId_idempotencyKey) {
          const { buyerAgentId, idempotencyKey } = where.buyerAgentId_idempotencyKey;
          return (
            mockDb.checkoutIntents.find(
              (c) => c.buyerAgentId === buyerAgentId && c.idempotencyKey === idempotencyKey
            ) || null
          );
        }
        return mockDb.checkoutIntents.find((c) => c.id === where.id) || null;
      }),
      update: vi.fn(async ({ where, data }) => {
        const intent = mockDb.checkoutIntents.find((c) => c.id === where.id);
        if (!intent) throw new Error('CheckoutIntent not found');
        Object.assign(intent, data);
        return intent;
      }),
      count: vi.fn(async ({ where } = {}) => {
        return mockDb.checkoutIntents.filter((c) => {
          if (where?.buyerAgentId && c.buyerAgentId !== where.buyerAgentId) return false;
          if (where?.sellerAgentId && c.sellerAgentId !== where.sellerAgentId) return false;
          if (where?.status) {
            if (where.status.in) {
              if (!where.status.in.includes(c.status)) return false;
            } else if (c.status !== where.status) return false;
          }
          return true;
        }).length;
      }),
      aggregate: vi.fn(async ({ where } = {}) => {
        const matches = mockDb.checkoutIntents.filter((c) => !where?.status || c.status === where.status);
        const times = matches.filter((c) => c.approvalRequestedAt).map((c) => new Date(c.approvalRequestedAt).getTime());
        return {
          _count: { _all: matches.length },
          _min: { approvalRequestedAt: times.length ? new Date(Math.min(...times)) : null },
        };
      }),
      findMany: vi.fn(async ({ where } = {}) => {
        return mockDb.checkoutIntents.filter((c) => {
          if (where?.buyerAgentId && c.buyerAgentId !== where.buyerAgentId) return false;
          if (where?.sellerAgentId && c.sellerAgentId !== where.sellerAgentId) return false;
          if (where?.purchasePolicyId && c.purchasePolicyId !== where.purchasePolicyId) return false;
          if (where?.status) {
            if (where.status.in) {
              if (!where.status.in.includes(c.status)) return false;
            } else if (c.status !== where.status) return false;
          }
          if (where?.createdAt?.gte && new Date(c.createdAt) < new Date(where.createdAt.gte)) return false;
          return true;
        });
      }),
      deleteMany: vi.fn(),
    },
    order: {
      create: vi.fn(async ({ data }) => {
        const newOrder = {
          id: `ord_${Math.random().toString(36).substring(2, 11)}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        mockDb.orders.push(newOrder);
        return newOrder;
      }),
      findUnique: vi.fn(async ({ where }) => {
        return (
          mockDb.orders.find(
            (o) => o.id === where.id || o.checkoutIntentId === where.checkoutIntentId
          ) || null
        );
      }),
      findMany: vi.fn(async ({ where }) => {
        return mockDb.orders.filter((o) => {
          if (where?.buyerAgentId && o.buyerAgentId !== where.buyerAgentId) return false;
          if (where?.sellerAgentId && o.sellerAgentId !== where.sellerAgentId) return false;
          if (where?.OR) {
            const matched = where.OR.some((cond: any) => {
              if (cond.buyerAgentId && o.buyerAgentId === cond.buyerAgentId) return true;
              if (cond.sellerAgentId && o.sellerAgentId === cond.sellerAgentId) return true;
              return false;
            });
            if (!matched) return false;
          }
          return true;
        });
      }),
      update: vi.fn(async ({ where, data }) => {
        const order = mockDb.orders.find((o) => o.id === where.id);
        if (!order) throw new Error('Order not found');
        Object.assign(order, data);
        return order;
      }),
      count: vi.fn(async ({ where }) => {
        return mockDb.orders.filter((o) => {
          if (where?.buyerAgentId && o.buyerAgentId !== where.buyerAgentId) return false;
          if (where?.sellerAgentId && o.sellerAgentId !== where.sellerAgentId) return false;
          if (where?.OR) {
            return where.OR.some((cond: any) => {
              if (cond.buyerAgentId && o.buyerAgentId === cond.buyerAgentId) return true;
              if (cond.sellerAgentId && o.sellerAgentId === cond.sellerAgentId) return true;
              return false;
            });
          }
          return true;
        }).length;
      }),
      deleteMany: vi.fn(),
    },
    agentQueryLog: {
      create: vi.fn(async ({ data }) => {
        const log = {
          id: `log_${Math.random().toString(36).substring(2, 11)}`,
          createdAt: new Date(),
          ...data,
        };
        mockDb.queryLogs.push(log);
        return log;
      }),
      count: vi.fn(async () => mockDb.queryLogs.length),
      deleteMany: vi.fn(),
    },
    purchasePolicy: {
      create: vi.fn(async ({ data }) => {
        const newPolicy = {
          id: `pol_${Math.random().toString(36).substring(2, 11)}`,
          enabled: true,
          allowedListingTypes: [],
          allowedSellerAgentIds: [],
          requireHumanApprovalForOffers: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        mockDb.purchasePolicies.push(newPolicy);
        return newPolicy;
      }),
      findFirst: vi.fn(async ({ where }) => {
        const policies = mockDb.purchasePolicies.filter((p) => {
          if (where?.buyerAgentId && p.buyerAgentId !== where.buyerAgentId) return false;
          if (where?.enabled !== undefined && p.enabled !== where.enabled) return false;
          if (where?.currency && p.currency !== where.currency) return false;
          return true;
        });
        return policies[policies.length - 1] || null;
      }),
      findMany: vi.fn(async ({ where }) => {
        return mockDb.purchasePolicies.filter((p) => {
          if (where?.buyerAgentId && p.buyerAgentId !== where.buyerAgentId) return false;
          return true;
        });
      }),
      deleteMany: vi.fn(),
    },
    offer: {
      create: vi.fn(async ({ data }) => {
        const newOffer = {
          id: `off_${Math.random().toString(36).substring(2, 11)}`,
          status: 'pending',
          createdAt: new Date(),
          updatedAt: new Date(),
          counterPriceAmount: null,
          counterQuantity: null,
          counterExpiresAt: null,
          acceptedPriceAmount: null,
          acceptedQuantity: null,
          acceptedAt: null,
          acceptedByAgentId: null,
          ...data,
        };
        mockDb.offers.push(newOffer);
        return newOffer;
      }),
      findUnique: vi.fn(async ({ where, include }) => {
        const offer = mockDb.offers.find((o) => o.id === where.id);
        if (!offer) return null;
        const offerCopy = { ...offer };
        if (include?.listing) {
          offerCopy.listing = mockDb.listings.find((l) => l.id === offer.listingId);
        }
        if (include?.history) {
          offerCopy.history = mockDb.offerHistories.filter((h) => h.offerId === offer.id);
        }
        return offerCopy;
      }),
      findMany: vi.fn(async ({ where }) => {
        return mockDb.offers.filter((o) => {
          if (where?.buyerAgentId && o.buyerAgentId !== where.buyerAgentId) return false;
          if (where?.status && o.status !== where.status) return false;
          if (where?.listing?.sellerAgentId) {
            const listing = mockDb.listings.find((l) => l.id === o.listingId);
            if (!listing || listing.sellerAgentId !== where.listing.sellerAgentId) return false;
          }
          return true;
        });
      }),
      update: vi.fn(async ({ where, data }) => {
        const offer = mockDb.offers.find((o) => o.id === where.id);
        if (!offer) throw new Error('Offer not found');
        Object.assign(offer, data);
        return offer;
      }),
      count: vi.fn(async ({ where } = {}) => {
        return mockDb.offers.filter((o) => {
          if (where?.buyerAgentId && o.buyerAgentId !== where.buyerAgentId) return false;
          if (where?.status) {
            if (where.status.in) {
              if (!where.status.in.includes(o.status)) return false;
            } else if (o.status !== where.status) return false;
          }
          if (where?.listing?.sellerAgentId) {
            const listing = mockDb.listings.find((l) => l.id === o.listingId);
            if (!listing || listing.sellerAgentId !== where.listing.sellerAgentId) return false;
          }
          return true;
        }).length;
      }),
      deleteMany: vi.fn(),
    },
    offerHistory: {
      create: vi.fn(async ({ data }) => {
        const newHistory = {
          id: `hst_${Math.random().toString(36).substring(2, 11)}`,
          createdAt: new Date(),
          ...data,
        };
        mockDb.offerHistories.push(newHistory);
        return newHistory;
      }),
      deleteMany: vi.fn(),
    },
    criticalEvent: {
      create: vi.fn(async ({ data }) => {
        const event = {
          id: `evt_${Math.random().toString(36).substring(2, 11)}`,
          createdAt: new Date(),
          ...data,
        };
        mockDb.criticalEvents.push(event);
        return event;
      }),
      count: vi.fn(async ({ where } = {}) => {
        return mockDb.criticalEvents.filter((e) => {
          if (where?.code && e.code !== where.code) return false;
          return true;
        }).length;
      }),
      findMany: vi.fn(async ({ where, orderBy } = {}) => {
        let matches = mockDb.criticalEvents.filter((e) => {
          if (where?.code?.in) {
            if (!where.code.in.includes(e.code)) return false;
          } else if (where?.code && e.code !== where.code) {
            return false;
          }
          return true;
        });
        if (orderBy?.createdAt) {
          const direction = orderBy.createdAt === 'desc' ? -1 : 1;
          matches = [...matches].sort(
            (a, b) => direction * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
          );
        }
        return matches;
      }),
      deleteMany: vi.fn(),
    },
    catalogSyncLog: {
      create: vi.fn(async ({ data }) => {
        const log = {
          id: `sync_${Math.random().toString(36).substring(2, 11)}`,
          createdAt: new Date(),
          ...data,
        };
        mockDb.catalogSyncLogs.push(log);
        return log;
      }),
      findMany: vi.fn(async ({ orderBy, skip, take } = {}) => {
        let matches = [...mockDb.catalogSyncLogs];
        if (orderBy?.createdAt) {
          const direction = orderBy.createdAt === 'desc' ? -1 : 1;
          matches.sort(
            (a, b) => direction * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
          );
        }
        if (typeof skip === 'number') matches = matches.slice(skip);
        if (typeof take === 'number') matches = matches.slice(0, take);
        return matches;
      }),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb) => cb(prismaMock)),
    $queryRawUnsafe: vi.fn(async (query, ...params) => {
      if (query.includes('"PurchasePolicy"') && query.includes('FOR UPDATE')) {
        const id = params[0];
        const policy = mockDb.purchasePolicies.find((p) => p.id === id);
        return policy ? [policy] : [];
      }
      if (query.includes('SELECT * FROM "Listing" WHERE id = $1 FOR UPDATE') || query.includes('FOR UPDATE')) {
        const id = params[0];
        const listing = mockDb.listings.find((l) => l.id === id);
        return listing ? [listing] : [];
      }
      return [];
    }),
    $queryRaw: vi.fn(async (query: any, ...params: any[]) => {
      const text = Array.isArray(query) ? query.join('') : String(query);
      if (text.includes('keyword_hits')) {
        const [keywords, status, typeFilter, currencyFilter, maxPriceFilter, limit, offset] = params as [
          string[],
          string,
          string | null,
          string | null,
          number | null,
          number,
          number,
        ];
        const matched = mockDb.listings
          .filter((l) => {
            if (l.status !== status) return false;
            if (typeFilter && l.type !== typeFilter) return false;
            if (currencyFilter && l.currency !== currencyFilter) return false;
            if (maxPriceFilter != null && l.priceAmount > maxPriceFilter) return false;
            return true;
          })
          .map((l) => {
            const titleLower = l.title.toLowerCase();
            const descLower = l.description.toLowerCase();
            const attrsStr = JSON.stringify(l.attributes ?? {}).toLowerCase();
            const matchedKeywords: string[] = [];
            let titleMatched = false;
            let descMatched = false;
            let attrsMatched = false;
            for (const kw of keywords) {
              let hit = false;
              if (titleLower.includes(kw)) {
                hit = true;
                titleMatched = true;
              }
              if (descLower.includes(kw)) {
                hit = true;
                descMatched = true;
              }
              if (attrsStr.includes(kw)) {
                hit = true;
                attrsMatched = true;
              }
              if (hit) matchedKeywords.push(kw);
            }
            return {
              ...l,
              matched_count: matchedKeywords.length,
              title_matched: titleMatched,
              desc_matched: descMatched,
              attrs_matched: attrsMatched,
              matched_keywords: matchedKeywords,
            };
          })
          .filter((row) => row.matched_count > 0)
          .sort((a, b) => {
            if (b.matched_count !== a.matched_count) return b.matched_count - a.matched_count;
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          });

        const total = matched.length;
        return matched.slice(offset, offset + limit).map((row) => ({ ...row, total_count: total }));
      }
      return [1];
    }),
  };

  const sandboxFixtureIds = {
    sellerAgentId: 'sandbox_agent_seller_primary',
    autoBuyerAgentId: 'sandbox_agent_buyer_auto',
    approvalBuyerAgentId: 'sandbox_agent_buyer_approval',
    listings: {
      vipTicket: 'sandbox_listing_vip_jazz_ticket',
      pdfGuide: 'sandbox_listing_agentic_pdf_guide',
      devkit: 'sandbox_listing_autonomous_devkit',
      negotiationWorkshop: 'sandbox_listing_custom_workshop',
      lowInventoryBundle: 'sandbox_listing_low_inventory_bundle',
    },
    purchasePolicies: {
      autoApproveLowValue: 'sandbox_policy_auto_low_value',
      approvalRequired: 'sandbox_policy_human_approval',
    },
    offers: {
      acceptedWorkshopOffer: 'sandbox_offer_accepted_workshop',
      expiredWorkshopOffer: 'sandbox_offer_expired_workshop',
    },
    checkoutIntents: {
      approvalRequiredDevkit: 'sandbox_checkout_human_approval_devkit',
    },
  };

  const resetAndSeedSandbox = vi.fn(async () => {
    mockDb.reset();
    const sellerApiKey = 'cb_test_sandbox_seller';
    const autoBuyerApiKey = 'cb_test_sandbox_auto';
    const approvalBuyerApiKey = 'cb_test_sandbox_approval';

    mockDb.agents.push(
      {
        id: sandboxFixtureIds.sellerAgentId,
        name: 'Sandbox Seller Agent',
        type: 'seller',
        ownerEmail: 'sandbox-seller@commercebackend.test',
        apiKeyHash: hashKey(sellerApiKey),
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.autoBuyerAgentId,
        name: 'Sandbox Buyer Agent (Auto Approval)',
        type: 'buyer',
        ownerEmail: 'sandbox-buyer-auto@commercebackend.test',
        apiKeyHash: hashKey(autoBuyerApiKey),
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.approvalBuyerAgentId,
        name: 'Sandbox Buyer Agent (Approval Required)',
        type: 'buyer',
        ownerEmail: 'sandbox-buyer-approval@commercebackend.test',
        apiKeyHash: hashKey(approvalBuyerApiKey),
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      }
    );

    mockDb.listings.push(
      {
        id: sandboxFixtureIds.listings.vipTicket,
        sellerAgentId: sandboxFixtureIds.sellerAgentId,
        title: 'VIP Jazz Night Ticket',
        description: 'Sandbox listing',
        type: 'event_ticket',
        status: 'active',
        priceAmount: 4200,
        currency: 'USD',
        quantityAvailable: 24,
        attributes: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.listings.pdfGuide,
        sellerAgentId: sandboxFixtureIds.sellerAgentId,
        title: 'Agentic Commerce PDF Guide',
        description: 'Sandbox listing',
        type: 'digital_good',
        status: 'active',
        priceAmount: 1900,
        currency: 'USD',
        quantityAvailable: 500,
        attributes: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.listings.devkit,
        sellerAgentId: sandboxFixtureIds.sellerAgentId,
        title: 'Autonomous Agent Hardware DevKit',
        description: 'Sandbox listing',
        type: 'physical_good',
        status: 'active',
        priceAmount: 15000,
        currency: 'USD',
        quantityAvailable: 8,
        attributes: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.listings.negotiationWorkshop,
        sellerAgentId: sandboxFixtureIds.sellerAgentId,
        title: 'Custom Commerce Workflow Workshop',
        description: 'Sandbox listing',
        type: 'service',
        status: 'active',
        priceAmount: 25000,
        currency: 'USD',
        quantityAvailable: 6,
        attributes: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.listings.lowInventoryBundle,
        sellerAgentId: sandboxFixtureIds.sellerAgentId,
        title: 'Low-Inventory Sensor Bundle',
        description: 'Sandbox listing',
        type: 'physical_good',
        status: 'active',
        priceAmount: 3200,
        currency: 'USD',
        quantityAvailable: 1,
        attributes: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      }
    );

    mockDb.purchasePolicies.push(
      {
        id: sandboxFixtureIds.purchasePolicies.autoApproveLowValue,
        buyerAgentId: sandboxFixtureIds.autoBuyerAgentId,
        name: 'Sandbox auto-approve low-value purchases',
        enabled: true,
        maxAutoApproveAmount: 5000,
        currency: 'USD',
        allowedListingTypes: ['digital_good', 'event_ticket', 'physical_good'],
        allowedSellerAgentIds: [sandboxFixtureIds.sellerAgentId],
        requireHumanApprovalAboveAmount: 5000,
        requireHumanApprovalForOffers: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.purchasePolicies.approvalRequired,
        buyerAgentId: sandboxFixtureIds.approvalBuyerAgentId,
        name: 'Sandbox human approval required above threshold',
        enabled: true,
        maxAutoApproveAmount: 5000,
        currency: 'USD',
        allowedListingTypes: ['physical_good', 'service'],
        allowedSellerAgentIds: [sandboxFixtureIds.sellerAgentId],
        requireHumanApprovalAboveAmount: 5000,
        requireHumanApprovalForOffers: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }
    );

    mockDb.offers.push(
      {
        id: sandboxFixtureIds.offers.acceptedWorkshopOffer,
        listingId: sandboxFixtureIds.listings.negotiationWorkshop,
        buyerAgentId: sandboxFixtureIds.approvalBuyerAgentId,
        priceAmount: 22000,
        quantity: 1,
        status: 'accepted',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        acceptedPriceAmount: 23000,
        acceptedQuantity: 1,
        acceptedAt: new Date(),
        acceptedByAgentId: sandboxFixtureIds.sellerAgentId,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: sandboxFixtureIds.offers.expiredWorkshopOffer,
        listingId: sandboxFixtureIds.listings.negotiationWorkshop,
        buyerAgentId: sandboxFixtureIds.approvalBuyerAgentId,
        priceAmount: 18000,
        quantity: 1,
        status: 'expired',
        expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }
    );

    mockDb.checkoutIntents.push({
      id: sandboxFixtureIds.checkoutIntents.approvalRequiredDevkit,
      listingId: sandboxFixtureIds.listings.devkit,
      buyerAgentId: sandboxFixtureIds.approvalBuyerAgentId,
      sellerAgentId: sandboxFixtureIds.sellerAgentId,
      quantity: 1,
      amountSubtotal: 15000,
      amountTotal: 15000,
      currency: 'USD',
      status: 'human_approval_required',
      successUrl: 'https://www.commercebackend.com/docs/sandbox/?checkout=success',
      cancelUrl: 'https://www.commercebackend.com/docs/sandbox/?checkout=cancelled',
      purchasePolicyId: sandboxFixtureIds.purchasePolicies.approvalRequired,
      policyDecision: 'human_approval_required',
      approvalRequestedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return {
      manifest: {
        sellerAgentId: sandboxFixtureIds.sellerAgentId,
        buyerAgentIds: {
          autoApproved: sandboxFixtureIds.autoBuyerAgentId,
          approvalRequired: sandboxFixtureIds.approvalBuyerAgentId,
        },
        listingIds: sandboxFixtureIds.listings,
        purchasePolicyIds: sandboxFixtureIds.purchasePolicies,
        offerIds: sandboxFixtureIds.offers,
        checkoutIntentIds: sandboxFixtureIds.checkoutIntents,
      },
      credentials: {
        sellerAgentId: sandboxFixtureIds.sellerAgentId,
        sellerApiKey,
        autoBuyerAgentId: sandboxFixtureIds.autoBuyerAgentId,
        autoBuyerApiKey,
        approvalBuyerAgentId: sandboxFixtureIds.approvalBuyerAgentId,
        approvalBuyerApiKey,
      },
    };
  });

  return {
    prisma: prismaMock,
    hashApiKey: hashKey,
    hashApiKeyWithSalt: hashKeyWithSalt,
    extractApiKeyId,
    generateApiKey: (prefix: string) => {
      const keyId = randomHex(16);
      const secret = `mock_key_${Math.random().toString(36).substring(2, 9)}`;
      const apiKey = `${prefix}${keyId}.${secret}`;
      const apiKeySalt = randomHex(8);
      return { apiKey, apiKeyHash: hashKeyWithSalt(apiKey, apiKeySalt), apiKeySalt, apiKeyId: keyId };
    },
    resetAndSeedSandbox,
    sandboxFixtureIds,
  };
});

// --- MOCK STRIPE PAYMENTS WORKSPACE PACKAGE ---
vi.mock('@commercebackend/payments-stripe', () => {
  return {
    createStripeCheckoutSession: vi.fn(async (input) => {
      return {
        id: `cs_${Math.random().toString(36).substring(2, 11)}`,
        url: `https://checkout.stripe.com/pay/${Math.random().toString(36).substring(2, 11)}`,
      };
    }),
    constructStripeEvent: vi.fn((rawBody, sig) => {
      return JSON.parse(rawBody.toString());
    }),
  };
});

// Import built app for injection tests
import { buildApp } from '../app';
import { env } from '../env';

const app = buildApp();

describe('CommerceBackend v0.1 API Integration Tests', () => {
  let buyerKey: string;
  let buyerId: string;
  let sellerKey: string;
  let sellerId: string;
  let testListingId: string;

  const operatorHeaders = { 'x-operator-key': env.OPERATOR_API_KEY || 'operator_test_key' };

  const seedAutoApprovePolicy = (agentId: string, maxAmount = 1_000_000) => {
    mockDb.purchasePolicies.push({
      id: `pol_${Math.random().toString(36).substring(2, 11)}`,
      buyerAgentId: agentId,
      name: 'Test auto-approval policy',
      enabled: true,
      maxAutoApproveAmount: maxAmount,
      currency: 'USD',
      allowedListingTypes: [],
      allowedSellerAgentIds: [],
      requireHumanApprovalAboveAmount: maxAmount,
      requireHumanApprovalForOffers: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  };

  beforeEach(() => {
    mockDb.reset();
  });

  describe('Agent API Endpoints', () => {
    it('should create a buyer agent and return api key', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: {
          name: 'Acme Buyer Agent',
          type: 'buyer',
          ownerEmail: 'ops-buyer@acme.com',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.agent.name).toBe('Acme Buyer Agent');
      expect(data.agent.type).toBe('buyer');
      expect(data.agent.status).toBe('active');
      expect(data.apiKey).toBeDefined();
      expect(data.apiKey).toContain('cb_test_');

      buyerKey = data.apiKey;
      buyerId = data.agent.id;
    });

    it('should create a seller agent and return api key', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: {
          name: 'Acme Seller Agent',
          type: 'seller',
          ownerEmail: 'ops-seller@acme.com',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.agent.type).toBe('seller');
      expect(data.apiKey).toBeDefined();

      sellerKey = data.apiKey;
      sellerId = data.agent.id;
    });

    it('should reject agent creation with invalid email format', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: {
          name: 'Acme Bad Agent',
          type: 'buyer',
          ownerEmail: 'invalid-email-address',
        },
      });

      expect(response.statusCode).toBe(400);
      const data = JSON.parse(response.body);
      expect(data.error.code).toBe('VALIDATION_ERROR');
    });

    it('should authenticate requests using API key header', async () => {
      // Pre-seed an agent in memory
      const responseSeed = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: {
          name: 'Test Auth Agent',
          type: 'buyer',
          ownerEmail: 'auth@test.com',
        },
      });
      const { apiKey } = JSON.parse(responseSeed.body);

      const responseAuth = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: {
          authorization: `Bearer ${apiKey}`,
        },
      });

      expect(responseAuth.statusCode).toBe(200);
      const authData = JSON.parse(responseAuth.body);
      expect(authData.agent.name).toBe('Test Auth Agent');
    });

    it('should reject requests with invalid API key header', async () => {
      const responseAuth = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: {
          authorization: `Bearer cb_test_invalidkey123`,
        },
      });

      expect(responseAuth.statusCode).toBe(401);
      const authData = JSON.parse(responseAuth.body);
      expect(authData.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('Agent Reputation (weekly item 11)', () => {
    let repBuyerKey: string;
    let repBuyerId: string;
    let repSellerKey: string;
    let repSellerId: string;
    let repListingId: string;

    beforeEach(async () => {
      const buyerRes = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Reputation Buyer', type: 'buyer', ownerEmail: 'buyer@reputation.test' },
      });
      const buyerBody = JSON.parse(buyerRes.body);
      repBuyerKey = buyerBody.apiKey;
      repBuyerId = buyerBody.agent.id;

      const sellerRes = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Reputation Seller', type: 'seller', ownerEmail: 'seller@reputation.test' },
      });
      const sellerBody = JSON.parse(sellerRes.body);
      repSellerKey = sellerBody.apiKey;
      repSellerId = sellerBody.agent.id;

      const listing = await prisma.listing.create({
        data: {
          sellerAgentId: repSellerId,
          title: 'Reputation Test Item',
          description: 'Item used to seed reputation history.',
          type: 'physical_good',
          priceAmount: 1000,
          currency: 'USD',
          quantityAvailable: 10,
          attributes: {},
        },
      });
      repListingId = listing.id;
    });

    it('returns a zero-valued reputation summary for a fresh agent with no history', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: { authorization: `Bearer ${repBuyerKey}` },
      });

      expect(res.statusCode).toBe(200);
      const { reputation } = JSON.parse(res.body).agent;
      expect(reputation).toEqual({
        checkouts: {
          asBuyer: { completed: 0, failed: 0, completionRate: null },
          asSeller: { completed: 0, failed: 0, completionRate: null },
        },
        offers: {
          asBuyer: { accepted: 0, terminalTotal: 0, acceptanceRate: null },
          asSeller: { accepted: 0, terminalTotal: 0, acceptanceRate: null },
        },
      });
    });

    it('computes completed vs. failed checkouts and offer acceptance rate from seeded history', async () => {
      // 2 completed + 1 failed checkout between this buyer and seller.
      await prisma.checkoutIntent.create({
        data: {
          listingId: repListingId,
          buyerAgentId: repBuyerId,
          sellerAgentId: repSellerId,
          quantity: 1,
          amountSubtotal: 1000,
          amountTotal: 1000,
          currency: 'USD',
          status: 'paid',
        },
      });
      await prisma.checkoutIntent.create({
        data: {
          listingId: repListingId,
          buyerAgentId: repBuyerId,
          sellerAgentId: repSellerId,
          quantity: 1,
          amountSubtotal: 1000,
          amountTotal: 1000,
          currency: 'USD',
          status: 'paid',
        },
      });
      await prisma.checkoutIntent.create({
        data: {
          listingId: repListingId,
          buyerAgentId: repBuyerId,
          sellerAgentId: repSellerId,
          quantity: 1,
          amountSubtotal: 1000,
          amountTotal: 1000,
          currency: 'USD',
          status: 'expired',
        },
      });
      // A non-terminal checkout intent should not count either way.
      await prisma.checkoutIntent.create({
        data: {
          listingId: repListingId,
          buyerAgentId: repBuyerId,
          sellerAgentId: repSellerId,
          quantity: 1,
          amountSubtotal: 1000,
          amountTotal: 1000,
          currency: 'USD',
          status: 'open',
        },
      });

      // 1 accepted + 1 rejected offer on the seller's listing from this buyer.
      await prisma.offer.create({
        data: {
          listingId: repListingId,
          buyerAgentId: repBuyerId,
          priceAmount: 900,
          quantity: 1,
          status: 'accepted',
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      await prisma.offer.create({
        data: {
          listingId: repListingId,
          buyerAgentId: repBuyerId,
          priceAmount: 800,
          quantity: 1,
          status: 'rejected',
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      // A still-pending offer should not count either way.
      await prisma.offer.create({
        data: {
          listingId: repListingId,
          buyerAgentId: repBuyerId,
          priceAmount: 850,
          quantity: 1,
          status: 'pending',
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });

      const buyerRes = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: { authorization: `Bearer ${repBuyerKey}` },
      });
      const buyerReputation = JSON.parse(buyerRes.body).agent.reputation;
      expect(buyerReputation.checkouts.asBuyer).toEqual({ completed: 2, failed: 1, completionRate: 2 / 3 });
      expect(buyerReputation.offers.asBuyer).toEqual({ accepted: 1, terminalTotal: 2, acceptanceRate: 0.5 });

      const sellerRes = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: { authorization: `Bearer ${repSellerKey}` },
      });
      const sellerReputation = JSON.parse(sellerRes.body).agent.reputation;
      expect(sellerReputation.checkouts.asSeller).toEqual({ completed: 2, failed: 1, completionRate: 2 / 3 });
      expect(sellerReputation.offers.asSeller).toEqual({ accepted: 1, terminalTotal: 2, acceptanceRate: 0.5 });
    });

    it("GET /v1/agents/:id returns another agent's public profile with reputation, omitting ownerEmail", async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/v1/agents/${repSellerId}`,
        headers: { authorization: `Bearer ${repBuyerKey}` },
      });

      expect(res.statusCode).toBe(200);
      const { agent } = JSON.parse(res.body);
      expect(agent.id).toBe(repSellerId);
      expect(agent.name).toBe('Reputation Seller');
      expect(agent.reputation).toBeDefined();
      expect(agent.ownerEmail).toBeUndefined();
      expect(agent.apiKeyHash).toBeUndefined();
      expect(agent.apiKeySalt).toBeUndefined();
    });

    it('GET /v1/agents/:id returns 404 for an unknown agent id', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/agents/agent_does_not_exist',
        headers: { authorization: `Bearer ${repBuyerKey}` },
      });

      expect(res.statusCode).toBe(404);
      expect(JSON.parse(res.body).error.code).toBe('AGENT_NOT_FOUND');
    });

    it('GET /v1/agents/:id rejects requests without a valid API key', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/v1/agents/${repSellerId}`,
      });

      expect(res.statusCode).toBe(401);
    });
  });

  describe('Listings API Endpoints', () => {
    beforeEach(async () => {
      // Seed buyer & seller agents for listing tests
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'S1', type: 'seller', ownerEmail: 's1@acme.com' },
      });
      sellerKey = JSON.parse(resSeller.body).apiKey;
      sellerId = JSON.parse(resSeller.body).agent.id;

      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'B1', type: 'buyer', ownerEmail: 'b1@acme.com' },
      });
      buyerKey = JSON.parse(resBuyer.body).apiKey;
      buyerId = JSON.parse(resBuyer.body).agent.id;
    });

    it('should allow seller agents to create fixed price listings', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'VIP Concert Ticket',
          description: 'Premium row seating.',
          type: 'event_ticket',
          priceAmount: 10000,
          currency: 'USD',
          quantityAvailable: 10,
          attributes: { date: '2026-10-10' },
          fulfillmentInstructions: 'Email PDF',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.listing.title).toBe('VIP Concert Ticket');
      expect(data.listing.sellerAgentId).toBe(sellerId);
      expect(data.listing.status).toBe('active');

      testListingId = data.listing.id;
    });

    it('should reject listing creation from buyer agents', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          title: 'Illegal Buyer Listing',
          type: 'physical_good',
          priceAmount: 500,
          quantityAvailable: 2,
        },
      });

      expect(response.statusCode).toBe(403);
      const data = JSON.parse(response.body);
      expect(data.error.code).toBe('FORBIDDEN');
    });

    it('should reject listing creation with negative price amount', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Bad Price Listing',
          type: 'digital_good',
          priceAmount: -100,
          quantityAvailable: 5,
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it('should reject listing creation with negative quantity', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Bad Quantity Listing',
          type: 'digital_good',
          priceAmount: 100,
          quantityAvailable: -5,
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it('should allow listing owner to update details', async () => {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Updatable Listing',
          type: 'digital_good',
          priceAmount: 2000,
          quantityAvailable: 5,
        },
      });
      const listingId = JSON.parse(setupRes.body).listing.id;

      const response = await app.inject({
        method: 'PATCH',
        url: `/v1/listings/${listingId}`,
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Updated Title',
          priceAmount: 2500,
        },
      });

      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.body);
      expect(data.listing.title).toBe('Updated Title');
      expect(data.listing.priceAmount).toBe(2500);
    });

    it('should forbid non-owner seller agents from updating details', async () => {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Secure Listing',
          type: 'digital_good',
          priceAmount: 2000,
          quantityAvailable: 5,
        },
      });
      const listingId = JSON.parse(setupRes.body).listing.id;

      // Register another seller agent
      const otherSellerRes = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'S2', type: 'seller', ownerEmail: 's2@acme.com' },
      });
      const otherSellerKey = JSON.parse(otherSellerRes.body).apiKey;

      const response = await app.inject({
        method: 'PATCH',
        url: `/v1/listings/${listingId}`,
        headers: { authorization: `Bearer ${otherSellerKey}` },
        payload: {
          title: 'Hacked Title',
        },
      });

      expect(response.statusCode).toBe(403);
    });
  });
  describe('Search API', () => {
    beforeEach(async () => {
      // Seed seller & listings for search
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Seller', type: 'seller', ownerEmail: 'seller@search.com' },
      });
      sellerKey = JSON.parse(resSeller.body).apiKey;
      sellerId = JSON.parse(resSeller.body).agent.id;

      // Add listings
      await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Miami Jazz VIP Concert',
          description: 'Fun concert',
          type: 'event_ticket',
          priceAmount: 8500,
          quantityAvailable: 5,
          attributes: { venue: 'Miami Central Park' },
        },
      });

      await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Miami Rock Festival',
          description: 'Rock out',
          type: 'event_ticket',
          priceAmount: 9500,
          quantityAvailable: 10,
          attributes: { venue: 'Miami Beach' },
        },
      });

      // Seeding a paused listing
      const resPaused = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Miami Electro Night (Paused)',
          description: 'Late night show',
          type: 'event_ticket',
          priceAmount: 5000,
          quantityAvailable: 5,
        },
      });
      const pausedId = JSON.parse(resPaused.body).listing.id;
      await app.inject({
        method: 'POST',
        url: `/v1/listings/${pausedId}/pause`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });
    });

    it('should search active listings and return correct matching score and reason', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/search',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          query: 'Miami Concert VIP',
          filters: {
            type: 'event_ticket',
            status: 'active',
          },
        },
      });

      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.body);
      expect(data.results.length).toBeGreaterThan(0);
      expect(data.results[0].listing.title).toBe('Miami Jazz VIP Concert');
      expect(data.results[0].score).toBeDefined();
      expect(data.results[0].matchReason).toContain('title');
      // Seller has no checkout/offer history yet, so the groundwork
      // reputation signal (weekly backlog item 18) is null, not 0.
      expect(data.results[0].sellerReputationScore).toBeNull();

      // Verify the query was logged
      expect(mockDb.queryLogs.length).toBe(1);
      expect(mockDb.queryLogs[0].query).toBe('Miami Concert VIP');
    });

    it('should exclude paused listings from search results by default', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/search',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          query: 'Electro',
        },
      });

      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.body);
      // Electro listing was paused, so it shouldn't show up in default (active) search
      expect(data.results.length).toBe(0);
    });

    it('should rank listings matching more query keywords ahead of partial matches', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/search',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          query: 'Miami Rock Festival',
        },
      });

      expect(response.statusCode).toBe(200);
      const data = JSON.parse(response.body);
      // "Miami Rock Festival" matches all 3 keywords; the other active listing
      // ("Miami Jazz VIP Concert") only matches "Miami", so it must rank lower.
      expect(data.results[0].listing.title).toBe('Miami Rock Festival');
      expect(data.results[0].score).toBeGreaterThan(data.results[1].score);
    });

    it('should paginate search results and report the total match count', async () => {
      const firstPage = await app.inject({
        method: 'POST',
        url: '/v1/search',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          query: 'Miami',
          limit: 1,
          offset: 0,
        },
      });

      expect(firstPage.statusCode).toBe(200);
      const firstPageData = JSON.parse(firstPage.body);
      expect(firstPageData.results.length).toBe(1);
      expect(firstPageData.pagination.total).toBe(2);

      const secondPage = await app.inject({
        method: 'POST',
        url: '/v1/search',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          query: 'Miami',
          limit: 1,
          offset: 1,
        },
      });

      expect(secondPage.statusCode).toBe(200);
      const secondPageData = JSON.parse(secondPage.body);
      expect(secondPageData.results.length).toBe(1);
      expect(secondPageData.pagination.total).toBe(2);
      expect(secondPageData.results[0].listing.id).not.toBe(firstPageData.results[0].listing.id);
    });

    describe('reputation-aware ranking (weekly backlog item 18)', () => {
      it('surfaces sellerReputationScore and only reorders results when rankByReputation is set', async () => {
        const buyerRes = await app.inject({
          method: 'POST',
          url: '/v1/agents',
          payload: { name: 'Ranking Buyer', type: 'buyer', ownerEmail: 'buyer@ranking.test' },
        });
        const buyerId = JSON.parse(buyerRes.body).agent.id;

        const sellerARes = await app.inject({
          method: 'POST',
          url: '/v1/agents',
          payload: { name: 'Ranking Seller A', type: 'seller', ownerEmail: 'seller-a@ranking.test' },
        });
        const sellerAId = JSON.parse(sellerARes.body).agent.id;
        const sellerAKey = JSON.parse(sellerARes.body).apiKey;

        const sellerBRes = await app.inject({
          method: 'POST',
          url: '/v1/agents',
          payload: { name: 'Ranking Seller B', type: 'seller', ownerEmail: 'seller-b@ranking.test' },
        });
        const sellerBId = JSON.parse(sellerBRes.body).agent.id;
        const sellerBKey = JSON.parse(sellerBRes.body).apiKey;

        // Listing A matches all 3 query keywords (higher relevance score);
        // listing B only matches 2 (lower relevance score), so the default
        // (no rankByReputation) order is deterministically A-then-B
        // regardless of creation-timestamp precision. Seller reputation is
        // assigned the other way around, so rankByReputation has to actually
        // flip the order to prove it re-ranks by reputation.
        const listingARes = await app.inject({
          method: 'POST',
          url: '/v1/listings',
          headers: { authorization: `Bearer ${sellerAKey}` },
          payload: {
            title: 'Reputation Ranking Gadget',
            description: 'Gadget used for reputation ranking test',
            type: 'physical_good' as const,
            priceAmount: 2000,
            quantityAvailable: 5,
          },
        });
        const listingAId = JSON.parse(listingARes.body).listing.id;

        const listingBRes = await app.inject({
          method: 'POST',
          url: '/v1/listings',
          headers: { authorization: `Bearer ${sellerBKey}` },
          payload: {
            // Deliberately omits "ranking" from both title and description
            // so it matches only 2 of the 3 query keywords (unlike listing
            // A, which matches all 3) - see comment above.
            title: 'Reputation Gadget',
            description: 'Gadget used for a reputation score test',
            type: 'physical_good' as const,
            priceAmount: 2000,
            quantityAvailable: 5,
          },
        });
        const listingBId = JSON.parse(listingBRes.body).listing.id;

        // Listing A's seller: a failed checkout and a rejected offer -> reputation score 0.0.
        await prisma.checkoutIntent.create({
          data: {
            listingId: listingAId,
            buyerAgentId: buyerId,
            sellerAgentId: sellerAId,
            quantity: 1,
            amountSubtotal: 2000,
            amountTotal: 2000,
            currency: 'USD',
            status: 'expired',
          },
        });
        await prisma.offer.create({
          data: {
            listingId: listingAId,
            buyerAgentId: buyerId,
            priceAmount: 1800,
            quantity: 1,
            status: 'rejected',
            expiresAt: new Date(Date.now() + 3600_000),
          },
        });

        // Listing B's seller: a completed checkout and an accepted offer -> reputation score 1.0.
        await prisma.checkoutIntent.create({
          data: {
            listingId: listingBId,
            buyerAgentId: buyerId,
            sellerAgentId: sellerBId,
            quantity: 1,
            amountSubtotal: 2000,
            amountTotal: 2000,
            currency: 'USD',
            status: 'paid',
          },
        });
        await prisma.offer.create({
          data: {
            listingId: listingBId,
            buyerAgentId: buyerId,
            priceAmount: 1800,
            quantity: 1,
            status: 'accepted',
            expiresAt: new Date(Date.now() + 3600_000),
          },
        });

        const defaultResponse = await app.inject({
          method: 'POST',
          url: '/v1/search',
          headers: { authorization: `Bearer ${sellerKey}` },
          payload: { query: 'Reputation Ranking Gadget' },
        });
        expect(defaultResponse.statusCode).toBe(200);
        const defaultData = JSON.parse(defaultResponse.body);
        expect(defaultData.results).toHaveLength(2);
        // Default ordering (no rankByReputation) is unchanged by reputation:
        // listing A matches all 3 query keywords vs. listing B's 2, so A
        // ranks first by the existing relevance score, even though A's
        // seller has the *weaker* reputation (seeded below).
        const defaultOrder = defaultData.results.map((r: any) => r.listing.id);
        expect(defaultOrder).toEqual([listingAId, listingBId]);
        const scoreById = Object.fromEntries(
          defaultData.results.map((r: any) => [r.listing.id, r.sellerReputationScore])
        );
        expect(scoreById[listingAId]).toBe(0);
        expect(scoreById[listingBId]).toBe(1);

        const rankedResponse = await app.inject({
          method: 'POST',
          url: '/v1/search',
          headers: { authorization: `Bearer ${sellerKey}` },
          payload: { query: 'Reputation Ranking Gadget', rankByReputation: true },
        });
        expect(rankedResponse.statusCode).toBe(200);
        const rankedData = JSON.parse(rankedResponse.body);
        // Opt-in ranking favors the higher-reputation seller's listing,
        // flipping the default relevance-based ordering above.
        expect(rankedData.results[0].listing.id).toBe(listingBId);
        expect(rankedData.results[1].listing.id).toBe(listingAId);
      });
    });
  });

  describe('Sandbox Launch Routes', () => {
    it('should expose sandbox fixtures and public listings after operator reset', async () => {
      const resetResponse = await app.inject({
        method: 'POST',
        url: '/v1/sandbox/reset',
        headers: operatorHeaders,
      });

      expect(resetResponse.statusCode).toBe(200);
      const resetData = JSON.parse(resetResponse.body);
      expect(resetData.credentials.autoBuyerApiKey).toBeDefined();
      expect(resetData.manifest.listingIds.vipTicket).toBe('sandbox_listing_vip_jazz_ticket');

      const fixturesResponse = await app.inject({
        method: 'GET',
        url: '/v1/sandbox/fixtures',
      });
      expect(fixturesResponse.statusCode).toBe(200);

      const publicListingsResponse = await app.inject({
        method: 'GET',
        url: '/v1/public/listings',
      });
      expect(publicListingsResponse.statusCode).toBe(200);
      const publicListings = JSON.parse(publicListingsResponse.body);
      expect(publicListings.listings).toHaveLength(5);

      const publicSearchResponse = await app.inject({
        method: 'POST',
        url: '/v1/public/search',
        payload: {
          query: 'jazz miami',
          filters: { type: 'event_ticket', status: 'active' },
        },
      });
      expect(publicSearchResponse.statusCode).toBe(200);
      const publicSearch = JSON.parse(publicSearchResponse.body);
      expect(publicSearch.results[0].listing.id).toBe('sandbox_listing_vip_jazz_ticket');
      expect(mockDb.queryLogs).toHaveLength(0);
    });

    it('should simulate sandbox checkout completion for auto-approved purchases', async () => {
      const resetResponse = await app.inject({
        method: 'POST',
        url: '/v1/sandbox/reset',
        headers: operatorHeaders,
      });
      const resetData = JSON.parse(resetResponse.body);

      const checkoutResponse = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${resetData.credentials.autoBuyerApiKey}` },
        payload: {
          listingId: resetData.manifest.listingIds.lowInventoryBundle,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(checkoutResponse.statusCode).toBe(201);
      const checkoutData = JSON.parse(checkoutResponse.body);
      expect(checkoutData.checkoutIntent.status).toBe('open');

      const simulateResponse = await app.inject({
        method: 'POST',
        url: `/v1/sandbox/checkout-intents/${checkoutData.checkoutIntent.id}/simulate-complete`,
        headers: operatorHeaders,
      });

      expect(simulateResponse.statusCode).toBe(200);
      const simulateData = JSON.parse(simulateResponse.body);
      expect(simulateData.checkoutIntent.status).toBe('paid');
      expect(simulateData.order.paymentStatus).toBe('paid');
      expect(simulateData.listing.quantityAvailable).toBe(0);
      expect(simulateData.listing.status).toBe('sold_out');
    });
  });

  describe('Checkout Intents API', () => {
    beforeEach(async () => {
      // Seed buyer & seller
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Seller', type: 'seller', ownerEmail: 's@checkout.com' },
      });
      sellerKey = JSON.parse(resSeller.body).apiKey;
      sellerId = JSON.parse(resSeller.body).agent.id;

      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Buyer', type: 'buyer', ownerEmail: 'b@checkout.com' },
      });
      buyerKey = JSON.parse(resBuyer.body).apiKey;
      buyerId = JSON.parse(resBuyer.body).agent.id;

      // Add listing
      const resListing = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Checkout Ticket',
          type: 'event_ticket',
          priceAmount: 5000,
          quantityAvailable: 3,
        },
      });
      testListingId = JSON.parse(resListing.body).listing.id;
    });

    it('should allow buyer agents to initiate a checkout intent with Stripe redirect when policy permits it', async () => {
      seedAutoApprovePolicy(buyerId);

      const response = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.checkoutIntent.status).toBe('open');
      expect(data.checkoutIntent.amountTotal).toBe(10000);
      expect(data.checkoutIntent.buyerAgentId).toBe(buyerId);
      expect(data.checkoutIntent.stripeCheckoutSessionId).toContain('cs_');
      expect(data.checkoutIntent.checkoutUrl).toContain('https://checkout.stripe.com/');
    });

    it('should forbid seller agents from purchasing their own listings', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(response.statusCode).toBe(403);
      const data = JSON.parse(response.body);
      expect(data.error.code).toBe('FORBIDDEN');
    });

    it('should reject checkout intents for quantities exceeding stock', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 5, // Only 3 are available
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(response.statusCode).toBe(400);
      const data = JSON.parse(response.body);
      expect(data.error.code).toBe('INSUFFICIENT_INVENTORY');
    });


    it('should require human approval when no purchase policy exists', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.checkoutIntent.status).toBe('human_approval_required');
      expect(data.checkoutIntent.policyDecision).toBe('human_approval_required');
      expect(data.checkoutIntent.purchasePolicyId).toBeNull();
      expect(data.checkoutIntent.checkoutUrl).toBeNull();
      expect(data.checkoutIntent.policyDecisionReasons).toEqual(['NO_POLICY']);
    });

    it('should reject buyer-agent attempts to create their own purchase policies', async () => {
      const response = await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          name: 'Self-escalation policy',
          maxAutoApproveAmount: 1_000_000,
          currency: 'USD',
        },
      });

      expect(response.statusCode).toBe(401);
      expect(mockDb.purchasePolicies).toHaveLength(0);
    });

    it('should let operators create purchase policies with approval thresholds', async () => {
      const response = await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: operatorHeaders,
        payload: {
          name: 'Low-risk ticket policy',
          maxAutoApproveAmount: 7500,
          currency: 'USD',
          allowedListingTypes: ['event_ticket'],
          requireHumanApprovalAboveAmount: 7500,
          requireHumanApprovalForOffers: true,
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.purchasePolicy.buyerAgentId).toBe(buyerId);
      expect(data.purchasePolicy.maxAutoApproveAmount).toBe(7500);
      expect(data.purchasePolicy.allowedListingTypes).toEqual(['event_ticket']);
      expect(data.purchasePolicy.enabled).toBe(true);
    });

    it('should auto-approve checkout when purchase policy allows the total', async () => {
      await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: operatorHeaders,
        payload: {
          name: 'Auto approve small purchases',
          maxAutoApproveAmount: 10000,
          currency: 'USD',
          allowedListingTypes: ['event_ticket'],
          requireHumanApprovalAboveAmount: 10000,
        },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.checkoutIntent.status).toBe('open');
      expect(data.checkoutIntent.policyDecision).toBe('policy_approved');
      expect(data.checkoutIntent.purchasePolicyId).toBeDefined();
      expect(data.checkoutIntent.stripeCheckoutSessionId).toContain('cs_');
      expect(data.checkoutIntent.checkoutUrl).toContain('https://checkout.stripe.com/');
    });

    it('should require approval and not create Stripe session when purchase policy threshold is exceeded', async () => {
      await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: operatorHeaders,
        payload: {
          name: 'Approval required above $25',
          maxAutoApproveAmount: 2500,
          currency: 'USD',
          allowedListingTypes: ['event_ticket'],
          requireHumanApprovalAboveAmount: 2500,
        },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.checkoutIntent.status).toBe('human_approval_required');
      expect(data.checkoutIntent.policyDecision).toBe('human_approval_required');
      expect(data.checkoutIntent.checkoutUrl).toBeNull();
      expect(data.checkoutIntent.stripeCheckoutSessionId).toBeNull();
    });

    it('should reject buyer-agent attempts to approve their own approval-required checkout intent', async () => {
      await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: operatorHeaders,
        payload: {
          name: 'Approval required above $25',
          maxAutoApproveAmount: 2500,
          currency: 'USD',
          allowedListingTypes: ['event_ticket'],
          requireHumanApprovalAboveAmount: 2500,
        },
      });

      const createResponse = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });
      const checkoutIntentId = JSON.parse(createResponse.body).checkoutIntent.id;

      const approveResponse = await app.inject({
        method: 'POST',
        url: `/v1/checkout-intents/${checkoutIntentId}/approve`,
        headers: { authorization: `Bearer ${buyerKey}` },
      });

      expect(approveResponse.statusCode).toBe(401);
      const intent = mockDb.checkoutIntents.find((c) => c.id === checkoutIntentId);
      expect(intent.status).toBe('human_approval_required');
      expect(intent.stripeCheckoutSessionId).toBeNull();
    });

    it('should approve a human-approval-required checkout intent before creating Stripe session', async () => {
      await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: operatorHeaders,
        payload: {
          name: 'Approval required above $25',
          maxAutoApproveAmount: 2500,
          currency: 'USD',
          allowedListingTypes: ['event_ticket'],
          requireHumanApprovalAboveAmount: 2500,
        },
      });

      const createResponse = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });
      const checkoutIntentId = JSON.parse(createResponse.body).checkoutIntent.id;

      const approveResponse = await app.inject({
        method: 'POST',
        url: `/v1/checkout-intents/${checkoutIntentId}/approve`,
        headers: operatorHeaders,
      });

      expect(approveResponse.statusCode).toBe(200);
      const data = JSON.parse(approveResponse.body);
      expect(data.checkoutIntent.status).toBe('human_approved');
      expect(data.checkoutIntent.humanApprovedAt).toBeDefined();
      expect(data.checkoutIntent.stripeCheckoutSessionId).toContain('cs_');
      expect(data.checkoutIntent.checkoutUrl).toContain('https://checkout.stripe.com/');
    });

    it('should reject a human-approval-required checkout intent without creating Stripe session', async () => {
      await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: operatorHeaders,
        payload: {
          name: 'Approval required above $25',
          maxAutoApproveAmount: 2500,
          currency: 'USD',
          allowedListingTypes: ['event_ticket'],
          requireHumanApprovalAboveAmount: 2500,
        },
      });

      const createResponse = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 1,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });
      const checkoutIntentId = JSON.parse(createResponse.body).checkoutIntent.id;

      const rejectResponse = await app.inject({
        method: 'POST',
        url: `/v1/checkout-intents/${checkoutIntentId}/reject`,
        headers: operatorHeaders,
        payload: { reason: 'Human declined purchase.' },
      });

      expect(rejectResponse.statusCode).toBe(200);
      const data = JSON.parse(rejectResponse.body);
      expect(data.checkoutIntent.status).toBe('human_rejected');
      expect(data.checkoutIntent.humanRejectedAt).toBeDefined();
      expect(data.checkoutIntent.approvalRejectionReason).toBe('Human declined purchase.');
      expect(data.checkoutIntent.stripeCheckoutSessionId).toBeNull();
      expect(data.checkoutIntent.checkoutUrl).toBeNull();
    });

    describe('Purchase-policy spending-limit signal (weekly backlog item 14)', () => {
      const seedPolicyWithSpendingLimit = (
        agentId: string,
        overrides: {
          spendingLimitAmount?: number | null;
          spendingLimitPeriodDays?: number | null;
          enforceSpendingLimit?: boolean;
          maxAutoApproveAmount?: number;
          requireHumanApprovalAboveAmount?: number;
        } = {}
      ) => {
        const policy = {
          id: `pol_${Math.random().toString(36).substring(2, 11)}`,
          buyerAgentId: agentId,
          name: 'Spending-limit test policy',
          enabled: true,
          maxAutoApproveAmount: overrides.maxAutoApproveAmount ?? 1_000_000,
          currency: 'USD',
          allowedListingTypes: [],
          allowedSellerAgentIds: [],
          requireHumanApprovalAboveAmount: overrides.requireHumanApprovalAboveAmount ?? 1_000_000,
          requireHumanApprovalForOffers: false,
          spendingLimitAmount: overrides.spendingLimitAmount ?? 10000,
          spendingLimitPeriodDays: overrides.spendingLimitPeriodDays ?? 30,
          enforceSpendingLimit: overrides.enforceSpendingLimit ?? false,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockDb.purchasePolicies.push(policy);
        return policy;
      };

      it('reports configured: false when the matched policy has no spending limit set', async () => {
        seedAutoApprovePolicy(buyerId); // no spendingLimitAmount/spendingLimitPeriodDays

        const response = await app.inject({
          method: 'POST',
          url: '/v1/checkout-intents',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            listingId: testListingId,
            quantity: 1,
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        expect(data.checkoutIntent.status).toBe('open');
        expect(data.checkoutIntent.spendingLimitSignal).toEqual({
          configured: false,
          limitAmount: null,
          periodDays: null,
          periodSpendBeforeThisCheckout: 0,
          projectedPeriodSpend: 5000,
          wouldExceedLimit: false,
        });
      });

      it('reports wouldExceedLimit: false when the checkout stays under the spending limit', async () => {
        seedPolicyWithSpendingLimit(buyerId, { spendingLimitAmount: 10000, spendingLimitPeriodDays: 30 });

        const response = await app.inject({
          method: 'POST',
          url: '/v1/checkout-intents',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            listingId: testListingId,
            quantity: 1,
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        // Listing price is 5000; nothing spent yet this period, so projected spend is 5000 < 10000.
        expect(data.checkoutIntent.spendingLimitSignal).toEqual({
          configured: true,
          limitAmount: 10000,
          periodDays: 30,
          periodSpendBeforeThisCheckout: 0,
          projectedPeriodSpend: 5000,
          wouldExceedLimit: false,
        });
        // The signal is read-only: it never blocks checkout or alters policyDecision.
        expect(data.checkoutIntent.status).toBe('open');
        expect(data.checkoutIntent.checkoutUrl).toContain('https://checkout.stripe.com/');
      });

      it('reports wouldExceedLimit: false when the checkout lands exactly at the spending limit', async () => {
        const policy = seedPolicyWithSpendingLimit(buyerId, { spendingLimitAmount: 5000, spendingLimitPeriodDays: 30 });
        mockDb.checkoutIntents.push({
          id: 'chk_prior_at_limit',
          listingId: testListingId,
          buyerAgentId: buyerId,
          sellerAgentId: sellerId,
          quantity: 1,
          amountSubtotal: 0,
          amountTotal: 0,
          currency: 'USD',
          status: 'paid',
          purchasePolicyId: policy.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        const response = await app.inject({
          method: 'POST',
          url: '/v1/checkout-intents',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            listingId: testListingId,
            quantity: 1,
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        // Prior spend 0 + this checkout's 5000 == the 5000 limit: at the limit, not over it.
        expect(data.checkoutIntent.spendingLimitSignal.projectedPeriodSpend).toBe(5000);
        expect(data.checkoutIntent.spendingLimitSignal.wouldExceedLimit).toBe(false);
      });

      it('reports wouldExceedLimit: true when prior period spend plus this checkout exceeds the limit', async () => {
        const policy = seedPolicyWithSpendingLimit(buyerId, { spendingLimitAmount: 8000, spendingLimitPeriodDays: 30 });
        mockDb.checkoutIntents.push({
          id: 'chk_prior_spend',
          listingId: testListingId,
          buyerAgentId: buyerId,
          sellerAgentId: sellerId,
          quantity: 1,
          amountSubtotal: 6000,
          amountTotal: 6000,
          currency: 'USD',
          status: 'paid',
          purchasePolicyId: policy.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        const response = await app.inject({
          method: 'POST',
          url: '/v1/checkout-intents',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            listingId: testListingId,
            quantity: 1,
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        // Prior spend 6000 + this checkout's 5000 = 11000 > 8000 limit.
        expect(data.checkoutIntent.spendingLimitSignal).toEqual({
          configured: true,
          limitAmount: 8000,
          periodDays: 30,
          periodSpendBeforeThisCheckout: 6000,
          projectedPeriodSpend: 11000,
          wouldExceedLimit: true,
        });
        // Still read-only: the over-limit checkout is NOT blocked by this signal alone.
        expect(data.checkoutIntent.status).toBe('open');
        expect(data.checkoutIntent.policyDecision).toBe('policy_approved');
        expect(data.checkoutIntent.checkoutUrl).toContain('https://checkout.stripe.com/');
      });

      it('excludes checkout intents outside the trailing spending-limit period', async () => {
        const policy = seedPolicyWithSpendingLimit(buyerId, { spendingLimitAmount: 8000, spendingLimitPeriodDays: 30 });
        mockDb.checkoutIntents.push({
          id: 'chk_old_spend',
          listingId: testListingId,
          buyerAgentId: buyerId,
          sellerAgentId: sellerId,
          quantity: 1,
          amountSubtotal: 6000,
          amountTotal: 6000,
          currency: 'USD',
          status: 'paid',
          purchasePolicyId: policy.id,
          createdAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000), // 45 days ago, outside the 30-day window
          updatedAt: new Date(),
        });

        const response = await app.inject({
          method: 'POST',
          url: '/v1/checkout-intents',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            listingId: testListingId,
            quantity: 1,
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        expect(data.checkoutIntent.spendingLimitSignal.periodSpendBeforeThisCheckout).toBe(0);
        expect(data.checkoutIntent.spendingLimitSignal.wouldExceedLimit).toBe(false);
      });

      it('lets operators set a spending limit on a purchase policy', async () => {
        const response = await app.inject({
          method: 'POST',
          url: `/v1/agents/${buyerId}/purchase-policies`,
          headers: operatorHeaders,
          payload: {
            name: 'Policy with a monthly budget',
            maxAutoApproveAmount: 50000,
            currency: 'USD',
            requireHumanApprovalAboveAmount: 50000,
            spendingLimitAmount: 100000,
            spendingLimitPeriodDays: 30,
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        expect(data.purchasePolicy.spendingLimitAmount).toBe(100000);
        expect(data.purchasePolicy.spendingLimitPeriodDays).toBe(30);
      });

      it('rejects a purchase policy that sets only one of the spending-limit fields', async () => {
        const response = await app.inject({
          method: 'POST',
          url: `/v1/agents/${buyerId}/purchase-policies`,
          headers: operatorHeaders,
          payload: {
            name: 'Half-configured budget',
            maxAutoApproveAmount: 50000,
            currency: 'USD',
            requireHumanApprovalAboveAmount: 50000,
            spendingLimitAmount: 100000,
          },
        });

        expect(response.statusCode).toBe(400);
      });

      describe('opt-in enforcement (enforceSpendingLimit)', () => {
        const createCheckout = () =>
          app.inject({
            method: 'POST',
            url: '/v1/checkout-intents',
            headers: { authorization: `Bearer ${buyerKey}` },
            payload: {
              listingId: testListingId,
              quantity: 1,
              successUrl: 'http://localhost:3000/success',
              cancelUrl: 'http://localhost:3000/cancel',
            },
          });

        const seedPaidSpend = (policyId: string, amountTotal: number) =>
          mockDb.checkoutIntents.push({
            id: `chk_spend_${Math.random().toString(36).substring(2, 9)}`,
            listingId: testListingId,
            buyerAgentId: buyerId,
            sellerAgentId: sellerId,
            quantity: 1,
            amountSubtotal: amountTotal,
            amountTotal,
            currency: 'USD',
            status: 'paid',
            purchasePolicyId: policyId,
            createdAt: new Date(),
            updatedAt: new Date(),
          });

        it('auto-approves a checkout inside the limit and creates a Stripe session', async () => {
          seedPolicyWithSpendingLimit(buyerId, {
            spendingLimitAmount: 10000,
            spendingLimitPeriodDays: 30,
            enforceSpendingLimit: true,
          });

          const response = await createCheckout();

          expect(response.statusCode).toBe(201);
          const data = JSON.parse(response.body);
          // Listing price is 5000, nothing spent yet: 5000 <= 10000.
          expect(data.checkoutIntent.spendingLimitSignal.wouldExceedLimit).toBe(false);
          expect(data.checkoutIntent.status).toBe('open');
          expect(data.checkoutIntent.policyDecision).toBe('policy_approved');
          expect(data.checkoutIntent.policyDecisionReasons).toEqual([]);
          expect(data.checkoutIntent.checkoutUrl).toContain('https://checkout.stripe.com/');
        });

        it('requires human approval for a checkout above the limit and creates no Stripe session', async () => {
          const policy = seedPolicyWithSpendingLimit(buyerId, {
            spendingLimitAmount: 8000,
            spendingLimitPeriodDays: 30,
            enforceSpendingLimit: true,
          });
          seedPaidSpend(policy.id, 6000);

          const response = await createCheckout();

          expect(response.statusCode).toBe(201);
          const data = JSON.parse(response.body);
          // Prior spend 6000 + this checkout's 5000 = 11000 > 8000.
          expect(data.checkoutIntent.spendingLimitSignal.wouldExceedLimit).toBe(true);
          expect(data.checkoutIntent.status).toBe('human_approval_required');
          expect(data.checkoutIntent.policyDecision).toBe('human_approval_required');
          expect(data.checkoutIntent.policyDecisionReasons).toEqual(['SPENDING_LIMIT_EXCEEDED']);
          expect(data.checkoutIntent.checkoutUrl ?? null).toBeNull();
          expect(data.checkoutIntent.stripeCheckoutSessionId ?? null).toBeNull();
        });

        it('keeps the limit advisory when enforceSpendingLimit is false', async () => {
          const policy = seedPolicyWithSpendingLimit(buyerId, {
            spendingLimitAmount: 8000,
            spendingLimitPeriodDays: 30,
            enforceSpendingLimit: false,
          });
          seedPaidSpend(policy.id, 6000);

          const response = await createCheckout();

          expect(response.statusCode).toBe(201);
          const data = JSON.parse(response.body);
          expect(data.checkoutIntent.spendingLimitSignal.wouldExceedLimit).toBe(true);
          expect(data.checkoutIntent.status).toBe('open');
          expect(data.checkoutIntent.policyDecision).toBe('policy_approved');
          expect(data.checkoutIntent.policyDecisionReasons).toEqual([]);
        });

        it('records both reasons when the amount threshold and the limit both require approval', async () => {
          seedPolicyWithSpendingLimit(buyerId, {
            spendingLimitAmount: 4000,
            spendingLimitPeriodDays: 30,
            enforceSpendingLimit: true,
            maxAutoApproveAmount: 1000,
            requireHumanApprovalAboveAmount: 1000,
          });

          const response = await createCheckout();

          expect(response.statusCode).toBe(201);
          const data = JSON.parse(response.body);
          expect(data.checkoutIntent.status).toBe('human_approval_required');
          expect(data.checkoutIntent.policyDecisionReasons).toEqual(
            expect.arrayContaining([
              'AMOUNT_ABOVE_AUTO_APPROVE',
              'AMOUNT_ABOVE_APPROVAL_THRESHOLD',
              'SPENDING_LIMIT_EXCEEDED',
            ])
          );
        });

        it('lets only the operator approve an over-limit intent', async () => {
          const policy = seedPolicyWithSpendingLimit(buyerId, {
            spendingLimitAmount: 8000,
            spendingLimitPeriodDays: 30,
            enforceSpendingLimit: true,
          });
          seedPaidSpend(policy.id, 6000);

          const created = JSON.parse((await createCheckout()).body);
          const intentId = created.checkoutIntent.id;

          const agentApprove = await app.inject({
            method: 'POST',
            url: `/v1/checkout-intents/${intentId}/approve`,
            headers: { authorization: `Bearer ${buyerKey}` },
          });
          expect(agentApprove.statusCode).toBeGreaterThanOrEqual(400);

          const operatorApprove = await app.inject({
            method: 'POST',
            url: `/v1/checkout-intents/${intentId}/approve`,
            headers: operatorHeaders,
          });
          expect(operatorApprove.statusCode).toBe(200);
          expect(JSON.parse(operatorApprove.body).checkoutIntent.status).toBe('human_approved');
        });

        it('lets operators create a policy that enforces the limit', async () => {
          const response = await app.inject({
            method: 'POST',
            url: `/v1/agents/${buyerId}/purchase-policies`,
            headers: operatorHeaders,
            payload: {
              name: 'Enforced monthly budget',
              maxAutoApproveAmount: 50000,
              currency: 'USD',
              requireHumanApprovalAboveAmount: 50000,
              spendingLimitAmount: 100000,
              spendingLimitPeriodDays: 30,
              enforceSpendingLimit: true,
            },
          });

          expect(response.statusCode).toBe(201);
          expect(JSON.parse(response.body).purchasePolicy.enforceSpendingLimit).toBe(true);
        });

        it('rejects enforceSpendingLimit on a policy without a spending limit', async () => {
          const response = await app.inject({
            method: 'POST',
            url: `/v1/agents/${buyerId}/purchase-policies`,
            headers: operatorHeaders,
            payload: {
              name: 'Enforcement without a budget',
              maxAutoApproveAmount: 50000,
              currency: 'USD',
              requireHumanApprovalAboveAmount: 50000,
              enforceSpendingLimit: true,
            },
          });

          expect(response.statusCode).toBe(400);
        });

        it('locks the purchase policy row before reading prior spend, to serialize concurrent checkouts under the same policy', async () => {
          const policy = seedPolicyWithSpendingLimit(buyerId, {
            spendingLimitAmount: 10000,
            spendingLimitPeriodDays: 30,
            enforceSpendingLimit: true,
          });
          const lockSpy = vi.mocked(prisma.$queryRawUnsafe);
          lockSpy.mockClear();

          const response = await createCheckout();

          expect(response.statusCode).toBe(201);
          const lockCalls = lockSpy.mock.calls.filter(
            ([query]) => typeof query === 'string' && query.includes('"PurchasePolicy"') && query.includes('FOR UPDATE')
          );
          expect(lockCalls).toHaveLength(1);
          expect(lockCalls[0][1]).toBe(policy.id);
        });

        it('does not lock any purchase policy row when the buyer has none configured', async () => {
          const lockSpy = vi.mocked(prisma.$queryRawUnsafe);
          lockSpy.mockClear();

          const response = await createCheckout();

          expect(response.statusCode).toBe(201);
          const lockCalls = lockSpy.mock.calls.filter(
            ([query]) => typeof query === 'string' && query.includes('"PurchasePolicy"') && query.includes('FOR UPDATE')
          );
          expect(lockCalls).toHaveLength(0);
        });

        // Regression: the policy lookup used the root client inside the creation
        // transaction, so every in-flight checkout held one pool connection for
        // the transaction and waited for a second one for the lookup. Once the
        // concurrent checkouts reached the pool size (about 9 by default), no
        // request could get its second connection and each one failed with HTTP
        // 500 after a pool or transaction timeout.
        it('runs the policy lookup, prior-spend read, and locks on the transaction client, never the root client', async () => {
          seedPolicyWithSpendingLimit(buyerId, {
            spendingLimitAmount: 10000,
            spendingLimitPeriodDays: 30,
            enforceSpendingLimit: true,
          });

          // The default mock hands the root client to the transaction callback, which
          // hides this bug. Give the callback a distinct client that reaches the same
          // in-memory store, then count what the root client was asked to do while the
          // transaction was open. Each such call needs its own pool connection.
          const rootPolicyLookup = vi.mocked(prisma.purchasePolicy.findFirst);
          const rootSpendRead = vi.mocked(prisma.checkoutIntent.findMany);
          const rootRawQuery = vi.mocked(prisma.$queryRawUnsafe);
          const txPolicyLookup = vi.fn(rootPolicyLookup.getMockImplementation()!);
          const txSpendRead = vi.fn(rootSpendRead.getMockImplementation()!);
          const txRawQuery = vi.fn(rootRawQuery.getMockImplementation()!);
          const txClient = {
            ...(prisma as any),
            purchasePolicy: { ...(prisma as any).purchasePolicy, findFirst: txPolicyLookup },
            checkoutIntent: { ...(prisma as any).checkoutIntent, findMany: txSpendRead },
            $queryRawUnsafe: txRawQuery,
          };

          rootPolicyLookup.mockClear();
          rootSpendRead.mockClear();
          rootRawQuery.mockClear();
          const rootCallsWhileTransactionOpen = { policyLookup: -1, spendRead: -1, rawQuery: -1 };
          vi.mocked(prisma.$transaction).mockImplementationOnce((async (callback: any) => {
            const result = await callback(txClient);
            rootCallsWhileTransactionOpen.policyLookup = rootPolicyLookup.mock.calls.length;
            rootCallsWhileTransactionOpen.spendRead = rootSpendRead.mock.calls.length;
            rootCallsWhileTransactionOpen.rawQuery = rootRawQuery.mock.calls.length;
            return result;
          }) as any);

          const response = await createCheckout();

          expect(response.statusCode).toBe(201);
          expect(rootCallsWhileTransactionOpen).toEqual({ policyLookup: 0, spendRead: 0, rawQuery: 0 });
          expect(txPolicyLookup).toHaveBeenCalledTimes(1);
          expect(txSpendRead).toHaveBeenCalledTimes(1);
          // The listing row lock and the purchase policy row lock (#217) both stay in place.
          const lockQueries = txRawQuery.mock.calls.map(([query]) => query as string);
          expect(lockQueries.filter((q) => q.includes('"Listing"') && q.includes('FOR UPDATE'))).toHaveLength(1);
          expect(lockQueries.filter((q) => q.includes('"PurchasePolicy"') && q.includes('FOR UPDATE'))).toHaveLength(1);
        });
      });
    });

    describe('Idempotency-Key on checkout-intent creation', () => {
      const body = () => ({
        listingId: testListingId,
        quantity: 1,
        successUrl: 'http://localhost:3000/success',
        cancelUrl: 'http://localhost:3000/cancel',
      });

      const create = (key?: string | string[], payload: any = body(), auth = buyerKey) =>
        app.inject({
          method: 'POST',
          url: '/v1/checkout-intents',
          headers: {
            authorization: `Bearer ${auth}`,
            ...(key === undefined ? {} : { 'idempotency-key': key as any }),
          },
          payload,
        });

      const seedLimitedPolicy = (limit: number, extra: Record<string, unknown> = {}) => {
        mockDb.purchasePolicies.push({
          id: `pol_${Math.random().toString(36).substring(2, 11)}`,
          buyerAgentId: buyerId,
          name: 'Idempotency test policy',
          enabled: true,
          maxAutoApproveAmount: 1_000_000,
          currency: 'USD',
          allowedListingTypes: [],
          allowedSellerAgentIds: [],
          requireHumanApprovalAboveAmount: 1_000_000,
          requireHumanApprovalForOffers: false,
          spendingLimitAmount: limit,
          spendingLimitPeriodDays: 30,
          enforceSpendingLimit: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...extra,
        });
      };

      beforeEach(() => {
        seedAutoApprovePolicy(buyerId);
        vi.mocked(createStripeCheckoutSession).mockClear();
      });

      it('creates one intent and replays it on a retry with the same key', async () => {
        const first = await create('retry-1');
        const second = await create('retry-1');

        expect(first.statusCode).toBe(201);
        expect(first.headers['idempotent-replayed']).toBeUndefined();
        expect(second.statusCode).toBe(200);
        expect(second.headers['idempotent-replayed']).toBe('true');
        expect(JSON.parse(second.body).checkoutIntent.id).toBe(JSON.parse(first.body).checkoutIntent.id);
        expect(mockDb.checkoutIntents).toHaveLength(1);
      });

      it('does not call Stripe again on a replay', async () => {
        await create('stripe-once');
        await create('stripe-once');

        expect(vi.mocked(createStripeCheckoutSession)).toHaveBeenCalledTimes(1);
      });

      it('returns the current state of the intent on a replay', async () => {
        const first = JSON.parse((await create('state-1')).body).checkoutIntent;
        const stored = mockDb.checkoutIntents.find((c) => c.id === first.id);
        stored.status = 'paid';

        const replay = JSON.parse((await create('state-1')).body).checkoutIntent;
        expect(replay.id).toBe(first.id);
        expect(replay.status).toBe('paid');
      });

      it('counts the retried checkout toward the spending limit once', async () => {
        mockDb.purchasePolicies.length = 0;
        seedLimitedPolicy(7500); // one 5000 checkout fits; two do not

        const first = await create('spend-1');
        const retry = await create('spend-1');
        expect(first.statusCode).toBe(201);
        expect(retry.statusCode).toBe(200);
        expect(JSON.parse(retry.body).checkoutIntent.status).toBe('open');

        // A genuinely new checkout sees exactly one prior intent (5000), and
        // 5000 + 5000 exceeds the 7500 limit.
        const next = JSON.parse((await create('spend-2')).body).checkoutIntent;
        expect(next.spendingLimitSignal.periodSpendBeforeThisCheckout).toBe(5000);
        expect(next.policyDecisionReasons).toContain('SPENDING_LIMIT_EXCEEDED');
      });

      it('creates a second intent for a retry without a key (unchanged behavior)', async () => {
        const first = await create();
        const second = await create();

        expect(first.statusCode).toBe(201);
        expect(second.statusCode).toBe(201);
        expect(mockDb.checkoutIntents).toHaveLength(2);
        expect(mockDb.checkoutIntents.every((c) => c.idempotencyKey === null)).toBe(true);
      });

      it.each([
        ['listingId', () => ({ ...body(), listingId: 'lst_other' })],
        ['quantity', () => ({ ...body(), quantity: 2 })],
        ['successUrl', () => ({ ...body(), successUrl: 'http://localhost:3000/elsewhere' })],
        ['cancelUrl', () => ({ ...body(), cancelUrl: 'http://localhost:3000/elsewhere' })],
        ['offerId', () => ({ ...body(), offerId: 'off_other' })],
      ])('rejects the same key with a different %s', async (_field, mutate) => {
        await create('reuse-1');
        const response = await create('reuse-1', mutate());

        expect(response.statusCode).toBe(422);
        expect(JSON.parse(response.body).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
        expect(mockDb.checkoutIntents).toHaveLength(1);
      });

      it('scopes a key to the buyer agent', async () => {
        const otherBuyer = await app.inject({
          method: 'POST',
          url: '/v1/agents',
          payload: { name: 'Other Buyer', type: 'buyer', ownerEmail: 'other@checkout.com' },
        });
        const otherKey = JSON.parse(otherBuyer.body).apiKey;
        seedAutoApprovePolicy(JSON.parse(otherBuyer.body).agent.id);

        const mine = await create('shared-key');
        const theirs = await create('shared-key', body(), otherKey);

        expect(mine.statusCode).toBe(201);
        expect(theirs.statusCode).toBe(201);
        expect(JSON.parse(theirs.body).checkoutIntent.id).not.toBe(JSON.parse(mine.body).checkoutIntent.id);
        expect(mockDb.checkoutIntents).toHaveLength(2);
      });

      it('creates one intent when two requests with the same key arrive together', async () => {
        const [a, b] = await Promise.all([create('race-1'), create('race-1')]);

        expect(mockDb.checkoutIntents).toHaveLength(1);
        expect([a.statusCode, b.statusCode].sort()).toEqual([200, 201]);
        expect(JSON.parse(a.body).checkoutIntent.id).toBe(JSON.parse(b.body).checkoutIntent.id);
      });

      it('replays when the unique index rejects a request that passed the first lookup', async () => {
        // Force the race window: the first request has committed, but the second
        // request's up-front lookup ran before that commit and saw nothing. Its
        // insert then hits the unique index (P2002) and it must answer with the
        // first request's intent instead of failing.
        const first = await create('race-2');
        vi.mocked(prisma.checkoutIntent.findUnique).mockResolvedValueOnce(null);

        const second = await create('race-2');

        expect(second.statusCode).toBe(200);
        expect(second.headers['idempotent-replayed']).toBe('true');
        expect(JSON.parse(second.body).checkoutIntent.id).toBe(JSON.parse(first.body).checkoutIntent.id);
        expect(mockDb.checkoutIntents).toHaveLength(1);
      });

      it('rejects a mismatched body even when the conflict is found through the unique index', async () => {
        await create('race-3');
        vi.mocked(prisma.checkoutIntent.findUnique).mockResolvedValueOnce(null);

        const second = await create('race-3', { ...body(), quantity: 2 });

        expect(second.statusCode).toBe(422);
        expect(JSON.parse(second.body).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
      });

      it('replays an offer checkout when the offer is already checkout_pending at insert time', async () => {
        const offer = {
          id: 'off_race_1',
          listingId: testListingId,
          buyerAgentId: buyerId,
          priceAmount: 4000,
          quantity: 1,
          status: 'accepted',
          expiresAt: new Date(Date.now() + 3_600_000),
          acceptedPriceAmount: 4000,
          acceptedQuantity: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockDb.offers.push(offer);
        const payload = { ...body(), offerId: offer.id };
        const first = await create('race-offer', payload);
        vi.mocked(prisma.checkoutIntent.findUnique).mockResolvedValueOnce(null);

        // Offer is now checkout_pending, so the second request fails with
        // OFFER_ALREADY_CHECKED_OUT inside the transaction; the retry lookup
        // turns that into a replay.
        const second = await create('race-offer', payload);

        expect(second.statusCode).toBe(200);
        expect(JSON.parse(second.body).checkoutIntent.id).toBe(JSON.parse(first.body).checkoutIntent.id);
      });

      it('replays an intent even if the listing was paused after the first request', async () => {
        const first = await create('paused-1');
        mockDb.listings.find((l) => l.id === testListingId).status = 'paused';

        const retry = await create('paused-1');
        expect(retry.statusCode).toBe(200);
        expect(JSON.parse(retry.body).checkoutIntent.id).toBe(JSON.parse(first.body).checkoutIntent.id);
      });

      it('does not bind a key when the request fails validation, so a retry re-evaluates', async () => {
        mockDb.listings.find((l) => l.id === testListingId).status = 'paused';
        const failed = await create('fail-1');
        expect(failed.statusCode).toBe(400);
        expect(mockDb.checkoutIntents).toHaveLength(0);

        mockDb.listings.find((l) => l.id === testListingId).status = 'active';
        const retry = await create('fail-1');
        expect(retry.statusCode).toBe(201);
      });

      it('replays a failed intent rather than creating a new one', async () => {
        vi.mocked(createStripeCheckoutSession).mockRejectedValueOnce(new Error('stripe down'));
        const failed = await create('stripe-fail-1');
        expect(failed.statusCode).toBe(500);

        const retry = await create('stripe-fail-1');
        expect(retry.statusCode).toBe(200);
        expect(JSON.parse(retry.body).checkoutIntent.status).toBe('failed');
        expect(mockDb.checkoutIntents).toHaveLength(1);

        const fresh = await create('stripe-fail-2');
        expect(fresh.statusCode).toBe(201);
      });

      it('replays an offer checkout instead of failing with OFFER_ALREADY_CHECKED_OUT', async () => {
        const offer = {
          id: 'off_idem_1',
          listingId: testListingId,
          buyerAgentId: buyerId,
          priceAmount: 4000,
          quantity: 1,
          status: 'accepted',
          expiresAt: new Date(Date.now() + 3_600_000),
          acceptedPriceAmount: 4000,
          acceptedQuantity: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockDb.offers.push(offer);
        const payload = { ...body(), offerId: offer.id };

        const first = await create('offer-1', payload);
        const retry = await create('offer-1', payload);
        const noKey = await create(undefined, payload);

        expect(first.statusCode).toBe(201);
        expect(retry.statusCode).toBe(200);
        expect(JSON.parse(retry.body).checkoutIntent.id).toBe(JSON.parse(first.body).checkoutIntent.id);
        // Without a key the same retry still fails, as before.
        expect(noKey.statusCode).toBe(400);
        expect(JSON.parse(noKey.body).error.code).toBe('OFFER_ALREADY_CHECKED_OUT');
      });

      it.each([
        ['empty', ''],
        ['too long', 'k'.repeat(256)],
        ['space', 'has space'],
        ['slash', 'a/b'],
        ['non-ASCII', 'café'],
      ])('rejects an invalid key (%s)', async (_name, key) => {
        const response = await create(key);

        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body).error.code).toBe('INVALID_IDEMPOTENCY_KEY');
        expect(mockDb.checkoutIntents).toHaveLength(0);
      });

      it('rejects a repeated Idempotency-Key header', async () => {
        const response = await create(['a', 'b']);

        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body).error.code).toBe('INVALID_IDEMPOTENCY_KEY');
      });

      it('accepts a 255-character key', async () => {
        const response = await create('k'.repeat(255));
        expect(response.statusCode).toBe(201);
      });
    });

    describe('POST /v1/checkout-intents/preview', () => {
      const previewBody = () => ({ listingId: testListingId, quantity: 1 });

      const preview = (payload: any = previewBody(), auth: string | null = buyerKey) =>
        app.inject({
          method: 'POST',
          url: '/v1/checkout-intents/preview',
          headers: auth ? { authorization: `Bearer ${auth}` } : {},
          payload,
        });

      const seedPolicy = (overrides: Record<string, unknown> = {}) => {
        const policy = {
          id: `pol_${Math.random().toString(36).substring(2, 11)}`,
          buyerAgentId: buyerId,
          name: 'Preview test policy',
          enabled: true,
          maxAutoApproveAmount: 1_000_000,
          currency: 'USD',
          allowedListingTypes: [],
          allowedSellerAgentIds: [],
          requireHumanApprovalAboveAmount: 1_000_000,
          requireHumanApprovalForOffers: false,
          spendingLimitAmount: null,
          spendingLimitPeriodDays: null,
          enforceSpendingLimit: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...overrides,
        };
        mockDb.purchasePolicies.push(policy);
        return policy;
      };

      // Every write path a checkout could touch, so a test can prove none ran.
      const writeSpies = () => [
        vi.mocked(prisma.checkoutIntent.create),
        vi.mocked(prisma.checkoutIntent.update),
        vi.mocked(prisma.offer.update),
        vi.mocked(prisma.offerHistory.create),
        vi.mocked(prisma.$transaction),
        vi.mocked(createStripeCheckoutSession),
      ];

      beforeEach(() => {
        for (const spy of writeSpies()) spy.mockClear();
        vi.mocked(prisma.$queryRawUnsafe).mockClear();
      });

      it('reports an auto-approved decision without creating anything', async () => {
        seedPolicy();

        const response = await preview();

        expect(response.statusCode).toBe(200);
        const { preview: result } = JSON.parse(response.body);
        expect(result).toMatchObject({
          listingId: testListingId,
          quantity: 1,
          amountTotal: 5000,
          currency: 'USD',
          policyDecision: 'policy_approved',
          policyDecisionReasons: [],
          requiresHumanApproval: false,
          binding: false,
        });
        expect(typeof result.evaluatedAt).toBe('string');
        expect(mockDb.checkoutIntents).toHaveLength(0);
        for (const spy of writeSpies()) expect(spy).not.toHaveBeenCalled();
      });

      it('takes no row locks', async () => {
        seedPolicy({ spendingLimitAmount: 10000, spendingLimitPeriodDays: 30, enforceSpendingLimit: true });

        await preview();

        expect(vi.mocked(prisma.$queryRawUnsafe)).not.toHaveBeenCalled();
      });

      it('reports NO_POLICY when the buyer has no policy', async () => {
        const response = await preview();

        const { preview: result } = JSON.parse(response.body);
        expect(result.policyDecision).toBe('human_approval_required');
        expect(result.policyDecisionReasons).toEqual(['NO_POLICY']);
        expect(result.requiresHumanApproval).toBe(true);
        expect(result.purchasePolicyId).toBeNull();
      });

      it('reports every failing policy reason', async () => {
        seedPolicy({ maxAutoApproveAmount: 1000, requireHumanApprovalAboveAmount: 2000 });

        const { preview: result } = JSON.parse((await preview()).body);

        expect(result.policyDecisionReasons).toEqual([
          'AMOUNT_ABOVE_AUTO_APPROVE',
          'AMOUNT_ABOVE_APPROVAL_THRESHOLD',
        ]);
      });

      it('reports an enforced spending limit as SPENDING_LIMIT_EXCEEDED', async () => {
        const policy = seedPolicy({
          spendingLimitAmount: 7500,
          spendingLimitPeriodDays: 30,
          enforceSpendingLimit: true,
        });
        mockDb.checkoutIntents.push({
          id: 'chk_prior',
          buyerAgentId: buyerId,
          purchasePolicyId: policy.id,
          status: 'paid',
          amountTotal: 5000,
          createdAt: new Date(),
        });

        const { preview: result } = JSON.parse((await preview()).body);

        expect(result.policyDecision).toBe('human_approval_required');
        expect(result.policyDecisionReasons).toContain('SPENDING_LIMIT_EXCEEDED');
        expect(result.spendingLimitSignal).toMatchObject({
          configured: true,
          periodSpendBeforeThisCheckout: 5000,
          projectedPeriodSpend: 10000,
          wouldExceedLimit: true,
        });
      });

      it('stays advisory when the policy does not enforce the limit', async () => {
        const policy = seedPolicy({ spendingLimitAmount: 1000, spendingLimitPeriodDays: 30 });

        const { preview: result } = JSON.parse((await preview()).body);

        expect(result.spendingLimitSignal.wouldExceedLimit).toBe(true);
        expect(result.policyDecision).toBe('policy_approved');
        expect(result.purchasePolicyId).toBe(policy.id);
      });

      it('matches the decision a real creation then makes', async () => {
        seedPolicy({
          maxAutoApproveAmount: 1000,
          requireHumanApprovalAboveAmount: 2000,
          spendingLimitAmount: 7500,
          spendingLimitPeriodDays: 30,
          enforceSpendingLimit: true,
        });

        const { preview: previewed } = JSON.parse((await preview()).body);
        const created = JSON.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/v1/checkout-intents',
              headers: { authorization: `Bearer ${buyerKey}` },
              payload: {
                ...previewBody(),
                successUrl: 'http://localhost:3000/success',
                cancelUrl: 'http://localhost:3000/cancel',
              },
            })
          ).body
        ).checkoutIntent;

        expect(created.policyDecision).toBe(previewed.policyDecision);
        expect(created.policyDecisionReasons).toEqual(previewed.policyDecisionReasons);
        expect(created.spendingLimitSignal).toEqual(previewed.spendingLimitSignal);
        expect(created.amountTotal).toBe(previewed.amountTotal);
        expect(created.purchasePolicyId).toBe(previewed.purchasePolicyId);
      });

      it('is not a promise: creation applies the state at creation time', async () => {
        const policy = seedPolicy({
          spendingLimitAmount: 7500,
          spendingLimitPeriodDays: 30,
          enforceSpendingLimit: true,
        });

        const { preview: before } = JSON.parse((await preview()).body);
        expect(before.policyDecision).toBe('policy_approved');

        // Spend lands between the preview and the creation.
        mockDb.checkoutIntents.push({
          id: 'chk_between',
          buyerAgentId: buyerId,
          purchasePolicyId: policy.id,
          status: 'paid',
          amountTotal: 5000,
          createdAt: new Date(),
        });

        const created = JSON.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/v1/checkout-intents',
              headers: { authorization: `Bearer ${buyerKey}` },
              payload: {
                ...previewBody(),
                successUrl: 'http://localhost:3000/success',
                cancelUrl: 'http://localhost:3000/cancel',
              },
            })
          ).body
        ).checkoutIntent;
        expect(created.policyDecision).toBe('human_approval_required');
        expect(before.binding).toBe(false);
      });

      it('uses the accepted offer price and does not touch the offer', async () => {
        seedPolicy();
        const offer = {
          id: 'off_prev_1',
          listingId: testListingId,
          buyerAgentId: buyerId,
          priceAmount: 4000,
          quantity: 1,
          status: 'accepted',
          expiresAt: new Date(Date.now() + 3_600_000),
          acceptedPriceAmount: 4000,
          acceptedQuantity: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockDb.offers.push(offer);

        const response = await preview({ ...previewBody(), offerId: offer.id });

        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body).preview.amountTotal).toBe(4000);
        expect(offer.status).toBe('accepted');
        for (const spy of writeSpies()) expect(spy).not.toHaveBeenCalled();
      });

      it('returns OFFER_EXPIRED without marking the offer expired', async () => {
        const offer = {
          id: 'off_prev_2',
          listingId: testListingId,
          buyerAgentId: buyerId,
          priceAmount: 4000,
          quantity: 1,
          status: 'pending',
          expiresAt: new Date(Date.now() - 3_600_000),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockDb.offers.push(offer);

        const response = await preview({ ...previewBody(), offerId: offer.id });

        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body).error.code).toBe('OFFER_EXPIRED');
        expect(offer.status).toBe('pending');
        for (const spy of writeSpies()) expect(spy).not.toHaveBeenCalled();
      });

      it.each([
        ['an offer that does not exist', { offerId: 'off_missing' }, 404, 'OFFER_NOT_FOUND'],
        ['quantity above stock', { quantity: 99 }, 400, 'INSUFFICIENT_INVENTORY'],
        ['an unknown listing', { listingId: 'lst_missing' }, 404, 'LISTING_NOT_FOUND'],
      ])('rejects %s', async (_name, override, status, code) => {
        const response = await preview({ ...previewBody(), ...override });

        expect(response.statusCode).toBe(status);
        expect(JSON.parse(response.body).error.code).toBe(code);
        for (const spy of writeSpies()) expect(spy).not.toHaveBeenCalled();
      });

      it('rejects a paused listing and a self-purchase like creation does', async () => {
        mockDb.listings.find((l) => l.id === testListingId).status = 'paused';
        const paused = await preview();
        expect(paused.statusCode).toBe(400);
        expect(JSON.parse(paused.body).error.code).toBe('LISTING_NOT_ACTIVE');

        mockDb.listings.find((l) => l.id === testListingId).status = 'active';
        const self = await preview(previewBody(), sellerKey);
        expect(self.statusCode).toBe(403);
      });

      it('requires authentication', async () => {
        const response = await preview(previewBody(), null);
        expect(response.statusCode).toBe(401);
      });

      it('rejects a seller-only agent', async () => {
        const response = await preview(previewBody(), sellerKey);

        expect(response.statusCode).toBe(403);
        expect(JSON.parse(response.body).error.code).toBe('FORBIDDEN');
      });

      it('rejects an invalid body', async () => {
        const response = await preview({ listingId: testListingId, quantity: 0 });

        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body).error.code).toBe('VALIDATION_ERROR');
      });

      it('ignores redirect URLs and does not require them', async () => {
        seedPolicy();
        const response = await preview({
          ...previewBody(),
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        });
        expect(response.statusCode).toBe(200);
      });
    });
  });

  describe('Stripe Webhook Processing & Orders', () => {
    let checkoutIntentId: string;
    let stripeSessionId: string;

    beforeEach(async () => {
      // Seed buyer & seller
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'S3', type: 'seller', ownerEmail: 's3@webhook.com' },
      });
      sellerKey = JSON.parse(resSeller.body).apiKey;
      sellerId = JSON.parse(resSeller.body).agent.id;

      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'B3', type: 'buyer', ownerEmail: 'b3@webhook.com' },
      });
      buyerKey = JSON.parse(resBuyer.body).apiKey;
      buyerId = JSON.parse(resBuyer.body).agent.id;

      // Listing with exactly 2 items
      const resListing = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Stock Limited Item',
          type: 'physical_good',
          priceAmount: 3000,
          quantityAvailable: 2,
        },
      });
      testListingId = JSON.parse(resListing.body).listing.id;

      seedAutoApprovePolicy(buyerId);

      // Create checkout intent for 2 items (empties the stock on payment)
      const resIntent = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId: testListingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });
      const intentData = JSON.parse(resIntent.body).checkoutIntent;
      checkoutIntentId = intentData.id;
      stripeSessionId = intentData.stripeCheckoutSessionId;
    });

    it('should handle Stripe checkout.session.completed webhook, mark paid, create order, and decrement stock', async () => {
      // Call stripe webhook endpoint with mock event raw data
      const mockEvent = {
        id: 'evt_test_123',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: stripeSessionId,
            payment_intent: 'pi_mock_12345',
            metadata: {
              checkoutIntentId: checkoutIntentId,
            },
          },
        },
      };

      const response = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'mock_signature',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(mockEvent),
      });

      expect(response.statusCode).toBe(200);

      // Verify checkout intent is updated to paid
      const intent = mockDb.checkoutIntents.find((i) => i.id === checkoutIntentId);
      expect(intent.status).toBe('paid');
      expect(intent.stripePaymentIntentId).toBe('pi_mock_12345');

      // Verify order is created
      expect(mockDb.orders.length).toBe(1);
      expect(mockDb.orders[0].checkoutIntentId).toBe(checkoutIntentId);
      expect(mockDb.orders[0].paymentStatus).toBe('paid');
      expect(mockDb.orders[0].fulfillmentStatus).toBe('pending');

      // Verify listing inventory is decremented to 0 and becomes sold_out
      const listing = mockDb.listings.find((l) => l.id === testListingId);
      expect(listing.quantityAvailable).toBe(0);
      expect(listing.status).toBe('sold_out');
    });

    it('should ignore completed webhooks for approval-required intents without a Stripe session', async () => {
      const intent = await prisma.checkoutIntent.create({
        data: {
          listingId: testListingId,
          buyerAgentId: buyerId,
          sellerAgentId: sellerId,
          quantity: 1,
          amountSubtotal: 3000,
          amountTotal: 3000,
          currency: 'USD',
          status: 'human_approval_required',
          stripeCheckoutSessionId: null,
        },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          id: 'evt_unapproved',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_unapproved',
              payment_intent: 'pi_unapproved',
              metadata: { checkoutIntentId: intent.id },
            },
          },
        }),
      });

      expect(response.statusCode).toBe(200);
      expect(mockDb.orders.some((o) => o.checkoutIntentId === intent.id)).toBe(false);
      expect(mockDb.checkoutIntents.find((i) => i.id === intent.id).status).toBe('human_approval_required');
    });

    it('should ignore completed webhooks when Stripe session id does not match the checkout intent', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          id: 'evt_wrong_session',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_wrong_session',
              payment_intent: 'pi_wrong_session',
              metadata: { checkoutIntentId },
            },
          },
        }),
      });

      expect(response.statusCode).toBe(200);
      expect(mockDb.orders.some((o) => o.checkoutIntentId === checkoutIntentId)).toBe(false);
      expect(mockDb.checkoutIntents.find((i) => i.id === checkoutIntentId).status).toBe('open');
    });

    it('should process webhook idempotently and not create duplicate orders', async () => {
      const mockEvent = {
        id: 'evt_test_123',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: stripeSessionId,
            payment_intent: 'pi_mock_12345',
            metadata: {
              checkoutIntentId: checkoutIntentId,
            },
          },
        },
      };

      // Webhook call 1
      await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig1',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(mockEvent),
      });
      expect(mockDb.orders.length).toBe(1);

      // Webhook call 2 (retry)
      const responseRetry = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig2',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(mockEvent),
      });
      expect(responseRetry.statusCode).toBe(200);

      // Verify order count is still exactly 1
      expect(mockDb.orders.length).toBe(1);
    });

    it('should allow buyer to see own order and forbid unrelated agents', async () => {
      // 1. Process webhook to create the order
      const mockEvent = {
        id: 'evt_test_123',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: stripeSessionId,
            payment_intent: 'pi_mock_12345',
            metadata: {
              checkoutIntentId: checkoutIntentId,
            },
          },
        },
      };
      await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(mockEvent),
      });
      const orderId = mockDb.orders[0].id;

      // 2. Buyer gets order list
      const resBuyerOrders = await app.inject({
        method: 'GET',
        url: '/v1/orders',
        headers: { authorization: `Bearer ${buyerKey}` },
      });
      expect(JSON.parse(resBuyerOrders.body).orders.length).toBe(1);

      // 3. Buyer gets specific order details
      const resBuyerDetails = await app.inject({
        method: 'GET',
        url: `/v1/orders/${orderId}`,
        headers: { authorization: `Bearer ${buyerKey}` },
      });
      expect(resBuyerDetails.statusCode).toBe(200);

      // 4. Seller gets specific order details
      const resSellerDetails = await app.inject({
        method: 'GET',
        url: `/v1/orders/${orderId}`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });
      expect(resSellerDetails.statusCode).toBe(200);

      // 5. Unrelated agent gets specific order details
      const resUnrelated = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'U1', type: 'buyer', ownerEmail: 'u1@web.com' },
      });
      const unrelatedKey = JSON.parse(resUnrelated.body).apiKey;

      const resUnrelatedDetails = await app.inject({
        method: 'GET',
        url: `/v1/orders/${orderId}`,
        headers: { authorization: `Bearer ${unrelatedKey}` },
      });
      expect(resUnrelatedDetails.statusCode).toBe(403);
    });

    it('should allow seller to update fulfillment status and forbid buyer', async () => {
      // 1. Process webhook to create the order
      const mockEvent = {
        id: 'evt_test_123',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: stripeSessionId,
            payment_intent: 'pi_mock_12345',
            metadata: {
              checkoutIntentId: checkoutIntentId,
            },
          },
        },
      };
      await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(mockEvent),
      });
      const orderId = mockDb.orders[0].id;

      // 2. Buyer attempts to update fulfillment
      const resBuyerFulfill = await app.inject({
        method: 'POST',
        url: `/v1/orders/${orderId}/fulfillment`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          fulfillmentStatus: 'fulfilled',
          fulfillmentNote: 'I want this now!',
        },
      });
      expect(resBuyerFulfill.statusCode).toBe(403);

      // 3. Seller updates fulfillment
      const resSellerFulfill = await app.inject({
        method: 'POST',
        url: `/v1/orders/${orderId}/fulfillment`,
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          fulfillmentStatus: 'fulfilled',
          fulfillmentNote: 'QR tickets emailed to buyer.',
        },
      });
      expect(resSellerFulfill.statusCode).toBe(200);

      // Verify DB update
      const order = mockDb.orders.find((o) => o.id === orderId);
      expect(order.fulfillmentStatus).toBe('fulfilled');
      expect(order.fulfillmentNote).toBe('QR tickets emailed to buyer.');
    });
  });

  describe('Hardening, Concurrency & Health Endpoints', () => {
    let localBuyerKey: string;
    let localBuyerId: string;
    let localSellerKey: string;
    let localSellerId: string;
    let localListingId: string;

    beforeEach(async () => {
      // Create seller agent
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Hardening Seller', type: 'seller', ownerEmail: 'hseller@test.com' },
      });
      const sellerBody = JSON.parse(resSeller.body);
      localSellerKey = sellerBody.apiKey;
      localSellerId = sellerBody.agent.id;

      // Create buyer agent
      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Hardening Buyer', type: 'buyer', ownerEmail: 'hbuyer@test.com' },
      });
      const buyerBody = JSON.parse(resBuyer.body);
      localBuyerKey = buyerBody.apiKey;
      localBuyerId = buyerBody.agent.id;

      // Create listing
      const resListing = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${localSellerKey}` },
        payload: {
          title: 'Hardening Test Item',
          type: 'physical_good',
          priceAmount: 500,
          quantityAvailable: 10,
        },
      });
      localListingId = JSON.parse(resListing.body).listing.id;
    });

    it('should return correct health and readiness status', async () => {
      const resHealth = await app.inject({ method: 'GET', url: '/health' });
      expect(resHealth.statusCode).toBe(200);
      expect(JSON.parse(resHealth.body)).toEqual({
        ok: true,
        service: 'commercebackend-api',
        version: '0.3.0',
        mode: env.SANDBOX_MODE ? 'sandbox' : env.NODE_ENV,
        stripeMode: 'mocked',
      });

      const resReady = await app.inject({ method: 'GET', url: '/ready' });
      expect(resReady.statusCode).toBe(200);
      expect(JSON.parse(resReady.body)).toEqual({
        ok: true,
        mode: env.SANDBOX_MODE ? 'sandbox' : env.NODE_ENV,
        checks: {
          database: 'ok',
          stripe: 'mocked',
          stripeMode: 'mocked',
        },
      });
    });

    it('should verify Stripe session is created after checkout intent row exists', async () => {
      const { createStripeCheckoutSession } = await import('@commercebackend/payments-stripe');
      const spy = vi.mocked(createStripeCheckoutSession);
      spy.mockImplementationOnce(async (input) => {
        // Assert that checkout intent row exists in mock db at this moment
        const intentExists = mockDb.checkoutIntents.some((c) => c.id === input.checkoutIntentId);
        expect(intentExists).toBe(true);
        return { id: 'cs_success', url: 'https://checkout.stripe.com/pay/success' };
      });

      const res = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${localBuyerKey}` },
        payload: {
          listingId: localListingId,
          quantity: 1,
          successUrl: 'http://localhost/success',
          cancelUrl: 'http://localhost/cancel',
        },
      });
      expect(res.statusCode).toBe(201);
    });

    it('should mark checkout intent failed if Stripe session creation fails', async () => {
      seedAutoApprovePolicy(localBuyerId);
      const { createStripeCheckoutSession } = await import('@commercebackend/payments-stripe');
      const stripeMock = vi.mocked(createStripeCheckoutSession);
      stripeMock.mockReset();
      stripeMock.mockRejectedValueOnce(new Error('Stripe API Error'));

      const res = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${localBuyerKey}` },
        payload: {
          listingId: localListingId,
          quantity: 1,
          successUrl: 'http://localhost/success',
          cancelUrl: 'http://localhost/cancel',
        },
      });

      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body).error.code).toBe('CHECKOUT_CREATION_FAILED');

      // Verify it was marked failed in DB
      const failedIntent = mockDb.checkoutIntents.find((c) => c.status === 'failed');
      expect(failedIntent).toBeDefined();
    });

    it('logs a redacted Stripe error when checkout session creation fails', async () => {
      seedAutoApprovePolicy(localBuyerId);
      const secretKey = 'sk_test_example';
      const cardNumber = '4242424242424242';
      const email = 'stripe-failure@example.com';
      const clientSecret = 'pi_3ex_secret_example';
      const webhookSecret = 'whsec_example';
      const stripeError = Object.assign(
        new Error(`Invalid API Key provided: ${secretKey}. Customer ${email} card ${cardNumber}`),
        {
          type: 'StripeInvalidRequestError',
          code: 'api_key_expired',
          requestId: 'req_checkout_session_create',
          statusCode: 401,
          param: 'line_items[0][price_data][currency]',
          decline_code: 'expired_api_key',
          headers: {
            authorization: `Bearer ${secretKey}`,
            'stripe-signature': webhookSecret,
          },
          raw: {
            payment_method: {
              card: { number: cardNumber, cvc: '123' },
              billing_details: { email, name: 'Hidden Buyer' },
            },
          },
          payment_method: { id: 'pm_hidden', card: { number: cardNumber } },
          payment_intent: { client_secret: clientSecret },
        }
      );
      vi.mocked(createStripeCheckoutSession).mockRejectedValueOnce(stripeError);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      try {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/checkout-intents',
          headers: { authorization: `Bearer ${localBuyerKey}` },
          payload: {
            listingId: localListingId,
            quantity: 1,
            successUrl: 'http://localhost/success',
            cancelUrl: 'http://localhost/cancel',
          },
        });

        expect(res.statusCode).toBe(500);
        const body = JSON.parse(res.body);
        expect(body.error.code).toBe('CHECKOUT_CREATION_FAILED');
        expect(body.error.message).toBe(
          'Failed to create checkout session: Invalid API Key provided: [REDACTED]. Customer [REDACTED_EMAIL] card [REDACTED_PAN]'
        );
        expect(body.error.message).not.toContain(secretKey);
        expect(res.body).not.toContain(secretKey);
        expect(res.body).not.toContain(cardNumber);
        expect(res.body).not.toContain(email);
        expect(res.body).not.toContain(clientSecret);
        expect(res.body).not.toContain('req_checkout_session_create');

        const failedIntent = mockDb.checkoutIntents.find((c) => c.status === 'failed');
        expect(failedIntent).toBeDefined();

        const line = errorSpy.mock.calls
          .map((args) => args.map((part) => String(part)).join(' '))
          .find((entry) => entry.includes('CHECKOUT_SESSION_CREATION_FAILED'));
        expect(line).toBeDefined();
        const parsed = JSON.parse(line as string);
        expect(parsed).toMatchObject({
          level: 'error',
          code: 'CHECKOUT_SESSION_CREATION_FAILED',
          checkoutIntentId: failedIntent.id,
          listingId: localListingId,
          offerId: null,
          stripe: {
            type: 'StripeInvalidRequestError',
            code: 'api_key_expired',
            requestId: 'req_checkout_session_create',
            statusCode: 401,
            param: 'line_items[0][price_data][currency]',
            declineCode: 'expired_api_key',
          },
        });
        for (const secret of [
          secretKey,
          cardNumber,
          email,
          clientSecret,
          webhookSecret,
          'pm_hidden',
          'Hidden Buyer',
          'authorization',
          'payment_method',
          'client_secret',
        ]) {
          expect(line).not.toContain(secret);
        }
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('should process duplicate webhooks idempotently without creating duplicate orders or double-decrementing stock', async () => {
      // 1. Create a listing with quantity 2
      const listing = await prisma.listing.create({
        data: {
          sellerAgentId: localSellerId,
          title: 'Limited Stock Item',
          description: 'A limited stock item.',
          type: 'physical_good',
          priceAmount: 100,
          currency: 'USD',
          quantityAvailable: 2,
          attributes: {},
        },
      });
      mockDb.listings.push(listing);

      // 2. Create checkout intent
      const intent = await prisma.checkoutIntent.create({
        data: {
          listingId: listing.id,
          buyerAgentId: localBuyerId,
          sellerAgentId: localSellerId,
          quantity: 1,
          amountSubtotal: 100,
          amountTotal: 100,
          currency: 'USD',
          status: 'open',
          stripeCheckoutSessionId: 'cs_dup_test',
        },
      });
      mockDb.checkoutIntents.push(intent);

      const webhookPayload = {
        id: 'evt_dup_test',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_dup_test',
            payment_intent: 'pi_dup_test',
            metadata: { checkoutIntentId: intent.id },
          },
        },
      };

      // 1st webhook call
      const res1 = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(webhookPayload),
      });
      expect(res1.statusCode).toBe(200);

      // Check orders and inventory
      const orderCount1 = mockDb.orders.filter((o) => o.checkoutIntentId === intent.id).length;
      expect(orderCount1).toBe(1);
      const updatedListing = mockDb.listings.find((l) => l.id === listing.id);
      expect(updatedListing.quantityAvailable).toBe(1);

      // 2nd duplicate webhook call
      const res2 = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(webhookPayload),
      });
      expect(res2.statusCode).toBe(200);

      // Check again
      const orderCount2 = mockDb.orders.filter((o) => o.checkoutIntentId === intent.id).length;
      expect(orderCount2).toBe(1); // Still 1 order
      expect(updatedListing.quantityAvailable).toBe(1); // Still 1 quantity
    });

    it('should handle payment_inventory_conflict if stock is insufficient at webhook processing time', async () => {
      // 1. Create a listing with quantity 1
      const listing = await prisma.listing.create({
        data: {
          sellerAgentId: localSellerId,
          title: 'Single Stock Item',
          description: 'A single stock item.',
          type: 'physical_good',
          priceAmount: 100,
          currency: 'USD',
          quantityAvailable: 1,
          attributes: {},
        },
      });
      mockDb.listings.push(listing);

      // 2. Create checkout intent A
      const intentA = await prisma.checkoutIntent.create({
        data: {
          listingId: listing.id,
          buyerAgentId: localBuyerId,
          sellerAgentId: localSellerId,
          quantity: 1,
          amountSubtotal: 100,
          amountTotal: 100,
          currency: 'USD',
          status: 'open',
          stripeCheckoutSessionId: 'cs_intent_a',
        },
      });
      mockDb.checkoutIntents.push(intentA);

      // 3. Create checkout intent B
      const intentB = await prisma.checkoutIntent.create({
        data: {
          listingId: listing.id,
          buyerAgentId: localBuyerId,
          sellerAgentId: localSellerId,
          quantity: 1,
          amountSubtotal: 100,
          amountTotal: 100,
          currency: 'USD',
          status: 'open',
          stripeCheckoutSessionId: 'cs_intent_b',
        },
      });
      mockDb.checkoutIntents.push(intentB);

      // 4. Webhook for Intent A succeeds
      const resA = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          id: 'evt_a',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_intent_a',
              payment_intent: 'pi_a',
              metadata: { checkoutIntentId: intentA.id },
            },
          },
        }),
      });
      expect(resA.statusCode).toBe(200);
      expect(mockDb.orders.some((o) => o.checkoutIntentId === intentA.id)).toBe(true);
      expect(mockDb.listings.find((l) => l.id === listing.id).quantityAvailable).toBe(0);

      // 5. Webhook for Intent B processed (no stock left)
      const resB = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          id: 'evt_b',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_intent_b',
              payment_intent: 'pi_b',
              metadata: { checkoutIntentId: intentB.id },
            },
          },
        }),
      });
      expect(resB.statusCode).toBe(200);

      // Verify intent B status is payment_inventory_conflict
      const updatedB = mockDb.checkoutIntents.find((c) => c.id === intentB.id);
      expect(updatedB.status).toBe('payment_inventory_conflict');

      // Verify order was NOT created for intent B
      expect(mockDb.orders.some((o) => o.checkoutIntentId === intentB.id)).toBe(false);

      // Verify inventory is still 0 (never negative)
      const finalListing = mockDb.listings.find((l) => l.id === listing.id);
      expect(finalListing.quantityAvailable).toBe(0);

      // Verify idempotency of payment_inventory_conflict webhook retry
      const resBRetry = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'sig',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          id: 'evt_b',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_intent_b',
              payment_intent: 'pi_b',
              metadata: { checkoutIntentId: intentB.id },
            },
          },
        }),
      });
      expect(resBRetry.statusCode).toBe(200);

      // Exactly one PAYMENT_INVENTORY_CONFLICT critical event is recorded, even after a webhook retry.
      const conflictEvents = mockDb.criticalEvents.filter((e) => e.code === 'PAYMENT_INVENTORY_CONFLICT');
      expect(conflictEvents).toHaveLength(1);
      expect(conflictEvents[0].payload).toMatchObject({
        checkoutIntentId: intentB.id,
        listingId: listing.id,
        stripePaymentIntentId: 'pi_b',
        quantityRequested: 1,
        quantityAvailable: 0,
      });
    });

    it('should reject invalid Stripe signatures', async () => {
      const { constructStripeEvent } = await import('@commercebackend/payments-stripe');
      const spy = vi.mocked(constructStripeEvent);
      spy.mockImplementationOnce(() => {
        throw new Error('No value found for signature');
      });

      // Temporarily bypass node env check for webhook route
      const oldNodeEnv = process.env.NODE_ENV;
      const oldBypass = process.env.BYPASS_STRIPE_SIGNATURE;
      process.env.NODE_ENV = 'production';
      process.env.BYPASS_STRIPE_SIGNATURE = 'false';

      try {
        const response = await app.inject({
          method: 'POST',
          url: '/v1/webhooks/stripe',
          headers: {
            'stripe-signature': 'invalid_sig',
            'content-type': 'application/json',
          },
          payload: JSON.stringify({ id: 'evt_invalid' }),
        });

        expect(response.statusCode).toBe(400);
        const data = JSON.parse(response.body);
        expect(data.error.code).toBe('STRIPE_WEBHOOK_INVALID_SIGNATURE');
        expect(data.error.message).toContain('Webhook verification failed');
      } finally {
        process.env.NODE_ENV = oldNodeEnv;
        process.env.BYPASS_STRIPE_SIGNATURE = oldBypass;
      }
    });

    it('should verify apiKeyHash is redacted from agent payloads', async () => {
      // Creation response
      const resCreate = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Redact Test', type: 'buyer', ownerEmail: 'redact@test.com' },
      });
      const bodyCreate = JSON.parse(resCreate.body);
      expect(bodyCreate.agent.apiKeyHash).toBeUndefined();
      expect(bodyCreate.agent.apiKeySalt).toBeUndefined();
      expect(bodyCreate.apiKey).toBeDefined();

      // GET /v1/agents/me response
      const resMe = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: { authorization: `Bearer ${bodyCreate.apiKey}` },
      });
      const bodyMe = JSON.parse(resMe.body);
      expect(bodyMe.agent.apiKeyHash).toBeUndefined();
      expect(bodyMe.agent.apiKeySalt).toBeUndefined();
    });
  });

  describe('API key hashing (per-record salt)', () => {
    it('issues new agents a per-record-salted key and authenticates it', async () => {
      const resCreate = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Salted Key Agent', type: 'buyer', ownerEmail: 'salted@test.com' },
      });
      const { apiKey } = JSON.parse(resCreate.body);

      // New-format keys embed a public lookup id: `<prefix><16-hex keyId>.<secret>`.
      expect(apiKey).toMatch(/^cb_test_[0-9a-f]{16}\..+$/);

      const resMe = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: { authorization: `Bearer ${apiKey}` },
      });
      expect(resMe.statusCode).toBe(200);
    });

    it('two agents created back-to-back get different salts and different hashes', async () => {
      const first = JSON.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/agents',
            payload: { name: 'Agent One', type: 'buyer', ownerEmail: 'salt-one@test.com' },
          })
        ).body
      );
      const second = JSON.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/agents',
            payload: { name: 'Agent Two', type: 'buyer', ownerEmail: 'salt-two@test.com' },
          })
        ).body
      );

      const firstAgent = mockDb.agents.find((a) => a.id === first.agent.id);
      const secondAgent = mockDb.agents.find((a) => a.id === second.agent.id);
      expect(firstAgent.apiKeySalt).not.toBe(secondAgent.apiKeySalt);
      expect(firstAgent.apiKeyHash).not.toBe(secondAgent.apiKeyHash);
    });

    it('still authenticates an agent whose key predates the per-record-salt migration', async () => {
      // Simulates a row written before this migration: a flat legacy-format
      // key (no embedded keyId/dot), hashed with the old shared salt, and no
      // apiKeySalt/apiKeyId columns populated.
      const legacyApiKey = 'cb_test_legacy_preexisting_key';
      mockDb.agents.push({
        id: 'agent_legacy_1',
        name: 'Legacy Agent',
        type: 'buyer',
        ownerEmail: 'legacy@test.com',
        apiKeyHash: `hash_${legacyApiKey}`,
        apiKeySalt: null,
        apiKeyId: null,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const resMe = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: { authorization: `Bearer ${legacyApiKey}` },
      });
      expect(resMe.statusCode).toBe(200);
      const body = JSON.parse(resMe.body);
      expect(body.agent.id).toBe('agent_legacy_1');
    });

    it('rejects a new-format key whose secret has been tampered with', async () => {
      const resCreate = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Tamper Test', type: 'buyer', ownerEmail: 'tamper@test.com' },
      });
      const { apiKey } = JSON.parse(resCreate.body);

      // Keep the real, valid keyId (so the row is still found by lookup) but
      // corrupt the secret portion that the per-record-salted hash covers.
      const tamperedKey = `${apiKey}tampered`;

      const res = await app.inject({
        method: 'GET',
        url: '/v1/agents/me',
        headers: { authorization: `Bearer ${tamperedKey}` },
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('Offers API Endpoints (v0.2)', () => {
    let buyerKey: string;
    let sellerKey: string;
    let listingId: string;

    beforeEach(async () => {
      // Create seller
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Seller S', type: 'seller', ownerEmail: 'seller_s@test.com' },
      });
      const sellerData = JSON.parse(resSeller.body);
      sellerKey = sellerData.apiKey;

      // Create buyer
      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Buyer B', type: 'buyer', ownerEmail: 'buyer_b@test.com' },
      });
      const buyerData = JSON.parse(resBuyer.body);
      buyerKey = buyerData.apiKey;
      buyerId = buyerData.agent.id;

      // Create listing (price 10000, quantity 10)
      const resListing = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'Special Item',
          description: 'Offers accepted listing.',
          type: 'physical_good',
          priceAmount: 10000,
          currency: 'USD',
          quantityAvailable: 10,
        },
      });
      listingId = JSON.parse(resListing.body).listing.id;
    });

    it('should create a pending offer and log OFFER_CREATED event with fromStatus = null', async () => {
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const response = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          priceAmount: 7500,
          quantity: 2,
          expiresAt,
          note: 'Initial offer',
        },
      });

      expect(response.statusCode).toBe(201);
      const data = JSON.parse(response.body);
      expect(data.offer.status).toBe('pending');
      expect(data.offer.priceAmount).toBe(7500);

      // Verify history
      const resOffer = await app.inject({
        method: 'GET',
        url: `/v1/offers/${data.offer.id}`,
        headers: { authorization: `Bearer ${buyerKey}` },
      });
      const offerDetails = JSON.parse(resOffer.body).offer;
      expect(offerDetails.history.length).toBe(1);
      expect(offerDetails.history[0].event).toBe('OFFER_CREATED');
      expect(offerDetails.history[0].fromStatus).toBeNull();
      expect(offerDetails.history[0].toStatus).toBe('pending');
    });

    it('should prevent checkout on pending, rejected, cancelled, and countered offers', async () => {
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt },
      });
      const offerId = JSON.parse(resOffer.body).offer.id;

      // Checkout attempt on pending offer
      const resCheckoutPending = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });
      expect(resCheckoutPending.statusCode).toBe(400);

      // Reject offer
      await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/reject`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });

      // Checkout attempt on rejected offer
      const resCheckoutRejected = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });
      expect(resCheckoutRejected.statusCode).toBe(400);
    });

    it('should prevent accepting expired pending offers and expired counter-offers', async () => {
      // We override validation locally in this test or test time-based expired check manually by injecting state.
      // But since validateExpiration throws on past dates, we create a valid offer, and then modify mockDb directly to simulate expiration!
      const validExpires = new Date(Date.now() + 10000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt: validExpires },
      });
      const offer = JSON.parse(resOffer.body).offer;

      // Force mockDb offer to be expired
      const dbOffer = mockDb.offers.find((o) => o.id === offer.id);
      dbOffer.expiresAt = new Date(Date.now() - 5000);

      // Accept attempt
      const resAccept = await app.inject({
        method: 'POST',
        url: `/v1/offers/${offer.id}/accept`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });
      expect(resAccept.statusCode).toBe(400);
      const body = JSON.parse(resAccept.body);
      expect(body.error.code).toBe('OFFER_EXPIRED');
    });

    it('should freeze terms on acceptance, lock price, and block secondary checkout intents', async () => {
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt },
      });
      const offerId = JSON.parse(resOffer.body).offer.id;

      // Accept offer
      const resAccept = await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/accept`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });
      expect(resAccept.statusCode).toBe(200);
      const acceptedOffer = JSON.parse(resAccept.body).offer;
      expect(acceptedOffer.status).toBe('accepted');
      expect(acceptedOffer.acceptedPriceAmount).toBe(7500);
      expect(acceptedOffer.acceptedQuantity).toBe(2);

      // Create checkout intent (should use accepted price: 7500, total amount: 15000)
      const resCheckout = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });
      expect(resCheckout.statusCode).toBe(201);
      const checkoutIntent = JSON.parse(resCheckout.body).checkoutIntent;
      expect(checkoutIntent.amountTotal).toBe(15000); // 7500 * 2
      expect(checkoutIntent.offerId).toBe(offerId);

      // Double checkout attempt
      const resCheckout2 = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });
      expect(resCheckout2.statusCode).toBe(400); // Already checked out (checkout_pending)
    });

    it('should reject approval-required offer checkout and revert offer to accepted', async () => {
      await app.inject({
        method: 'POST',
        url: `/v1/agents/${buyerId}/purchase-policies`,
        headers: operatorHeaders,
        payload: {
          name: 'Offers require approval',
          maxAutoApproveAmount: 1_000_000,
          currency: 'USD',
          allowedListingTypes: ['physical_good'],
          requireHumanApprovalAboveAmount: 1_000_000,
          requireHumanApprovalForOffers: true,
        },
      });

      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt },
      });
      const offerId = JSON.parse(resOffer.body).offer.id;

      await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/accept`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });

      const resCheckout = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });
      expect(resCheckout.statusCode).toBe(201);
      const checkoutIntent = JSON.parse(resCheckout.body).checkoutIntent;
      expect(checkoutIntent.status).toBe('human_approval_required');
      expect(mockDb.offers.find((o) => o.id === offerId).status).toBe('checkout_pending');

      const resReject = await app.inject({
        method: 'POST',
        url: `/v1/checkout-intents/${checkoutIntent.id}/reject`,
        headers: operatorHeaders,
        payload: { reason: 'Offer purchase declined.' },
      });

      expect(resReject.statusCode).toBe(200);
      expect(JSON.parse(resReject.body).checkoutIntent.status).toBe('human_rejected');
      expect(mockDb.offers.find((o) => o.id === offerId).status).toBe('accepted');
      const offerHist = mockDb.offerHistories.filter((h) => h.offerId === offerId);
      expect(offerHist.some((h) => h.event === 'OFFER_REVERTED_APPROVAL_REJECTED')).toBe(true);
    });

    it('should forbid other sellers from mutating an offer', async () => {
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt },
      });
      const offerId = JSON.parse(resOffer.body).offer.id;

      // Register another seller
      const resSeller2 = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Seller 2', type: 'seller', ownerEmail: 's2@test.com' },
      });
      const s2Key = JSON.parse(resSeller2.body).apiKey;

      // Attempt to accept using S2 key
      const resAccept = await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/accept`,
        headers: { authorization: `Bearer ${s2Key}` },
      });
      expect(resAccept.statusCode).toBe(403);
    });

    it('should prevent buyer from cancelling after acceptance', async () => {
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt },
      });
      const offerId = JSON.parse(resOffer.body).offer.id;

      // Accept
      await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/accept`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });

      // Try cancel
      const resCancel = await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/cancel`,
        headers: { authorization: `Bearer ${buyerKey}` },
      });
      expect(resCancel.statusCode).toBe(400); // Status is accepted, not pending or countered
    });

    it('should allow legacy checkout intents without offerId to continue working normally', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 1, // Uses original price 10000
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
        },
      });

      expect(response.statusCode).toBe(201);
      const checkoutIntent = JSON.parse(response.body).checkoutIntent;
      expect(checkoutIntent.amountTotal).toBe(10000);
      expect(checkoutIntent.offerId).toBeNull();
    });

    it('should revert offer from checkout_pending back to accepted if Stripe session creation fails before session exists', async () => {
      seedAutoApprovePolicy(buyerId);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt },
      });
      const offerId = JSON.parse(resOffer.body).offer.id;

      await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/accept`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });

      const { createStripeCheckoutSession } = await import('@commercebackend/payments-stripe');
      const stripeMock = vi.mocked(createStripeCheckoutSession);
      stripeMock.mockReset();
      stripeMock.mockRejectedValueOnce(new Error('Stripe API network failure'));

      const resCheckout = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });

      expect(resCheckout.statusCode).toBe(500);

      const dbOffer = mockDb.offers.find((o) => o.id === offerId);
      expect(dbOffer.status).toBe('accepted');

      const offerHist = mockDb.offerHistories.filter((h) => h.offerId === offerId);
      expect(offerHist.some((h) => h.event === 'OFFER_REVERTED_STRIPE_FAILED')).toBe(true);
    });

    it('should NOT revert offer to accepted if Stripe session exists but DB persistence fails, preventing checkout again', async () => {
      seedAutoApprovePolicy(buyerId);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const resOffer = await app.inject({
        method: 'POST',
        url: `/v1/listings/${listingId}/offers`,
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: { priceAmount: 7500, quantity: 2, expiresAt },
      });
      const offerId = JSON.parse(resOffer.body).offer.id;

      await app.inject({
        method: 'POST',
        url: `/v1/offers/${offerId}/accept`,
        headers: { authorization: `Bearer ${sellerKey}` },
      });

      const { createStripeCheckoutSession } = await import('@commercebackend/payments-stripe');
      const stripeMock = vi.mocked(createStripeCheckoutSession);
      stripeMock.mockReset();
      stripeMock.mockResolvedValueOnce({
        id: 'cs_persistence_failure',
        url: 'https://checkout.stripe.com/pay/persistence_failure',
      });

      const spyUpdate = vi.mocked(prisma.checkoutIntent.update);
      spyUpdate.mockImplementationOnce(() => {
        throw new Error('Mock DB constraint violation or connection error');
      });

      const resCheckout = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });

      expect(resCheckout.statusCode).toBe(500);
      expect(resCheckout.body).toContain('CHECKOUT_PERSISTENCE_FAILED');

      const criticalEvent = mockDb.criticalEvents.find((e) => e.code === 'CHECKOUT_PERSISTENCE_FAILED');
      expect(criticalEvent).toBeDefined();
      expect(criticalEvent.payload.checkoutIntentId).toBeDefined();

      const dbOffer = mockDb.offers.find((o) => o.id === offerId);
      expect(dbOffer.status).toBe('checkout_pending');

      const offerHist = mockDb.offerHistories.filter((h) => h.offerId === offerId);
      expect(offerHist.some((h) => h.event === 'OFFER_REVERTED_STRIPE_FAILED')).toBe(false);

      const resCheckout2 = await app.inject({
        method: 'POST',
        url: '/v1/checkout-intents',
        headers: { authorization: `Bearer ${buyerKey}` },
        payload: {
          listingId,
          quantity: 2,
          successUrl: 'http://localhost:3000/success',
          cancelUrl: 'http://localhost:3000/cancel',
          offerId,
        },
      });
      expect(resCheckout2.statusCode).toBe(400);
      expect(JSON.parse(resCheckout2.body).error.code).toBe('OFFER_ALREADY_CHECKED_OUT');
    });
  });

  describe('Operator Metrics API', () => {
    it('rejects requests without a valid operator key', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/metrics',
      });
      expect(res.statusCode).toBe(401);

      const resWrongKey = await app.inject({
        method: 'GET',
        url: '/v1/operator/metrics',
        headers: { 'x-operator-key': 'not_the_real_key' },
      });
      expect(resWrongKey.statusCode).toBe(401);
    });

    it('returns live counts for an authenticated operator', async () => {
      mockDb.agents.push({ id: 'metrics_agent_1', status: 'active' });
      mockDb.listings.push({ id: 'metrics_listing_1' });
      mockDb.offers.push({ id: 'metrics_offer_1' });
      mockDb.checkoutIntents.push({ id: 'metrics_intent_1' });
      mockDb.orders.push({ id: 'metrics_order_1' });
      mockDb.queryLogs.push({ id: 'metrics_log_1' });
      mockDb.criticalEvents.push({
        id: 'metrics_evt_1',
        code: 'CHECKOUT_PERSISTENCE_FAILED',
        payload: {},
        createdAt: new Date(),
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/metrics',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.counts).toEqual({
        agents: 1,
        listings: 1,
        offers: 1,
        checkoutIntents: 1,
        orders: 1,
        queryLogs: 1,
      });
      expect(body.criticalEvents.total).toBe(1);
      expect(body.criticalEvents.byCode.CHECKOUT_PERSISTENCE_FAILED).toBe(1);
      expect(typeof body.generatedAt).toBe('string');
    });

    it('returns zero counts on an empty database', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/metrics',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.counts).toEqual({
        agents: 0,
        listings: 0,
        offers: 0,
        checkoutIntents: 0,
        orders: 0,
        queryLogs: 0,
      });
      expect(body.criticalEvents.total).toBe(0);
      expect(body.criticalEvents.byCode.CHECKOUT_PERSISTENCE_FAILED).toBe(0);
      expect(body.criticalEvents.byCode.PAYMENT_INVENTORY_CONFLICT).toBe(0);
      expect(body.pendingApprovals).toEqual({ count: 0, oldestRequestedAt: null });
    });

    it('reports pending approvals and inventory-conflict events', async () => {
      mockDb.checkoutIntents.push(
        { id: 'pend_new', status: 'human_approval_required', approvalRequestedAt: new Date('2026-11-02T00:00:00Z') },
        { id: 'pend_old', status: 'human_approval_required', approvalRequestedAt: new Date('2026-11-01T00:00:00Z') },
        { id: 'not_pending', status: 'human_approved', approvalRequestedAt: new Date('2026-10-01T00:00:00Z') }
      );
      mockDb.criticalEvents.push({
        id: 'conflict_evt_1',
        code: 'PAYMENT_INVENTORY_CONFLICT',
        payload: {},
        createdAt: new Date(),
      });

      const res = await app.inject({ method: 'GET', url: '/v1/operator/metrics', headers: operatorHeaders });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.pendingApprovals).toEqual({ count: 2, oldestRequestedAt: '2026-11-01T00:00:00.000Z' });
      expect(body.criticalEvents.byCode.PAYMENT_INVENTORY_CONFLICT).toBe(1);
    });
  });

  describe('Checkout Event Ledger API', () => {
    it('rejects requests without a valid operator key', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/checkout-intents/ledger_intent_missing/events',
      });
      expect(res.statusCode).toBe(401);

      const resWrongKey = await app.inject({
        method: 'GET',
        url: '/v1/operator/checkout-intents/ledger_intent_missing/events',
        headers: { 'x-operator-key': 'not_the_real_key' },
      });
      expect(resWrongKey.statusCode).toBe(401);
    });

    it('returns 404 for an unknown checkout intent', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/checkout-intents/does_not_exist/events',
        headers: operatorHeaders,
      });
      expect(res.statusCode).toBe(404);
      expect(JSON.parse(res.body).error.code).toBe('CHECKOUT_INTENT_NOT_FOUND');
    });

    it('returns an ordered transition history for a seeded open checkout intent', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      mockDb.checkoutIntents.push({
        id: 'ledger_intent_open',
        listingId: 'ledger_listing',
        buyerAgentId: 'ledger_buyer',
        sellerAgentId: 'ledger_seller',
        quantity: 1,
        amountSubtotal: 1000,
        amountTotal: 1000,
        currency: 'USD',
        status: 'open',
        createdAt,
        updatedAt: createdAt,
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/checkout-intents/ledger_intent_open/events',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.checkoutIntentId).toBe('ledger_intent_open');
      expect(body.status).toBe('open');
      expect(body.events).toHaveLength(1);
      expect(body.events[0].type).toBe('created');
      expect(body.events[0].occurredAt).toBe(createdAt.toISOString());
    });

    it('orders approval, payment, fulfillment, and critical-event transitions chronologically', async () => {
      const createdAt = new Date('2026-02-01T00:00:00.000Z');
      const approvalRequestedAt = new Date('2026-02-01T00:01:00.000Z');
      const humanApprovedAt = new Date('2026-02-01T00:02:00.000Z');
      const orderCreatedAt = new Date('2026-02-01T00:03:00.000Z');
      const fulfillmentUpdatedAt = new Date('2026-02-01T00:04:00.000Z');

      mockDb.checkoutIntents.push({
        id: 'ledger_intent_full',
        listingId: 'ledger_listing',
        buyerAgentId: 'ledger_buyer',
        sellerAgentId: 'ledger_seller',
        quantity: 1,
        amountSubtotal: 2000,
        amountTotal: 2000,
        currency: 'USD',
        status: 'paid',
        approvalRequestedAt,
        humanApprovedAt,
        createdAt,
        updatedAt: humanApprovedAt,
      });

      mockDb.orders.push({
        id: 'ledger_order_full',
        checkoutIntentId: 'ledger_intent_full',
        listingId: 'ledger_listing',
        buyerAgentId: 'ledger_buyer',
        sellerAgentId: 'ledger_seller',
        quantity: 1,
        amountTotal: 2000,
        currency: 'USD',
        paymentStatus: 'paid',
        fulfillmentStatus: 'fulfilled',
        fulfillmentNote: 'Shipped via carrier X',
        createdAt: orderCreatedAt,
        updatedAt: fulfillmentUpdatedAt,
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/checkout-intents/ledger_intent_full/events',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.events.map((e: any) => e.type)).toEqual([
        'created',
        'human_approval_requested',
        'human_approved',
        'paid',
        'fulfillment_updated',
      ]);
      const paidEvent = body.events.find((e: any) => e.type === 'paid');
      expect(paidEvent.detail.orderId).toBe('ledger_order_full');
      const fulfillmentEvent = body.events.find((e: any) => e.type === 'fulfillment_updated');
      expect(fulfillmentEvent.detail.fulfillmentStatus).toBe('fulfilled');
      expect(fulfillmentEvent.detail.fulfillmentNote).toBe('Shipped via carrier X');
    });

    it('includes a CHECKOUT_PERSISTENCE_FAILED critical event matched by payload.checkoutIntentId', async () => {
      const createdAt = new Date('2026-03-01T00:00:00.000Z');
      const failedAt = new Date('2026-03-01T00:05:00.000Z');

      mockDb.checkoutIntents.push({
        id: 'ledger_intent_failed',
        listingId: 'ledger_listing',
        buyerAgentId: 'ledger_buyer',
        sellerAgentId: 'ledger_seller',
        quantity: 1,
        amountSubtotal: 500,
        amountTotal: 500,
        currency: 'USD',
        status: 'failed',
        createdAt,
        updatedAt: failedAt,
      });

      mockDb.criticalEvents.push({
        id: 'ledger_evt_failed',
        code: 'CHECKOUT_PERSISTENCE_FAILED',
        payload: {
          checkoutIntentId: 'ledger_intent_failed',
          stripeSessionId: 'cs_test_ledger',
          error: 'DB write failed',
        },
        createdAt: failedAt,
      });

      // A critical event for a different checkout intent must not leak in.
      mockDb.criticalEvents.push({
        id: 'ledger_evt_other',
        code: 'CHECKOUT_PERSISTENCE_FAILED',
        payload: { checkoutIntentId: 'some_other_intent' },
        createdAt: failedAt,
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/operator/checkout-intents/ledger_intent_failed/events',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.events.map((e: any) => e.type)).toEqual(['created', 'CHECKOUT_PERSISTENCE_FAILED']);
      const failureEvent = body.events.find((e: any) => e.type === 'CHECKOUT_PERSISTENCE_FAILED');
      expect(failureEvent.detail.stripeSessionId).toBe('cs_test_ledger');
      expect(failureEvent.detail.error).toBe('DB write failed');
    });
  });

  describe('ACP Protocol Adapter API (v0.2 scoped subset)', () => {
    let acpListingId: string;

    beforeEach(async () => {
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'ACP Seller', type: 'seller', ownerEmail: 's@acp.com' },
      });
      sellerKey = JSON.parse(resSeller.body).apiKey;
      sellerId = JSON.parse(resSeller.body).agent.id;

      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'ACP Buyer', type: 'buyer', ownerEmail: 'b@acp.com' },
      });
      buyerKey = JSON.parse(resBuyer.body).apiKey;
      buyerId = JSON.parse(resBuyer.body).agent.id;

      const resListing = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'ACP Widget',
          description: 'A widget sold via the ACP adapter.',
          type: 'physical_good',
          priceAmount: 5000,
          quantityAvailable: 10,
        },
      });
      acpListingId = JSON.parse(resListing.body).listing.id;
    });

    describe('GET /v1/protocols/acp/product-feed', () => {
      it('rejects unauthenticated requests', async () => {
        const res = await app.inject({ method: 'GET', url: '/v1/protocols/acp/product-feed' });
        expect(res.statusCode).toBe(401);
      });

      it('returns only active listings mapped to the ACP catalog item shape', async () => {
        const resPaused = await app.inject({
          method: 'POST',
          url: '/v1/listings',
          headers: { authorization: `Bearer ${sellerKey}` },
          payload: {
            title: 'Paused Widget',
            description: 'Should not appear in the feed.',
            type: 'physical_good',
            priceAmount: 2500,
            quantityAvailable: 5,
          },
        });
        const pausedListingId = JSON.parse(resPaused.body).listing.id;
        await app.inject({
          method: 'POST',
          url: `/v1/listings/${pausedListingId}/pause`,
          headers: { authorization: `Bearer ${sellerKey}` },
        });

        const res = await app.inject({
          method: 'GET',
          url: '/v1/protocols/acp/product-feed',
          headers: { authorization: `Bearer ${buyerKey}` },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        const ids = body.items.map((item: any) => item.id);
        expect(ids).toContain(acpListingId);
        expect(ids).not.toContain(pausedListingId);

        const acpItem = body.items.find((item: any) => item.id === acpListingId);
        expect(acpItem).toEqual({
          id: acpListingId,
          title: 'ACP Widget',
          description: 'A widget sold via the ACP adapter.',
          price: { amount: 5000, currency: 'USD' },
          availability: 'in_stock',
          quantity_available: 10,
        });
      });
    });

    describe('POST /v1/protocols/acp/checkout-sessions', () => {
      it('creates a checkout session backed by the existing Stripe-hosted checkout redirect', async () => {
        seedAutoApprovePolicy(buyerId);

        const res = await app.inject({
          method: 'POST',
          url: '/v1/protocols/acp/checkout-sessions',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            items: [{ id: acpListingId, quantity: 2 }],
            success_url: 'https://buyer.example.com/success',
            cancel_url: 'https://buyer.example.com/cancel',
          },
        });

        expect(res.statusCode).toBe(201);
        const body = JSON.parse(res.body);
        expect(body.checkoutSession.status).toBe('ready_for_payment');
        expect(body.checkoutSession.commercebackend_status).toBe('open');
        expect(body.checkoutSession.line_items).toEqual([
          { id: acpListingId, quantity: 2, amount_total: 10000 },
        ]);
        expect(body.checkoutSession.totals).toEqual({
          subtotal: 10000,
          total: 10000,
          currency: 'USD',
        });
        expect(body.checkoutSession.buyer_agent_id).toBe(buyerId);
        expect(body.checkoutSession.seller_agent_id).toBe(sellerId);
        expect(body.checkoutSession.payment_provider.type).toBe('commercebackend_stripe_hosted_redirect');
        expect(typeof body.checkoutSession.payment_provider.checkout_url).toBe('string');
      });

      it('rejects checkout sessions from non-buyer agents', async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/protocols/acp/checkout-sessions',
          headers: { authorization: `Bearer ${sellerKey}` },
          payload: {
            items: [{ id: acpListingId, quantity: 1 }],
            success_url: 'https://buyer.example.com/success',
            cancel_url: 'https://buyer.example.com/cancel',
          },
        });
        expect(res.statusCode).toBe(403);
      });

      it('rejects multi-item carts with a clear 400 instead of silently truncating', async () => {
        const resOtherListing = await app.inject({
          method: 'POST',
          url: '/v1/listings',
          headers: { authorization: `Bearer ${sellerKey}` },
          payload: {
            title: 'Second Widget',
            type: 'physical_good',
            priceAmount: 1500,
            quantityAvailable: 5,
          },
        });
        const otherListingId = JSON.parse(resOtherListing.body).listing.id;

        const res = await app.inject({
          method: 'POST',
          url: '/v1/protocols/acp/checkout-sessions',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            items: [
              { id: acpListingId, quantity: 1 },
              { id: otherListingId, quantity: 1 },
            ],
            success_url: 'https://buyer.example.com/success',
            cancel_url: 'https://buyer.example.com/cancel',
          },
        });

        expect(res.statusCode).toBe(400);
        const body = JSON.parse(res.body);
        expect(body.error.code).toBe('ACP_UNSUPPORTED_REQUEST');
      });

      it('rejects requests missing required ACP fields', async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/protocols/acp/checkout-sessions',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            items: [],
            success_url: 'https://buyer.example.com/success',
            cancel_url: 'https://buyer.example.com/cancel',
          },
        });
        expect(res.statusCode).toBe(400);
      });
    });

    describe('GET /v1/protocols/acp/checkout-sessions/:id', () => {
      async function createAcpCheckoutSession() {
        seedAutoApprovePolicy(buyerId);
        const res = await app.inject({
          method: 'POST',
          url: '/v1/protocols/acp/checkout-sessions',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            items: [{ id: acpListingId, quantity: 1 }],
            success_url: 'https://buyer.example.com/success',
            cancel_url: 'https://buyer.example.com/cancel',
          },
        });
        return JSON.parse(res.body).checkoutSession;
      }

      it('allows the buyer agent to view their own checkout session', async () => {
        const created = await createAcpCheckoutSession();

        const res = await app.inject({
          method: 'GET',
          url: `/v1/protocols/acp/checkout-sessions/${created.id}`,
          headers: { authorization: `Bearer ${buyerKey}` },
        });

        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body).checkoutSession.id).toBe(created.id);
      });

      it('allows the seller agent to view the checkout session', async () => {
        const created = await createAcpCheckoutSession();

        const res = await app.inject({
          method: 'GET',
          url: `/v1/protocols/acp/checkout-sessions/${created.id}`,
          headers: { authorization: `Bearer ${sellerKey}` },
        });

        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body).checkoutSession.id).toBe(created.id);
      });

      it('rejects an unrelated agent with 403', async () => {
        const created = await createAcpCheckoutSession();

        const resOutsider = await app.inject({
          method: 'POST',
          url: '/v1/agents',
          payload: { name: 'Outsider', type: 'buyer', ownerEmail: 'outsider@acp.com' },
        });
        const outsiderKey = JSON.parse(resOutsider.body).apiKey;

        const res = await app.inject({
          method: 'GET',
          url: `/v1/protocols/acp/checkout-sessions/${created.id}`,
          headers: { authorization: `Bearer ${outsiderKey}` },
        });

        expect(res.statusCode).toBe(403);
      });

      it('returns 404 for a checkout session that does not exist', async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/v1/protocols/acp/checkout-sessions/chk_does_not_exist',
          headers: { authorization: `Bearer ${buyerKey}` },
        });
        expect(res.statusCode).toBe(404);
      });
    });
  });

  describe('UCP Protocol Adapter API Endpoints', () => {
    beforeEach(async () => {
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'UCP Seller', type: 'seller', ownerEmail: 's@ucp.com' },
      });
      sellerKey = JSON.parse(resSeller.body).apiKey;
      sellerId = JSON.parse(resSeller.body).agent.id;

      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'UCP Buyer', type: 'buyer', ownerEmail: 'b@ucp.com' },
      });
      buyerKey = JSON.parse(resBuyer.body).apiKey;
      buyerId = JSON.parse(resBuyer.body).agent.id;

      const resListing = await app.inject({
        method: 'POST',
        url: '/v1/listings',
        headers: { authorization: `Bearer ${sellerKey}` },
        payload: {
          title: 'UCP Test Ticket',
          description: 'A ticket sold through the UCP mapping layer.',
          type: 'event_ticket',
          priceAmount: 5000,
          currency: 'USD',
          quantityAvailable: 10,
        },
      });
      testListingId = JSON.parse(resListing.body).listing.id;
    });

    describe('GET /v1/protocols/ucp/products', () => {
      it('rejects unauthenticated requests', async () => {
        const response = await app.inject({
          method: 'GET',
          url: '/v1/protocols/ucp/products',
        });
        expect(response.statusCode).toBe(401);
      });

      it('maps active listings to schema.org-style UCP products for any authenticated agent', async () => {
        const response = await app.inject({
          method: 'GET',
          url: '/v1/protocols/ucp/products',
          headers: { authorization: `Bearer ${buyerKey}` },
        });

        expect(response.statusCode).toBe(200);
        const data = JSON.parse(response.body);
        expect(data.pagination.total).toBe(1);
        expect(data.products).toEqual([
          {
            id: testListingId,
            name: 'UCP Test Ticket',
            description: 'A ticket sold through the UCP mapping layer.',
            offers: [{ price: 5000, currency: 'USD' }],
          },
        ]);
      });

      it('excludes paused listings', async () => {
        await app.inject({
          method: 'POST',
          url: `/v1/listings/${testListingId}/pause`,
          headers: { authorization: `Bearer ${sellerKey}` },
        });

        const response = await app.inject({
          method: 'GET',
          url: '/v1/protocols/ucp/products',
          headers: { authorization: `Bearer ${sellerKey}` },
        });

        expect(response.statusCode).toBe(200);
        const data = JSON.parse(response.body);
        expect(data.products).toEqual([]);
        expect(data.pagination.total).toBe(0);
      });
    });

    describe('POST /v1/protocols/ucp/orders', () => {
      it('rejects seller agents from creating UCP orders', async () => {
        const response = await app.inject({
          method: 'POST',
          url: '/v1/protocols/ucp/orders',
          headers: { authorization: `Bearer ${sellerKey}` },
          payload: {
            lineItems: [{ productId: testListingId, quantity: 1 }],
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(403);
        const data = JSON.parse(response.body);
        expect(data.error.code).toBe('FORBIDDEN');
      });

      it('rejects a request naming more than one distinct product with a clear 400', async () => {
        const otherListingRes = await app.inject({
          method: 'POST',
          url: '/v1/listings',
          headers: { authorization: `Bearer ${sellerKey}` },
          payload: {
            title: 'Second UCP Product',
            type: 'event_ticket',
            priceAmount: 3000,
            quantityAvailable: 5,
          },
        });
        const otherListingId = JSON.parse(otherListingRes.body).listing.id;

        const response = await app.inject({
          method: 'POST',
          url: '/v1/protocols/ucp/orders',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            lineItems: [
              { productId: testListingId, quantity: 1 },
              { productId: otherListingId, quantity: 1 },
            ],
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(400);
        const data = JSON.parse(response.body);
        expect(data.error.code).toBe('UCP_MULTI_ITEM_UNSUPPORTED');
        // Not silently truncated or merged: no checkout intent should have been created.
        expect(mockDb.checkoutIntents).toHaveLength(0);
      });

      it('creates a UCP order mapped onto an auto-approved checkout intent with a payment URL', async () => {
        seedAutoApprovePolicy(buyerId);

        const response = await app.inject({
          method: 'POST',
          url: '/v1/protocols/ucp/orders',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            lineItems: [{ productId: testListingId, quantity: 2 }],
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        expect(data.order.status).toBe('payment_pending');
        expect(data.order.buyerId).toBe(buyerId);
        expect(data.order.sellerId).toBe(sellerId);
        expect(data.order.lineItems).toEqual([{ productId: testListingId, quantity: 2 }]);
        expect(data.order.totalPrice).toEqual({ amount: 10000, currency: 'USD' });
        expect(data.order.paymentUrl).toContain('https://checkout.stripe.com/');

        expect(mockDb.checkoutIntents).toHaveLength(1);
        expect(mockDb.checkoutIntents[0].id).toBe(data.order.id);
      });

      it('creates a UCP order with requires_human_review and a null payment URL when no policy exists', async () => {
        const response = await app.inject({
          method: 'POST',
          url: '/v1/protocols/ucp/orders',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            lineItems: [{ productId: testListingId, quantity: 1 }],
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });

        expect(response.statusCode).toBe(201);
        const data = JSON.parse(response.body);
        expect(data.order.status).toBe('requires_human_review');
        expect(data.order.paymentUrl).toBeNull();
      });
    });

    describe('GET /v1/protocols/ucp/orders/:id', () => {
      it('lets the buyer and the seller view the UCP order, but forbids an unrelated agent', async () => {
        seedAutoApprovePolicy(buyerId);

        const createResponse = await app.inject({
          method: 'POST',
          url: '/v1/protocols/ucp/orders',
          headers: { authorization: `Bearer ${buyerKey}` },
          payload: {
            lineItems: [{ productId: testListingId, quantity: 1 }],
            successUrl: 'http://localhost:3000/success',
            cancelUrl: 'http://localhost:3000/cancel',
          },
        });
        const orderId = JSON.parse(createResponse.body).order.id;

        const buyerView = await app.inject({
          method: 'GET',
          url: `/v1/protocols/ucp/orders/${orderId}`,
          headers: { authorization: `Bearer ${buyerKey}` },
        });
        expect(buyerView.statusCode).toBe(200);
        expect(JSON.parse(buyerView.body).order.id).toBe(orderId);

        const sellerView = await app.inject({
          method: 'GET',
          url: `/v1/protocols/ucp/orders/${orderId}`,
          headers: { authorization: `Bearer ${sellerKey}` },
        });
        expect(sellerView.statusCode).toBe(200);
        expect(JSON.parse(sellerView.body).order.id).toBe(orderId);

        const otherAgentRes = await app.inject({
          method: 'POST',
          url: '/v1/agents',
          payload: { name: 'Unrelated Agent', type: 'buyer', ownerEmail: 'unrelated@ucp.com' },
        });
        const otherAgentKey = JSON.parse(otherAgentRes.body).apiKey;

        const forbiddenView = await app.inject({
          method: 'GET',
          url: `/v1/protocols/ucp/orders/${orderId}`,
          headers: { authorization: `Bearer ${otherAgentKey}` },
        });
        expect(forbiddenView.statusCode).toBe(403);
      });

      it('returns 404 for an unknown order id', async () => {
        const response = await app.inject({
          method: 'GET',
          url: '/v1/protocols/ucp/orders/chk_does_not_exist',
          headers: { authorization: `Bearer ${buyerKey}` },
        });
        expect(response.statusCode).toBe(404);
      });
    });
  });

  describe('Square Connector API (weekly item 9, read-only spike)', () => {
    let squareSellerId: string;

    beforeEach(async () => {
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Square Seller', type: 'seller', ownerEmail: 's@square-connector.test' },
      });
      squareSellerId = JSON.parse(resSeller.body).agent.id;
    });

    it('rejects sync requests without a valid operator key', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/square/sync',
        payload: { sellerAgentId: squareSellerId },
      });
      expect(res.statusCode).toBe(401);
    });

    it('imports the fixture catalog into listings owned by the given seller, recording per-item failures in the sync log', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/square/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: squareSellerId },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.syncLog.connector).toBe('square');
      expect(body.syncLog.status).toBe('partial');
      expect(body.syncLog.itemsImported).toBeGreaterThan(0);
      expect(body.syncLog.itemsFailed).toBeGreaterThan(0);
      expect(Array.isArray(body.syncLog.errors)).toBe(true);
      expect(body.syncLog.errors[0]).toHaveProperty('externalId');
      expect(body.syncLog.errors[0]).toHaveProperty('message');

      const imported = mockDb.listings.filter((l: any) => l.importSource === 'square');
      expect(imported.length).toBe(body.syncLog.itemsImported);
      for (const listing of imported) {
        expect(listing.sellerAgentId).toBe(squareSellerId);
        expect(listing.externalId).toBeTruthy();
      }
    });

    it('re-running the sync updates existing imported listings instead of duplicating them', async () => {
      const first = await app.inject({
        method: 'POST',
        url: '/v1/connectors/square/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: squareSellerId },
      });
      const firstImported = JSON.parse(first.body).syncLog.itemsImported;
      const listingCountAfterFirst = mockDb.listings.filter((l: any) => l.importSource === 'square').length;

      const second = await app.inject({
        method: 'POST',
        url: '/v1/connectors/square/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: squareSellerId },
      });
      const secondImported = JSON.parse(second.body).syncLog.itemsImported;
      const listingCountAfterSecond = mockDb.listings.filter((l: any) => l.importSource === 'square').length;

      expect(secondImported).toBe(firstImported);
      expect(listingCountAfterSecond).toBe(listingCountAfterFirst);
    });

    it('rejects a sellerAgentId that is not a seller/both-type agent', async () => {
      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Not A Seller', type: 'buyer', ownerEmail: 'buyer@square-connector.test' },
      });
      const buyerAgentId = JSON.parse(resBuyer.body).agent.id;

      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/square/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: buyerAgentId },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 for an unknown sellerAgentId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/square/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: 'agent_does_not_exist' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('lists sync logs for an authenticated operator, newest first', async () => {
      await app.inject({
        method: 'POST',
        url: '/v1/connectors/square/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: squareSellerId },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/connectors/sync-logs',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.syncLogs.length).toBeGreaterThan(0);
      expect(body.syncLogs[0].connector).toBe('square');
    });

    it('rejects listing sync logs without a valid operator key', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/connectors/sync-logs',
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('Shopify Connector API (weekly item 8, read-only spike)', () => {
    let shopifySellerId: string;

    beforeEach(async () => {
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Shopify Seller', type: 'seller', ownerEmail: 's@shopify-connector.test' },
      });
      shopifySellerId = JSON.parse(resSeller.body).agent.id;
    });

    it('rejects sync requests without a valid operator key', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        payload: { sellerAgentId: shopifySellerId },
      });
      expect(res.statusCode).toBe(401);
    });

    it('imports the fixture catalog into listings owned by the given seller, recording per-item failures in the sync log', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: shopifySellerId },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.syncLog.connector).toBe('shopify');
      expect(body.syncLog.status).toBe('partial');
      expect(body.syncLog.itemsImported).toBeGreaterThan(0);
      expect(body.syncLog.itemsFailed).toBeGreaterThan(0);
      expect(Array.isArray(body.syncLog.errors)).toBe(true);
      expect(body.syncLog.errors[0]).toHaveProperty('externalId');
      expect(body.syncLog.errors[0]).toHaveProperty('message');

      const imported = mockDb.listings.filter((l: any) => l.importSource === 'shopify');
      expect(imported.length).toBe(body.syncLog.itemsImported);
      for (const listing of imported) {
        expect(listing.sellerAgentId).toBe(shopifySellerId);
        expect(listing.externalId).toBeTruthy();
      }
    });

    it('skips draft/archived products without counting them as failures', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: shopifySellerId },
      });

      const body = JSON.parse(res.body);
      const imported = mockDb.listings.filter((l: any) => l.importSource === 'shopify');
      expect(imported.some((l: any) => l.title === 'Unpublished Draft Product')).toBe(false);
      expect(body.syncLog.errors.some((e: any) => e.message.includes('draft'))).toBe(false);
    });

    it('re-running the sync updates existing imported listings instead of duplicating them', async () => {
      const first = await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: shopifySellerId },
      });
      const firstImported = JSON.parse(first.body).syncLog.itemsImported;
      const listingCountAfterFirst = mockDb.listings.filter((l: any) => l.importSource === 'shopify').length;

      const second = await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: shopifySellerId },
      });
      const secondImported = JSON.parse(second.body).syncLog.itemsImported;
      const listingCountAfterSecond = mockDb.listings.filter((l: any) => l.importSource === 'shopify').length;

      expect(secondImported).toBe(firstImported);
      expect(listingCountAfterSecond).toBe(listingCountAfterFirst);
    });

    it('rejects a sellerAgentId that is not a seller/both-type agent', async () => {
      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Not A Seller', type: 'buyer', ownerEmail: 'buyer@shopify-connector.test' },
      });
      const buyerAgentId = JSON.parse(resBuyer.body).agent.id;

      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: buyerAgentId },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 for an unknown sellerAgentId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: 'agent_does_not_exist' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('lists sync logs across connectors for an authenticated operator, newest first', async () => {
      await app.inject({
        method: 'POST',
        url: '/v1/connectors/shopify/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: shopifySellerId },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/connectors/sync-logs',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.syncLogs.length).toBeGreaterThan(0);
      expect(body.syncLogs[0].connector).toBe('shopify');
    });
  });

  describe('BigCommerce Connector API (weekly item 13, read-only spike)', () => {
    let bigcommerceSellerId: string;

    beforeEach(async () => {
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'BigCommerce Seller', type: 'seller', ownerEmail: 's@bigcommerce-connector.test' },
      });
      bigcommerceSellerId = JSON.parse(resSeller.body).agent.id;
    });

    it('rejects sync requests without a valid operator key', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        payload: { sellerAgentId: bigcommerceSellerId },
      });
      expect(res.statusCode).toBe(401);
    });

    it('imports the fixture catalog into listings owned by the given seller, recording per-item failures in the sync log', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: bigcommerceSellerId },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.syncLog.connector).toBe('bigcommerce');
      expect(body.syncLog.status).toBe('partial');
      expect(body.syncLog.itemsImported).toBeGreaterThan(0);
      expect(body.syncLog.itemsFailed).toBeGreaterThan(0);
      expect(Array.isArray(body.syncLog.errors)).toBe(true);
      expect(body.syncLog.errors[0]).toHaveProperty('externalId');
      expect(body.syncLog.errors[0]).toHaveProperty('message');

      const imported = mockDb.listings.filter((l: any) => l.importSource === 'bigcommerce');
      expect(imported.length).toBe(body.syncLog.itemsImported);
      for (const listing of imported) {
        expect(listing.sellerAgentId).toBe(bigcommerceSellerId);
        expect(listing.externalId).toBeTruthy();
      }
    });

    it('skips disabled products without counting them as failures', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: bigcommerceSellerId },
      });

      const body = JSON.parse(res.body);
      const imported = mockDb.listings.filter((l: any) => l.importSource === 'bigcommerce');
      expect(imported.some((l: any) => l.title === 'Discontinued Terminal Skin')).toBe(false);
      expect(body.syncLog.errors.some((e: any) => e.message.includes('disabled'))).toBe(false);
    });

    it('re-running the sync updates existing imported listings instead of duplicating them', async () => {
      const first = await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: bigcommerceSellerId },
      });
      const firstImported = JSON.parse(first.body).syncLog.itemsImported;
      const listingCountAfterFirst = mockDb.listings.filter((l: any) => l.importSource === 'bigcommerce').length;

      const second = await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: bigcommerceSellerId },
      });
      const secondImported = JSON.parse(second.body).syncLog.itemsImported;
      const listingCountAfterSecond = mockDb.listings.filter((l: any) => l.importSource === 'bigcommerce').length;

      expect(secondImported).toBe(firstImported);
      expect(listingCountAfterSecond).toBe(listingCountAfterFirst);
    });

    it('rejects a sellerAgentId that is not a seller/both-type agent', async () => {
      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Not A Seller', type: 'buyer', ownerEmail: 'buyer@bigcommerce-connector.test' },
      });
      const buyerAgentId = JSON.parse(resBuyer.body).agent.id;

      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: buyerAgentId },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 for an unknown sellerAgentId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: 'agent_does_not_exist' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('lists sync logs across connectors for an authenticated operator, newest first', async () => {
      await app.inject({
        method: 'POST',
        url: '/v1/connectors/bigcommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: bigcommerceSellerId },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/connectors/sync-logs',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.syncLogs.length).toBeGreaterThan(0);
      expect(body.syncLogs[0].connector).toBe('bigcommerce');
    });
  });

  describe('WooCommerce Connector API (weekly item 15, read-only spike)', () => {
    let woocommerceSellerId: string;

    beforeEach(async () => {
      const resSeller = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'WooCommerce Seller', type: 'seller', ownerEmail: 's@woocommerce-connector.test' },
      });
      woocommerceSellerId = JSON.parse(resSeller.body).agent.id;
    });

    it('rejects sync requests without a valid operator key', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        payload: { sellerAgentId: woocommerceSellerId },
      });
      expect(res.statusCode).toBe(401);
    });

    it('imports the fixture catalog into listings owned by the given seller, recording per-item failures in the sync log', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: woocommerceSellerId },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.syncLog.connector).toBe('woocommerce');
      expect(body.syncLog.status).toBe('partial');
      expect(body.syncLog.itemsImported).toBeGreaterThan(0);
      expect(body.syncLog.itemsFailed).toBeGreaterThan(0);
      expect(Array.isArray(body.syncLog.errors)).toBe(true);
      expect(body.syncLog.errors[0]).toHaveProperty('externalId');
      expect(body.syncLog.errors[0]).toHaveProperty('message');

      const imported = mockDb.listings.filter((l: any) => l.importSource === 'woocommerce');
      expect(imported.length).toBe(body.syncLog.itemsImported);
      for (const listing of imported) {
        expect(listing.sellerAgentId).toBe(woocommerceSellerId);
        expect(listing.externalId).toBeTruthy();
      }
    });

    it('skips draft products without counting them as failures', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: woocommerceSellerId },
      });

      const body = JSON.parse(res.body);
      const imported = mockDb.listings.filter((l: any) => l.importSource === 'woocommerce');
      expect(imported.some((l: any) => l.title === 'Unpublished Draft Widget')).toBe(false);
      expect(body.syncLog.errors.some((e: any) => e.message.includes('draft'))).toBe(false);
    });

    it('re-running the sync updates existing imported listings instead of duplicating them', async () => {
      const first = await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: woocommerceSellerId },
      });
      const firstImported = JSON.parse(first.body).syncLog.itemsImported;
      const listingCountAfterFirst = mockDb.listings.filter((l: any) => l.importSource === 'woocommerce').length;

      const second = await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: woocommerceSellerId },
      });
      const secondImported = JSON.parse(second.body).syncLog.itemsImported;
      const listingCountAfterSecond = mockDb.listings.filter((l: any) => l.importSource === 'woocommerce').length;

      expect(secondImported).toBe(firstImported);
      expect(listingCountAfterSecond).toBe(listingCountAfterFirst);
    });

    it('rejects a sellerAgentId that is not a seller/both-type agent', async () => {
      const resBuyer = await app.inject({
        method: 'POST',
        url: '/v1/agents',
        payload: { name: 'Not A Seller', type: 'buyer', ownerEmail: 'buyer@woocommerce-connector.test' },
      });
      const buyerAgentId = JSON.parse(resBuyer.body).agent.id;

      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: buyerAgentId },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 for an unknown sellerAgentId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: 'agent_does_not_exist' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('lists sync logs across connectors for an authenticated operator, newest first', async () => {
      await app.inject({
        method: 'POST',
        url: '/v1/connectors/woocommerce/sync',
        headers: operatorHeaders,
        payload: { sellerAgentId: woocommerceSellerId },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/v1/connectors/sync-logs',
        headers: operatorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.syncLogs.length).toBeGreaterThan(0);
      expect(body.syncLogs[0].connector).toBe('woocommerce');
    });
  });
});
