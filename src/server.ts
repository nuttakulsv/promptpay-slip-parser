import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { checkSlip, type ReceiverExpectation } from './check.js'
import { createSlipGuard, type ClaimOwner, type SlipStore } from './guard.js'
import { imageSize } from './image-size.js'
import { readSlip } from './image.js'
import { parseSlip } from './slip.js'
import type { Expectations, Verifier } from './verify.js'

/**
 * Used slips in a SQLite file, so they survive a restart. Several processes on one machine can
 * share the file. Needs Node.js 22.13 or newer (node:sqlite).
 */
export class SqliteStore implements SlipStore {
  private constructor(private readonly db: DatabaseSync) {}

  static async open(path: string): Promise<SqliteStore> {
    const sqlite = await import('node:sqlite').catch(() => {
      throw new Error(`SqliteStore needs Node.js 22.13 or newer, this is ${process.version}`)
    })
    const db = new sqlite.DatabaseSync(path)
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS used_slips (
        key TEXT PRIMARY KEY, claim_id TEXT NOT NULL, ref TEXT,
        claimed_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
      ) STRICT;
    `)
    return new SqliteStore(db)
  }

  async claim(key: string, ttlSeconds: number, { id, ref }: ClaimOwner): Promise<boolean> {
    const now = Date.now()
    // One statement, so two processes cannot both see the slip as unused.
    const { changes } = this.db
      .prepare(
        `INSERT INTO used_slips (key, claim_id, ref, claimed_at, expires_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET claim_id = excluded.claim_id, ref = excluded.ref,
           claimed_at = excluded.claimed_at, expires_at = excluded.expires_at
         WHERE used_slips.expires_at <= excluded.claimed_at`,
      )
      .run(key, id, ref ?? null, now, now + ttlSeconds * 1000)
    return Number(changes) === 1
  }

  async release(key: string, claimId?: string): Promise<boolean> {
    const { changes } = this.db
      .prepare('DELETE FROM used_slips WHERE key = ?1 AND (?2 IS NULL OR claim_id = ?2)')
      .run(key, claimId ?? null)
    return Number(changes) === 1
  }

  async holder(key: string): Promise<ClaimOwner | undefined> {
    const row = this.db
      .prepare('SELECT claim_id, ref FROM used_slips WHERE key = ? AND expires_at > ?')
      .get(key, Date.now()) as { claim_id: string; ref: string | null } | undefined
    return row && { id: row.claim_id, ref: row.ref ?? undefined }
  }

  close(): void {
    this.db.close()
  }
}

export interface SlipServerOptions {
  /** Must check the claim id on release and know the holder, like `SqliteStore` does. */
  store: SlipStore & Required<Pick<SlipStore, 'holder'>>
  /** Require `Authorization: Bearer <apiKey>` on everything except /health. */
  apiKey?: string
  /** Turns on `POST /v1/check`, which asks the provider and compares amount and receiver. */
  verify?: { verifier: Verifier; maxAgeMinutes?: number } & ReceiverExpectation & Expectations
  /** Largest upload. Default 10 MB. */
  maxBytes?: number
  /** Largest image in pixels, checked before decoding. Default 50 million. */
  maxPixels?: number
  /** How long a used slip stays blocked. Default 10 years: an old slip is still a used slip. */
  ttlSeconds?: number
  /** Gets one JSON line per request. Never contains the transaction reference. */
  log?: (line: string) => void
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/**
 * HTTP API around the parser, the duplicate check and, with `verify`, a slip provider.
 *
 * ponytail: decoding runs on the event loop, one image at a time. When that is too slow, start
 * more processes on the same --db file.
 */
export function createSlipServer(options: SlipServerOptions): Server {
  const { store, apiKey, log, maxBytes = 10 * 1024 * 1024, maxPixels = 50_000_000 } = options
  const guard = createSlipGuard({ store, ttlSeconds: options.ttlSeconds })

  /** The QR text, or image bytes that are safe to decode. */
  async function input(req: IncomingMessage): Promise<string | Buffer> {
    const body = await readBody(req, maxBytes)
    if (req.headers['content-type']?.split(';')[0]!.trim().toLowerCase() === 'text/plain') {
      return body.toString()
    }
    const size = imageSize(body)
    if (!size) {
      throw new HttpError(
        415,
        'NOT_AN_IMAGE',
        'Send the image bytes as the request body (PNG, JPEG, WebP, GIF or BMP), or the QR text as text/plain',
      )
    }
    if (size.width * size.height > maxPixels) {
      throw new HttpError(413, 'IMAGE_TOO_LARGE', `Image is ${size.width}x${size.height} pixels`)
    }
    return body
  }

  async function read(req: IncomingMessage) {
    const slip = await input(req)
    if (typeof slip === 'string') return parseSlip(slip)
    const { codes: _codes, ...result } = await readSlip(slip)
    return result
  }

  async function route(req: IncomingMessage, url: URL): Promise<[number, unknown?]> {
    const path = `${req.method} ${url.pathname}`
    if (path === 'GET /health') return [200, { status: 'ok' }]
    if (apiKey && !sameSecret(req.headers.authorization ?? '', `Bearer ${apiKey}`)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Missing or wrong API key')
    }

    if (path === 'POST /v1/read') {
      const result = await read(req)
      return [result.ok ? 200 : 422, result]
    }
    if (path === 'POST /v1/claim') {
      const ref = requiredParam(url, 'ref')
      const result = await read(req)
      if (!result.ok) return [422, result]
      const claim = await guard.claim(result.slip, ref)
      if (claim.ok) {
        const { key, claimId, repeated = false } = claim
        return [200, { ok: true, key, claimId, ref, repeated, slip: result.slip }]
      }
      return [
        409,
        {
          ok: false,
          code: 'DUPLICATE_SLIP',
          message: 'This slip was already used',
          usedBy: claim.usedBy,
          slip: result.slip,
        },
      ]
    }
    if (path === 'POST /v1/check') {
      if (!options.verify) {
        throw new HttpError(
          501,
          'NO_VERIFIER',
          'Start the service with a slip provider to use this',
        )
      }
      const { verifier, ...expect } = options.verify
      const [ref, amount] = [requiredParam(url, 'ref'), Number(requiredParam(url, 'amount'))]
      if (!(amount > 0))
        throw new HttpError(400, 'BAD_REQUEST', 'amount must be baht, like 1250.50')
      const slip = await input(req)
      const result = await checkSlip(slip, { ref, guard, verifier, expect: { ...expect, amount } })
      if (result.status !== 'pending') {
        if (!('transfer' in result)) return [CHECK_STATUS[result.status], result]
        // `raw` is for logs, has whatever the provider sent and may not even be JSON.
        const { raw: _raw, ...transfer } = result.transfer
        return [CHECK_STATUS[result.status], { ...result, transfer }]
      }
      log?.(JSON.stringify({ msg: 'verifier', error: String(result.error) }))
      return [503, { status: 'pending', slip: result.slip }]
    }
    if (path === 'POST /v1/release') {
      const [key, claimId] = [requiredParam(url, 'key'), requiredParam(url, 'claimId')]
      if ((await store.release(key, claimId)) === false && (await store.holder(key))) {
        throw new HttpError(409, 'NOT_YOUR_CLAIM', 'A different claim holds this slip')
      }
      return [204]
    }
    throw new HttpError(404, 'NOT_FOUND', 'No such endpoint')
  }

  const server = createServer(async (req, res) => {
    const started = performance.now()
    let path = '?'
    let status: number
    let body: unknown
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      path = url.pathname
      ;[status, body] = await route(req, url)
    } catch (err) {
      if (err instanceof HttpError) {
        status = err.status
        body = { ok: false, code: err.code, message: err.message }
      } else {
        status = 500
        body = { ok: false, code: 'INTERNAL', message: 'Unexpected error' }
        log?.(JSON.stringify({ msg: 'error', error: String(err) }))
      }
    }
    send(req, res, status, body)
    const ms = Math.round(performance.now() - started)
    const { code, status: outcome } = (body ?? {}) as { code?: string; status?: string }
    log?.(JSON.stringify({ msg: 'request', method: req.method, path, status, code, outcome, ms }))
  })
  server.requestTimeout = 30_000
  return server
}

const CHECK_STATUS = {
  paid: 200,
  unverified: 200,
  duplicate: 409,
  not_found: 422,
  mismatch: 422,
  unreadable: 422,
} as const

function send(req: IncomingMessage, res: ServerResponse, status: number, body: unknown) {
  // Part of an upload may still be on the wire; do not reuse the connection for it.
  if (!req.complete) res.setHeader('connection', 'close')
  if (status === 401) res.setHeader('www-authenticate', 'Bearer')
  if (body === undefined) return void res.writeHead(status).end()
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function requiredParam(url: URL, name: string): string {
  const value = url.searchParams.get(name)
  if (!value || value.length > 200) {
    throw new HttpError(400, 'BAD_REQUEST', `Query parameter "${name}" needs 1 to 200 characters`)
  }
  return value
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const tooLarge = () => new HttpError(413, 'BODY_TOO_LARGE', `Limit is ${maxBytes} bytes`)
  if (Number(req.headers['content-length'] ?? 0) > maxBytes) throw tooLarge()
  const chunks: Buffer[] = []
  let size = 0
  // Leaving the loop must not destroy the socket, or the client never sees the 413.
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxBytes) throw tooLarge()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function sameSecret(a: string, b: string): boolean {
  const hash = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(hash(a), hash(b))
}
