import { slipKey, type BankSlip, type Slip } from './slip.js'
import type { Transfer, Verifier } from './verify.js'

/** The provider did not give an answer. It says nothing about the slip: try again, or ask another. */
export class VerifierError extends Error {
  constructor(
    readonly provider: string,
    readonly reason: 'unavailable' | 'too-early' | 'quota' | 'auth' | 'unsupported' | 'unexpected',
    /** The provider's own code */
    readonly providerCode?: string,
    options?: ErrorOptions,
  ) {
    super(`${provider}: ${reason}${providerCode ? ` (${providerCode})` : ''}`, options)
    this.name = 'VerifierError'
  }
}

export interface VerifierOptions {
  apiKey: string
  baseUrl?: string
  /** Default 10 seconds */
  timeoutMs?: number
  fetch?: typeof fetch
}

type Json = Record<string, any>
type Reasons = Record<string, VerifierError['reason']>

/** EasySlip API v2: https://document.easyslip.com */
export function easySlip(options: VerifierOptions): Verifier {
  return easySlipV2('EasySlip', 'https://api.easyslip.com', options)
}

/** Thunder Solution API v2: https://document.thunder.in.th. Same contract as EasySlip. */
export function thunder(options: VerifierOptions): Verifier {
  return easySlipV2('Thunder', 'https://api.thunder.in.th', options)
}

const EASYSLIP: Reasons = {
  SLIP_PENDING: 'too-early', // a 404 too, but it means "ask again in a few minutes"
  QUOTA_EXCEEDED: 'quota',
  RATE_LIMIT_EXCEEDED: 'unavailable',
  API_SERVER_ERROR: 'unavailable',
  INTERNAL_SERVER_ERROR: 'unavailable',
  MISSING_API_KEY: 'auth',
  INVALID_API_KEY: 'auth',
  IP_NOT_ALLOWED: 'auth',
}

function easySlipV2(name: string, url: string, options: VerifierOptions): Verifier {
  return async (input) => {
    const slip = bankSlip(name, input)
    const { body } = await post(name, options, `${options.baseUrl ?? url}/v2/verify/bank`, {
      headers: { authorization: `Bearer ${options.apiKey}` },
      body: { payload: slip.raw },
    })
    if (body.success !== true) {
      const code = String(body.error?.code)
      if (code === 'SLIP_NOT_FOUND') return null
      throw new VerifierError(name, EASYSLIP[code] ?? 'unexpected', code)
    }
    const raw = body.data?.rawSlip
    return transfer(name, body, {
      transRef: raw?.transRef,
      sendingBank: raw?.sender?.bank?.id,
      amount: raw?.amount?.amount,
      paidAt: raw?.date,
      sender: easySlipParty(raw?.sender),
      receiver: easySlipParty(raw?.receiver),
    })
  }
}

const easySlipParty = (party?: Json) => ({
  name: party?.account?.name?.th ?? party?.account?.name?.en,
  account: party?.account?.bank?.account,
  proxy: party?.account?.proxy?.account,
})

const SLIPOK: Reasons = {
  1001: 'auth',
  1002: 'auth',
  1003: 'quota',
  1004: 'quota',
  1015: 'quota',
  1009: 'unavailable',
  1010: 'too-early',
}

/** SlipOK: https://slipok.com/api-documentation */
export function slipOk(options: VerifierOptions & { branchId: string }): Verifier {
  return async (input) => {
    const slip = bankSlip('SlipOK', input)
    const base = options.baseUrl ?? 'https://api.slipok.com'
    const path = `/api/line/apikey/${encodeURIComponent(options.branchId)}`
    const { body } = await post('SlipOK', options, base + path, {
      headers: { 'x-authorization': options.apiKey },
      body: { data: slip.raw },
    })
    if (body.success !== true) {
      const code = String(body.code)
      if (code === '1011') return null
      throw new VerifierError('SlipOK', SLIPOK[code] ?? 'unexpected', code)
    }
    const { data } = body
    const party = (p?: Json) => ({
      name: p?.displayName || p?.name,
      account: p?.account?.value,
      proxy: p?.proxy?.value,
    })
    return transfer('SlipOK', body, {
      transRef: data?.transRef,
      sendingBank: data?.sendingBank,
      amount: data?.amount,
      paidAt: bangkokTime(data?.transDate, data?.transTime),
      sender: party(data?.sender),
      receiver: party(data?.receiver),
    })
  }
}

const CHECKSLIP: Reasons = {
  UNAVAILABLE: 'unavailable',
  RATE_LIMITED: 'unavailable',
  NO_CREDIT: 'quota',
  CREDIT_EXPIRED: 'quota',
  CAMPAIGN_DAILY_LIMIT: 'quota',
  UNAUTHENTICATED: 'auth',
}

/** Checkslip: https://checkslip.com/en/docs */
export function checkslip(options: VerifierOptions): Verifier {
  return async (input) => {
    const slip = bankSlip('Checkslip', input)
    const base = options.baseUrl ?? 'https://api.checkslip.com'
    const { body } = await post('Checkslip', options, `${base}/api/slips/lookup`, {
      // The same key gets the same answer again. Without it a retry would get DUPLICATE.
      headers: { authorization: `Bearer ${options.apiKey}`, 'idempotency-key': slipKey(slip) },
      body: { qr: slip.raw },
    })
    // A slip that the provider calls forged is an answer too: do not go and ask somebody else.
    if (body.outcome === 'NOT_FOUND' || body.code === 'QR_TAMPERED') return null
    if (body.outcome !== 'FOUND') {
      // DUPLICATE: looked up before without our key, for example in the dashboard. It has no
      // receiver, so it cannot confirm anything.
      const code = String(body.outcome ?? body.code)
      const reason = body.reason === 'NOT_SEEN' ? 'too-early' : CHECKSLIP[code]
      throw new VerifierError('Checkslip', reason ?? 'unexpected', body.reason ?? code)
    }
    const found = body.slip
    // `account` is only the last visible digits, which are not always the last digits.
    const party = (p?: Json) => ({ name: p?.name_th ?? p?.name_en, account: p?.account_masked })
    const satang = found?.amount?.satang
    return transfer('Checkslip', body, {
      transRef: found?.trans_ref,
      sendingBank: found?.sender?.bank?.bot_code,
      amount: Number.isInteger(satang) ? satang / 100 : undefined,
      paidAt: found?.transferred_at,
      sender: party(found?.sender),
      receiver: party(found?.receiver),
    })
  }
}

