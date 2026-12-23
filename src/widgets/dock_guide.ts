import type { Rect } from '../core/render_object'
import type { DrawList } from '../rendering/draw_list'

export type DockGuideZone = 'center' | 'left' | 'right' | 'top' | 'bottom'

export function dockPreviewRect(rect: Rect, zone: DockGuideZone): Rect {
  if (zone === 'center') {
    return {
      x: rect.x + rect.width * 0.25,
      y: rect.y + rect.height * 0.25,
      width: rect.width * 0.5,
      height: rect.height * 0.5,
    }
  }
  if (zone === 'left') return { x: rect.x, y: rect.y, width: rect.width * 0.5, height: rect.height }
  if (zone === 'right') return { x: rect.x + rect.width * 0.5, y: rect.y, width: rect.width * 0.5, height: rect.height }
  if (zone === 'top') return { x: rect.x, y: rect.y, width: rect.width, height: rect.height * 0.5 }
  return { x: rect.x, y: rect.y + rect.height * 0.5, width: rect.width, height: rect.height * 0.5 }
}

export function paintDockGuideIcon(
  dl: DrawList,
  zone: DockGuideZone,
  rect: Rect,
  lineColor: { r: number; g: number; b: number; a: number },
  fillColor: { r: number; g: number; b: number; a: number },
): void {
  if (zone === 'center') {
    dl.strokeRect(rect.x + 2, rect.y + 3, rect.width - 4, rect.height - 6, lineColor, 1, 2)
    dl.fillRect(rect.x + 5, rect.y + 6, rect.width - 10, 4, fillColor, 1)
    dl.line(rect.x + 5, rect.y + 13, rect.x + rect.width - 5, rect.y + 13, lineColor, 1)
    return
  }
  dl.strokeRect(rect.x, rect.y, rect.width, rect.height, lineColor, 1, 2)
  if (zone === 'left') {
    dl.fillRect(rect.x + 2, rect.y + 2, rect.width * 0.45, rect.height - 4, fillColor, 1)
    return
  }
  if (zone === 'right') {
    dl.fillRect(rect.x + rect.width * 0.55 - 2, rect.y + 2, rect.width * 0.45, rect.height - 4, fillColor, 1)
    return
  }
  if (zone === 'top') {
    dl.fillRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height * 0.45, fillColor, 1)
    return
  }
  dl.fillRect(rect.x + 2, rect.y + rect.height * 0.55 - 2, rect.width - 4, rect.height * 0.45, fillColor, 1)
}
