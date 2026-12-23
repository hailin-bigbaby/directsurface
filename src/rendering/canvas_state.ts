/** Synchronous scope for canvas state changes. */
export function withCanvasState(ctx: Pick<CanvasRenderingContext2D, 'save' | 'restore'>, draw: () => void): void {
  ctx.save()
  try {
    draw()
  } finally {
    ctx.restore()
  }
}
