import type { Slip } from './slip.js'

/** What a bank API or slip checking service tells you about a transfer. */
export interface Transfer {
  /** Must be the reference of the slip that was asked for, or the transfer is refused */
  transRef?: string
  /** 3-digit code of the sending bank. Compared with the slip when present. */
  sendingBank?: string
  /** Amount in baht */
  amount: number
  paidAt?: Date
  sender?: { name?: string; account?: string; proxy?: string }
  /** `account` may be masked, e.g. "xxx-x-x1234-x" or "xxx-xxx-3333" */
  receiver?: {
    name?: string
    account?: string
    /** PromptPay id the money was sent to, masked as well */
    proxy?: string
  }
  /** The provider's original response, kept for logging */
  raw?: unknown
}

/** Look a slip up with your bank or provider. Return `null` when the transfer does not exist. */
export type Verifier = (slip: Slip) => Promise<Transfer | null>

export interface Expectations {
  /** Exact amount in baht */
  amount?: number
  /** Your bank account number, or several. Compared with the masked account from the provider. */
  receiverAccount?: string | string[]
  /**
   * Your PromptPay id (mobile number, tax id or e-wallet), or several. Used when the provider does
   * not return a bank account, or when you did not give one.
   */
  receiverPromptPay?: string | string[]
  /** Reject transfers older than this */
  maxAgeMinutes?: number
  now?: Date
}

export type VerifyResult =
  | { ok: true; transfer: Transfer }
  | { ok: false; reason: 'NOT_FOUND' }
  | { ok: false; reason: 'MISMATCH'; problems: string[]; transfer: Transfer }

export async function verifySlip(
  slip: Slip,
  verifier: Verifier,
  expect: Expectations = {},
): Promise<VerifyResult> {
  const transfer = await verifier(slip)
  if (!transfer) return { ok: false, reason: 'NOT_FOUND' }
  const problems = [...checkSameTransfer(slip, transfer), ...checkTransfer(transfer, expect)]
  return problems.length
    ? { ok: false, reason: 'MISMATCH', problems, transfer }
    : { ok: true, transfer }
}

/** The duplicate check blocks the slip we read, so the provider must be talking about the same one. */
function checkSameTransfer(slip: Slip, transfer: Transfer): string[] {
  const problems: string[] = []
  const ref = slip.kind === 'bank' ? slip.transRef : slip.transactionId
  if (transfer.transRef !== undefined && transfer.transRef !== ref) {
    problems.push(`Provider answered about ${transfer.transRef}, the slip says ${ref}`)
  }
  const bank = slip.kind === 'bank' ? slip.sendingBank : undefined
  if (transfer.sendingBank !== undefined && bank && transfer.sendingBank !== bank) {
    problems.push(`Money came from bank ${transfer.sendingBank}, the slip says ${bank}`)
  }
  return problems
}

/** Returns a list of human-readable problems, empty when everything matches. */
export function checkTransfer(transfer: Transfer, expect: Expectations): string[] {
  const problems: string[] = []

  if (
    expect.amount !== undefined &&
    Math.round(transfer.amount * 100) !== Math.round(expect.amount * 100)
  ) {
    problems.push(`Amount is ${transfer.amount.toFixed(2)}, expected ${expect.amount.toFixed(2)}`)
  }

  const problem = checkReceiver(transfer.receiver, expect)
  if (problem) problems.push(problem)

  if (expect.maxAgeMinutes !== undefined) {
    if (!transfer.paidAt) problems.push('Provider did not return the transfer time')
    else {
      const ageMinutes = ((expect.now ?? new Date()).getTime() - transfer.paidAt.getTime()) / 60_000
      if (ageMinutes > expect.maxAgeMinutes) {
        problems.push(
          `Transfer is ${Math.floor(ageMinutes)} minutes old, limit is ${expect.maxAgeMinutes}`,
        )
      } else if (ageMinutes < -5) {
        problems.push('Transfer time is in the future')
      }
    }
  }

  return problems
}

/**
 * Accounts are compared with accounts and PromptPay ids with PromptPay ids. Masks show about four
 * digits, so letting one stand in for the other would double the chance of a stranger matching.
 */
function checkReceiver(
  receiver: Transfer['receiver'],
  { receiverAccount, receiverPromptPay }: Expectations,
): string | undefined {
  const accounts = [receiverAccount ?? []].flat()
  const ids = [receiverPromptPay ?? []].flat()
  if (!accounts.length && !ids.length) return undefined
  if (receiver?.account && accounts.length) {
    if (accounts.some((mine) => matchesAccount(receiver.account!, mine))) return undefined
    return `Receiver account ${receiver.account} does not match ${accounts.join(' or ')}`
  }
  if (receiver?.proxy && ids.length) {
    if (ids.some((mine) => matchesPromptPay(receiver.proxy!, mine))) return undefined
    return `Receiver PromptPay ${receiver.proxy} does not match ${ids.join(' or ')}`
  }
  return 'Provider did not return a receiver that can be compared'
}

/** Same as an account, but a 10-digit mobile number must not match the end of a 13-digit tax id. */
function matchesPromptPay(masked: string, id: string): boolean {
  const length = masked.replace(/[^0-9xX*•]/g, '').length
  return length === id.replace(/\D/g, '').length && matchesAccount(masked, id)
}

/**
 * Compare a masked account ("xxx-x-x1234-x") with a full one ("123-4-51234-6").
 * Separators are ignored, values are right-aligned, and every visible digit must match. Fewer than
 * three visible digits prove nothing and never match.
 */
export function matchesAccount(masked: string, account: string): boolean {
  const m = masked.toLowerCase().replace(/[^0-9x*•]/g, '')
  const a = account.replace(/\D/g, '')
  if (m.replace(/\D/g, '').length < 3 || m.length > a.length) return false
  const offset = a.length - m.length
  return [...m].every((ch, i) => !/\d/.test(ch) || ch === a[offset + i])
}
