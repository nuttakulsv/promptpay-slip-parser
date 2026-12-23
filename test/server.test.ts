import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Transfer } from '../src/index.js'
import { createSlipServer, SqliteStore, type SlipServerOptions } from '../src/server.js'

const hasSqlite = await import('node:sqlite').then(
  () => true,
  () => false,
)
const image = (name: string) => readFileSync(`test/fixtures/${name}`)
const tempDb = () => join(mkdtempSync(join(tmpdir(), 'slips-')), 'slips.db')
const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function start(options: Partial<SlipServerOptions> = {}, db = tempDb()) {
  const store = await SqliteStore.open(db)
  const lines: string[] = []
  const server = createSlipServer({ store, log: (l) => lines.push(l), ...options })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const stop = async () => {
    server.closeAllConnections()
    if (server.listening) await new Promise((r) => server.close(r))
  }
  cleanups.push(() => store.close(), stop)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = async (
    path: string,
    body?: Buffer | string,
    headers: Record<string, string> = {},
  ) => {
    const res = await fetch(base + path, {
      method: 'POST',
      body: typeof body === 'string' || !body ? body : new Uint8Array(body),
      headers,
    })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : undefined }
  }
  return { base, post, lines }
}

describe.runIf(hasSqlite)('slip server', () => {
  it('reads an image and a text payload', async () => {
    const { post } = await start()
    const fromImage = await post('/v1/read', image('bank-basic.png'))
    expect(fromImage.status).toBe(200)
    expect(fromImage.body.slip.transRef).toBe('016275104552BTF04123')
    const text = '004100060000010103014022000111222233344ABCD125102TH910417DF'
    const fromText = await post('/v1/read', text, { 'content-type': 'text/plain' })
    expect(fromText.body.slip.sendingBank).toBe('014')
  })

  it('answers 422 with a reason for pictures that are not slips', async () => {
    const { post } = await start()
    expect(await post('/v1/claim?ref=1', image('promptpay-only.png'))).toMatchObject({
      status: 422,
      body: { code: 'PROMPTPAY_QR' },
    })
    expect(await post('/v1/claim?ref=1', image('tampered.png'))).toMatchObject({
      status: 422,
      body: { code: 'CRC_MISMATCH' },
    })
  })

  it('gives a slip to one order, lets that order retry, and refuses the others', async () => {
    const { post } = await start()
    const slip = image('bank-basic.png')
    expect(await post('/v1/claim?ref=order-1', slip)).toMatchObject({
      status: 200,
      body: { repeated: false },
    })
    expect(await post('/v1/claim?ref=order-1', slip)).toMatchObject({
      status: 200,
      body: { repeated: true },
    })
    expect(await post('/v1/claim?ref=order-2', slip)).toMatchObject({
      status: 409,
      body: { code: 'DUPLICATE_SLIP', usedBy: 'order-1' },
    })
  })

  it('has one winner when many orders send the same slip to two servers at once', async () => {
    const db = tempDb()
    const [a, b] = [await start({}, db), await start({}, db)]
    const text = '004100060000010103014022000111222233344ABCD125102TH910417DF'
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        (i % 2 ? a : b).post(`/v1/claim?ref=o${i}`, text, { 'content-type': 'text/plain' }),
      ),
    )
    expect(results.filter((r) => r.status === 200)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409)).toHaveLength(59)
  })

  it('releases a claim only for the order that holds it', async () => {
    const { post } = await start()
    const slip = image('bank-basic.png')
    const { key, claimId } = (await post('/v1/claim?ref=a', slip)).body
    const release = (id: string) =>
      post(`/v1/release?key=${encodeURIComponent(key)}&claimId=${id}`).then((r) => r.status)
    expect(await release('someone-else')).toBe(409)
    expect((await post('/v1/claim?ref=b', slip)).status).toBe(409)
    expect(await release(claimId)).toBe(204)
    expect(await release(claimId)).toBe(204)
    expect((await post('/v1/claim?ref=a', slip)).status).toBe(200)
    // The first release arrives once more, late. It must not undo the new claim.
    expect(await release(claimId)).toBe(409)
    expect((await post('/v1/claim?ref=b', slip)).status).toBe(409)
  })

  it('checks a slip with the provider in one request', async () => {
    const receiverAccount = '123-4-55678-9'
    let answer = async (): Promise<Transfer | null> => ({
      transRef: '016275104552BTF04123',
      amount: 1250,
      receiver: { account: 'xxx-x-x5678-x' },
      raw: { id: 1n }, // JSON.stringify would throw on this
    })
    const { post, lines } = await start({ verify: { verifier: () => answer(), receiverAccount } })
    const slip = image('bank-basic.png')
    expect(await post('/v1/check?ref=a&amount=999', slip)).toMatchObject({
      status: 422,
      body: { status: 'mismatch' },
    })
    expect(await post('/v1/check?ref=a&amount=1250', slip)).toMatchObject({
      status: 200,
      body: { status: 'paid' },
    })
    expect(await post('/v1/check?ref=b&amount=1250', slip)).toMatchObject({
      status: 409,
      body: { status: 'duplicate', usedBy: 'a' },
    })
    expect((await post('/v1/check?ref=a', slip)).status).toBe(400)
    expect((await post('/v1/check?ref=a&amount=x', slip)).status).toBe(400)

    answer = async () => {
      throw new Error('provider is down')
    }
    const pending = await post('/v1/check?ref=c&amount=5', image('bank-small-qr.jpg'))
    expect(pending).toMatchObject({ status: 503, body: { status: 'pending' } })
    expect(JSON.stringify(pending.body)).not.toContain('provider is down')
    expect(lines.join('\n')).toContain('provider is down')
  })

  it('has no /v1/check without a provider, and will not start with half a configuration', async () => {
    const { post } = await start()
    expect((await post('/v1/check?ref=a&amount=1', image('bank-basic.png'))).status).toBe(501)
    const args = ['--import', 'tsx', 'src/cli.ts', 'serve', '--port', '0', '--db', tempDb()]
    const env = { ...process.env, SLIP_PROVIDER: 'easyslip', SLIP_PROVIDER_KEY: 'k' }
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'ignore', 'pipe'] })
    const [message] = (await once(child.stderr, 'data')) as [Buffer]
    expect(message.toString()).toContain('SLIP_RECEIVER')
  })

  it('requires the API key everywhere except /health', async () => {
    const { base, post } = await start({ apiKey: 's3cret' })
    expect((await fetch(`${base}/health`)).status).toBe(200)
    expect((await post('/v1/read', image('bank-basic.png'))).status).toBe(401)
    const auth = (k: string) => ({ authorization: `Bearer ${k}` })
    expect((await post('/v1/read', image('bank-basic.png'), auth('wrong'))).status).toBe(401)
    expect((await post('/v1/read', image('bank-basic.png'), auth('s3cret'))).status).toBe(200)
  })

  it('refuses oversized bodies, image bombs, non-images and bad parameters', async () => {
    const { base, post } = await start({ maxBytes: 100_000 })
    expect((await post('/v1/read', Buffer.alloc(100_001))).status).toBe(413)
    let sent = 0
    const chunked = await fetch(`${base}/v1/read`, {
      method: 'POST',
      duplex: 'half',
      body: new ReadableStream({
        async pull(c) {
          // Finite, and yields: the server runs in this same process.
          await new Promise((r) => setImmediate(r))
          if (sent++ < 50) c.enqueue(new Uint8Array(40_000))
          else c.close()
        },
      }),
    } as RequestInit).then(
      (r) => r.status,
      () => 'closed', // the server may hang up while we are still sending
    )
    expect([413, 'closed']).toContain(chunked)

    const bomb = Buffer.from(image('no-qr.png').subarray(0, 64))
    bomb.writeUInt32BE(60_000, 16)
    bomb.writeUInt32BE(60_000, 20)
    expect((await post('/v1/read', bomb)).body.code).toBe('IMAGE_TOO_LARGE')
    expect((await post('/v1/read', Buffer.from('hello'))).status).toBe(415)
    expect((await post('/v1/claim', image('bank-basic.png'))).status).toBe(400)
    expect((await post('/v1/nope')).status).toBe(404)
  })

  it('never logs the transaction reference', async () => {
    const { post, lines } = await start()
    await post('/v1/claim?ref=o1', image('bank-basic.png'))
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.join('\n')).not.toContain('BTF04123')
  })

  it('remembers used slips after kill -9', async () => {
    const db = tempDb()
    const run = async () => {
      const args = ['--import', 'tsx', 'src/cli.ts', 'serve', '--port', '0', '--db', db]
      const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] })
      cleanups.push(() => child.kill('SIGKILL'))
      const [line] = (await once(child.stdout, 'data')) as [Buffer]
      return { child, port: JSON.parse(line.toString()).port as number }
    }
    const claim = (port: number, ref: string) =>
      fetch(`http://127.0.0.1:${port}/v1/claim?ref=${ref}`, {
        method: 'POST',
        body: new Uint8Array(image('bank-basic.png')),
      }).then((r) => r.status)

    const first = await run()
    expect(await claim(first.port, 'a')).toBe(200)
    first.child.kill('SIGKILL')
    await once(first.child, 'exit')

    const second = await run()
    expect(await claim(second.port, 'b')).toBe(409)
    second.child.kill('SIGTERM')
    expect(await once(second.child, 'exit')).toEqual([0, null])
  })

  it('will not listen on a public address without an API key', async () => {
    const args = ['--import', 'tsx', 'src/cli.ts', 'serve', '--host', '0.0.0.0', '--db', tempDb()]
    const env = { ...process.env, SLIP_API_KEY: '' }
    const child = spawn(process.execPath, args, { env, stdio: 'ignore' })
    expect(await once(child, 'exit')).toEqual([2, null])
  })
})

describe.runIf(hasSqlite)('SqliteStore', () => {
  it('lets an expired claim be taken again', async () => {
    const store = await SqliteStore.open(':memory:')
    cleanups.push(() => store.close())
    expect(await store.claim('k', -1, { id: '1' })).toBe(true)
    expect(await store.holder('k')).toBeUndefined()
    expect(await store.claim('k', 60, { id: '2', ref: 'b' })).toBe(true)
    expect(await store.claim('k', 60, { id: '3' })).toBe(false)
    expect(await store.holder('k')).toEqual({ id: '2', ref: 'b' })
  })
})
