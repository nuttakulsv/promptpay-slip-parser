import { describe, expect, it, vi } from 'vitest'
import { checkSlip } from '../src/check.js'
import { createSlipGuard, parseSlip, type Slip } from '../src/index.js'
import {
  checkslip,
  easySlip,
  firstAvailable,
  slip2go,
  slipOk,
  thunder,
  VerifierError,
} from '../src/verifiers.js'
import { bankSlipPayload, trueMoneySlipPayload } from './helpers/payloads.js'

// Response shapes follow each provider's public documentation (December 2026), with made-up
// values. Nothing here has been run against a live account.
const text = bankSlipPayload('004', 'REF123')
const slip = (parseSlip(text) as { slip: Slip }).slip

function reply(body: unknown, status = 200) {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string),
    })
    return Response.json(body, { status })
  }) as unknown as typeof globalThis.fetch
  return { fetch, calls }
}

const easySlipFound = {
  success: true,
  data: {
    isDuplicate: false,
    rawSlip: {
      transRef: 'REF123',
      date: '2026-10-02T10:42:00+07:00',
      amount: { amount: 1250, local: { amount: 1250, currency: 'THB' } },
      sender: {
        bank: { id: '004' },
        account: { name: { th: 'นาย ตัวอย่าง' }, bank: { account: 'xxx-x-x1234-x' } },
      },
      receiver: {
        account: {
          name: { th: 'ร้าน ตัวอย่าง' },
          bank: { type: 'BANKAC', account: 'xxx-x-x5678-x' },
          proxy: { type: 'MSISDN', account: 'xxx-xxx-3333' },
        },
      },
    },
  },
}
const slipOkFound = {
  success: true,
  data: {
    success: true,
    transRef: 'REF123',
    sendingBank: '004',
    transDate: '20261002',
    transTime: '10:42:00',
    amount: 1250,
    sender: { displayName: 'นาย ตัวอย่าง', account: { value: 'xxx-x-x1234-x' } },
    receiver: {
      displayName: 'ร้าน ตัวอย่าง',
      proxy: { type: '', value: '' },
      account: { value: 'xxx-x-x5678-x' },
    },
  },
}
const checkslipFound = {
  outcome: 'FOUND',
  slip: {
    trans_ref: 'REF123',
    transferred_at: '2026-10-02T10:42:00+07:00',
    amount: { satang: 125000, currency: 'THB' },
    sender: {
      bank: { bot_code: '004' },
      name_th: 'นาย ตัวอย่าง',
      account: '1234',
      account_masked: 'xxx-x-x1234-x',
    },
    receiver: { name_th: 'ร้าน ตัวอย่าง', account: '5678', account_masked: 'xxx-x-x5678-x' },
  },
}
const slip2goFound = {
  code: '200000',
  data: {
    transRef: 'REF123',
    dateTime: '2026-10-02T10:42:00.000Z',
    amount: 1250,
    sender: {
      bank: { id: '004' },
      account: { name: 'นาย ตัวอย่าง', bank: { account: 'xxx-x-x1234-x' } },
    },
    receiver: {
      account: { name: 'ร้าน ตัวอย่าง', bank: { account: 'xxx-x-x5678-x' }, proxy: null },
    },
  },
}

const key = { apiKey: 'k' }
const providers = [
  {
    name: 'easySlip',
    make: (f: typeof fetch) => easySlip({ ...key, fetch: f }),
    url: 'https://api.easyslip.com/v2/verify/bank',
    sends: { payload: text },
    found: easySlipFound,
    missing: { success: false, error: { code: 'SLIP_NOT_FOUND' } },
    early: { success: false, error: { code: 'SLIP_PENDING' } },
    badKey: { success: false, error: { code: 'INVALID_API_KEY' } },
  },
  {
    name: 'thunder',
    make: (f: typeof fetch) => thunder({ ...key, fetch: f }),
    url: 'https://api.thunder.in.th/v2/verify/bank',
    sends: { payload: text },
    found: easySlipFound,
    missing: { success: false, error: { code: 'SLIP_NOT_FOUND' } },
    early: { success: false, error: { code: 'SLIP_PENDING' } },
    badKey: { success: false, error: { code: 'INVALID_API_KEY' } },
  },
  {
    name: 'slipOk',
    make: (f: typeof fetch) => slipOk({ ...key, branchId: '42', fetch: f }),
    url: 'https://api.slipok.com/api/line/apikey/42',
    sends: { data: text },
    found: slipOkFound,
    missing: { code: 1011, message: 'not found' },
    early: { code: 1010, message: 'wait', data: { delay: 5 } },
    badKey: { code: 1002, message: 'unauthorized' },
  },
  {
    name: 'checkslip',
    make: (f: typeof fetch) => checkslip({ ...key, fetch: f }),
    url: 'https://api.checkslip.com/api/slips/lookup',
    sends: { qr: text },
    found: checkslipFound,
    missing: { outcome: 'NOT_FOUND' },
    early: { status: 503, code: 'UNAVAILABLE', reason: 'NOT_SEEN' },
    badKey: { status: 401, code: 'UNAUTHENTICATED' },
  },
  {
    name: 'slip2go',
    make: (f: typeof fetch) => slip2go({ ...key, baseUrl: 'https://slip.example/', fetch: f }),
    url: 'https://slip.example/api/verify-slip/qr-code/info',
    sends: { payload: { qrCode: text } },
    found: slip2goFound,
    missing: { code: '200404', message: 'Slip not found.' },
    badKey: { code: '401001', message: 'Unauthorized' },
  },
]

