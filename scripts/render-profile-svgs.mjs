#!/usr/bin/env node
// Renders the GitHub profile hero as two theme-aware SVGs (dark/light), mirroring
// the ASCII portrait shader in app/components/AsciiPortraitGL.vue.
//
// Usage: node scripts/render-profile-svgs.mjs <out-dir>

import { createRequire } from 'node:module'
import { readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const outDir = resolve(process.argv[2] || resolve(root, '../paulmelero'))
mkdirSync(outDir, { recursive: true })

const require = createRequire(realpathSync(resolve(root, 'node_modules/satori/package.json')))
const opentype = require('@shuding/opentype.js')

const loadFont = (p) => {
  const b = readFileSync(resolve(root, p))
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
const mono = loadFont('node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff')
const aleo = loadFont('node_modules/@fontsource/aleo/files/aleo-latin-500-normal.woff')

// Minimal PNG decoder (8-bit, non-interlaced, RGBA or Gray+Alpha) — enough for the portrait plates.
function decodePng(buf) {
  let off = 8
  let width = 0
  let height = 0
  let colorType = 0
  let depth = 0
  const idat = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      depth = data[8]
      colorType = data[9]
      if (depth !== 8 || data[12] !== 0 || (colorType !== 6 && colorType !== 4)) {
        throw new Error(`unsupported PNG format (depth ${depth}, type ${colorType})`)
      }
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    off += 12 + len
  }
  const bpp = colorType === 6 ? 4 : 2
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const out = Buffer.alloc(width * height * 4)
  let prev = Buffer.alloc(stride)
  let pos = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++]
    const row = Buffer.from(raw.subarray(pos, pos + stride))
    pos += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0
      const b = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      let v = row[x]
      if (filter === 1) v = (v + a) & 255
      else if (filter === 2) v = (v + b) & 255
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255
      }
      row[x] = v
    }
    prev = row
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (colorType === 6) {
        out[o] = row[x * 4]
        out[o + 1] = row[x * 4 + 1]
        out[o + 2] = row[x * 4 + 2]
        out[o + 3] = row[x * 4 + 3]
      } else {
        const g = row[x * 2]
        out[o] = g
        out[o + 1] = g
        out[o + 2] = g
        out[o + 3] = row[x * 2 + 1]
      }
    }
  }
  return { width, height, data: out }
}

const colourImg = decodePng(readFileSync(resolve(root, 'public/me-trim.png')))
const densityImg = decodePng(readFileSync(resolve(root, 'public/me-density.png')))

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v)
const mod = (v, n) => ((v % n) + n) % n

function sample(img, u, v) {
  const x = u * img.width - 0.5
  const y = v * img.height - 0.5
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const px = (ix, iy) => {
    ix = clamp(ix, 0, img.width - 1)
    iy = clamp(iy, 0, img.height - 1)
    const i = (iy * img.width + ix) * 4
    return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]
  }
  const c00 = px(x0, y0)
  const c10 = px(x0 + 1, y0)
  const c01 = px(x0, y0 + 1)
  const c11 = px(x0 + 1, y0 + 1)
  return c00.map((_, i) => {
    const top = c00[i] + (c10[i] - c00[i]) * fx
    const bot = c01[i] + (c11[i] - c01[i]) * fx
    return top + (bot - top) * fy
  })
}

function rgb2hsv(r, g, b) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const v = max
  const s = max === 0 ? 0 : d / max
  let h = 0
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
    else if (max === g) h = ((b - r) / d + 2) / 6
    else h = ((r - g) / d + 4) / 6
  }
  return [h, s, v]
}

