// An SVG is never stored: it is rasterized to a PNG at twice its own size when it comes in
// (src/renderer/src/svgImage.ts draws it). These are the pure rules for that size and name.

import { MAX_FILE_NAME_CHARS } from './files'

export const SVG_SCALE = 2
// The size a browser gives an image that states none.
export const SVG_FALLBACK_SIZE = { width: 300, height: 150 }
export const SVG_MAX_PIXELS = 16 * 1024 * 1024
export const SVG_MAX_SIDE = 8192

export interface SvgSizeAttributes {
  width?: string | null
  height?: string | null
  viewBox?: string | null
}

export interface PixelSize {
  width: number
  height: number
}

const UNITS_IN_PX: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
}

function length(value: string | null | undefined): number | null {
  const match = /^\s*((?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(value ?? '')
  const factor = UNITS_IN_PX[(match?.[2] ?? '').toLowerCase()]
  if (!match || factor === undefined) return null
  const px = Number(match[1]) * factor
  return px > 0 && Number.isFinite(px) ? px : null
}

function viewBoxSize(value: string | null | undefined): PixelSize | null {
  const numbers = (value ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const [, , width, height] = numbers
  if (numbers.length !== 4 || !width || !height || !(width > 0) || !(height > 0)) return null
  return Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null
}

/** The SVG's own size: its width and height, else its viewBox (one side alone keeps the viewBox's shape), else the fallback for each missing side. */
export function svgOwnSize(attributes: SvgSizeAttributes): PixelSize {
  const width = length(attributes.width)
  const height = length(attributes.height)
  const box = viewBoxSize(attributes.viewBox)
  if (width && height) return { width, height }
  // A side derived from the viewBox's shape can overflow; the fallback then stands in for it.
  const derived = (side: number) => (Number.isFinite(side) && side > 0 ? side : null)
  if (box && width)
    return { width, height: derived((width * box.height) / box.width) ?? SVG_FALLBACK_SIZE.height }
  if (box && height)
    return { width: derived((height * box.width) / box.height) ?? SVG_FALLBACK_SIZE.width, height }
  if (box) return box
  return { width: width ?? SVG_FALLBACK_SIZE.width, height: height ?? SVG_FALLBACK_SIZE.height }
}

/** The PNG's size: twice `own`, scaled down to the pixel budget and side limit, never under 1 pixel a side. */
export function svgRasterSize(own: PixelSize): PixelSize {
  // Brought within the side limit first, keeping its shape, so a vast stated size cannot overflow to Infinity.
  const fit = Math.min(1, SVG_MAX_SIDE / Math.max(own.width, own.height))
  let width = own.width * fit * SVG_SCALE
  let height = own.height * fit * SVG_SCALE
  const shrink = Math.min(
    1,
    Math.sqrt(SVG_MAX_PIXELS / (width * height)),
    SVG_MAX_SIDE / Math.max(width, height),
  )
  width *= shrink
  height *= shrink
  return { width: Math.max(1, Math.floor(width)), height: Math.max(1, Math.floor(height)) }
}

export const isSvgName = (name: string) => /\.svg$/i.test(name)

/** `fig.svg` becomes `fig.png`, its stem shortened so the name stays within the attachment name limit. */
export const svgPngName = (name: string) =>
  [...name.replace(/\.svg$/i, '')].slice(0, MAX_FILE_NAME_CHARS - '.png'.length).join('') + '.png'
