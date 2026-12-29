import { fitSingleLineText } from '../rendering/text_painter'
import { truncateGraphemes } from '../core/text_overflow'
import { createInteractionTransition } from '../animation/interaction_transition'
import { deriveComponentPolicy } from '../theme/component_policy'
import { paintChromeStrip, surfaceFinish } from '../rendering/surface_material'
// Tabs: 多标签页组件
// 支持标签切换、关闭按钮、焦点和键盘导航

import { DrawList } from '../rendering/draw_list'
import { TextMeasurer } from '../core/text_measurer'
import { AnimationController } from '../animation/animation_controller'
import { Curves } from '../animation/curves'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset, Rect } from '../core/render_object'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { DefaultThemeMotion, resolveThemeMotion } from '../theme/theme'
import { RenderObject } from '../core/render_object'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import { popupViewportRect } from '../core/popup_manager'
import type { IconName } from './icon'
import { paintIconGlyph } from './icon'
import {
  deriveTabsStyle,
  resolveBgColor,
  resolveTextColor,
} from '../theme/component_styles'
import { FocusableControl, paintFocusRing, type ControlInteractionSnapshot } from './focusable_control'
import { TooltipManager, TooltipService } from './tooltip'
import { MenuPopup, type ContextMenuItem } from './menu_popup'

export interface TabItem {
  key: string
  label: string
  closable?: boolean
  dirty?: boolean
  tooltip?: string
  icon?: IconName
}

export type TabContextMenuHandler = (key: string, position: Offset) => boolean | void
export type TabDragHandler = (key: string, position: Offset) => void
export type TabOverflowMode = 'menu' | 'icon-strip'

interface MeasuredTabRect {
  x: number
  w: number
  iconSize: number
  iconGap: number
  dirtySize: number
  dirtyGap: number
  closeW: number
  contentStartX: number
  compact?: boolean
  fittedLabel?: string
  compactLabel?: string
}

interface VisibleTabLayout {
  rects: Array<MeasuredTabRect | undefined>
  overflowRect: MeasuredTabRect | null
  overflowTabs: TabItem[]
}

export class RenderTabs extends FocusableControl implements InteractiveRenderObject {
  static override debugTypeName = 'RenderTabs'
  readonly preservesCurrentFocusOnPointerDown = true
  tabs: TabItem[]
  onTabChange?: (key: string) => void
  /** Return true when the active content takes focus on pointer release. */
  onTabPointerFocus?: (key: string) => boolean
  /** Return false to reject, or 'defer' when the owner will publish activeKey later. */
  onTabActivateRequest?: (key: string) => boolean | 'defer'
  onTabClose?: (key: string) => void
  onTabReorder?: (key: string, targetIndex: number) => void
  onTabContextMenu?: TabContextMenuHandler
  onTabDragStart?: TabDragHandler
  onTabDragMove?: TabDragHandler
  onTabDragEnd?: TabDragHandler
  onTabDragCancel?: TabDragHandler
  overflowMode: TabOverflowMode
  /** The selected document stays visible when focus moves to another dock pane. */
  paneActive = true
  embeddedStrip = false

  private _activeKey: string
  private _disabled: boolean
  private _hoverX = 0
  private _hoveredTab = ''
  private _hoveredClose = ''
  private _hoveredOverflow = false
  private _pressedTab = ''
  private _pressedOverflow = false
  private _draggingTab = ''
  private _dragPointerKey?: PointerKey
  private _pointerGeneration = 0
  private _moveFrameGeneration = 0
  private _dragStartPos?: Offset
  private _dragCurrentPos?: Offset
  private _dropTarget?: { key: string; after: boolean }
  private _dragTabPointerOffsetX = 0
  private _releasePointerCapture?: () => void
  private _tabBarHeight: number
  private _underlineAnim: AnimationController
  private _underlineFrom = 0
  private _underlineTo = 0
  private _underlineFromW = 0
  private _underlineToW = 0
  private _lastSwitch = -Infinity
  private readonly _dock: boolean
  private readonly _itemPadding?: number
  private _naturalTabs?: {
    style: ReturnType<typeof deriveTabsStyle>
    revision: number
    rects: (MeasuredTabRect & { label: string })[]
  }
  private _overflowPopup: MenuPopup | null = null
  private _overflowMatches?: (layout: VisibleTabLayout) => boolean

  constructor(opts: {
    tabs: TabItem[]
    activeKey: string
    disabled?: boolean
    onTabChange?: (key: string) => void
    onTabPointerFocus?: (key: string) => boolean
    onTabActivateRequest?: (key: string) => boolean | 'defer'
    onTabClose?: (key: string) => void
    onTabReorder?: (key: string, targetIndex: number) => void
    onTabContextMenu?: TabContextMenuHandler
    onTabDragStart?: TabDragHandler
    onTabDragMove?: TabDragHandler
    onTabDragEnd?: TabDragHandler
    onTabDragCancel?: TabDragHandler
    overflowMode?: TabOverflowMode
    /** Preferred horizontal inset on each side of a tab. */
    itemPadding?: number
    /** Pane tabs share Dock chrome and reserve an inset for the selected surface. */
    dock?: boolean
  }) {
    super({ disabled: opts.disabled ?? false })
    this._dock = opts.dock ?? false
    this._itemPadding = Number.isFinite(opts.itemPadding) ? opts.itemPadding : undefined
    this.tabs = opts.tabs
    this._activeKey = opts.activeKey
    this._disabled = opts.disabled ?? false
    this.onTabChange = opts.onTabChange
    this.onTabPointerFocus = opts.onTabPointerFocus
    this.onTabActivateRequest = opts.onTabActivateRequest
    this.onTabClose = opts.onTabClose
    this.onTabReorder = opts.onTabReorder
    this.onTabContextMenu = opts.onTabContextMenu
    this.onTabDragStart = opts.onTabDragStart
    this.onTabDragMove = opts.onTabDragMove
    this.onTabDragEnd = opts.onTabDragEnd
    this.onTabDragCancel = opts.onTabDragCancel
    this.overflowMode = opts.overflowMode ?? 'menu'
    this._tabBarHeight = deriveTabsStyle(ImGuiDarkTheme).height

    this._underlineAnim = createInteractionTransition(() => ({ theme: this.currentTheme, animationClock: this.owner?.animationClock }), 'normalDuration', { duration: DefaultThemeMotion.normalDuration, curve: Curves.easeInOut })
    this._underlineAnim.addListener(() => {
      // A key change invalidates the full strip. Subsequent ticks move only the accent.
      const s = deriveTabsStyle(this.themeForLayoutMetrics())
      const offset = this.globalOffset
      const left = Math.min(this._underlineFrom, this._underlineTo)
      const right = Math.max(this._underlineFrom + this._underlineFromW, this._underlineTo + this._underlineToW)
      const bottom = deriveComponentPolicy(this.currentTheme).tabIndicator === 'bottom'
      this.markNeedsPaint({ x: offset.x + left - 1, width: right - left + 2,
        y: offset.y + (bottom ? this.size.height - s.indicatorHeight : s.tabTopInset) - 1,
        height: s.indicatorHeight + 2 })
    })
  }

