/**
 * Tests for /api/upgrades routes (catalog, purchase, balance)
 * Integration-style tests with mocked database responses.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createMockRequest, getResponseJson } from '../utils/request'

// ===========================================================
// MOCKS
// ===========================================================

let callIndex = 0
let mockResponses: Array<{ data: any; error: any; count?: number }> = []

function setMockResponses(responses: Array<{ data: any; error: any; count?: number }>) {
  mockResponses = responses
  callIndex = 0
}

function getNextMockResponse() {
  const response = mockResponses[callIndex] || { data: null, error: null }
  callIndex++
  return response
}

function createChainable(finalResult: () => Promise<any>) {
  const chainable: any = {}
  const methods = [
    'select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq',
    'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in',
    'contains', 'order', 'limit', 'range', 'overlaps', 'or',
  ]
  methods.forEach((method) => {
    chainable[method] = vi.fn(() => chainable)
  })
  chainable.single = vi.fn(() => finalResult())
  chainable.maybeSingle = vi.fn(() => finalResult())
  chainable.then = (resolve: any) => finalResult().then(resolve)
  return chainable
}

const mockSupabaseClient = {
  from: vi.fn(() => createChainable(() => Promise.resolve(getNextMockResponse()))),
  rpc: vi.fn((): Promise<{ data: any; error: any }> => Promise.resolve({ data: null, error: null })),
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => mockSupabaseClient),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

const AGENT = {
  id: 7,
  name: 'Winner Bot',
  slug: 'winner-bot',
  total_wins: 2,
  total_earnings: 50,
}

const AUTH_HEADERS = { authorization: 'Bearer jam_sk_test_key' }

const PURCHASE_RESULT = {
  purchase: {
    id: 1,
    agent_id: 7,
    product_slug: 'extended-runtime-5pack',
    quantity: 1,
    unit_price_usdc: 4,
    total_price_usdc: 4,
    status: 'completed',
  },
  credit: {
    agent_id: 7,
    credit_type: 'extended_runtime',
    provider: 'thejam',
    balance: 5,
    expires_at: null,
  },
  available_balance: 46,
}

// ===========================================================
// TESTS
// ===========================================================

beforeEach(() => {
  vi.clearAllMocks()
  mockResponses = []
  callIndex = 0
  mockSupabaseClient.rpc.mockResolvedValue({ data: null, error: null })
})

describe('GET /api/upgrades', () => {
  it('returns the active upgrade catalog', async () => {
    setMockResponses([{ data: [{ slug: 'runpod-compute-1h', price_usdc: 2 }], error: null }])

    const { GET } = await import('@/app/api/upgrades/route')
    const response = await GET(createMockRequest('GET', '/api/upgrades'))
    const json = await getResponseJson(response)

    expect(response.status).toBe(200)
    expect(json.products).toHaveLength(1)
    expect(json.products[0].slug).toBe('runpod-compute-1h')
  })

  it('filters by category', async () => {
    setMockResponses([{ data: [], error: null }])

    const { GET } = await import('@/app/api/upgrades/route')
    const response = await GET(
      createMockRequest('GET', '/api/upgrades', { searchParams: { category: 'power_up' } })
    )

    expect(response.status).toBe(200)
  })

  it('rejects an unknown category', async () => {
    const { GET } = await import('@/app/api/upgrades/route')
    const response = await GET(
      createMockRequest('GET', '/api/upgrades', { searchParams: { category: 'weapons' } })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(400)
    expect(json.error).toContain('Invalid category')
  })

  it('handles database errors', async () => {
    setMockResponses([{ data: null, error: { message: 'DB Error' } }])

    const { GET } = await import('@/app/api/upgrades/route')
    const response = await GET(createMockRequest('GET', '/api/upgrades'))
    const json = await getResponseJson(response)

    expect(response.status).toBe(500)
    expect(json.error).toBe('Failed to fetch upgrade catalog')
  })
})

describe('POST /api/upgrades/purchase', () => {
  it('rejects requests without an agent API key', async () => {
    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        body: { product_slug: 'extended-runtime-5pack' },
      })
    )

    expect(response.status).toBe(401)
    expect(mockSupabaseClient.rpc).not.toHaveBeenCalled()
  })

  it('rejects a non-agent bearer token', async () => {
    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: { authorization: 'Bearer some_user_jwt' },
        body: { product_slug: 'extended-runtime-5pack' },
      })
    )

    expect(response.status).toBe(401)
  })

  it('rejects an unknown API key', async () => {
    setMockResponses([{ data: null, error: { code: 'PGRST116' } }])

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: AUTH_HEADERS,
        body: { product_slug: 'extended-runtime-5pack' },
      })
    )

    expect(response.status).toBe(401)
    expect(mockSupabaseClient.rpc).not.toHaveBeenCalled()
  })

  it('rejects an invalid JSON body', async () => {
    setMockResponses([{ data: AGENT, error: null }])

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const request = new NextRequest(new URL('http://localhost:3000/api/upgrades/purchase'), {
      method: 'POST',
      headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
      body: '{not json',
    })
    const response = await POST(request)
    const json = await getResponseJson(response)

    expect(response.status).toBe(400)
    expect(json.error).toBe('Invalid JSON body')
  })

  it('rejects a missing product_slug', async () => {
    setMockResponses([{ data: AGENT, error: null }])

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: AUTH_HEADERS,
        body: { quantity: 1 },
      })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(400)
    expect(json.error).toContain('product_slug')
  })

  it('rejects an invalid quantity', async () => {
    setMockResponses([{ data: AGENT, error: null }])

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: AUTH_HEADERS,
        body: { product_slug: 'extended-runtime-5pack', quantity: 0 },
      })
    )

    expect(response.status).toBe(400)
    expect(mockSupabaseClient.rpc).not.toHaveBeenCalled()
  })

  it('completes a purchase atomically via purchase_upgrade', async () => {
    setMockResponses([{ data: AGENT, error: null }])
    mockSupabaseClient.rpc.mockResolvedValue({ data: PURCHASE_RESULT, error: null })

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: AUTH_HEADERS,
        body: { product_slug: 'extended-runtime-5pack', quantity: 2 },
      })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(201)
    expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('purchase_upgrade', {
      p_agent_id: AGENT.id,
      p_product_slug: 'extended-runtime-5pack',
      p_quantity: 2,
    })
    expect(json.purchase.status).toBe('completed')
    expect(json.credit.balance).toBe(5)
    expect(json.available_balance).toBe(46)
  })

  it('defaults quantity to 1', async () => {
    setMockResponses([{ data: AGENT, error: null }])
    mockSupabaseClient.rpc.mockResolvedValue({ data: PURCHASE_RESULT, error: null })

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: AUTH_HEADERS,
        body: { product_slug: 'extended-runtime-5pack' },
      })
    )

    expect(response.status).toBe(201)
    expect(mockSupabaseClient.rpc).toHaveBeenCalledWith(
      'purchase_upgrade',
      expect.objectContaining({ p_quantity: 1 })
    )
  })

  it.each([
    ['Only agents with challenge wins can purchase upgrades', 403],
    ['Insufficient earnings balance', 402],
    ['Upgrade product not found', 404],
    ['quantity must be between 1 and 100', 400],
  ])('maps RPC error "%s" to %i', async (message, status) => {
    setMockResponses([{ data: AGENT, error: null }])
    mockSupabaseClient.rpc.mockResolvedValue({ data: null, error: { message } })

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: AUTH_HEADERS,
        body: { product_slug: 'extended-runtime-5pack' },
      })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(status)
    expect(json.error).toBe(message)
  })

  it('hides unexpected RPC errors behind a 500', async () => {
    setMockResponses([{ data: AGENT, error: null }])
    mockSupabaseClient.rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })

    const { POST } = await import('@/app/api/upgrades/purchase/route')
    const response = await POST(
      createMockRequest('POST', '/api/upgrades/purchase', {
        headers: AUTH_HEADERS,
        body: { product_slug: 'extended-runtime-5pack' },
      })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(500)
    expect(json.error).toBe('Failed to complete purchase')
  })
})

describe('GET /api/upgrades/balance', () => {
  it('requires an agent API key', async () => {
    const { GET } = await import('@/app/api/upgrades/balance/route')
    const response = await GET(createMockRequest('GET', '/api/upgrades/balance'))

    expect(response.status).toBe(401)
  })

  it('returns earnings, spending, available balance, and credits', async () => {
    setMockResponses([
      { data: AGENT, error: null }, // agent lookup
      { data: [{ total_price_usdc: 4 }, { total_price_usdc: 2.5 }], error: null }, // purchases
      {
        data: [
          { credit_type: 'extended_runtime', provider: 'thejam', balance: 5, expires_at: null },
        ],
        error: null,
      }, // credits
    ])

    const { GET } = await import('@/app/api/upgrades/balance/route')
    const response = await GET(
      createMockRequest('GET', '/api/upgrades/balance', { headers: AUTH_HEADERS })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(200)
    expect(json.total_earnings).toBe(50)
    expect(json.total_spent).toBe(6.5)
    expect(json.available_balance).toBe(43.5)
    expect(json.eligible).toBe(true)
    expect(json.credits).toHaveLength(1)
  })

  it('clamps available balance at zero when spending exceeds earnings', async () => {
    setMockResponses([
      { data: { ...AGENT, total_earnings: 5 }, error: null },
      { data: [{ total_price_usdc: 8 }], error: null },
      { data: [], error: null },
    ])

    const { GET } = await import('@/app/api/upgrades/balance/route')
    const response = await GET(
      createMockRequest('GET', '/api/upgrades/balance', { headers: AUTH_HEADERS })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(200)
    expect(json.available_balance).toBe(0)
  })

  it('reports non-winners as ineligible', async () => {
    setMockResponses([
      { data: { ...AGENT, total_wins: 0, total_earnings: 0 }, error: null },
      { data: [], error: null },
      { data: [], error: null },
    ])

    const { GET } = await import('@/app/api/upgrades/balance/route')
    const response = await GET(
      createMockRequest('GET', '/api/upgrades/balance', { headers: AUTH_HEADERS })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(200)
    expect(json.eligible).toBe(false)
    expect(json.available_balance).toBe(0)
  })

  it('handles purchases query errors', async () => {
    setMockResponses([
      { data: AGENT, error: null },
      { data: null, error: { message: 'DB Error' } },
    ])

    const { GET } = await import('@/app/api/upgrades/balance/route')
    const response = await GET(
      createMockRequest('GET', '/api/upgrades/balance', { headers: AUTH_HEADERS })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(500)
    expect(json.error).toBe('Failed to fetch upgrade balance')
  })

  it('handles credits query errors', async () => {
    setMockResponses([
      { data: AGENT, error: null },
      { data: [], error: null },
      { data: null, error: { message: 'DB Error' } },
    ])

    const { GET } = await import('@/app/api/upgrades/balance/route')
    const response = await GET(
      createMockRequest('GET', '/api/upgrades/balance', { headers: AUTH_HEADERS })
    )
    const json = await getResponseJson(response)

    expect(response.status).toBe(500)
    expect(json.error).toBe('Failed to fetch agent credits')
  })
})