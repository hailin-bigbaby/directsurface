// Compositor: 多层 Canvas 合成 + 脏矩形局部重绘

import { unionRect } from '../core/geometry'
import { PaintContext } from './paint_context'

export type LayerName = string

export const DEFAULT_LAYER_ORDER: LayerName[] = ['background', 'main', 'transient', 'overlay', 'tooltip']

export interface DirtyRect {
  x: number
  y: number
  width: number
  height: number
}

type LayerCanvas = OffscreenCanvas | HTMLCanvasElement

export class Compositor {
  private layers = new Map<LayerName, LayerCanvas>()
  private layerOrder: LayerName[] = []
  // 每层的脏矩形（null 表示全层脏）
  private dirtyRects = new Map<LayerName, DirtyRect | null>()
  private compositionInvalidated = false
  private dpr: number
  private physicalWidth: number
  private physicalHeight: number
  readonly screenCanvas: HTMLCanvasElement
  private screenCtx: CanvasRenderingContext2D

  constructor(canvas: HTMLCanvasElement, dpr = 1) {
    this.screenCanvas = canvas
    this.screenCtx = canvas.getContext('2d')!
    this.dpr = dpr
    this.physicalWidth = canvas.width
    this.physicalHeight = canvas.height

    for (const name of DEFAULT_LAYER_ORDER) this.registerLayer(name)
  }

  resize(width: number, height: number, dpr = this.dpr): void {
    const w = Math.max(1, Math.round(width * dpr))
    const h = Math.max(1, Math.round(height * dpr))
    const unchanged = w === this.physicalWidth && h === this.physicalHeight && dpr === this.dpr
    if (unchanged && this.screenCanvas.width === w && this.screenCanvas.height === h) return
    this.dpr = dpr
    this.physicalWidth = w
    this.physicalHeight = h
    if (this.screenCanvas.width !== this.physicalWidth) this.screenCanvas.width = this.physicalWidth
    if (this.screenCanvas.height !== this.physicalHeight) this.screenCanvas.height = this.physicalHeight
    for (const name of this.layerOrder) {
      const off = this._createLayerCanvas()
      this.layers.set(name, off)
      this.dirtyRects.set(name, null)
    }
  }

  registerLayer(name: LayerName, index?: number): void {
    if (this.layers.has(name)) return
    const off = this._createLayerCanvas()
    this.layers.set(name, off)
    if (index === undefined || index < 0 || index >= this.layerOrder.length) {
      this.layerOrder.push(name)
    } else {
      this.layerOrder.splice(index, 0, name)
    }
    this.dirtyRects.set(name, null)
  }

  unregisterLayer(name: LayerName): void {
    if (!this.layers.delete(name)) return
    // The removed layer cannot carry its own damage, even if it was the last one.
    this.compositionInvalidated = true
    this.dirtyRects.delete(name)
    this.layerOrder = this.layerOrder.filter(layer => layer !== name)
  }

  getLayerOrder(): LayerName[] {
    return [...this.layerOrder]
  }

  getContext(layer: LayerName): PaintContext {
    if (!this.layers.has(layer)) this.registerLayer(layer)
    const off = this.layers.get(layer)!
    return new PaintContext(this._getLayerContext(off))
  }

  /** Reset the complete state stack, including clips, on the failed target only. */
  resetLayer(layer: LayerName): void {
    const canvas = this.layers.get(layer)
    if (canvas) canvas.width = this.physicalWidth
  }

  // 标记整层脏
  markDirty(layer: LayerName): void {
    this.dirtyRects.set(layer, null)
  }

  // 标记局部脏矩形
  markDirtyRect(layer: LayerName, rect: DirtyRect): void {
    rect = this.getPaintRect(rect)
    if (rect.width <= 0 || rect.height <= 0) return
    const existing = this.dirtyRects.get(layer)
    if (existing === null) return  // 已经是全层脏，不需要合并
    if (existing === undefined) {
      this.dirtyRects.set(layer, rect)
    } else {
      this.dirtyRects.set(layer, unionRect(existing, rect))
    }
  }

