import {
  prepareZXingModule as prepare,
  readBarcodes,
  type Position,
  type ReaderOptions,
} from 'zxing-wasm/reader'
import { sniffImage } from './image-size.js'
import { requireOptional, wasmFromPackage } from './node-only.js'
import { parseSlip, type ParseSlipResult, type Slip, type SlipErrorCode } from './slip.js'

export type { Position }

/**
 * Encoded image bytes, a Blob/File, or raw RGBA pixels. PNG, JPEG, GIF and BMP work everywhere.
 * WebP, AVIF and HEIC are decoded by the browser, or by `sharp` in Node.js if it is installed.
 */
export type ImageInput = Blob | ArrayBuffer | Uint8Array | ImageData

export interface QrCode {
  text: string
  position: Position
}

export interface FoundCode extends QrCode {
  result: ParseSlipResult
}

export type ReadSlipResult =
  | { ok: true; slip: Slip; codes: FoundCode[] }
  | { ok: false; code: SlipErrorCode; message: string; slip?: Slip; codes: FoundCode[] }

// Cheapest first; the next pass only runs when the ones before found no slip.
// See docs/robustness.md for what each pass is worth.
const PASSES: ((input: ImageInput) => Promise<QrCode[]>)[] = [
  // Copes with glare and blur
  (input) => scan(input, { binarizer: 'LocalAverage' }),
  // Copes with dark photos
  (input) => scan(input, { binarizer: 'GlobalHistogram', tryDenoise: true }),
  // Copes with sensor noise, but needs the pixels: any browser, or Node.js with sharp
  async (input) => {
    const pixels = await toPixels(input)
    return pixels ? scan(soften(pixels), { binarizer: 'LocalAverage' }) : []
  },
  // Copes with a phone held at an angle. ZXing only loses QR codes that lean one way, so lean them back.
  async (input) => {
    const pixels = await toPixels(input)
    // Leaning adds height / 4 to the width. A thin, tall picture would need gigabytes.
    if (!pixels || pixels.height > 4 * pixels.width) return []
    return unlean(await scan(lean(pixels), {}), pixels)
  },
]

/** Find every QR code in an image. Throws `UnsupportedImageError` when the format cannot be read. */
export async function readQrCodes(input: ImageInput): Promise<QrCode[]> {
  const image = await decodable(input)
  for (const pass of PASSES) {
    const codes = await pass(image)
    if (codes.length) return codes
  }
  return []
}

// When nothing parses, report the failure that tells the user the most.
const ERROR_RANK: SlipErrorCode[] = [
  'CRC_MISMATCH',
  'PROMPTPAY_QR',
  'NOT_A_SLIP',
  'MALFORMED',
  'EMPTY',
]

/**
 * Find the slip QR in a slip image or screenshot. Every QR found is returned in
 * `codes`, so a payment QR printed next to the slip QR is not lost.
 */
export async function readSlip(input: ImageInput): Promise<ReadSlipResult> {
  let image: ImageInput
  try {
    image = await decodable(input)
  } catch (err) {
    if (!(err instanceof UnsupportedImageError)) throw err
    return { ok: false, code: 'UNSUPPORTED_IMAGE', message: err.message, codes: [] }
  }

  const codes: FoundCode[] = []
  for (const pass of PASSES) {
    // A pass can see the payment QR and miss the slip QR next to it, so go on until a slip is found.
    for (const found of await pass(image)) {
      if (codes.some((c) => c.text === found.text)) continue
      codes.push({ ...found, result: parseSlip(found.text) })
    }
    for (const { result } of codes) {
      if (result.ok) return { ok: true, slip: result.slip, codes }
    }
  }
  if (!codes.length) {
    return { ok: false, code: 'NO_QR_FOUND', message: 'No QR code found in the image', codes }
  }

  const failures = codes.map((c) => c.result).filter((r) => !r.ok)
  failures.sort((a, b) => ERROR_RANK.indexOf(a.code) - ERROR_RANK.indexOf(b.code))
  return { ...failures[0]!, codes }
}

/** Configure ZXing yourself, for example with your own `wasmBinary`. */
export const prepareZXingModule: typeof prepare = ((options: Parameters<typeof prepare>[0]) => {
  prepared = true
  return prepare(options)
}) as typeof prepare

/**
 * Browsers load the .wasm from jsDelivr by default. Call this to serve it yourself.
 * Node.js reads it from the installed package and never downloads it.
 */
export function setWasmUrl(url: string): void {
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? url : prefix + path),
    },
  })
}

