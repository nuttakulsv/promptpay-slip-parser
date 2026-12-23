// Ask the bank itself instead of a slip checking service. Both APIs need a merchant contract,
// OAuth credentials and, for KBank, mutual TLS, so they are examples and not part of the package.
//
// SCB:   written from the public reference. It documents QR 30 payments and sendingBank 014 only.
// KBank: written from public clients, because the portal needs a login. Compare it with your spec.
//
// Return null only when the bank says there is no such transfer. Throw for everything else, so
// that a bad key or an outage never looks like a fake slip.

/**
 * SCB Open API: GET /v1/payment/billpayment/transactions/{transRef}?sendingBank=xxx
 * @param {{ baseUrl?: string, apiKey: string, getToken: () => Promise<string> }} opts
 * @returns {import('promptpay-slip-parser').Verifier}
 */
export function scbVerifier({ baseUrl = 'https://api.partners.scb/partners/', apiKey, getToken }) {
  return async (slip) => {
    if (slip.kind !== 'bank') throw new Error('SCB can only look up bank slips')
    const url = new URL(
      `v1/payment/billpayment/transactions/${encodeURIComponent(slip.transRef)}`,
      baseUrl,
    )
    url.searchParams.set('sendingBank', slip.sendingBank)
    const res = await fetch(url, {
      headers: {
        authorization: `Bearer ${await getToken()}`,
        resourceOwnerId: apiKey,
        requestUId: crypto.randomUUID(),
        'accept-language': 'EN',
      },
      signal: AbortSignal.timeout(10_000),
    })
    const body = await res.json()
    if (body.status?.code === 1104) return null // "Requested entity record does not exist"
    if (body.status?.code !== 1000) {
      throw new Error(`SCB ${body.status?.code}: ${body.status?.description}`)
    }
    return toTransfer(body.data)
  }
}

/**
 * KBank Open API: POST /v1/verslip/kbank/verify
 * Requires the client certificate configured on your HTTP agent (mutual TLS).
 * @param {{ baseUrl?: string, getToken: () => Promise<string>, notFoundCodes: string[], fetchImpl?: typeof fetch }} opts
 *   `notFoundCodes`: the statusCode values that mean "no such transfer" in your KBank spec
 * @returns {import('promptpay-slip-parser').Verifier}
 */
export function kbankVerifier({
  baseUrl = 'https://openapi.kasikornbank.com/',
  getToken,
  notFoundCodes,
  fetchImpl = fetch,
}) {
  return async (slip) => {
    if (slip.kind !== 'bank') throw new Error('KBank can only look up bank slips')
    const res = await fetchImpl(new URL('v1/verslip/kbank/verify', baseUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${await getToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        rqUID: crypto.randomUUID(),
        rqDt: new Date().toISOString(),
        data: { sendingBank: slip.sendingBank, transRef: slip.transRef },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    const body = await res.json()
    if (notFoundCodes.includes(body.statusCode)) return null
    if (body.statusCode !== '0000')
      throw new Error(`KBank ${body.statusCode}: ${body.statusMessage}`)
    return toTransfer(body.data)
  }
}

/** transDate is yyyyMMdd and transTime is HH:mm:ss, both Bangkok time. */
function toTransfer(data) {
  const d = data.transDate
  const paidAt = new Date(
    `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${data.transTime}+07:00`,
  )
  return {
    transRef: data.transRef,
    amount: Number(data.amount),
    paidAt,
    sender: { name: data.sender?.displayName, account: data.sender?.account?.value },
    receiver: {
      name: data.receiver?.displayName,
      account: data.receiver?.account?.value,
      proxy: data.receiver?.proxy?.value,
    },
    raw: data,
  }
}
