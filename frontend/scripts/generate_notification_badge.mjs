/**
 * Derive the Android small-notification badge from the existing approved PartySync app icon.
 * No redraw: retain the three mascots and accessories, replacing their colours with alpha.
 * node scripts/generate_notification_badge.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = resolve(root, 'public/icons/icon-512.png')
const destination = resolve(root, 'public/icons/notification-badge-96.png')
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function readPng(path) {
  const png = readFileSync(path)
  if (!png.subarray(0, 8).equals(signature)) throw new Error('Original PartySync icon is not PNG')
  let width = 0, height = 0, channels = 0
  const idats = []
  for (let i = 8; i < png.length;) {
    const size = png.readUInt32BE(i)
    const type = png.toString('ascii', i + 4, i + 8)
    const data = png.subarray(i + 8, i + 8 + size)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8 || ![2, 6].includes(data[9]) || data[12] !== 0) {
        throw new Error('Expected an 8-bit RGB/RGBA, non-interlaced approved PNG')
      }
      channels = data[9] === 6 ? 4 : 3
    } else if (type === 'IDAT') idats.push(data)
    if (type === 'IEND') break
    i += size + 12
  }
  if (!width || width !== height || width > 2048 || !idats.length) throw new Error('Invalid icon dimensions')
  const bytes = inflateSync(Buffer.concat(idats))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let offset = 0
  for (let y = 0; y < height; y++) {
    const filter = bytes[offset++]
    if (filter > 4) throw new Error('Unsupported PNG row filter')
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[y * stride + x - channels] : 0
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const upperLeft = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0
      let predictor = 0
      if (filter === 1) predictor = left
      if (filter === 2) predictor = up
      if (filter === 3) predictor = Math.floor((left + up) / 2)
      if (filter === 4) {
        const p = left + up - upperLeft
        const a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - upperLeft)
        predictor = a <= b && a <= c ? left : b <= c ? up : upperLeft
      }
      pixels[y * stride + x] = (bytes[offset++] + predictor) & 255
    }
  }
  return { width, height, channels, pixels }
}

function opacityAt(image, x, y) {
  const ix = Math.round(x), iy = Math.round(y)
  if (ix < 0 || iy < 0 || ix >= image.width || iy >= image.height) return 0
  const i = (iy * image.width + ix) * image.channels
  const r = image.pixels[i], g = image.pixels[i + 1], b = image.pixels[i + 2]
  const lightness = .299 * r + .587 * g + .114 * b
  // The original purple tile is dark; its pale mascots, hat, flag and shield are bright.
  // Preserve the original shapes, including negative-space facial features and borders.
  const value = Math.max(0, Math.min(1, (lightness - 89) / 44))
  return value * value * (3 - 2 * value) * (image.channels === 4 ? image.pixels[i + 3] / 255 : 1)
}

function makeBadge(image) {
  let minX = image.width, minY = image.height, maxX = 0, maxY = 0
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    if (opacityAt(image, x, y) < .45) continue
    minX = Math.min(minX, x); minY = Math.min(minY, y)
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
  }
  if (minX >= maxX || minY >= maxY) throw new Error('Approved PartySync artwork not found')
  const size = 96, margin = 8, samples = 4
  const scale = Math.min((size - 2 * margin) / (maxX - minX + 1),
    (size - 2 * margin) / (maxY - minY + 1))
  const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2
  const rgba = Buffer.alloc(size * size * 4)
  let opaque = 0
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let alpha = 0
    for (let sy = 0; sy < samples; sy++) for (let sx = 0; sx < samples; sx++) {
      const originalX = (x + (sx + .5) / samples - size / 2) / scale + midX
      const originalY = (y + (sy + .5) / samples - size / 2) / scale + midY
      alpha += opacityAt(image, originalX, originalY)
    }
    const a = Math.round(255 * alpha / (samples * samples))
    const i = (y * size + x) * 4
    rgba[i] = rgba[i + 1] = rgba[i + 2] = 255
    rgba[i + 3] = a
    if (a > 127) opaque++
  }
  if (opaque < 500 || opaque > size * size * .78 || rgba[3] !== 0) {
    throw new Error('Extracted notification badge does not have a valid transparent silhouette')
  }
  return { size, rgba }
}

const table = Array.from({ length: 256 }, (_, i) => {
  let c = i
  for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  return c >>> 0
})
function crc32(data) {
  let result = 0xffffffff
  for (const byte of data) result = table[(result ^ byte) & 255] ^ (result >>> 8)
  return (result ^ 0xffffffff) >>> 0
}
function chunk(type, bytes) {
  const name = Buffer.from(type, 'ascii')
  const header = Buffer.alloc(4)
  header.writeUInt32BE(bytes.length)
  const end = Buffer.alloc(4)
  end.writeUInt32BE(crc32(Buffer.concat([name, bytes])))
  return Buffer.concat([header, name, bytes, end])
}
function saveBadge({ size, rgba }) {
  const rowSize = size * 4
  const scanlines = Buffer.alloc(size * (rowSize + 1))
  for (let y = 0; y < size; y++) rgba.copy(scanlines, y * (rowSize + 1) + 1, y * rowSize, (y + 1) * rowSize)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8; ihdr[9] = 6 // RGBA; transparent pixels remain transparent.
  const output = Buffer.concat([signature, chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(scanlines, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
  writeFileSync(destination, output)
}
saveBadge(makeBadge(readPng(sourcePath)))
console.log('Generated transparent PartySync notification badge from the approved icon (96px)')
