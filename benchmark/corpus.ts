// Synthetic slips, made worse on purpose. Seeded, so every run scores the same images.
import QRCode from 'qrcode'
import sharp from 'sharp'
import { bankSlipPayload } from '../test/helpers/payloads.js'

/** mulberry32 */
export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const BANKS = ['002', '004', '006', '011', '014', '025', '030']
const CHARS = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const W = 720
const H = 1280

async function slip(rnd: () => number, qrSize: number) {
  const bank = BANKS[Math.floor(rnd() * BANKS.length)]!
  const transRef = Array.from({ length: 20 }, () => CHARS[Math.floor(rnd() * CHARS.length)]).join(
    '',
  )
  const qr = await QRCode.toBuffer(bankSlipPayload(bank, transRef), {
    width: qrSize,
    margin: 2,
    errorCorrectionLevel: 'M',
  })
  const lines = Array.from(
    { length: 9 },
    (_, i) =>
      `<rect x="64" y="${200 + i * 70}" width="${120 + rnd() * 150}" height="16" fill="#9ca3af"/>
       <rect x="${380 + rnd() * 100}" y="${200 + i * 70}" width="170" height="20" fill="#374151"/>`,
  ).join('')
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect width="100%" height="100%" fill="hsl(${rnd() * 360} 45% 80%)"/>
    <rect x="32" y="40" width="${W - 64}" height="${H - 80}" rx="28" fill="#fff"/>${lines}</svg>`)
  const image = await sharp(svg)
    .composite([{ input: qr, left: W - 64 - qrSize, top: H - 90 - qrSize }])
    .png()
    .toBuffer()
  return { image, bank, transRef }
}

type Degrade = (image: Buffer, rnd: () => number) => Promise<Buffer>

const noise = async (image: Buffer, rnd: () => number, sigma: number) => {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i += 3) {
    const n = (rnd() + rnd() + rnd() - 1.5) * 2 * sigma
    for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, data[i + c]! + n))
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
}

/** `qr` is the QR width in px on a 720 px wide slip; the payload needs about 33 modules + margin. */
export const conditions: { name: string; note: string; qr: number; degrade: Degrade }[] = [
  { name: 'clean', note: 'PNG as the bank app saved it', qr: 180, degrade: async (i) => i },
  {
    name: 'chat-resend',
    note: 'resized to 540 px, JPEG q60, then again q50',
    qr: 180,
    degrade: async (i) =>
      sharp(await sharp(i).resize(540).jpeg({ quality: 60 }).toBuffer())
        .jpeg({ quality: 50 })
        .toBuffer(),
  },
  {
    name: 'thumbnail',
    note: 'resized to 360 px, JPEG q70: about 2 px per module',
    qr: 180,
    degrade: (i) => sharp(i).resize(360).jpeg({ quality: 70 }).toBuffer(),
  },
  {
    name: 'tiny',
    note: 'resized to 270 px, JPEG q80: about 1.5 px per module',
    qr: 180,
    degrade: (i) => sharp(i).resize(270).jpeg({ quality: 80 }).toBuffer(),
  },
  {
    name: 'blur',
    note: 'out of focus, Gaussian sigma 2.2 to 3',
    qr: 180,
    degrade: (i, r) =>
      sharp(i)
        .blur(2.2 + r() * 0.8)
        .jpeg({ quality: 75 })
        .toBuffer(),
  },
  {
    name: 'dark-noisy',
    note: 'dim room: 35% brightness, low contrast, sensor noise',
    qr: 180,
    degrade: async (i, r) =>
      (await noise(await sharp(i).linear(0.3, 25).png().toBuffer(), r, 22))
        .jpeg({ quality: 70 })
        .toBuffer(),
  },
  {
    name: 'tilted',
    note: 'photo rotated by up to 40 degrees, slightly soft',
    qr: 180,
    degrade: (i, r) =>
      sharp(i)
        .rotate((r() - 0.5) * 80, { background: '#777' })
        .blur(1)
        .jpeg({ quality: 70 })
        .toBuffer(),
  },
  {
    name: 'skewed',
    note: 'phone held at an angle, from any side (affine shear and squeeze)',
    qr: 180,
    degrade: (i, r) => {
      const side = () => (r() < 0.5 ? -1 : 1)
      const [x, y] = [side() * (0.15 + r() * 0.2), side() * r() * 0.15]
      const squeeze = 0.7 + r() * 0.2
      const [w, h] = r() < 0.5 ? [1, squeeze] : [squeeze, 1]
      return sharp(i).affine([w, x, y, h], { background: '#777' }).jpeg({ quality: 70 }).toBuffer()
    },
  },
  {
    name: 'glare',
    note: 'light reflected across the QR',
    qr: 180,
    degrade: (i, r) =>
      sharp(i)
        .composite([
          {
            input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
              <defs><radialGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity=".88"/>
              <stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
              <circle cx="${500 + r() * 120}" cy="${1040 + r() * 120}" r="190" fill="url(#g)"/></svg>`),
          },
        ])
        .jpeg({ quality: 70 })
        .toBuffer(),
  },
  {
    name: 'dark-mode',
    note: 'colours inverted by a dark theme',
    qr: 180,
    degrade: (i) => sharp(i).negate({ alpha: false }).jpeg({ quality: 75 }).toBuffer(),
  },
]

export async function* corpus(perCondition: number, seed = 20261222) {
  for (const [index, c] of conditions.entries()) {
    const rnd = random(seed + index * 1009)
    for (let n = 0; n < perCondition; n++) {
      const s = await slip(rnd, c.qr)
      yield { condition: c.name, n, ...s, image: await c.degrade(s.image, rnd) }
    }
  }
}
