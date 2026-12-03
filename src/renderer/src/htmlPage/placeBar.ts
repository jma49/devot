import { clamp } from '../../../core/clamp'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Where the bar goes in the page, above the selection or below it when there is no room above. */
export function placeReviseBar(
  selection: Box,
  bar: { width: number; height: number },
  room: { width: number; height: number },
  space: { gap: number; margin: number },
): { left: number; top: number } {
  const above = selection.y - space.gap - bar.height
  const top = above >= space.margin ? above : selection.y + selection.height + space.gap
  const left = selection.x + selection.width / 2 - bar.width / 2
  return {
    left: clamp(left, space.margin, Math.max(space.margin, room.width - bar.width - space.margin)),
    top: clamp(top, space.margin, Math.max(space.margin, room.height - bar.height - space.margin)),
  }
}