function hsv2rgb(h, s, v) {
  const f = (n) => {
    const k = (n + h * 6) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return [f(5), f(3), f(1)]
}

const hex = (rgb) =>
  '#' +
  rgb
    .map((c) => Math.round(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0'))
    .join('')

function makeBayer(size) {
  let m = [[0]]
  while (m.length < size) {
    const s = m.length
    const next = Array.from({ length: s * 2 }, () => Array(s * 2).fill(0))
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const v = m[y][x] * 4
        next[y][x] = v
        next[y][x + s] = v + 2
        next[y + s][x] = v + 3
        next[y + s][x + s] = v + 1
      }
    }
    m = next
  }
  return m
}
const BAYER = makeBayer(8)
const RAMP = ' _.-=+:;cba!?0123456789$W#@'

// Geometry, mirroring the CSS plot sheet at a size that fits GitHub's README column.
const W = 800
const PAD = 28
const PLOT_X = PAD
const PLOT_W = W - PAD * 2
const BAR_H = 36
const FIELD_PAD = 32
const FIG = 420
const ROWS = 38
const COLS = 61
const CELL_H = FIG / ROWS
const CELL_W = FIG / COLS
const CAPTION_TOP = 24
const TITLE_SIZE = 56
const ROLE_SIZE = 12
const ROLE_GAP = 8
const CAPTION_BOTTOM = 28
const CAPTION_H = Math.round(CAPTION_TOP + TITLE_SIZE * 0.98 + ROLE_GAP + ROLE_SIZE * 1.4 + CAPTION_BOTTOM)
const FIELD_H = FIG + FIELD_PAD * 2
const PLOT_H = BAR_H + FIELD_H + CAPTION_H
const H = PAD * 2 + PLOT_H

// Build the portrait cells once (source sampling is identical for both themes).
const imageAspect = colourImg.width / colourImg.height
let dw = ROWS * (imageAspect / (CELL_W / CELL_H))
let dh = ROWS
let dx = (COLS - dw) / 2
let dy = 0
if (dw > COLS) {
  dw = COLS
  dh = COLS * (CELL_W / CELL_H / imageAspect)
  dx = 0
  dy = (ROWS - dh) / 2
}

const rawCells = []
let minLum = 1
let maxLum = 0
for (let y = 0; y < ROWS; y++) {
  for (let x = 0; x < COLS; x++) {
    const u = (x + 0.5 - dx) / dw
    const v = (y + 0.5 - dy) / dh
    if (u < 0 || u > 1 || v < 0 || v > 1) {
      rawCells.push(null)
      continue
    }
    const col = sample(colourImg, u, v)
    const den = sample(densityImg, u, v)
    const a = col[3] / 255
    if (a < 0.28) {
      rawCells.push(null)
      continue
    }
    const lum = (0.2126 * den[0] + 0.7152 * den[1] + 0.0722 * den[2]) / 255
    if (lum < minLum) minLum = lum
    if (lum > maxLum) maxLum = lum
    rawCells.push({ x, y, col, lum })
  }
}
const range = Math.max(maxLum - minLum, 0.05)

function cellsFor(light) {
  const cells = []
  for (const raw of rawCells) {
    if (!raw) continue
    const { x, y, col, lum } = raw
    const density = Math.pow(clamp((lum - minLum) / range, 0, 1), 1.2)
    const bayer = (BAYER[y % 8][x % 8] / 64 - 0.47) * 0.75
    let glyphIndex = Math.floor(clamp(density * 1.25 + bayer, 0, 1) * (RAMP.length - 1) + 0.5)
    if (light) glyphIndex = RAMP.length - 1 - glyphIndex
    const glyph = RAMP[glyphIndex]
    if (glyph === ' ') continue

    const [h0, s0] = rgb2hsv(col[0], col[1], col[2])
    let hue = h0 * 360
    const baseSat = clamp(s0 * (light ? 1.75 : 1.5), 0.03, 1)
    const baseLum = light ? 0.19 + density * 0.34 : 0.37 + density * 0.38
    const nx = (x + 0.5) / COLS
    const ny = (y + 0.5) / ROWS
    // Static frame: phase 0, neutral tilt, pulse 0.5 (the reduced-motion frame).
    const targetHue = mod(nx * 120 + ny * 66, 360)
    const k = 0.16 * (0.25 + 0.75 * baseSat) * (0.5 + 0.5 * Math.abs(nx - 0.5) * 2)
    const dhue = mod(targetHue - hue + 540, 360) - 180
    hue = mod(hue + dhue * k + 360, 360)
    const sweep = 0.5
    const band = Math.max(0, 1 - Math.abs(nx * 0.6 + ny * 0.4 - sweep) * 4)
    const outLum = clamp(baseLum + band * 0.16 + k * 0.07, 0.12, 0.9)
    const outSat = clamp(baseSat * (0.95 + 0.3 * k), 0.08, 1)
    cells.push({ glyphIndex, x, y, fill: hex(hsv2rgb(hue / 360, outSat, outLum)) })
  }
  return cells
}

// Vector glyphs, scaled to the cell size and flipped into SVG coordinates.
const glyphDefs = [...RAMP].map((ch, i) => {
  const path = mono.charToGlyph(ch).getPath(0, 0, CELL_H)
  const d = path.commands.length ? path.toPathData(2) : ''
  return d ? `<path id="g${i}" d="${d}"/>` : ''
}).join('')

function monoPath(text, size, x, baselineY, { letterSpacing = 0, anchor = 'start' } = {}) {
  const chars = [...text]
  const widths = chars.map((c) => mono.getAdvanceWidth(c, size) + letterSpacing)
  const total = widths.reduce((a, b) => a + b, 0) - letterSpacing
  let cursor = anchor === 'middle' ? x - total / 2 : anchor === 'end' ? x - total : x
  const parts = []
  for (let i = 0; i < chars.length; i++) {
    const p = mono.charToGlyph(chars[i]).getPath(cursor, baselineY, size)
    if (p.commands.length) parts.push(p.toPathData(2))
    cursor += widths[i]
  }
  return parts.join('')
}

function aleoPath(text, size, x, baselineY, { anchor = 'start' } = {}) {
  const width = aleo.getAdvanceWidth(text, size)
  const startX = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x
  const p = aleo.getPath(text, startX, baselineY, size)
  return p.toPathData(2)
}

const THEMES = {
  dark: {
    bg: '#0a0c0b',
    bg2: '#101513',
    ink: '#dbe4dc',
    faint: '#5b675f',
    line: '#29332c',
    lineStrong: '#3e4b41',
    accent: '#7dffa0',
    spectra: ['#ff3d81', '#ffb43d', '#7dffa0', '#46d5ff', '#b07dff'],
  },
  light: {
    bg: '#f2efe6',
    bg2: '#e9e4d6',
    ink: '#14170f',
    faint: '#8c9280',
    line: '#cfc8b5',
    lineStrong: '#ada58c',
    accent: '#0b7a40',
    spectra: ['#d81b60', '#c77800', '#0b7a40', '#0b78b0', '#6a3fd0'],
  },
}

function render(themeName) {
  const t = THEMES[themeName]
  const light = themeName === 'light'
  const cells = cellsFor(light)

  const plotTop = PAD
  const plotBottom = PAD + PLOT_H
  const barY = plotTop
  const fieldTop = plotTop + BAR_H
  const fieldBottom = fieldTop + FIELD_H
  const captionTop = fieldBottom
  const plotCenterX = W / 2
  const figX = plotCenterX - FIG / 2
  const figY = fieldTop + FIELD_PAD

  // 3-track field: dimension | figure | legend. Content box inside the field padding.
  const contentLeft = PLOT_X + 1 + FIELD_PAD
  const contentRight = PLOT_X + PLOT_W - 1 - FIELD_PAD
  const sideTrack = (PLOT_W - 2 - FIELD_PAD * 2 - FIG - 32) / 2
  const dimCenterX = contentLeft + sideTrack / 2
  const legendRight = contentRight

  const parts = []
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="ASCII and dithered portrait of Paul Melero — human | engineer">`,
    `<defs>${glyphDefs}</defs>`,
    `<rect width="${W}" height="${H}" fill="${t.bg}"/>`,
    // Plot sheet
    `<rect x="${PLOT_X}" y="${plotTop}" width="${PLOT_W}" height="${PLOT_H}" fill="${t.bg2}" stroke="${t.lineStrong}"/>`,
    // Corner brackets (top-left, bottom-right)
    `<path d="M${PLOT_X - 1} ${plotTop + 13}V${plotTop - 1}H${PLOT_X + 13}M${PLOT_X + PLOT_W - 13} ${plotBottom + 1}H${PLOT_X + PLOT_W + 1}V${plotBottom - 13}" fill="none" stroke="${t.lineStrong}"/>`,
    // Caption bar
    `<path d="M${PLOT_X + 1} ${fieldTop}H${PLOT_X + PLOT_W - 1}" stroke="${t.line}"/>`,
  )

  const barBaseline = barY + BAR_H / 2 + 11 * 0.35
  parts.push(
    `<path d="${monoPath('FIG. 01 — SUBJECT', 11, PLOT_X + 12, barBaseline, { letterSpacing: 11 * 0.08 })}" fill="${t.faint}"/>`,
    `<path d="${monoPath('PLOT · 512 × 512', 11, PLOT_X + PLOT_W - 12, barBaseline, { letterSpacing: 11 * 0.08, anchor: 'end' })}" fill="${t.faint}"/>`,
  )

  // Portrait
  const baselineOffset = CELL_H * 1.025
  parts.push(`<g transform="translate(${figX} ${figY})">`)
  for (const c of cells) {
    parts.push(
      `<use href="#g${c.glyphIndex}" x="${(c.x * CELL_W).toFixed(2)}" y="${(c.y * CELL_H + baselineOffset).toFixed(2)}" fill="${c.fill}"/>`,
    )
  }
  parts.push('</g>')

  // Dimension rule (left track)
  const dimMidY = fieldTop + FIELD_H / 2
  const dimLabel = '512 PX'
  const dimW = mono.getAdvanceWidth(dimLabel, 11) + 11 * 0.14 * (dimLabel.length - 1)
  const dimGap = 20
  parts.push(
    `<path d="M${dimCenterX} ${fieldTop + FIELD_PAD}V${dimMidY - dimGap}M${dimCenterX} ${dimMidY + dimGap}V${fieldBottom - FIELD_PAD}" stroke="${t.line}"/>`,
    `<g transform="translate(${(dimCenterX - 11 * 0.35).toFixed(2)} ${dimMidY.toFixed(2)}) rotate(90)"><path d="${monoPath(dimLabel, 11, -dimW / 2, 0, { letterSpacing: 11 * 0.14 })}" fill="${t.faint}"/></g>`,
  )

  // Legend (right track)
  const swatchW = 22
  const swatchH = 12
  const swatchGap = 8
  const swatchesH = THEMES[themeName].spectra.length * swatchH + (THEMES[themeName].spectra.length - 1) * swatchGap
  const legendTitleH = 11
  const legendHintH = 11
  const legendGap = 12
  const legendH = legendTitleH + legendGap + swatchesH + legendGap + legendHintH
  const legendTop = dimMidY - legendH / 2
  parts.push(
    `<path d="${monoPath('LEGEND', 11, legendRight, legendTop + 11 * 0.8, { letterSpacing: 11 * 0.08, anchor: 'end' })}" fill="${t.faint}"/>`,
  )
  let sy = legendTop + legendTitleH + legendGap
  for (const col of t.spectra) {
    parts.push(
      `<rect x="${legendRight - swatchW}" y="${sy}" width="${swatchW}" height="${swatchH}" fill="${col}" stroke="${t.lineStrong}"/>`,
    )
    sy += swatchH + swatchGap
  }
  parts.push(
    `<path d="${monoPath('HUE KEY', 11, legendRight, sy - swatchGap + legendGap + 11 * 0.8, { letterSpacing: 11 * 0.08, anchor: 'end' })}" fill="${t.faint}"/>`,
  )

  // Caption
  parts.push(
    `<path d="M${PLOT_X + 1} ${captionTop}H${PLOT_X + PLOT_W - 1}" stroke="${t.line}"/>`,
    `<path d="${aleoPath('Paul Melero', TITLE_SIZE, plotCenterX, captionTop + CAPTION_TOP + TITLE_SIZE * 0.78, { anchor: 'middle' })}" fill="${t.ink}"/>`,
    `<path d="${monoPath('HUMAN | ENGINEER', ROLE_SIZE, plotCenterX, captionTop + CAPTION_TOP + TITLE_SIZE * 0.98 + ROLE_GAP + ROLE_SIZE * 0.82, { letterSpacing: ROLE_SIZE * 0.08, anchor: 'middle' })}" fill="${t.accent}"/>`,
    '</svg>',
  )

  return parts.join('\n')
}

for (const themeName of ['dark', 'light']) {
  const svg = render(themeName)
  const out = resolve(outDir, `ascii-${themeName}.svg`)
  writeFileSync(out, svg)
  console.log(`✔ ${out} (${(svg.length / 1024).toFixed(1)} KB)`)
}