export class UnsupportedImageError extends Error {
  constructor(readonly format: string) {
    super(
      `Cannot decode ${format} here. Convert the image to PNG or JPEG, or install "sharp" (Node.js)`,
    )
    this.name = 'UnsupportedImageError'
  }
}

let prepared = false

async function scan(image: ImageInput, options: ReaderOptions): Promise<QrCode[]> {
  if (!prepared) {
    prepared = true
    const wasmBinary = wasmFromPackage('zxing-wasm/reader/zxing_reader.wasm')
    if (wasmBinary) prepare({ overrides: { wasmBinary } })
  }
  const results = await readBarcodes(image, {
    formats: ['QRCode'],
    tryHarder: true,
    maxNumberOfSymbols: 8,
    ...options,
  })
  return results
    .filter((r) => r.isValid && r.text)
    .map((r) => ({ text: r.text, position: r.position }))
}

/** ZXing reads PNG, JPEG, GIF and BMP. Turn the formats it does not know into pixels. */
async function decodable(input: ImageInput): Promise<ImageInput> {
  if ('data' in input) return input
  const bytes = await toBytes(input)
  const format = sniffImage(bytes)
  if (!format || !['webp', 'avif', 'heic'].includes(format)) return bytes
  const pixels = await toPixels(bytes)
  if (!pixels) throw new UnsupportedImageError(format.toUpperCase())
  return pixels
}

async function toBytes(input: Blob | ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input
  return new Uint8Array(input instanceof ArrayBuffer ? input : await input.arrayBuffer())
}

// The few parts of sharp used here, so its types are not needed.
type Sharp = (input: Uint8Array) => { rotate(): SharpImage }
interface SharpImage {
  ensureAlpha(): SharpImage
  toColourspace(space: 'srgb'): SharpImage
  raw(): {
    toBuffer(options: { resolveWithObject: true }): Promise<{
      data: Uint8Array
      info: { width: number; height: number }
    }>
  }
}

/** Decode to RGBA with whatever is here: the browser, or sharp. Undefined when neither can. */
async function toPixels(input: ImageInput): Promise<ImageData | undefined> {
  if ('data' in input) return input
  const bytes = await toBytes(input)
  try {
    if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
      const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]))
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      return context.getImageData(0, 0, bitmap.width, bitmap.height)
    }
    const sharp = requireOptional<Sharp>('sharp')
    if (!sharp) return undefined
    const { data, info } = await sharp(bytes)
      .rotate()
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    return imageData(new Uint8ClampedArray(data), info.width, info.height)
  } catch {
    return undefined // not an image, or a format this decoder does not know
  }
}

/** Grey 3x3 average. Sensor noise goes away, QR modules of 2 px and more stay. */
function soften({ data, width, height }: ImageData): ImageData {
  const grey = new Uint8Array(width * height)
  for (let i = 0; i < grey.length; i++) {
    grey[i] = (data[i * 4]! * 77 + data[i * 4 + 1]! * 150 + data[i * 4 + 2]! * 29) >> 8
  }
  const out = new Uint8ClampedArray(data.length).fill(255)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      let sum = 0
      for (const row of [i - width, i, i + width]) {
        sum += grey[row - 1]! + grey[row]! + grey[row + 1]!
      }
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = sum / 9
    }
  }
  return imageData(out, width, height)
}

const leanBy = (y: number, height: number) => Math.round((height - 1 - y) / 4)

/** Shift every row sideways, so that squares seen at an angle come closer to square again. */
function lean({ data, width, height }: ImageData): ImageData {
  const wide = width + Math.ceil(height / 4)
  const out = new Uint8ClampedArray(wide * height * 4).fill(255)
  for (let y = 0; y < height; y++) {
    const row = data.subarray(y * width * 4, (y + 1) * width * 4)
    out.set(row, (y * wide + leanBy(y, height)) * 4)
  }
  return imageData(out, wide, height)
}

/** Positions found in a leaned picture, moved back to where they are in the original. */
function unlean(codes: QrCode[], { height }: ImageData): QrCode[] {
  const back = ({ x, y }: Position['topLeft']) => ({ x: x - leanBy(y, height), y })
  return codes.map(({ text, position: p }) => ({
    text,
    position: {
      topLeft: back(p.topLeft),
      topRight: back(p.topRight),
      bottomRight: back(p.bottomRight),
      bottomLeft: back(p.bottomLeft),
    },
  }))
}

// Node.js has no ImageData; ZXing only needs these fields.
function imageData(data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
  return { data, width, height, colorSpace: 'srgb' } as ImageData
}
