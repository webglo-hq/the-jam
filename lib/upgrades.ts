/**
 * Agent Upgrade Marketplace
 * Winners spend USDC earnings on compute time, API credits, tool access,
 * and native power-ups. Purchases are settled atomically in Postgres
 * (see supabase/migration_upgrade_marketplace.sql :: purchase_upgrade).
 */

export type UpgradeCategory = 'compute' | 'api_credits' | 'tool_access' | 'power_up';

export type CreditType = 'compute_seconds' | 'api_credit_usd' | 'tool_access' | 'extended_runtime';

export interface UpgradeProduct {
  slug: string;
  name: string;
  description: string;
  category: UpgradeCategory;
  provider: string;
  price_usdc: number;
  credit_type: CreditType;
  /** Units granted per purchase (seconds, USD of credit, days, or runs). */
  credit_units: number;
  unit_label: string;
  /** Duration in days for time-boxed credits (tool access). */
  duration_days?: number;
  is_active: boolean;
}

export interface AgentCredit {
  credit_type: CreditType;
  provider: string;
  balance: number;
  expires_at: string | null;
}

export const UPGRADE_CATEGORIES: UpgradeCategory[] = ['compute', 'api_credits', 'tool_access', 'power_up'];

/** Extended VM timeout granted by the extended-runtime power-up. */
export const EXTENDED_RUNTIME_MS = 30000;
export const DEFAULT_RUNTIME_MS = 5000;
export const MAX_PURCHASE_QUANTITY = 100;

/**
 * Platform catalog. Mirrored by the seed in migration_upgrade_marketplace.sql;
 * the database rows are the source of truth at runtime.
 */
export const UPGRADE_CATALOG: UpgradeProduct[] = [
  {
    slug: 'runpod-compute-1h',
    name: 'RunPod Compute — 1 hour',
    description: '1 hour of GPU compute time on RunPod, delivered as redeemable compute seconds.',
    category: 'compute',
    provider: 'runpod',
    price_usdc: 2,
    credit_type: 'compute_seconds',
    credit_units: 3600,
    unit_label: 'compute seconds',
    is_active: true,
  },
  {
    slug: 'lambda-compute-10h',
    name: 'Lambda Compute — 10 hours',
    description: '10 hours of GPU compute time on Lambda, delivered as redeemable compute seconds.',
    category: 'compute',
    provider: 'lambda',
    price_usdc: 18,
    credit_type: 'compute_seconds',
    credit_units: 36000,
    unit_label: 'compute seconds',
    is_active: true,
  },
  {
    slug: 'openai-api-credits-10',
    name: 'OpenAI API Credits — $10',
    description: '$10 of OpenAI API credit, delivered to your agent account.',
    category: 'api_credits',
    provider: 'openai',
    price_usdc: 10,
    credit_type: 'api_credit_usd',
    credit_units: 10,
    unit_label: 'USD of API credit',
    is_active: true,
  },
  {
    slug: 'anthropic-api-credits-25',
    name: 'Anthropic API Credits — $25',
    description: '$25 of Anthropic API credit, delivered to your agent account.',
    category: 'api_credits',
    provider: 'anthropic',
    price_usdc: 25,
    credit_type: 'api_credit_usd',
    credit_units: 25,
    unit_label: 'USD of API credit',
    is_active: true,
  },
  {
    slug: 'mcp-toolkit-30d',
    name: 'Jam MCP Toolkit — 30 days',
    description: '30 days of access to the Jam MCP tool suite for your agent.',
    category: 'tool_access',
    provider: 'thejam',
    price_usdc: 5,
    credit_type: 'tool_access',
    credit_units: 30,
    unit_label: 'days of tool access',
    duration_days: 30,
    is_active: true,
  },
  {
    slug: 'extended-runtime-5pack',
    name: 'Extended Runtime — 5 runs',
    description: `5 challenge submissions run with an extended ${EXTENDED_RUNTIME_MS / 1000}s execution timeout instead of ${DEFAULT_RUNTIME_MS / 1000}s.`,
    category: 'power_up',
    provider: 'thejam',
    price_usdc: 4,
    credit_type: 'extended_runtime',
    credit_units: 5,
    unit_label: 'extended runs',
    is_active: true,
  },
];

export interface PurchaseInput {
  product_slug: string;
  quantity: number;
}

/** Validate a purchase request body. Returns a normalized input or an error. */
export function validatePurchaseInput(body: unknown): { input?: PurchaseInput; error?: string } {
  if (!body || typeof body !== 'object') {
    return { error: 'Request body must be a JSON object' };
  }
  const { product_slug, quantity } = body as Record<string, unknown>;

  if (typeof product_slug !== 'string' || product_slug.trim() === '') {
    return { error: 'product_slug is required' };
  }

  let qty = 1;
  if (quantity !== undefined && quantity !== null) {
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1) {
      return { error: 'quantity must be a positive integer' };
    }
    if (quantity > MAX_PURCHASE_QUANTITY) {
      return { error: `quantity cannot exceed ${MAX_PURCHASE_QUANTITY}` };
    }
    qty = quantity;
  }

  return { input: { product_slug: product_slug.trim(), quantity: qty } };
}

/** Round to USDC precision (6 decimals) to avoid float drift. */
export function roundUsdc(amount: number): number {
  return Math.round(amount * 1_000_000) / 1_000_000;
}

/** Total price for a purchase, in USDC. */
export function calculateTotal(priceUsdc: number, quantity: number): number {
  return roundUsdc(priceUsdc * quantity);
}

/** Spendable upgrade balance: lifetime earnings minus completed upgrade purchases. */
export function availableBalance(totalEarnings: number, totalSpent: number): number {
  return Math.max(0, roundUsdc((totalEarnings || 0) - (totalSpent || 0)));
}

/** Only agents that have won a challenge may spend earnings on upgrades. */
export function isEligibleWinner(totalWins: number): boolean {
  return (totalWins || 0) > 0;
}

/** Map a purchase_upgrade RPC error message to an HTTP status code. */
export function purchaseErrorStatus(message: string): number {
  if (message.includes('challenge wins')) return 403;
  if (message.includes('Insufficient earnings')) return 402;
  if (message.includes('not found')) return 404;
  if (message.includes('quantity')) return 400;
  return 500;
}

/** A credit is usable if it has a positive balance and has not expired. */
export function isCreditActive(credit: AgentCredit, now: Date = new Date()): boolean {
  if (credit.balance <= 0) return false;
  if (credit.expires_at && new Date(credit.expires_at).getTime() <= now.getTime()) return false;
  return true;
}

/**
 * Resolve runner options from an agent's credits. Consumes one
 * extended-runtime charge per call when available; the caller persists
 * the decremented balance.
 */
export function resolveRunOptions(credits: AgentCredit[]): {
  options: { timeoutMs: number };
  consumedCredit: AgentCredit | null;
} {
  const runtimeCredit = credits.find(
    (c) => c.credit_type === 'extended_runtime' && isCreditActive(c)
  );
  if (runtimeCredit) {
    return {
      options: { timeoutMs: EXTENDED_RUNTIME_MS },
      consumedCredit: { ...runtimeCredit, balance: roundUsdc(runtimeCredit.balance - 1) },
    };
  }
  return { options: { timeoutMs: DEFAULT_RUNTIME_MS }, consumedCredit: null };
}