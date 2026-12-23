import { createSlipGuard, type SlipGuard } from './guard.js'
import { readSlip, type ImageInput } from './image.js'
import { parseSlip, type Slip, type SlipErrorCode } from './slip.js'
import { verifySlip, type Expectations, type Transfer, type Verifier } from './verify.js'

/** Without these two, a real slip for another amount or another shop would pass. */
export type PaymentExpectations = Expectations &
  Required<Pick<Expectations, 'amount' | 'receiverAccount'>>

export type CheckSlipOptions = CommonOptions &
  (
    | {
        /** Looks the transfer up at your bank or a slip checking service */
        verifier: Verifier
        /** What the transfer must match */
        expect: PaymentExpectations
      }
    // Without a verifier the best possible outcome is `unverified`.
    | { verifier?: undefined; expect?: undefined }
  )

interface CommonOptions {
  /** Your order id. The same order may send the same slip again; another order may not. */
  ref: string
  /**
   * Remembers used slips. Create one with `createSlipGuard` and share it between calls. The default
   * lives in this process and forgets everything on restart.
   */
  guard?: SlipGuard
}

export type CheckSlipResult =
  /** The provider confirmed the transfer and it matches. Ship the order. */
  | { status: 'paid'; slip: Slip; transfer: Transfer; repeated: boolean }
  /** Readable and not used before, but nobody was asked whether the money arrived. */
  | { status: 'unverified'; slip: Slip; repeated: boolean }
  /** The provider could not answer. The slip stays reserved for this order; try again later. */
  | { status: 'pending'; slip: Slip; error: unknown }
  | { status: 'duplicate'; slip: Slip; usedBy?: string }
  /** The provider does not know this transfer: fake, or too new to be visible. */
  | { status: 'not_found'; slip: Slip }
  | { status: 'mismatch'; slip: Slip; transfer: Transfer; problems: string[] }
  | { status: 'unreadable'; code: SlipErrorCode; message: string; slip?: Slip }

const processGuard = createSlipGuard()

/**
 * Everything between "the customer sent a picture" and "ship the order": read the QR, block a slip
 * that was used before, ask the provider, compare amount and receiver.
 *
 * Takes an image, or the QR text if you already have it.
 */
export async function checkSlip(
  input: ImageInput | string,
  { ref, guard = processGuard, verifier, expect }: CheckSlipOptions,
): Promise<CheckSlipResult> {
  if (!ref) throw new TypeError('checkSlip needs a ref, for example the order id')
  if (verifier && (expect?.amount === undefined || !expect.receiverAccount?.length)) {
    throw new TypeError('checkSlip needs expect.amount and expect.receiverAccount to verify a slip')
  }

  const read = typeof input === 'string' ? parseSlip(input) : await readSlip(input)
  if (!read.ok) {
    return { status: 'unreadable', code: read.code, message: read.message, slip: read.slip }
  }
  const { slip } = read

  // Claim before asking, so two orders with one slip cannot both pass while the provider answers.
  const claim = await guard.claim(slip, ref)
  if (!claim.ok) return { status: 'duplicate', slip, usedBy: claim.usedBy }
  const repeated = claim.repeated ?? false
  if (!verifier) return { status: 'unverified', slip, repeated }

  let check
  try {
    check = await verifySlip(slip, verifier, expect)
  } catch (error) {
    return { status: 'pending', slip, error }
  }
  if (check.ok) return { status: 'paid', slip, transfer: check.transfer, repeated }

  // Not a payment for this order, so give the slip back. A repeated claim belongs to an earlier
  // call that may have ended in "paid"; that one is not ours to undo.
  if (!repeated) await guard.release(slip, claim.claimId)
  return check.reason === 'NOT_FOUND'
    ? { status: 'not_found', slip }
    : { status: 'mismatch', slip, transfer: check.transfer, problems: check.problems }
}
