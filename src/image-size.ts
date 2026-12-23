export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'bmp' | 'webp' | 'avif' | 'heic'

/** The image format according to the first bytes. File names and content types can lie. */
export function sniffImage(bytes: Uint8Array): ImageFormat | undefined {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end))
  if (ascii(1, 4) === 'PNG') return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg'
  if (ascii(0, 4) === 'GIF8') return 'gif'
  if (ascii(0, 2) === 'BM') return 'bmp'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp'
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12)
    if (brand.startsWith('avi')) return 'avif'
    if (/^(hei|hev|mif1)/.test(brand)) return 'heic'
  }
  return undefined
}

export interface ImageSize {
  type: 'png' | 'jpeg' | 'gif' | 'bmp' | 'webp'
  width: number
  height: number
}

/**
 * Read the pixel size from the header without decoding. A 50 KB file can claim to be
 * 60000x60000, so check this before handing an upload to a decoder. Returns undefined
 * when the bytes are not a supported image or the header is cut off.
 */
export function imageSize(bytes: Uint8Array): ImageSize | undefined {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (start: number, s: string) =>
    [...s].every((ch, i) => bytes[start + i] === ch.charCodeAt(0))
  const u24 = (at: number) => v.getUint16(at, true) | (v.getUint8(at + 2) << 16)

  try {
    if (bytes[0] === 0x89 && ascii(1, 'PNG') && ascii(12, 'IHDR')) {
      return { type: 'png', width: v.getUint32(16), height: v.getUint32(20) }
    }
    if (ascii(0, 'GIF8')) {
      return { type: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) }
    }
    if (ascii(0, 'BM')) {
      if (v.getUint32(14, true) === 12) {
        return { type: 'bmp', width: v.getUint16(18, true), height: v.getUint16(20, true) }
      }
      // Height is negative for top-down bitmaps.
      const [width, height] = [v.getInt32(18, true), v.getInt32(22, true)]
      return { type: 'bmp', width: Math.abs(width), height: Math.abs(height) }
    }
    if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
      if (ascii(12, 'VP8X')) return { type: 'webp', width: u24(24) + 1, height: u24(27) + 1 }
      if (ascii(12, 'VP8L')) {
        const bits = v.getUint32(21, true)
        return { type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
      }
      if (ascii(12, 'VP8 ')) {
        const [width, height] = [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff]
        return { type: 'webp', width, height }
      }
      return undefined
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      for (let at = 2; ;) {
        if (v.getUint8(at) !== 0xff) return undefined
        const marker = v.getUint8(at + 1)
        if (marker === 0xff) {
          at++ // fill byte
          continue
        }
        // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC)
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { type: 'jpeg', width: v.getUint16(at + 7), height: v.getUint16(at + 5) }
        }
        at += 2 + v.getUint16(at + 2)
      }
    }
  } catch (err) {
    if (!(err instanceof RangeError)) throw err // reading past the end: cut-off header
  }
  return undefined
}
