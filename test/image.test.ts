import { readFile } from 'node:fs/promises'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { readBarcodes } from 'zxing-wasm/reader'
import { corpus } from '../benchmark/corpus.js'
import { banks, createPromptPay } from '../src/index.js'
import { readQrCodes, readSlip } from '../src/image.js'
import { bankSlipPayload } from './helpers/payloads.js'

interface Fixture {
  file: string
  note: string
  expect: {
    ok: boolean
    code?: string
    kind?: string
    sendingBank?: string
    transRef?: string
    transactionId?: string
    codes: number
  }
}

const dir = new URL('./fixtures/', import.meta.url)
const manifest: Fixture[] = JSON.parse(await readFile(new URL('manifest.json', dir), 'utf8'))

describe('readSlip on fixture images', () => {
  it.each(manifest.map((f) => [f.file, f] as const))('%s', async (_name, f) => {
    const result = await readSlip(await readFile(new URL(f.file, dir)))
    expect(result.codes).toHaveLength(f.expect.codes)
    if (!f.expect.ok) {
      expect(result).toMatchObject({ ok: false, code: f.expect.code })
      return
    }
    expect(result.ok, result.ok ? '' : result.message).toBe(true)
    if (!result.ok) return
    expect(result.slip.kind).toBe(f.expect.kind)
    if (result.slip.kind === 'bank') {
      expect(result.slip.sendingBank).toBe(f.expect.sendingBank)
      expect(result.slip.transRef).toBe(f.expect.transRef)
    } else {
      expect(result.slip.transactionId).toBe(f.expect.transactionId)
    }
  })
})

describe('every bank in the list', () => {
  it.each([...banks.values()].map((b) => [b.abbr, b] as const))('%s', async (_abbr, bank) => {
    const image = await QRCode.toBuffer(bankSlipPayload(bank.code, `REF${bank.code}20261002`))
    expect(await readSlip(image)).toMatchObject({ ok: true, slip: { bank } })
  })
})

describe('input types', () => {
  const file = new URL('bank-basic.png', dir)

  it('accepts ArrayBuffer, Uint8Array views and Blob', async () => {
    const buf = await readFile(file)
    const copy = new Uint8Array(buf.byteLength + 16)
    copy.set(buf, 8)
    const view = copy.subarray(8, 8 + buf.byteLength)

    const inputs = [
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      view,
      new Blob([buf]),
    ]
    for (const input of inputs) {
      expect((await readSlip(input)).ok).toBe(true)
    }
  })

  it('returns positions for every code', async () => {
    const codes = await readQrCodes(await readFile(new URL('two-codes.png', dir)))
    expect(codes).toHaveLength(2)
    for (const c of codes) {
      expect(c.position.topLeft.x).toBeGreaterThan(0)
      expect(c.position.bottomRight.y).toBeGreaterThan(c.position.topLeft.y)
    }
  })

  it('reads a slip photographed at an angle, and points at the QR in the original picture', async () => {
    const straight = (await readQrCodes(await readFile(file)))[0]!.position
    const centre = (p: typeof straight) => ({
      x: (p.topLeft.x + p.topRight.x + p.bottomRight.x + p.bottomLeft.x) / 4,
      y: (p.topLeft.y + p.topRight.y + p.bottomRight.y + p.bottomLeft.y) / 4,
    })
    const image = sharp(await readFile(file)).affine([1, 0.4, 0, 0.8], { background: '#777' })
    const png = await image.png().toBuffer()
    const single = await readBarcodes(new Uint8Array(png), { formats: ['QRCode'] })
    expect(single.filter((r) => r.isValid)).toHaveLength(0) // or the pass under test never runs

    const from = centre(straight)
    const to = centre((await readQrCodes(png))[0]!.position)
    expect(Math.abs(to.x - (from.x + 0.4 * from.y))).toBeLessThan(12)
    expect(Math.abs(to.y - 0.8 * from.y)).toBeLessThan(12)
  })

  it('does not blow up the memory for a thin, tall picture', async () => {
    const [width, height] = [4, 100_000]
    const data = new Uint8ClampedArray(width * height * 4).fill(255)
    const before = process.memoryUsage.rss()
    const result = await readSlip({ width, height, data, colorSpace: 'srgb' } as ImageData)
    expect(result).toMatchObject({ ok: false, code: 'NO_QR_FOUND' })
    expect(process.memoryUsage.rss() - before).toBeLessThan(500e6)
  })

  it('reads WebP and AVIF through sharp', async () => {
    const png = sharp(await readFile(file))
    for (const image of [
      await png.clone().webp().toBuffer(),
      await png.clone().webp({ lossless: true }).toBuffer(),
      await png.clone().avif().toBuffer(),
    ]) {
      expect((await readSlip(image)).ok).toBe(true)
    }
  })

  it('names the format when nothing here can decode it', async () => {
    const heic = Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1')
    expect(await readSlip(heic)).toMatchObject({ ok: false, code: 'UNSUPPORTED_IMAGE' })
    await expect(readQrCodes(heic)).rejects.toThrow('HEIC')
  })

  it('does not lose a dark slip because a clear payment QR is next to it', async () => {
    const paymentQr = await QRCode.toBuffer(createPromptPay({ target: '0812223333' }), {
      width: 200,
    })
    const readable = { alone: 0, together: 0 }
    for await (const s of corpus(12)) {
      if (s.condition !== 'dark-noisy') continue
      if (!(await readSlip(s.image)).ok) continue
      const both = await sharp(s.image)
        .composite([{ input: paymentQr, left: 60, top: 900 }])
        .png()
        .toBuffer()
      readable.alone++
      if ((await readSlip(both)).ok) readable.together++
    }
    expect(readable.alone).toBe(12)
    expect(readable.together).toBe(readable.alone)
  })

  it('reports NO_QR_FOUND for something that is not an image', async () => {
    const result = await readSlip(new TextEncoder().encode('definitely not an image'))
    expect(result).toMatchObject({ ok: false, code: 'NO_QR_FOUND' })
  })
})
