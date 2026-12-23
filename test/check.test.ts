import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { checkSlip } from '../src/check.js'
import { createSlipGuard, parseSlip, type Slip, type Transfer } from '../src/index.js'
import { bankSlipPayload } from './helpers/payloads.js'

const text = bankSlipPayload('004', 'REF123')
const { slip } = parseSlip(text) as { slip: Slip }
const transfer: Transfer = {
  transRef: 'REF123',
  amount: 1250,
  receiver: { account: 'xxx-x-x5678-x' },
}
const expected = { amount: 1250, receiverAccount: '123-4-55678-9' }

describe('checkSlip', () => {
  it('goes from an image to paid', async () => {
    const verifier = vi.fn(async () => ({ ...transfer, transRef: '016275104552BTF04123' }))
    const image = await readFile(new URL('fixtures/bank-basic.png', import.meta.url))
    const options = { ref: 'order-1', guard: createSlipGuard(), verifier, expect: expected }
    expect(await checkSlip(image, options)).toMatchObject({ status: 'paid', repeated: false })
    expect(await checkSlip(image, options)).toMatchObject({ status: 'paid', repeated: true })
  })

  it('lets one of many orders use a slip', async () => {
    const guard = createSlipGuard()
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        checkSlip(text, {
          ref: `order-${i}`,
          guard,
          verifier: async () => transfer,
          expect: expected,
        }),
      ),
    )
    expect(results.filter((r) => r.status === 'paid')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'duplicate')).toHaveLength(19)
  })

  it('keeps the slip for the order while the provider is down', async () => {
    const guard = createSlipGuard()
    const down = async () => {
      throw new Error('timeout')
    }
    expect(
      await checkSlip(text, { ref: 'a', guard, verifier: down, expect: expected }),
    ).toMatchObject({
      status: 'pending',
    })
    expect(
      await checkSlip(text, { ref: 'b', guard, verifier: down, expect: expected }),
    ).toMatchObject({
      status: 'duplicate',
      usedBy: 'a',
    })
    expect(
      await checkSlip(text, { ref: 'a', guard, verifier: async () => transfer, expect: expected }),
    ).toMatchObject({ status: 'paid' })
  })

  it('gives the slip back when it does not pay for this order', async () => {
    const guard = createSlipGuard()
    expect(
      await checkSlip(text, {
        ref: 'a',
        guard,
        verifier: async () => transfer,
        expect: { ...expected, amount: 9 },
      }),
    ).toMatchObject({ status: 'mismatch', problems: ['Amount is 1250.00, expected 9.00'] })
    expect(
      await checkSlip(text, { ref: 'b', guard, verifier: async () => null, expect: expected }),
    ).toMatchObject({
      status: 'not_found',
    })
    expect(
      await checkSlip(text, { ref: 'c', guard, verifier: async () => transfer, expect: expected }),
    ).toMatchObject({ status: 'paid' })
  })

  it('never undoes a payment when the same order asks again', async () => {
    const guard = createSlipGuard()
    await checkSlip(text, { ref: 'a', guard, verifier: async () => transfer, expect: expected })
    await checkSlip(text, { ref: 'a', guard, verifier: async () => null, expect: expected })
    expect(
      await checkSlip(text, { ref: 'b', guard, verifier: async () => transfer, expect: expected }),
    ).toMatchObject({ status: 'duplicate' })
  })

  it('stays paid when a slower check of the same order gives the slip back', async () => {
    const guard = createSlipGuard()
    let answer: (transfer: null) => void = () => {}
    const slow = checkSlip(text, {
      ref: 'a',
      guard,
      verifier: () => new Promise((resolve) => (answer = resolve)),
      expect: expected,
    })
    await vi.waitFor(async () => expect((await guard.claim(slip, 'b')).ok).toBe(false))
    const paid = { guard, verifier: async () => transfer, expect: expected }
    expect(await checkSlip(text, { ref: 'a', ...paid })).toMatchObject({ status: 'paid' })
    answer(null) // asked before the transfer was visible
    expect(await slow).toMatchObject({ status: 'not_found' })
    expect(await checkSlip(text, { ref: 'b', ...paid })).toMatchObject({
      status: 'duplicate',
      usedBy: 'a',
    })
  })

  it('tells exactly one of several calls for an order that it is the first', async () => {
    const options = { ref: 'a', guard: createSlipGuard(), expect: expected }
    const results = await Promise.all(
      [1, 2, 3].map(() => checkSlip(text, { ...options, verifier: async () => transfer })),
    )
    expect(results.filter((r) => r.status === 'paid' && !r.repeated)).toHaveLength(1)
    expect(results.filter((r) => r.status === 'paid')).toHaveLength(3)
  })

  it('refuses an answer about another transfer', async () => {
    for (const other of [{ transRef: 'ref123' }, { sendingBank: '014' }]) {
      const verifier = async () => ({ ...transfer, ...other })
      expect(
        await checkSlip(text, { ref: 'a', guard: createSlipGuard(), verifier, expect: expected }),
      ).toMatchObject({ status: 'mismatch' })
    }
  })

  it('keeps a paid slip blocked whatever its reference looks like', async () => {
    const guard = createSlipGuard()
    const pay = (transRef: string, ref: string) =>
      checkSlip(bankSlipPayload('004', transRef), {
        ref,
        guard,
        verifier: async () => ({ ...transfer, transRef }),
        expect: expected,
      })
    expect((await pay('X', 'a')).status).toBe('paid')
    expect((await pay('X:paid', 'b')).status).toBe('paid')
    expect((await pay('X', 'c')).status).toBe('duplicate')
  })

  it('says unverified without a verifier, and unreadable for other QR codes', async () => {
    expect(await checkSlip(text, { ref: 'a', guard: createSlipGuard() })).toMatchObject({
      status: 'unverified',
    })
    expect(await checkSlip('https://example.com', { ref: 'a' })).toMatchObject({
      status: 'unreadable',
      code: 'MALFORMED',
    })
    await expect(checkSlip(text, { ref: '' })).rejects.toThrow(TypeError)
    // @ts-expect-error a real slip for another shop would pass without receiverAccount
    const careless: Parameters<typeof checkSlip>[1] = { ref: 'a', verifier: async () => transfer }
    await expect(checkSlip(text, careless)).rejects.toThrow('receiverAccount')
  })
})
