import { createBillPayment } from './promptpay.js'

/**
 * The barcode at the bottom of Thai bills, defined by the Bank of Thailand in "Standard Payment
 * Barcode": a pipe, then biller, two references and the amount in satang, separated by CR.
 */
export interface BillBarcode {
  /** Tax ID and 2-digit suffix: 15 digits, or 12 for an old 10-digit tax ID */
  billerId: string
  ref1: string
  ref2?: string
  /** Amount in baht. Missing when the payer may choose it. */
  amount?: number
}

const BILLER = /^(\d{12}|\d{15})$/
// The standard says digits only, but billers also print letters and their bills still have to work.
const REF = /^[0-9A-Za-z]{1,18}$/

/** Read the text of a bill barcode. Returns `null` when it is something else. */
export function parseBillBarcode(text: string): BillBarcode | null {
  // Some scanners type CR as LF or CRLF, or end the line for you.
  const fields = text.replace(/\r\n|\n/g, '\r').split('\r')
  if (fields.length === 5 && fields[4] === '') fields.pop()
  const [head, ref1, ref2, satang] = fields
  if (fields.length !== 4 || !head?.startsWith('|')) return null
  const billerId = head.slice(1)
  if (!BILLER.test(billerId) || !REF.test(ref1!) || !/^\d{1,10}$/.test(satang!)) return null
  if (ref2 && !REF.test(ref2)) return null
  return {
    billerId,
    ref1: ref1!,
    ...(ref2 && { ref2 }),
    ...(Number(satang) > 0 && { amount: Number(satang) / 100 }),
  }
}

/** The text to print as Code 128 on a bill. */
export function createBillBarcode({ billerId, ref1, ref2 = '', amount }: BillBarcode): string {
  if (!BILLER.test(billerId)) {
    throw new RangeError('Biller must be a tax ID and a 2-digit suffix, 15 digits in total')
  }
  if (!REF.test(ref1) || (ref2 && !REF.test(ref2))) {
    throw new RangeError('References take 1 to 18 letters or digits')
  }
  const satang = amount === undefined ? 0 : Math.round(amount * 100)
  if (
    amount !== undefined &&
    !(satang > 0 && satang < 1e10 && Math.abs(satang - amount * 100) < 1e-6)
  ) {
    throw new RangeError(`Amount must be 0.01 to 99,999,999.99 with 2 decimals, got ${amount}`)
  }
  return `|${billerId}\r${ref1}\r${ref2}\r${satang}`
}

/** Turn a printed bill barcode into a PromptPay bill payment QR payload. */
export function billBarcodeToPromptPay(text: string): string {
  const bill = parseBillBarcode(text)
  if (!bill) throw new TypeError('Not a Thai bill payment barcode')
  return createBillPayment(bill)
}