describe.each(providers)('$name', (p) => {
  it('sends the QR text and maps the answer', async () => {
    const { fetch, calls } = reply(p.found)
    const transfer = await p.make(fetch)(slip)
    expect(calls[0]).toMatchObject({ url: p.url, body: p.sends })
    expect(transfer).toMatchObject({
      transRef: 'REF123',
      sendingBank: '004',
      amount: 1250,
      sender: { name: 'นาย ตัวอย่าง', account: 'xxx-x-x1234-x' },
      receiver: { name: 'ร้าน ตัวอย่าง', account: 'xxx-x-x5678-x' },
    })
    // Slip2Go does not document its timezone, so the adapter leaves the time out.
    expect(transfer?.paidAt?.toISOString()).toBe(
      p.name === 'slip2go' ? undefined : '2026-10-02T03:42:00.000Z',
    )
  })

  it('returns null only when the provider says there is no such transfer', async () => {
    expect(await p.make(reply(p.missing, 404).fetch)(slip)).toBeNull()
    await expect(p.make(reply(p.badKey, 401).fetch)(slip)).rejects.toMatchObject({ reason: 'auth' })
    await expect(p.make(reply({ hello: 'world' }, 404).fetch)(slip)).rejects.toMatchObject({
      reason: 'unexpected',
    })
    if (p.early) {
      await expect(p.make(reply(p.early, 404).fetch)(slip)).rejects.toMatchObject({
        reason: 'too-early',
      })
    }
  })

  it('never turns a changed response into a payment', async () => {
    const changed = JSON.parse(
      JSON.stringify(p.found).replace(/"(amount|satang)":\d+/g, '"$1":null'),
    )
    await expect(p.make(reply(changed).fetch)(slip)).rejects.toBeInstanceOf(VerifierError)
  })

  it('reports an HTML error page or a dead connection as unavailable', async () => {
    const html = (async () => new Response('<h1>502</h1>', { status: 502 })) as typeof fetch
    const dead = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch
    for (const f of [html, dead]) {
      await expect(p.make(f)(slip)).rejects.toMatchObject({ reason: 'unavailable' })
    }
  })

  it('works inside checkSlip', async () => {
    const result = await checkSlip(text, {
      ref: 'order-1',
      guard: createSlipGuard(),
      verifier: p.make(reply(p.found).fetch),
      expect: { amount: 1250, receiverAccount: ['999-9-99999-9', '123-4-55678-9'] },
    })
    expect(result.status).toBe('paid')
  })
})

it('treats a forged slip as an answer, and a duplicate lookup as none', async () => {
  const forged = [
    slip2go({
      ...key,
      baseUrl: 'https://s.example',
      fetch: reply({ code: '200500', message: 'Fraud' }).fetch,
    }),
    checkslip({ ...key, fetch: reply({ status: 422, code: 'QR_TAMPERED' }, 422).fetch }),
  ]
  for (const verify of forged) expect(await verify(slip)).toBeNull()

  const seen = checkslip({
    ...key,
    fetch: reply({ ...checkslipFound, outcome: 'DUPLICATE' }).fetch,
  })
  await expect(seen(slip)).rejects.toMatchObject({ providerCode: 'DUPLICATE' })
})

it('refuses an answer that does not say which transfer it is about', async () => {
  const anonymous = JSON.parse(JSON.stringify(easySlipFound).replace('"id":"004"', '"id":""'))
  await expect(easySlip({ ...key, fetch: reply(anonymous).fetch })(slip)).rejects.toMatchObject({
    reason: 'unexpected',
  })
})

it('sends Checkslip the same idempotency key every time', async () => {
  const { fetch, calls } = reply(checkslipFound)
  const verify = checkslip({ ...key, fetch })
  await verify(slip)
  await verify(slip)
  expect(calls[0]!.headers['idempotency-key']).toBe(calls[1]!.headers['idempotency-key'])
})

it('refuses TrueMoney slips, which these endpoints do not take', async () => {
  const wallet = parseSlip(trueMoneySlipPayload('P2P', '123', '02102026')) as { slip: Slip }
  const { fetch, calls } = reply(easySlipFound)
  await expect(easySlip({ ...key, fetch })(wallet.slip)).rejects.toMatchObject({
    reason: 'unsupported',
  })
  expect(calls).toHaveLength(0)
})

describe('firstAvailable', () => {
  const down = async () => {
    throw new VerifierError('A', 'unavailable')
  }

  it('skips a provider that fails, but believes one that says no', async () => {
    const found = vi.fn(async () => ({ transRef: 'REF123', amount: 1 }))
    expect(await firstAvailable(down, found)(slip)).toMatchObject({ amount: 1 })
    found.mockClear()
    expect(await firstAvailable(async () => null, found)(slip)).toBeNull()
    expect(found).not.toHaveBeenCalled()
  })

  it('throws when nobody answers', async () => {
    await expect(firstAvailable(down, down)(slip)).rejects.toBeInstanceOf(AggregateError)
  })
})