  get activeKey(): string { return this._activeKey }
  set activeKey(value: string) {
    if (value === this._activeKey) return
    if (this._overflowPopup) this._dismissOverflowMenu()
    const now = globalThis.performance?.now?.() ?? Date.now()
    const interval = now - this._lastSwitch
    this._lastSwitch = now
    // During key repeat or rapid pointer switching the next activation replaces
    // the target before the transition can settle. Snap instead of restarting it.
    const animate = !this.isDisabled && this.paneActive && this.visible &&
      (interval < 0 || interval >= resolveThemeMotion(this.currentTheme).fastDuration)
    this._syncUnderline(value, animate)
    this._activeKey = value
    this.markNeedsPaint()
  }

  get disabled(): boolean { return this._disabled }
  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    this.setDisabledState(value)
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const s = deriveTabsStyle(context.theme)
    this._tabBarHeight = this._dock ? Math.min(constraints.maxHeight, s.height + Math.ceil(s.itemSpacing / 2)) : s.height
    this.size = {
      width: constraints.maxWidth === Infinity ? 400 : constraints.maxWidth,
      height: this._tabBarHeight,
    }
    if (context.pass === 'measure') return
    const layout = this._visibleTabLayout(s)
    if (this._activeKey) this._syncUnderline(this._activeKey, false, layout)
    if (this._hoveredTab || this._hoveredOverflow) {
      const hit = this._hitAtX(this._hoverX, layout, true)
      if (hit.key !== this._hoveredTab || hit.close !== this._hoveredClose ||
          hit.overflow !== this._hoveredOverflow || hit.tooltip !== this.tooltip) {
        this._clearHover()
      }
    }
    if (this._overflowPopup && !this._overflowMatches?.(layout)) this._dismissOverflowMenu()
  }

  private _tabRects(s: ReturnType<typeof deriveTabsStyle>): MeasuredTabRect[] {
    const cached = this._naturalTabs
    // Callers may mutate the tabs in place. Only geometry may be reused;
    // active, hover and overflow state are resolved for every request.
    if (cached?.style === s && cached.revision === TextMeasurer.revision &&
        cached.rects.length === this.tabs.length && this.tabs.every((tab, i) => {
          const r = cached.rects[i]!
          return r.label === tab.label && !!r.iconSize === !!tab.icon &&
            !!r.dirtySize === !!tab.dirty && !!r.closeW === !!tab.closable
        })) return cached.rects
    const rects: (MeasuredTabRect & { label: string })[] = []
    const padding = Math.max(s.padding, this._itemPadding ?? 0) + (this._dock ? 2 : 0)
    let x = s.stripStartInset
    for (const tab of this.tabs) {
      const textW = TextMeasurer.measureWidth(tab.label, s.fontSize, s.fontFamily, s.activeFontWeight)
      const iconSize = tab.icon ? s.fontSize + (this._dock ? 3 : 0) : 0
      const iconGap = tab.icon ? Math.max(4, Math.round(s.itemSpacing * 0.5)) : 0
      const dirtySize = tab.dirty ? Math.max(6, Math.round(s.fontSize * 0.4)) : 0
      const dirtyGap = tab.dirty ? Math.max(4, Math.round(s.itemSpacing * 0.5)) : 0
      const closeW = tab.closable ? s.closeButtonSize + (this._dock ? 2 : 0) : 0
      const w = textW +
        padding * 2 +
        iconSize +
        iconGap +
        dirtySize +
        dirtyGap +
        closeW +
        (tab.closable ? s.itemSpacing : 0)
      rects.push({
        label: tab.label,
        compactLabel: tab.icon ? undefined : truncateGraphemes(tab.label.trim(), 2, ''),
        x,
        w,
        iconSize,
        iconGap,
        dirtySize,
        dirtyGap,
        closeW,
        contentStartX: padding,
      })
      x += w
    }
    this._naturalTabs = { style: s, revision: TextMeasurer.revision, rects }
    return rects
  }

  /** Strip width required to show every tab, using the same metrics as overflow layout. */
  naturalWidth(context: LayoutContext): number {
    const style = deriveTabsStyle(context.theme)
    const last = this._tabRects(style).at(-1)
    return Math.ceil(last ? last.x + last.w : style.stripStartInset)
  }

  private _overflowButtonWidth(s: ReturnType<typeof deriveTabsStyle>): number {
    return Math.max(30, s.closeButtonSize + s.padding * 2)
  }

  private _fitTab(rect: MeasuredTabRect, index: number, naturalWidth: number, s: ReturnType<typeof deriveTabsStyle>): void {
    if (rect.w >= naturalWidth) return
    const tab = this.tabs[index]!
    rect.contentStartX = Math.min(rect.contentStartX, s.padding)
    const available = rect.w - rect.contentStartX - rect.dirtySize - rect.dirtyGap -
      rect.iconSize - rect.iconGap - (tab.closable ? rect.closeW + s.itemSpacing : s.padding)
    // Only shortened tabs need fitting. The shared cache tracks font revisions.
    rect.fittedLabel = fitSingleLineText(tab.label, available, s.fontSize, s.fontFamily, s.activeFontWeight).text
  }

  private _visibleTabLayout(s: ReturnType<typeof deriveTabsStyle>, activeKey = this.activeKey): VisibleTabLayout {
    const natural = this._tabRects(s)
    const activeIndex = this.tabs.findIndex(tab => tab.key === activeKey)
    const allWidth = natural.length === 0
      ? s.stripStartInset
      : natural[natural.length - 1]!.x + natural[natural.length - 1]!.w
    if (allWidth <= this.size.width) {
      return {
        rects: natural,
        overflowRect: null,
        overflowTabs: [],
      }
    }

    if (this.overflowMode === 'icon-strip') {
      const available = Math.max(0, this.size.width - s.stripStartInset)
      const inactiveCompactWidth = this.tabs.length > 0
        ? Math.max(0, Math.min(Math.max(26, s.fontSize + 12), Math.floor(available / this.tabs.length)))
        : 0
      const activeAvailable = Math.max(0, available - inactiveCompactWidth * Math.max(0, this.tabs.length - 1))
      const activeNaturalWidth = activeIndex >= 0 ? natural[activeIndex]!.w : 0
      const keepActiveReadable = activeIndex >= 0 && activeAvailable >= Math.max(64, s.fontSize * 5)
      const compactWidth = keepActiveReadable
        ? inactiveCompactWidth
        : this.tabs.length > 0 ? Math.max(0, Math.floor(available / this.tabs.length)) : 0
      const iconSize = Math.min(s.fontSize, Math.max(10, compactWidth - 8))
      const rects: Array<MeasuredTabRect | undefined> = []
      let cursor = s.stripStartInset
      for (let i = 0; i < this.tabs.length; i++) {
        if (keepActiveReadable && i === activeIndex) {
          const width = Math.min(activeNaturalWidth, activeAvailable)
          rects[i] = {
            ...natural[i]!,
            x: cursor,
            w: width,
          }
          this._fitTab(rects[i]!, i, activeNaturalWidth, s)
          cursor += width
          continue
        }
        const width = keepActiveReadable
          ? compactWidth
          : i === this.tabs.length - 1 ? Math.max(0, this.size.width - cursor) : compactWidth
        rects[i] = {
          ...natural[i]!,
          x: cursor,
          w: width,
          iconSize,
          iconGap: 0,
          dirtySize: this.tabs[i]!.dirty ? Math.max(5, Math.round(s.fontSize * 0.36)) : 0,
          dirtyGap: 0,
          closeW: 0,
          contentStartX: Math.max(0, Math.round((width - iconSize) / 2)),
          compact: true,
        }
        cursor += width
      }
      return {
        rects,
        overflowRect: null,
        overflowTabs: [],
      }
    }

    const overflowWidth = this._overflowButtonWidth(s)
    const limit = Math.max(s.stripStartInset, this.size.width - overflowWidth)
    const visibleIndexes = new Set<number>()
    const visibleWidths = new Map<number, number>()
    let cursor = s.stripStartInset

    const canAppend = (index: number): boolean => cursor + natural[index]!.w <= limit
    const append = (index: number, width = natural[index]!.w): void => {
      visibleIndexes.add(index)
      visibleWidths.set(index, width)
      cursor += width
    }

    for (let i = 0; i < this.tabs.length; i++) {
      if (i === activeIndex) {
        while (!canAppend(i) && visibleIndexes.size > 0) {
          const last = Math.max(...visibleIndexes)
          visibleIndexes.delete(last)
          cursor -= natural[last]!.w
        }
        if (canAppend(i)) append(i)
        else if (visibleIndexes.size === 0) append(i, Math.max(0, limit - cursor))
        continue
      }
      if (canAppend(i)) append(i)
    }

    const rects: Array<MeasuredTabRect | undefined> = new Array(this.tabs.length)
    cursor = s.stripStartInset
    for (let i = 0; i < this.tabs.length; i++) {
      if (!visibleIndexes.has(i)) continue
      const width = visibleWidths.get(i) ?? natural[i]!.w
      rects[i] = { ...natural[i]!, x: cursor, w: width }
      this._fitTab(rects[i]!, i, natural[i]!.w, s)
      cursor += width
    }

    return {
      rects,
      overflowRect: {
        x: this.size.width - overflowWidth,
        w: overflowWidth,
        iconSize: s.fontSize,
        iconGap: 0,
        dirtySize: 0,
        dirtyGap: 0,
        closeW: 0,
        contentStartX: Math.max(0, Math.round((overflowWidth - s.fontSize) / 2)),
      },
      overflowTabs: this.tabs.filter((_tab, index) => !visibleIndexes.has(index)),
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    this._underlineAnim.duration = resolveThemeMotion(context.theme).normalDuration
    const s = deriveTabsStyle(this.themeForLayoutMetrics(context.theme))
    const colors = deriveTabsStyle(context.theme)
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w, height: h } = this.size
    const layout = this._visibleTabLayout(s)
    const rects = layout.rects
    const activeIdx = this.tabs.findIndex(tab => tab.key === this.activeKey)
    const tabY = y + s.tabTopInset
    const tabH = Math.max(0, h - s.tabTopInset)
    const inactiveTabH = Math.max(0, tabH - 1)

    const policy = deriveComponentPolicy(context.theme)
    const raised = policy.chrome === 'glass' && !this.isDisabled
    const bottom = policy.tabIndicator === 'bottom'
    const finish = surfaceFinish(context.theme, 'satin', this.isDisabled)
    if (!this.embeddedStrip || (!raised && !this._dock)) {
      paintChromeStrip(dl, context.theme, x, y, w, h, colors.barBg, this.isDisabled, this._dock ? 'grid' : 'chrome')
    }

    const paintTab = (i: number): void => {
      const tab = this.tabs[i]!
      const rect = rects[i]
      if (!rect) return
      const tabX = x + rect.x
      const isActive = tab.key === this.activeKey
      const isHovered = !this.isDisabled && tab.key === this._hoveredTab
      const state = {
        disabled: this.isDisabled,
        selected: isActive,
        hovered: isHovered,
        pressed: !this.isDisabled && tab.key === this._pressedTab,
        focused: !this.isDisabled && this.isFocusVisible && isActive,
      }
      const tabBg = resolveBgColor(colors.tabBg, state)
      const paintHeight = isActive ? tabH : inactiveTabH
      const inset = raised && rect.w > 8 ? 1 : 0

      const prominent = this._dock && isActive && this.paneActive && !this.isDisabled
      const theme = context.theme
      const high = theme.contrastMode === 'high'
      if (this._dock && !high) {
        if ((isActive || isHovered) && rect.w > 6 && h > 10) {
          const left = tabX + 2
          const width = rect.w - 4
          const radius = Math.min(s.tabRadius, width / 2, (h - 8) / 2)
          const surface = isActive && !this.isDisabled ? surfaceFinish(theme, 'elevated') : undefined
          const fill = state.pressed ? theme.statePressedOverlay : isHovered ? theme.stateHoverOverlay : undefined
          if (surface) dl.fillRect(left, y + 5, width, h - 8, theme.borderSubtle, radius)
          if (isActive) dl.fillAndStrokeRect(left, y + 4, width, h - 8,
            prominent ? theme.selectionMuted : theme.surfacePanel,
            prominent ? { ...theme.focusBorder, a: 0.4 } : theme.borderControl, 1, radius, surface)
          if (fill) dl.fillRect(left, y + 4, width, h - 8, fill, radius)
        }
      } else if (tabBg.a > 0 && paintHeight > 0) {
        dl.fillTopRoundedRect(tabX + inset, tabY, rect.w - inset * 2, paintHeight, tabBg, s.tabRadius,
          isActive ? finish?.sheen : undefined)
        if (isActive && finish && rect.w > 6 && paintHeight > 4) {
          const rim = context.theme.borderDataStrong
          dl.pushClip(tabX, tabY, rect.w, paintHeight)
          dl.strokeRect(tabX + inset, tabY, rect.w - 2 * inset, paintHeight + s.tabRadius, rim, 1, s.tabRadius)
          dl.popClip()
        }
      }
      if (isActive && ((!raised && !this._dock) || this.paneActive) && !this.isDisabled && s.indicatorHeight > 0 && rect.w > 0 && paintHeight > 0) {
        const motion = this._underlineAnim.isAnimating && this._underlineTo === rect.x && this._underlineToW === rect.w
        const remaining = motion ? 1 - this._underlineAnim.value : 0
        const lineX = Math.max(0, rect.x + (this._underlineFrom - rect.x) * remaining)
        const lineW = Math.min(w - lineX, rect.w + (this._underlineFromW - rect.w) * remaining)
        const indicatorInset = this._dock ? Math.min(12, lineW / 4) : s.tabRadius > 0
          ? bottom
            ? Math.min(3, Math.floor(lineW / 4))
            : Math.min(Math.floor(lineW / 4), Math.max(4, s.tabRadius))
          : 0
        const ctx = context.ctx
        const clipToTabCorner = !motion && !bottom && s.tabRadius > 0 && typeof ctx.roundRect === 'function' && typeof ctx.clip === 'function'
        if (clipToTabCorner) {
          ctx.save()
          ctx.beginPath()
          const r = Math.min(s.tabRadius, rect.w / 2, paintHeight / 2)
          ctx.roundRect(tabX, tabY, rect.w, paintHeight, [r, r, 0, 0])
          ctx.clip()
        }
        dl.fillRect(
          x + lineX + indicatorInset,
          bottom ? tabY + Math.max(0, paintHeight - s.indicatorHeight) : tabY,
          Math.max(0, lineW - indicatorInset * 2),
          Math.min(paintHeight, s.indicatorHeight),
          colors.indicatorBg,
          s.indicatorHeight / 2,
        )
        if (clipToTabCorner) ctx.restore()
      }
      if (this.isFocusVisible && isActive && !this.isDisabled && rect.w > 2 && tabH > 2) {
        paintFocusRing(dl, context.theme.focusBorder, tabX + 1, tabY + 1, rect.w - 2, tabH - 2, s.tabRadius)
      }
      let contentX = tabX + rect.contentStartX
      const contentY = this._dock ? y + h / 2 : tabY + paintHeight / 2
      const ink = resolveTextColor(colors.tabText, state)
      const iconColor = this._dock && isActive && !high && !this.isDisabled ? theme.textAccent : ink
      if (rect.compact) dl.pushClip(tabX, tabY, rect.w, paintHeight)
      if (tab.dirty) {
        const dotX = contentX + rect.dirtySize / 2
        dl.fillCircle(dotX, contentY, rect.dirtySize / 2, this._dock && !high ? theme.accentWarning : colors.indicatorBg)
        contentX += rect.dirtySize + rect.dirtyGap
      }
      if (rect.compact) {
        if (tab.icon) {
          paintIconGlyph(context, {
            name: tab.icon,
            x: contentX,
            y: contentY - rect.iconSize / 2,
            size: rect.iconSize,
            color: iconColor,
          })
        } else {
          dl.fillText(
            rect.compactLabel ?? '',
            tabX + rect.w / 2,
            contentY,
            resolveTextColor(colors.tabText, state),
            Math.max(10, s.fontSize - 1),
            s.fontFamily,
            'center',
            'middle',
            isActive ? s.activeFontWeight : s.fontWeight,
          )
        }
        dl.popClip()
      } else if (tab.icon) {
        paintIconGlyph(context, {
          name: tab.icon,
          x: contentX,
          y: contentY - rect.iconSize / 2,
          size: rect.iconSize,
          color: iconColor,
        })
        contentX += rect.iconSize + rect.iconGap
      }
      const closeVisible = !rect.compact && tab.closable === true && this._isCloseVisible(tab.key)
      const textClipRight = tabX + rect.w - (tab.closable ? rect.closeW + s.itemSpacing : s.padding)
      const textClipW = Math.max(0, textClipRight - contentX)
      if (!rect.compact && textClipW > 0) {
        dl.pushClip(contentX, tabY, textClipW, paintHeight)
        dl.fillText(
          rect.fittedLabel ?? tab.label,
          contentX,
          contentY,
          prominent && !high ? theme.textAccent : ink,
          s.fontSize,
          s.fontFamily,
          'left',
          'middle',
          isActive ? s.activeFontWeight : s.fontWeight,
        )
        dl.popClip()
      }

      if (closeVisible && rect.w >= rect.closeW) {
        const closeX = tabX + rect.w - rect.closeW
        const isCloseHovered = !this.isDisabled && tab.key === this._hoveredClose
        const closeState = this.isDisabled ? 'disabled' : isCloseHovered ? 'hovered' : 'normal'
        const closeBg = resolveBgColor(colors.closeBg, closeState)
        if (closeBg.a > 0) {
          dl.fillCircle(closeX + s.fontSize / 2, contentY, s.fontSize / 2 + 2, closeBg)
        }
        const closeColor = resolveTextColor(colors.closeText, closeState)
        const cx = closeX + s.fontSize / 2
        const cy = contentY
        const r = s.fontSize * 0.3
        dl.line(cx - r, cy - r, cx + r, cy + r, closeColor, 1.5)
        dl.line(cx + r, cy - r, cx - r, cy + r, closeColor, 1.5)
      }
    }

    for (let i = 0; i < this.tabs.length; i++) {
      if (i === activeIdx) continue
      if (!rects[i]) continue
      paintTab(i)
      if (i < this.tabs.length - 1 && i + 1 !== activeIdx && rects[i + 1]) {
        const rect = rects[i]!
        dl.line(x + rect.x + rect.w, tabY + 5, x + rect.x + rect.w, y + h - 5, colors.separator, 1)
      }
    }
    if (activeIdx >= 0) paintTab(activeIdx)

    if (this._draggingTab && this._dragCurrentPos && this.hitTest(this._dragCurrentPos)) {
      const target = this._dropTarget
      const anchor = target && rects[this.tabs.findIndex(tab => tab.key === target.key)]
      if (anchor) {
        const insertionX = anchor.x + (target.after ? anchor.w : 0)
        dl.fillRect(x + insertionX - 1, tabY + 4, 2, Math.max(0, tabH - 8), colors.indicatorBg, 0)
      }
      this._paintDragGhost(dl, offset, s, colors, rects, this._dragCurrentPos.x)
    }

    if (layout.overflowRect) {
      const rect = layout.overflowRect
      const tabX = x + rect.x
      const isSelected = this._overflowPopup?.visible === true
      const state = {
        disabled: this.isDisabled,
        selected: isSelected,
        hovered: !this.isDisabled && this._hoveredOverflow,
        pressed: !this.isDisabled && this._pressedOverflow,
      }
      const bg = resolveBgColor(colors.tabBg, state)
      if (bg.a > 0) dl.fillTopRoundedRect(tabX, tabY, rect.w, tabH, bg, s.tabRadius)
      paintIconGlyph(context, {
        name: 'chevron-down',
        x: tabX + rect.contentStartX,
        y: tabY + (tabH - rect.iconSize) / 2,
        size: rect.iconSize,
        color: resolveTextColor(colors.tabText, state),
      })
    }

    if (!this._dock) dl.strokeRect(x, y, w, h, colors.separator, 1, 0)
  }

  private _activateTab(key: string): boolean {
    if (!key) return false
    const decision = this.onTabActivateRequest?.(key)
    if (decision === false || decision === 'defer') return false
    if (key === this.activeKey) return true
    this.activeKey = key
    this.onTabChange?.(key)
    this.markNeedsPaint()
    return true
  }

  private _syncUnderline(nextKey: string, animate: boolean, layout?: VisibleTabLayout): void {
    const s = deriveTabsStyle(this.themeForLayoutMetrics())
    const nextRects = (layout ?? this._visibleTabLayout(s, nextKey)).rects
    const oldRects = animate ? this._visibleTabLayout(s).rects : nextRects
    const oldIdx = this.tabs.findIndex(tab => tab.key === this._activeKey)
    const nextIdx = this.tabs.findIndex(tab => tab.key === nextKey)
    const oldRect = oldIdx >= 0 ? oldRects[oldIdx] : undefined
    const nextRect = nextIdx >= 0 ? nextRects[nextIdx] : undefined
    if (!nextRect) {
      this._underlineAnim.stop()
      return
    }
    if (animate && oldRect && !sameUnderlineRect(oldRect, nextRect)) {
      const remaining = this._underlineAnim.isAnimating ? 1 - this._underlineAnim.value : 0
      this._underlineFrom = oldRect.x + (this._underlineFrom - oldRect.x) * remaining
      this._underlineFromW = oldRect.w + (this._underlineFromW - oldRect.w) * remaining
      this._underlineTo = nextRect.x
      this._underlineToW = nextRect.w
      this._underlineAnim.stop()
      this._underlineAnim.resetValue(0)
      this._underlineAnim.forward()
      return
    }
    if (this._underlineAnim.isAnimating && this._underlineTo === nextRect.x && this._underlineToW === nextRect.w) return
    if (!this._underlineAnim.isAnimating &&
      this._underlineAnim.value === 1 &&
      sameUnderlineGeometry(this._underlineFrom, this._underlineFromW, this._underlineTo, this._underlineToW, nextRect)) {
      return
    }
    this._underlineAnim.stop()
    this._underlineFrom = nextRect.x
    this._underlineFromW = nextRect.w
    this._underlineTo = nextRect.x
    this._underlineToW = nextRect.w
    this._underlineAnim.resetValue(1)
  }

  private _hitAtX(globalX: number, layout: VisibleTabLayout, hovering = false) {
    const x = globalX - this.globalOffset.x
    for (let i = 0; i < layout.rects.length; i++) {
      const rect = layout.rects[i]
      if (!rect || x < rect.x || x >= rect.x + rect.w) continue
      const tab = this.tabs[i]!
      // Moving onto a tab reveals its close button. A first press alone must not.
      const close = (hovering || this._isCloseVisible(tab.key)) &&
        rect.closeW > 0 && rect.w >= rect.closeW && x >= rect.x + rect.w - rect.closeW
      const tooltip = tab.tooltip ?? (rect.compact || rect.fittedLabel !== undefined ? tab.label : undefined)
      return { key: tab.key, close: close ? tab.key : '', overflow: false, tooltip, rect }
    }
    const more = layout.overflowRect
    const overflow = !!more && x >= more.x && x < more.x + more.w
    return { key: '', close: '', overflow, tooltip: undefined, rect: undefined }
  }

  private _currentLayout(): VisibleTabLayout {
    return this._visibleTabLayout(deriveTabsStyle(this.themeForLayoutMetrics()))
  }

  private _tabRectForKey(key: string): MeasuredTabRect | undefined {
    const index = this.tabs.findIndex(tab => tab.key === key)
    if (index < 0) return undefined
    return this._currentLayout().rects[index]
  }

  tabRect(key: string): Rect | undefined {
    const rect = this._tabRectForKey(key)
    if (!rect) return undefined
    const offset = this.globalOffset
    return { x: offset.x + rect.x, y: offset.y, width: rect.w, height: this.size.height }
  }

  private _isCloseVisible(tabKey: string): boolean {
    return tabKey === this.activeKey || tabKey === this._hoveredTab
  }

  private _clearHover(): void {
    this._hoveredTab = ''
    this._hoveredClose = ''
    this._hoveredOverflow = false
    this.tooltip = undefined
    const presenter = TooltipService.currentOrNull
    if (presenter instanceof TooltipManager) presenter.hideForTarget(this)
  }

  onPointerDown(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (this.isDisabled || !this.hitTest(e.position)) return
    if (this._dragPointerKey && this._dragPointerKey !== pointerKey(e)) {
      e.preventActivation?.()
      return
    }
    const layout = this._currentLayout()
    const { key, close, overflow, rect } = this._hitAtX(e.position.x, layout)
    if (close) {
      this.onTabClose?.(close)
      return
    }
    if (overflow) {
      this._pressedOverflow = true
      this._dragPointerKey = pointerKey(e)
      this._pointerGeneration++
      this._openOverflowMenu(layout)
      this.markNeedsPaint()
      return
    }
    if (!key) return
    this._pressedTab = key
    this._dragPointerKey = pointerKey(e)
    this._pointerGeneration++
    this._dragStartPos = { ...e.position }
    this._dragCurrentPos = { ...e.position }
    const localX = e.position.x - this.globalOffset.x
    this._dragTabPointerOffsetX = rect ? localX - rect.x : 0
    e.setPointerCapture?.()
    this._releasePointerCapture = e.releasePointerCapture
    if (!this._activateTab(key)) {
      this._clearPointerInteraction()
      e.preventActivation?.()
    }
  }

  onContextMenu(position: Offset): boolean {
    if (this.isDisabled || !this.hitTest(position)) return false
    const { key, tooltip } = this._hitAtX(position.x, this._currentLayout())
    if (!key) return false
    if (!this.onTabContextMenu) return false
    const handled = this.onTabContextMenu(key, position)
    if (handled === false) return false
    this.requestFocus()
    this._hoverX = position.x
    this._hoveredTab = key
    this._hoveredClose = ''
    this.tooltip = tooltip
    this.markNeedsPaint()
    return true
  }

  onPointerMove(e: PointerEvent): void {
    if (this.isDisabled) return
    if (this._dragPointerKey && this._dragPointerKey !== pointerKey(e)) return
    if (this._dragPointerKey === pointerKey(e) && this._pressedTab) {
      const ownerKey = this._dragPointerKey
      const generation = this._pointerGeneration
      const moveFrameGeneration = ++this._moveFrameGeneration
      const isMoveFrameCurrent = (): boolean =>
        this._isPointerFrameCurrent(ownerKey, generation) &&
        this._moveFrameGeneration === moveFrameGeneration
      this._dragCurrentPos = { ...e.position }
      try {
        if (!this._draggingTab && this._dragStartPos) {
          const dx = e.position.x - this._dragStartPos.x
          const dy = e.position.y - this._dragStartPos.y
          if (Math.sqrt(dx * dx + dy * dy) >= 4) {
            this._draggingTab = this._pressedTab
            this.onTabDragStart?.(this._draggingTab, e.position)
            if (!isMoveFrameCurrent()) return
            this.markNeedsPaint()
          }
        }
        if (this._draggingTab) {
          this.onTabDragMove?.(this._draggingTab, e.position)
          if (!isMoveFrameCurrent()) return
          this.markNeedsPaint()
        }
      } catch (error) {
        if (isMoveFrameCurrent()) {
          try {
            this._clearPointerInteraction()
          } catch {
            // Keep the initiating callback failure.
          }
        }
        throw error
      }
    }
    const layout = this._currentLayout()
    if (this._draggingTab) this._dropTarget = this._dropTargetAt(e.position.x, layout.rects)
    if (!this.hitTest(e.position)) {
      if (this._hoveredTab || this._hoveredClose || this._hoveredOverflow) {
        this._clearHover()
        this.markNeedsPaint()
      }
      return
    }
    this._hoverX = e.position.x
    const { key: tabKey, close: closeKey, overflow, tooltip } = this._hitAtX(this._hoverX, layout, true)
    const changed = closeKey !== this._hoveredClose || tabKey !== this._hoveredTab || overflow !== this._hoveredOverflow
    this._hoveredClose = closeKey
    this._hoveredTab = tabKey
    this._hoveredOverflow = overflow
    this.tooltip = tooltip
    if (changed) this.markNeedsPaint()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled || this.tabs.length === 0) return false
    const currentIndex = Math.max(0, this.tabs.findIndex(tab => tab.key === this.activeKey))
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault()
        this._activateTab(this.tabs[(currentIndex - 1 + this.tabs.length) % this.tabs.length]!.key)
        return true
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault()
        this._activateTab(this.tabs[(currentIndex + 1) % this.tabs.length]!.key)
        return true
      case 'Home':
        event.preventDefault()
        this._activateTab(this.tabs[0]!.key)
        return true
      case 'End':
        event.preventDefault()
        this._activateTab(this.tabs[this.tabs.length - 1]!.key)
        return true
      case 'Delete':
      case 'Backspace': {
        const active = this.tabs.find(tab => tab.key === this.activeKey)
        if (!active?.closable) return false
        event.preventDefault()
        this.onTabClose?.(active.key)
        return true
      }
      default:
        return false
    }
  }

  onPointerUp(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (this._dragPointerKey && this._dragPointerKey !== pointerKey(e)) return
    const ownsPointer = this._dragPointerKey === pointerKey(e)
    const pressed = this._pressedTab
    const draggingTab = ownsPointer ? this._draggingTab : ''
    const target = this._dropTarget
    let firstError: unknown
    const attempt = (callback: () => void): void => {
      try {
        callback()
      } catch (error) {
        firstError ??= error
      }
    }
    attempt(() => this._clearPointerInteraction())
    if (ownsPointer && !draggingTab) attempt(() => {
      if (pressed && pressed === this.activeKey && this.onTabPointerFocus?.(pressed)) return
      this.requestFocus()
    })
    if (draggingTab) {
      if (target) {
        const source = this.tabs.findIndex(tab => tab.key === draggingTab)
        const anchor = this.tabs.findIndex(tab => tab.key === target.key)
        if (source >= 0 && anchor >= 0) {
          // The host splices into the full list after removing the dragged tab.
          const index = anchor - (source < anchor ? 1 : 0) + (target.after ? 1 : 0)
          if (index !== source) attempt(() => this.onTabReorder?.(draggingTab, index))
        }
      }
      attempt(() => this.onTabDragEnd?.(draggingTab, e.position))
    }
    if (firstError !== undefined) throw firstError
  }

  onPointerCancel(e: PointerEvent): void {
    if (this._dragPointerKey && this._dragPointerKey !== pointerKey(e)) return
    const draggingTab = this._dragPointerKey === pointerKey(e)
      ? this._draggingTab
      : ''
    let firstError: unknown
    const attempt = (callback: () => void): void => {
      try {
        callback()
      } catch (error) {
        firstError ??= error
      }
    }
    attempt(() => this._clearPointerInteraction())
    const hadState = !!this._hoveredTab || !!this._hoveredClose || this._hoveredOverflow
    this._clearHover()
    if (hadState) attempt(() => this.markNeedsPaint())
    if (draggingTab) {
      attempt(() => this.onTabDragCancel?.(draggingTab, e.position))
    }
    if (firstError !== undefined) throw firstError
  }

  protected override onDisabledStateChanged(disabled: boolean, _previous: ControlInteractionSnapshot): void {
    if (!disabled) return
    const draggingTab = this._draggingTab
    const dragCurrentPos = this._dragCurrentPos
    let firstError: unknown
    const attempt = (callback: () => void): void => {
      try {
        callback()
      } catch (error) {
        firstError ??= error
      }
    }
    attempt(() => this._clearPointerInteraction())
    attempt(() => this._dismissOverflowMenu())
    const hadHover = !!this._hoveredTab || !!this._hoveredClose || this._hoveredOverflow
    this._clearHover()
    if (hadHover) attempt(() => this.markNeedsPaint())
    if (draggingTab && dragCurrentPos) {
      attempt(() => this.onTabDragCancel?.(draggingTab, dragCurrentPos))
    }
    if (firstError !== undefined) throw firstError
  }

  onPointerLeave(_e: PointerEvent): void {
    if (this._dragPointerKey !== undefined) return
    const hadState = !!this._hoveredTab || !!this._hoveredClose || this._hoveredOverflow
    this._clearHover()
    if (hadState) this.markNeedsPaint()
  }

  private _dropTargetAt(globalX: number, rects: VisibleTabLayout['rects']) {
    const source = this.tabs.findIndex(tab => tab.key === this._draggingTab)
    if (source < 0) return
    const x = globalX - this.globalOffset.x
    // Only crossing a visible neighbour changes the order. Hidden tabs have no midpoint.
    let target: number | undefined
    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i]
      if (!rect || i === source) continue
      if (x < rect.x + rect.w / 2) {
        if (i < source) target = i
        break
      }
      if (i > source) target = i
    }
    if (target !== undefined) return { key: this.tabs[target]!.key, after: target > source }
  }

  private _paintDragGhost(
    dl: DrawList,
    offset: Offset,
    s: ReturnType<typeof deriveTabsStyle>,
    colors: ReturnType<typeof deriveTabsStyle>,
    rects: VisibleTabLayout['rects'],
    globalX: number,
  ): void {
    const dragIndex = this.tabs.findIndex(tab => tab.key === this._draggingTab)
    if (dragIndex < 0) return
    const tab = this.tabs[dragIndex]!
    const rect = rects[dragIndex]
    if (!rect) return
    const { x, y } = offset
    const tabY = y + s.tabTopInset
    const tabH = Math.max(0, this.size.height - s.tabTopInset)
    const localX = globalX - this.globalOffset.x
    const ghostX = x + Math.max(s.stripStartInset, Math.min(this.size.width - rect.w, localX - this._dragTabPointerOffsetX))
    dl.fillTopRoundedRect(ghostX, tabY + 2, rect.w, Math.max(0, tabH - 4), { ...colors.activeTabBg, a: Math.min(0.92, colors.activeTabBg.a) }, s.tabRadius)
    dl.strokeRect(ghostX, tabY + 2, rect.w, Math.max(0, tabH - 4), { ...colors.indicatorBg, a: 0.8 }, 1, s.tabRadius)
    const textX = ghostX + rect.contentStartX
    const textY = tabY + tabH / 2
    const textClipW = Math.max(0, rect.w - rect.contentStartX - s.padding)
    if (textClipW <= 0) return
    dl.pushClip(textX, tabY + 2, textClipW, Math.max(0, tabH - 4))
    const ghostLabel = fitSingleLineText(tab.label, textClipW, s.fontSize, s.fontFamily).text
    dl.fillText(ghostLabel, textX, textY, resolveTextColor(colors.tabText, 'selected'), s.fontSize, s.fontFamily, 'left', 'middle')
    dl.popClip()
  }

  private _resetPointerState(): void {
    this._pointerGeneration++
    const hadDrag = !!this._pressedTab || !!this._draggingTab || this._pressedOverflow
    this._pressedTab = ''
    this._pressedOverflow = false
    this._draggingTab = ''
    this._dragPointerKey = undefined
    this._dragStartPos = undefined
    this._dragCurrentPos = undefined
    this._dropTarget = undefined
    this._dragTabPointerOffsetX = 0
    if (hadDrag) this.markNeedsPaint()
  }

  private _openOverflowMenu(layout: VisibleTabLayout): void {
    if (!layout.overflowRect || layout.overflowTabs.length === 0) return
    this._dismissOverflowMenu()

    const items: ContextMenuItem[] = layout.overflowTabs.map(tab => ({
      key: `tab:${tab.key}`,
      label: tab.label,
      icon: tab.key === this.activeKey ? 'check' : undefined,
      disabled: tab.key === this.activeKey,
    }))
    const popup = new MenuPopup({
      items,
      owner: this,
      position: () => {
        const global = this.globalOffset
        return {
          x: global.x + layout.overflowRect!.x,
          y: global.y + this.size.height,
        }
      },
      bounds: popupContext => popupViewportRect(popupContext),
      onSelect: key => {
        const tabKey = key.startsWith('tab:') ? key.slice(4) : key
        this._dismissOverflowMenu()
        this._activateTab(tabKey)
      },
      onClose: () => {
        if (this._overflowPopup === popup) {
          this._overflowMatches = undefined
          this._overflowPopup = null
          this._hoveredOverflow = false
          this.markNeedsPaint()
        }
      },
    })
    this._overflowMatches = next => next.overflowRect?.x === layout.overflowRect?.x &&
      items.length === next.overflowTabs.length &&
      next.overflowTabs.every((tab, i) => items[i]!.key === `tab:${tab.key}` && items[i]!.label === tab.label)
    this._overflowPopup = popup
    popup.open()
    this.markNeedsPaint()
  }

  private _dismissOverflowMenu(): void {
    const popup = this._overflowPopup
    this._overflowPopup = null
    this._overflowMatches = undefined
    popup?.dismiss()
  }

  private _clearPointerInteraction(): void {
    let firstError: unknown
    const releasePointerCapture = this._releasePointerCapture
    this._releasePointerCapture = undefined
    try {
      this._resetPointerState()
    } catch (error) {
      firstError = error
    }
    try {
      releasePointerCapture?.()
    } catch (error) {
      firstError ??= error
    }
    if (firstError !== undefined) throw firstError
  }

  private _isPointerFrameCurrent(
    pointerKey: PointerKey,
    generation: number,
  ): boolean {
    return this._dragPointerKey === pointerKey &&
      this._pointerGeneration === generation
  }

  dispose(): void {
    this._clearHover()
    this._dismissOverflowMenu()
    this._clearPointerInteraction()
    this._underlineAnim.dispose()
    this._naturalTabs = undefined
    super.dispose()
    this.onTabChange = undefined
    this.onTabPointerFocus = undefined
    this.onTabActivateRequest = undefined
    this.onTabClose = undefined
    this.onTabReorder = undefined
    this.onTabContextMenu = undefined
    this.onTabDragStart = undefined
    this.onTabDragMove = undefined
    this.onTabDragEnd = undefined
    this.onTabDragCancel = undefined
  }
}

function sameUnderlineRect(a: MeasuredTabRect, b: MeasuredTabRect): boolean {
  return a.x === b.x && a.w === b.w
}

function sameUnderlineGeometry(
  from: number,
  fromW: number,
  to: number,
  toW: number,
  rect: MeasuredTabRect,
): boolean {
  return from === rect.x && fromW === rect.w && to === rect.x && toW === rect.w
}
