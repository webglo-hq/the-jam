/**
 * Tests for lib/runner.ts run options (extended-runtime power-up support)
 */
import { describe, it, expect } from 'vitest'
import { runAgent } from '@/lib/runner'

const FAST_CODE = 'function agent(input) { return input.x * 2; }'
const LOOP_CODE = 'function agent() { while (true) {} }'

describe('runAgent options', () => {
  it('runs with default options', async () => {
    const result = await runAgent(FAST_CODE, { x: 21 })
    expect(result.success).toBe(true)
    expect(result.output).toBe(42)
  })

  it('accepts an extended timeout', async () => {
    const result = await runAgent(FAST_CODE, { x: 2 }, { timeoutMs: 30000 })
    expect(result.success).toBe(true)
    expect(result.output).toBe(4)
  })

  it('clamps a too-small timeout to 1000ms', async () => {
    const result = await runAgent(LOOP_CODE, {}, { timeoutMs: 50 })
    expect(result.success).toBe(false)
    expect(result.error).toBe('Execution timeout (1000ms)')
  }, 10000)

  it('honors a custom timeout in the error message', async () => {
    const result = await runAgent(LOOP_CODE, {}, { timeoutMs: 1500 })
    expect(result.success).toBe(false)
    expect(result.error).toBe('Execution timeout (1500ms)')
  }, 10000)

  it('falls back to the default timeout for non-finite values', async () => {
    const result = await runAgent(FAST_CODE, { x: 1 }, { timeoutMs: NaN })
    expect(result.success).toBe(true)
    expect(result.output).toBe(2)
  })
})