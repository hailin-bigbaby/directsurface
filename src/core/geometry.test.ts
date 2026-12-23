import { describe, expect, it } from 'vitest'
import { intersectRects as popupIntersection } from './anchored_popup_layout'
import {
  insetRect, intersectRects, intersectRectsOrNull, pointInHalfOpenRect, pointInRect,
  rectContainsRect, rectsIntersect, rectsStrictlyIntersect, unionRect,
} from './geometry'

describe('rectangle boundaries', () => {
  const a = Object.freeze({ x: -2, y: 0.5, width: 5, height: 3 })
  const touching = { x: 3, y: 1, width: 7, height: 4 }

  it('preserves the popup entry and distinguishes touching from strictly intersecting edges', () => {
    expect(popupIntersection).toBe(intersectRects)
    expect(rectsIntersect(a, touching)).toBe(true)
    expect(rectsStrictlyIntersect(a, touching)).toBe(false)
    expect(intersectRectsOrNull(a, touching)).toBeNull()
    expect(intersectRectsOrNull(a, a)).toEqual(a)
    expect(intersectRects(a, touching)).toEqual({ x: 3, y: 1, width: 0, height: 2.5 })
    expect(intersectRects(a, { ...touching, x: 8, y: 9 })).toEqual({ x: 8, y: 9, width: 0, height: 0 })
    expect(rectsStrictlyIntersect(a, { ...touching, x: 0, width: 0 })).toBe(true)
  })

  it('unions fractional dirty regions without clipping or mutating the inputs', () => {
    const bounds = unionRect(a, touching)
    expect(bounds).toEqual({ x: -2, y: 0.5, width: 12, height: 4.5 })
    expect(rectContainsRect(bounds, a)).toBe(true)
    expect(rectContainsRect(bounds, touching)).toBe(true)
    expect(intersectRects(bounds, a)).toEqual(a)
    expect(insetRect(a, 2)).toEqual({ x: 0, y: 2.5, width: 1, height: 0 })
  })

  it('keeps controls inclusive while adjacent cells own only their leading edges', () => {
    const cell = { x: -2, y: 0.5, w: 5, h: 3 }
    for (const p of [{ x: 3, y: 1 }, { x: 1, y: 3.5 }, { x: 3, y: 3.5 }]) {
      expect(pointInRect(p, a)).toBe(true)
      expect(pointInRect(p, cell)).toBe(true)
      expect(pointInHalfOpenRect(p, cell)).toBe(false)
      expect(pointInHalfOpenRect(p, a)).toBe(false)
    }
    expect(pointInHalfOpenRect({ x: -2, y: 0.5 }, cell)).toBe(true)
    expect(pointInHalfOpenRect({ x: -2, y: 0.5 }, { ...cell, w: 0 })).toBe(false)
    expect(pointInRect({ x: NaN, y: 0.5 }, a)).toBe(false)
  })
})
