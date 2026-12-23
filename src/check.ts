import { createSlipGuard, type SlipGuard } from './guard.js'
import { readSlip, type ImageInput } from './image.js'
import { parseSlip, type Slip, type SlipErrorCode } from './slip.js'
import { verifySlip, type Expectations, type Transfer, type Verifier } from './verify.js'

/** Where the money must have gone: a bank account, a PromptPay id, or both. */
export type ReceiverExpectation =
  | Required<Pick<Expectations, 'receiverAccount'>>
  | Required<Pick<Expectations, 'receiverPromptPay'>>

/** Without an amount and a receiver, a real slip for another order or another shop would pass. */
export type PaymentExpectations = Expectations & { amount: number } & ReceiverExpectation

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
  /**
   * The provider confirmed the transfer and it matches. `repeated` is false exactly once per slip,
   * and true when the same order asks again.
   */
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
  const receiver = expect?.receiverAccount?.length || expect?.receiverPromptPay?.length
  if (verifier && (expect?.amount === undefined || !receiver)) {
    throw new TypeError(
      'checkSlip needs expect.amount and expect.receiverAccount or receiverPromptPay to verify a slip',
    )
  }

  const read = typeof input === 'string' ? parseSlip(input) : await readSlip(input)
  if (!read.ok) {
    return { status: 'unreadable', code: read.code, message: read.message, slip: read.slip }
  }
  const { slip } = read

  // Claim before asking, so two orders with one slip cannot both pass while the provider answers.
  const claim = await guard.claim(slip, ref)
  if (!claim.ok) return { status: 'duplicate', slip, usedBy: claim.usedBy }
  if (!verifier) return { status: 'unverified', slip, repeated: claim.repeated ?? false }

  let check
  try {
    check = await verifySlip(slip, verifier, expect)
  } catch (error) {
    return { status: 'pending', slip, error }
  }
  if (check.ok) {
    // The claim above may be gone: another call for this order can have released it meanwhile.
    // This one is never released, so it decides who gets the money.
    const paid = await guard.confirm(slip, ref)
    if (!paid.ok) return { status: 'duplicate', slip, usedBy: paid.usedBy }
    return { status: 'paid', slip, transfer: check.transfer, repeated: paid.repeated ?? false }
  }

  // Not a payment for this order, so give the slip back.
  await guard.release(slip, claim.claimId)
  return check.reason === 'NOT_FOUND'
    ? { status: 'not_found', slip }
    : { status: 'mismatch', slip, transfer: check.transfer, problems: check.problems }
}
