import { describe, expect, it } from 'vitest'
import { placeReviseBar } from './placeBar'

const bar = { width: 100, height: 40 }
const room = { width: 600, height: 400 }
const space = { gap: 8, margin: 12 }

describe("the HTML page's Revise bar", () => {
  it('sits above the selection, centred on it', () => {
    const at = placeReviseBar({ x: 200, y: 200, width: 80, height: 20 }, bar, room, space)
    expect(at).toEqual({ left: 190, top: 152 })
  })

  it('goes below a selection too near the top', () => {
    const at = placeReviseBar({ x: 200, y: 30, width: 80, height: 20 }, bar, room, space)
    expect(at).toEqual({ left: 190, top: 58 })
  })

  it('stays inside the page at either side', () => {
    expect(placeReviseBar({ x: 0, y: 200, width: 20, height: 20 }, bar, room, space).left).toBe(12)
    expect(placeReviseBar({ x: 590, y: 200, width: 10, height: 20 }, bar, room, space).left).toBe(
      488,
    )
  })

  it('stays inside the page for a selection taller than the page', () => {
    const at = placeReviseBar({ x: 200, y: -500, width: 80, height: 2000 }, bar, room, space)
    expect(at.top).toBe(348)
  })
})
