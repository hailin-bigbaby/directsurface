import type { AnimationRegistrar } from '../../animation/animation_clock'
import type { Rect } from '../../core/render_object'
import type { PaintContext } from '../../rendering/paint_context'
import type { DrawList } from '../../rendering/draw_list'
import { resolveThemeMotion } from '../../theme/theme'
import { deriveLoadingStyle, resolveTextColor, type ResolvedGridCellStyleTokens } from '../../theme/component_styles'
import { paintIconGlyph, type IconName } from '../icon'
import { LoadingOverlayController } from '../loading_overlay'
import type { GridDataState } from './grid_types'

export interface GridStateOptions {
  dataState?: GridDataState
  stateMessage?: string
  emptyIcon?: IconName
  loadingAnimation?: boolean
}

/** One subscription per loading grid. Damage is relative to the current paint origin. */
export class GridStateIndicator {
  private damage?: Rect
  private readonly spinner: LoadingOverlayController

  constructor(registerAnimation: AnimationRegistrar, invalidate: (rect: Rect) => void) {
    this.spinner = new LoadingOverlayController(() => {
      if (this.damage) invalidate(this.damage)
    }, { registerAnimation })
  }

  stop(): void {
    this.damage = undefined
    this.spinner.setLoading(false)
  }

  paint(context: PaintContext, dl: DrawList, rect: Rect, state: GridDataState, message: string,
    tokens: ResolvedGridCellStyleTokens, disabled: boolean, icon?: IconName, animate = false): void {
    const { x, y, width, height } = rect
    const theme = context.theme
    const color = disabled ? resolveTextColor(tokens.cellTextState, 'disabled') : theme.textSecondary
    const loading = state === 'loading' && animate && resolveThemeMotion(theme).normalDuration > 0 && theme.contrastMode !== 'high'
    const size = loading ? deriveLoadingStyle(theme).spinnerSize : state === 'empty' && icon ? 24 : 0
    const show = size > 0 && width >= size && height >= size + tokens.fontSize + 8
    const cx = x + width / 2
    const cy = y + height / 2
    const top = cy - (size + 8 + tokens.fontSize) / 2
    if (!show || !loading) this.stop()
    if (width <= 0 || height <= 0) return
    dl.pushClip(x, y, width, height)
    if (show && loading) {
      this.spinner.setLoading(true)
      this.damage = { x: cx - size / 2 - 2, y: top - 2, width: size + 4, height: size + 4 }
      this.spinner.paintIndicator(context, { x: cx - size / 2, y: top }, { width: size, height: size })
    } else if (show && icon) {
      paintIconGlyph(context, { name: icon, x: cx - size / 2, y: top, size, color })
    }
    const text = message || (state === 'loading' ? 'Loading...' : state === 'error' ? 'Unable to load data' : 'No data')
    dl.fillText(text, cx, cy + (show ? (size + 8) / 2 : 0), color, tokens.fontSize, tokens.fontFamily, 'center', 'middle')
    dl.popClip()
  }
}
