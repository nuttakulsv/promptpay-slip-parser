import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { random } from '../benchmark/corpus.js'
import { imageSize } from '../src/image-size.js'
import { parsePromptPay } from '../src/promptpay.js'
import { parseSlip } from '../src/slip.js'
import { bankSlipPayload } from './helpers/payloads.js'

const rnd = random(1)
const int = (n: number) => Math.floor(rnd() * n)
const REF = '016275104552BTF04123'
const payload = bankSlipPayload('004', REF)

describe('fuzz', () => {
  it('never throws on broken input', () => {
    for (let i = 0; i < 20_000; i++) {
      const chars = [...payload]
      for (let n = 1 + int(4); n > 0; n--) {
        chars.splice(int(chars.length), int(3), String.fromCharCode(int(i % 2 ? 128 : 0xffff)))
      }
      parseSlip(chars.join(''))
      parsePromptPay(chars.join(''))
    }
  })

  it('never accepts a slip with one changed character', () => {
    const alphabet = '0123456789ABCDEFabcdefXYZ '
    for (let at = 0; at < payload.length - 4; at++) {
      for (const ch of alphabet) {
        if (ch === payload[at]) continue
        const result = parseSlip(payload.slice(0, at) + ch + payload.slice(at + 1))
        expect(result.ok, `position ${at} changed to "${ch}"`).toBe(false)
      }
    }
  })

  it('imageSize agrees with sharp and survives cut-off or scrambled headers', async () => {
    const base = sharp({ create: { width: 321, height: 123, channels: 3, background: '#abc' } })
    const files = [
      await base.clone().png().toBuffer(),
      await base.clone().jpeg().toBuffer(),
      await base.clone().jpeg({ progressive: true }).toBuffer(),
      await base.clone().gif().toBuffer(),
      await base.clone().webp().toBuffer(),
      await base.clone().webp({ lossless: true }).toBuffer(),
      await base.clone().ensureAlpha(0.5).webp().toBuffer(),
    ]
    for (const file of files) {
      expect(imageSize(file)).toMatchObject({ width: 321, height: 123 })
      for (let i = 0; i < 40; i++) imageSize(file.subarray(0, i))
      for (let i = 0; i < 2000; i++) {
        const copy = Buffer.from(file)
        copy[int(Math.min(200, copy.length))] = int(256)
        imageSize(copy)
      }
    }
  })
})