  /** Resolve the same physical-pixel boundary for clearing, painting and compositing. */
  getPaintRect(rect?: DirtyRect): DirtyRect {
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) {
      return { x: 0, y: 0, width: this.physicalWidth / this.dpr, height: this.physicalHeight / this.dpr }
    }
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0, width: 0, height: 0 }
    const physical = this._toPhysicalRect(rect)
    return {
      x: physical.x / this.dpr,
      y: physical.y / this.dpr,
      width: physical.width / this.dpr,
      height: physical.height / this.dpr,
    }
  }

  // 清除指定层（全层或脏矩形区域）
  clearLayer(layer: LayerName, rect?: DirtyRect): void {
    if (!this.layers.has(layer)) this.registerLayer(layer)
    const off = this.layers.get(layer)!
    const ctx = this._getLayerContext(off)
    if (rect) {
      const aligned = this.getPaintRect(rect)
      ctx.clearRect(aligned.x, aligned.y, aligned.width, aligned.height)
    } else {
      ctx.clearRect(0, 0, this.physicalWidth / this.dpr, this.physicalHeight / this.dpr)
    }
  }

  isDirty(layer: LayerName): boolean {
    return this.dirtyRects.get(layer) !== undefined
  }

  // 合成到屏幕 Canvas（只重绘脏区域）
  composite(): void {
    const sc = this.screenCtx
    let hasDirty = this.compositionInvalidated
    let fullDirty = this.compositionInvalidated
    let unionDirty: DirtyRect | undefined
    for (const name of this.layerOrder) {
      const dr = this.dirtyRects.get(name)
      if (dr === undefined) continue
      hasDirty = true
      if (dr === null) {
        fullDirty = true
        break
      }
      unionDirty = unionDirty ? unionRect(unionDirty, dr) : dr
    }

    if (!hasDirty) return

    if (fullDirty) {
      // 全屏重绘
      sc.clearRect(0, 0, this.physicalWidth, this.physicalHeight)
      for (const name of this.layerOrder) {
        sc.drawImage(this.layers.get(name)!, 0, 0)
      }
    } else if (unionDirty) {
      // 局部重绘
      const { x, y, width, height } = this._toPhysicalRect(unionDirty)
      sc.clearRect(x, y, width, height)
      sc.save()
      sc.beginPath()
      sc.rect(x, y, width, height)
      sc.clip()
      for (const name of this.layerOrder) {
        sc.drawImage(this.layers.get(name)!, 0, 0)
      }
      sc.restore()
    }

    // 清空脏标记
    this.compositionInvalidated = false
    for (const name of this.layerOrder) {
      this.dirtyRects.delete(name)
    }
  }

  private _createLayerCanvas(): LayerCanvas {
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(this.physicalWidth, this.physicalHeight)
    }
    const canvas = this.screenCanvas.ownerDocument.createElement('canvas')
    canvas.width = this.physicalWidth
    canvas.height = this.physicalHeight
    return canvas
  }

  private _getLayerContext(canvas: LayerCanvas): CanvasRenderingContext2D {
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    }
    return ctx
  }

  private _toPhysicalRect(rect: DirtyRect): DirtyRect {
    // Converting an already aligned rect back through a fractional DPR must be idempotent.
    const stable = (value: number) => Math.abs(value - Math.round(value)) < 1e-7 ? Math.round(value) : value
    const x = Math.max(0, Math.min(this.physicalWidth, Math.floor(stable(rect.x * this.dpr))))
    const y = Math.max(0, Math.min(this.physicalHeight, Math.floor(stable(rect.y * this.dpr))))
    const right = Math.max(x, Math.min(this.physicalWidth, Math.ceil(stable((rect.x + Math.max(0, rect.width)) * this.dpr))))
    const bottom = Math.max(y, Math.min(this.physicalHeight, Math.ceil(stable((rect.y + Math.max(0, rect.height)) * this.dpr))))
    return {
      x,
      y,
      width: right - x,
      height: bottom - y,
    }
  }
}
