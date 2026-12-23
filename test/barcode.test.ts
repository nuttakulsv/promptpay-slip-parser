import { describe, expect, it } from 'vitest'
import {
  billBarcodeToPromptPay,
  createBillBarcode,
  createTrueMoney,
  parseBillBarcode,
  parsePromptPay,
} from '../src/index.js'

// The example printed in the Bank of Thailand standard, 1,000.00 baht
const BOT_EXAMPLE = '|310109999999901\r005418781579149999\r000000000025062004\r100000'

describe('bill barcode', () => {
  it('reads and writes the example from the standard', () => {
    const bill = parseBillBarcode(BOT_EXAMPLE)!
    expect(bill).toEqual({
      billerId: '310109999999901',
      ref1: '005418781579149999',
      ref2: '000000000025062004',
      amount: 1000,
    })
    expect(createBillBarcode(bill)).toBe(BOT_EXAMPLE)
  })

  it('handles an empty ref 2, an open amount, 10-digit tax IDs and scanner line endings', () => {
    expect(parseBillBarcode('|310109999999901\r0054\r\r0')).toEqual({
      billerId: '310109999999901',
      ref1: '0054',
    })
    expect(parseBillBarcode('|310109999901\r\n1\r\n2\r\n1050\r\n')?.amount).toBe(10.5)
  })

  it('becomes a payment QR with the same values', () => {
    const parsed = parsePromptPay(billBarcodeToPromptPay(BOT_EXAMPLE))
    expect(parsed.ok && parsed.qr).toMatchObject({
      amount: 1000,
      biller: { billerId: '310109999999901', ref1: '005418781579149999' },
    })
  })

  it.each(['', 'hello', '|123\r1\r2\r3', '|310109999999901\r1\r2', '|310109999999901\r1\r2\r1.50'])(
    'rejects %j',
    (text) => {
      expect(parseBillBarcode(text)).toBeNull()
      expect(() => billBarcodeToPromptPay(text)).toThrow(TypeError)
    },
  )

  it.each([0, -1, 1.005, 1e8, NaN])('refuses to print %d baht', (amount) => {
    expect(() => createBillBarcode({ billerId: '310109999999901', ref1: '1', amount })).toThrow()
  })
})

describe('createTrueMoney', () => {
  it('round-trips the number, amount and a Thai message', () => {
    const parsed = parsePromptPay(
      createTrueMoney({ mobile: '081-222-3333', amount: 45.5, message: 'ค่ากาแฟ' }),
    )
    expect(parsed.ok && parsed.qr).toMatchObject({
      amount: 45.5,
      message: 'ค่ากาแฟ',
      recipient: { wallet: 'truemoney', mobile: '0812223333' },
    })
  })

  it('refuses bad numbers and long messages', () => {
    expect(() => createTrueMoney({ mobile: '1234' })).toThrow(RangeError)
    expect(() => createTrueMoney({ mobile: '0812223333', message: 'x'.repeat(25) })).toThrow()
  })
})
