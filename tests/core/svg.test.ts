import { describe, expect, it } from 'vitest'
import { MAX_FILE_NAME_CHARS } from '../../src/core/files'
import {
  isSvgName,
  SVG_FALLBACK_SIZE,
  SVG_MAX_PIXELS,
  SVG_MAX_SIDE,
  svgOwnSize,
  svgPngName,
  svgRasterSize,
} from '../../src/core/svg'

describe('svgOwnSize', () => {
  it('uses width and height, with units', () => {
    expect(svgOwnSize({ width: '120', height: '60px' })).toEqual({ width: 120, height: 60 })
    expect(svgOwnSize({ width: '1in', height: '72pt' })).toEqual({ width: 96, height: 96 })
  })

  it('prefers width and height over the viewBox', () => {
    expect(svgOwnSize({ width: '40', height: '20', viewBox: '0 0 400 400' })).toEqual({
      width: 40,
      height: 20,
    })
  })

  it('falls back to the viewBox, alone or with one side', () => {
    expect(svgOwnSize({ viewBox: '0 0 80 40' })).toEqual({ width: 80, height: 40 })
    expect(svgOwnSize({ viewBox: '10,10,80,40', width: '160' })).toEqual({ width: 160, height: 80 })
    expect(svgOwnSize({ viewBox: '0 0 80 40', height: '10' })).toEqual({ width: 20, height: 10 })
  })

  it('ignores percentages, zero and unreadable values', () => {
    expect(svgOwnSize({ width: '100%', height: '100%', viewBox: '0 0 8 4' })).toEqual({
      width: 8,
      height: 4,
    })
    expect(svgOwnSize({ width: '0', height: 'auto', viewBox: '0 0 0 4' })).toEqual(
      SVG_FALLBACK_SIZE,
    )
    expect(svgOwnSize({})).toEqual(SVG_FALLBACK_SIZE)
  })

  it('reads exponent notation, and leaves a unit it does not know to the fallback', () => {
    expect(svgOwnSize({ width: '1e3', height: '5E2' })).toEqual({ width: 1000, height: 500 })
    expect(svgOwnSize({ width: '2.5e-1in', height: '1em' })).toEqual({ width: 24, height: 150 })
  })

  it('takes the fallback for a side the viewBox would make overflow', () => {
    expect(svgOwnSize({ width: '1e308', viewBox: '0 0 1 2' })).toEqual({
      width: 1e308,
      height: 150,
    })
    expect(svgRasterSize(svgOwnSize({ width: '1e308', viewBox: '0 0 1 2' })).width).toBe(
      SVG_MAX_SIDE,
    )
  })

  it('takes the fallback only for a side it does not state', () => {
    expect(svgOwnSize({ width: '500' })).toEqual({ width: 500, height: 150 })
    expect(svgOwnSize({ height: '40' })).toEqual({ width: 300, height: 40 })
  })
})

describe('svgRasterSize', () => {
  it('doubles the size', () => {
    expect(svgRasterSize({ width: 120, height: 60 })).toEqual({ width: 240, height: 120 })
  })

  it('keeps the shape of a size far past the limits', () => {
    expect(svgRasterSize({ width: 33554432, height: 16777216 })).toEqual({
      width: 5792,
      height: 2896,
    })
  })

  it('stays finite for a vast stated size', () => {
    const size = svgRasterSize({ width: 1e308, height: 1e308 })
    expect(Number.isInteger(size.width) && Number.isInteger(size.height)).toBe(true)
    expect(size.width * size.height).toBeLessThanOrEqual(SVG_MAX_PIXELS)
  })

  it('keeps a huge drawing inside the pixel budget and side limit', () => {
    for (const own of [
      { width: 20000, height: 20000 },
      { width: 100000, height: 10 },
    ]) {
      const { width, height } = svgRasterSize(own)
      expect(width * height).toBeLessThanOrEqual(SVG_MAX_PIXELS)
      expect(Math.max(width, height)).toBeLessThanOrEqual(SVG_MAX_SIDE)
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(1)
    }
  })
})

describe('names', () => {
  it('turns .svg into .png', () => {
    expect(svgPngName('fig.SVG')).toBe('fig.png')
    expect(svgPngName('a.b.svg')).toBe('a.b.png')
    const long = svgPngName(`${'a'.repeat(300)}.svg`)
    expect([...long]).toHaveLength(MAX_FILE_NAME_CHARS)
    expect(long.endsWith('a.png')).toBe(true)
    expect(isSvgName('x.Svg')).toBe(true)
    expect(isSvgName('x.svg.png')).toBe(false)
  })
})