const SLIP2GO: Reasons = {
  200502: 'unavailable',
  429000: 'unavailable',
  500500: 'unavailable',
  500503: 'unavailable',
  401001: 'auth',
  401002: 'auth',
  401003: 'auth',
  401007: 'auth',
  401004: 'quota',
  401005: 'quota',
  401006: 'quota',
}

/**
 * Slip2Go: https://slip2go.com/guide. Your `baseUrl` is in the dashboard under API Connect.
 *
 * `paidAt` is left out: the docs do not say whether the "Z" in their time means UTC or Bangkok,
 * and being 7 hours wrong is worse than not knowing. `maxAgeMinutes` therefore always fails here.
 */
export function slip2go(options: VerifierOptions & { baseUrl: string }): Verifier {
  return async (input) => {
    const slip = bankSlip('Slip2Go', input)
    const url = `${options.baseUrl.replace(/\/$/, '')}/api/verify-slip/qr-code/info`
    const { body } = await post('Slip2Go', options, url, {
      headers: { authorization: `Bearer ${options.apiKey}` },
      body: { payload: { qrCode: slip.raw } },
    })
    const code = String(body.code)
    if (code === '200404' || code === '200500') return null // not found, or judged a fake
    if (code !== '200000' && code !== '200200') {
      throw new VerifierError('Slip2Go', SLIP2GO[code] ?? 'unexpected', code)
    }
    const party = (p?: Json) => ({
      name: p?.account?.name,
      account: p?.account?.bank?.account,
      proxy: p?.account?.proxy?.account,
    })
    return transfer('Slip2Go', body, {
      transRef: body.data?.transRef,
      sendingBank: body.data?.sender?.bank?.id,
      amount: body.data?.amount,
      sender: party(body.data?.sender),
      receiver: party(body.data?.receiver),
    })
  }
}

/**
 * Ask the providers in order and use the first answer. Only a provider that fails is skipped:
 * "no such transfer" is an answer.
 */
export function firstAvailable(...verifiers: [Verifier, ...Verifier[]]): Verifier {
  return async (slip) => {
    const errors: unknown[] = []
    for (const verifier of verifiers) {
      try {
        return await verifier(slip)
      } catch (err) {
        errors.push(err)
      }
    }
    throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'No provider answered')
  }
}

function bankSlip(provider: string, slip: Slip): BankSlip {
  if (slip.kind !== 'bank') throw new VerifierError(provider, 'unsupported', slip.kind)
  return slip
}

async function post(
  provider: string,
  options: VerifierOptions,
  url: string,
  request: { headers: Record<string, string>; body: unknown },
): Promise<{ body: Json }> {
  let res: Response
  let body: unknown
  try {
    res = await (options.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    })
    body = await res.json()
  } catch (cause) {
    // No connection, a timeout, or an HTML error page from a proxy
    throw new VerifierError(provider, 'unavailable', undefined, { cause })
  }
  if (typeof body !== 'object' || body === null) {
    throw new VerifierError(provider, 'unexpected', `HTTP ${res.status}`)
  }
  return { body }
}

/** Providers change. Anything without a usable amount is an error, never a transfer of 0 or NaN. */
function transfer(
  provider: string,
  raw: unknown,
  fields: {
    transRef: unknown
    sendingBank?: unknown
    amount: unknown
    paidAt?: unknown
    sender: Party
    receiver: Party
  },
): Transfer {
  const amount = fields.amount === '' || fields.amount === null ? NaN : Number(fields.amount)
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new VerifierError(provider, 'unexpected', 'no amount in the response')
  }
  // Without both we cannot tell that the answer is about the slip that was asked for.
  const sendingBank = fields.sendingBank ? String(fields.sendingBank).padStart(3, '0') : ''
  if (typeof fields.transRef !== 'string' || !fields.transRef || !sendingBank) {
    throw new VerifierError(provider, 'unexpected', 'no reference or sending bank in the response')
  }
  const paidAt = typeof fields.paidAt === 'string' ? new Date(fields.paidAt) : undefined
  return {
    transRef: fields.transRef,
    sendingBank,
    amount,
    ...(paidAt && !Number.isNaN(paidAt.getTime()) && { paidAt }),
    sender: party(fields.sender),
    receiver: party(fields.receiver),
    raw,
  }
}

type Party = { name?: unknown; account?: unknown; proxy?: unknown }

function party(p: Party) {
  const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  const [name, account, proxy] = [text(p.name), text(p.account), text(p.proxy)]
  return { ...(name && { name }), ...(account && { account }), ...(proxy && { proxy }) }
}

/** yyyyMMdd and HH:mm:ss, Bangkok time */
function bangkokTime(date: unknown, time: unknown): string | undefined {
  const d = /^(\d{4})(\d\d)(\d\d)$/.exec(String(date))
  return d ? `${d[1]}-${d[2]}-${d[3]}T${time}+07:00` : undefined
}
