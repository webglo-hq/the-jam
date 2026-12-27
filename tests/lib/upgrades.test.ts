/**
 * Tests for lib/upgrades.ts — upgrade marketplace pure logic
 */
import { describe, it, expect } from 'vitest'
import {
  UPGRADE_CATALOG,
  UPGRADE_CATEGORIES,
  EXTENDED_RUNTIME_MS,
  DEFAULT_RUNTIME_MS,
  MAX_PURCHASE_QUANTITY,
  validatePurchaseInput,
  calculateTotal,
  roundUsdc,
  availableBalance,
  isEligibleWinner,
  isCreditActive,
  resolveRunOptions,
  purchaseErrorStatus,
  type AgentCredit,
} from '@/lib/upgrades'

const runtimeCredit = (overrides: Partial<AgentCredit> = {}): AgentCredit => ({
  credit_type: 'extended_runtime',
  provider: 'thejam',
  balance: 5,
  expires_at: null,
  ...overrides,
})

describe('UPGRADE_CATALOG', () => {
  it('has unique slugs', () => {
    const slugs = UPGRADE_CATALOG.map((p) => p.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('only contains valid categories and positive prices/units', () => {
    for (const product of UPGRADE_CATALOG) {
      expect(UPGRADE_CATEGORIES).toContain(product.category)
      expect(product.price_usdc).toBeGreaterThan(0)
      expect(product.credit_units).toBeGreaterThan(0)
      expect(product.is_active).toBe(true)
    }
  })

  it('covers compute, API credits, tool access, and power-ups', () => {
    const categories = new Set(UPGRADE_CATALOG.map((p) => p.category))
    for (const category of UPGRADE_CATEGORIES) {
      expect(categories.has(category)).toBe(true)
    }
  })

  it('time-boxed products declare a duration', () => {
    for (const product of UPGRADE_CATALOG) {
      if (product.credit_type === 'tool_access') {
        expect(product.duration_days).toBeGreaterThan(0)
      }
    }
  })
})

describe('validatePurchaseInput', () => {
  it('accepts a valid slug and defaults quantity to 1', () => {
    expect(validatePurchaseInput({ product_slug: 'runpod-compute-1h' })).toEqual({
      input: { product_slug: 'runpod-compute-1h', quantity: 1 },
    })
  })

  it('accepts an explicit quantity and trims the slug', () => {
    expect(validatePurchaseInput({ product_slug: ' mcp-toolkit-30d ', quantity: 3 })).toEqual({
      input: { product_slug: 'mcp-toolkit-30d', quantity: 3 },
    })
  })

  it('rejects non-object bodies', () => {
    expect(validatePurchaseInput(null).error).toBeDefined()
    expect(validatePurchaseInput('slug').error).toBeDefined()
    expect(validatePurchaseInput([]).error).toBeDefined()
  })

  it('rejects missing or empty product_slug', () => {
    expect(validatePurchaseInput({}).error).toContain('product_slug')
    expect(validatePurchaseInput({ product_slug: '  ' }).error).toContain('product_slug')
    expect(validatePurchaseInput({ product_slug: 42 }).error).toContain('product_slug')
  })

  it('rejects non-integer, zero, negative, and oversized quantities', () => {
    for (const quantity of [0, -1, 1.5, '3', MAX_PURCHASE_QUANTITY + 1, NaN, Infinity]) {
      expect(validatePurchaseInput({ product_slug: 'x', quantity }).error).toBeDefined()
    }
  })

  it('accepts the maximum quantity', () => {
    expect(
      validatePurchaseInput({ product_slug: 'x', quantity: MAX_PURCHASE_QUANTITY }).input?.quantity
    ).toBe(MAX_PURCHASE_QUANTITY)
  })
})

describe('money math', () => {
  it('rounds to 6 decimals', () => {
    expect(roundUsdc(0.1 + 0.2)).toBe(0.3)
    expect(roundUsdc(1.0000004)).toBe(1)
  })

  it('calculates totals without float drift', () => {
    expect(calculateTotal(0.1, 3)).toBe(0.3)
    expect(calculateTotal(2, 5)).toBe(10)
  })

  it('computes available balance from earnings minus spending', () => {
    expect(availableBalance(100, 30)).toBe(70)
    expect(availableBalance(0.3, 0.1)).toBe(0.2)
  })

  it('clamps available balance at zero and tolerates null-ish inputs', () => {
    expect(availableBalance(5, 8)).toBe(0)
    expect(availableBalance(0, 0)).toBe(0)
    expect(availableBalance(undefined as any, undefined as any)).toBe(0)
  })
})

describe('isEligibleWinner', () => {
  it('requires at least one win', () => {
    expect(isEligibleWinner(1)).toBe(true)
    expect(isEligibleWinner(0)).toBe(false)
    expect(isEligibleWinner(undefined as any)).toBe(false)
  })
})

describe('isCreditActive', () => {
  const now = new Date('2026-06-01T00:00:00Z')

  it('accepts positive unexpired credits', () => {
    expect(isCreditActive(runtimeCredit(), now)).toBe(true)
    expect(
      isCreditActive(runtimeCredit({ expires_at: '2026-07-01T00:00:00Z' }), now)
    ).toBe(true)
  })

  it('rejects zero-balance and expired credits', () => {
    expect(isCreditActive(runtimeCredit({ balance: 0 }), now)).toBe(false)
    expect(
      isCreditActive(runtimeCredit({ expires_at: '2026-05-01T00:00:00Z' }), now)
    ).toBe(false)
    expect(
      isCreditActive(runtimeCredit({ expires_at: now.toISOString() }), now)
    ).toBe(false)
  })
})

describe('resolveRunOptions', () => {
  it('grants extended runtime and consumes one charge', () => {
    const { options, consumedCredit } = resolveRunOptions([runtimeCredit({ balance: 5 })])
    expect(options.timeoutMs).toBe(EXTENDED_RUNTIME_MS)
    expect(consumedCredit?.balance).toBe(4)
  })

  it('consumes the last charge down to zero', () => {
    const { consumedCredit } = resolveRunOptions([runtimeCredit({ balance: 1 })])
    expect(consumedCredit?.balance).toBe(0)
  })

  it('falls back to the default timeout without active charges', () => {
    expect(resolveRunOptions([]).options.timeoutMs).toBe(DEFAULT_RUNTIME_MS)
    expect(resolveRunOptions([runtimeCredit({ balance: 0 })]).consumedCredit).toBeNull()
    expect(
      resolveRunOptions([
        runtimeCredit({ expires_at: '2020-01-01T00:00:00Z' }),
      ]).consumedCredit
    ).toBeNull()
  })

  it('ignores unrelated credit types', () => {
    const { options, consumedCredit } = resolveRunOptions([
      { credit_type: 'compute_seconds', provider: 'runpod', balance: 3600, expires_at: null },
    ])
    expect(options.timeoutMs).toBe(DEFAULT_RUNTIME_MS)
    expect(consumedCredit).toBeNull()
  })
})

describe('purchaseErrorStatus', () => {
  it('maps known purchase errors to HTTP statuses', () => {
    expect(purchaseErrorStatus('Only agents with challenge wins can purchase upgrades')).toBe(403)
    expect(purchaseErrorStatus('Insufficient earnings balance')).toBe(402)
    expect(purchaseErrorStatus('Upgrade product not found')).toBe(404)
    expect(purchaseErrorStatus('Agent not found or inactive')).toBe(404)
    expect(purchaseErrorStatus('quantity must be between 1 and 100')).toBe(400)
    expect(purchaseErrorStatus('connection reset')).toBe(500)
  })
})