import { focusStyle } from './focus_style'
import type { ResolvedTheme } from './theme'
import { isCompiledTheme } from './theme_registry'

/** Independent authoring overrides. Omitted entries use the preset's defaults. */
export interface ComponentPolicy {
  readonly control?: 'standard' | 'satin' | 'flat'
  readonly panel?: 'flat' | 'elevated'
  readonly chrome?: 'flat' | 'glass'
  readonly popupWidth?: 'adaptive' | 'anchor' | 'content'
  readonly track?: 'flat' | 'inset'
  readonly thumb?: 'flat' | 'lens'
  readonly stepper?: 'separate' | 'integrated'
  readonly pagination?: 'strip' | 'buttons'
  readonly notificationPlacement?: 'topRight' | 'topCenter' | 'bottomRight'
  readonly notificationTopInset?: number
  readonly notificationIndicator?: 'badge' | 'stripe'
  readonly notificationActionLayout?: 'inline' | 'footer'
  readonly pickerFooter?: 'text' | 'soft' | 'buttons'
  readonly indicator?: 'flat' | 'lens'
  readonly indicatorTone?: 'primary' | 'accent'
  readonly radioMark?: 'solid' | 'ring'
  readonly progressLabel?: 'inline' | 'trailing'
  readonly selection?: 'flat' | 'satin'
  readonly headerAlign?: 'column' | 'left'
  readonly tabIndicator?: 'top' | 'bottom'
  readonly calendarMonths?: 'independent' | 'consecutive'
  readonly calendarSelection?: 'rounded' | 'circle'
  readonly treeExtent?: 'row' | 'inset' | 'content'
  readonly treeRowDivider?: 'auto' | 'none' | 'full' | 'inset' | 'hierarchical'
  readonly treeLines?: 'branch' | 'guide' | 'none'
  /** TreeGrid already has cell borders. Hierarchy connectors are opt-in. */
  readonly treeGridLines?: 'branch' | 'guide' | 'none'
  readonly treeCheckbox?: 'before' | 'after'
  readonly treeIcons?: 'glyph' | 'file'
  readonly treeWeight?: 400 | 600
  readonly treeInset?: number
  readonly treeRadius?: number
  readonly slider?: 'standard' | 'large'
  readonly badgeDotSize?: number
  readonly buttonTransition?: 'immediate' | 'animated'
  readonly motion?: 'system' | 'none'
}

const values: Record<keyof ComponentPolicy, readonly (string | number)[] | 'size'> = {
  control: ['standard', 'satin', 'flat'], panel: ['flat', 'elevated'], chrome: ['flat', 'glass'],
  popupWidth: ['adaptive', 'anchor', 'content'],
  track: ['flat', 'inset'], thumb: ['flat', 'lens'], stepper: ['separate', 'integrated'],
  notificationPlacement: ['topRight', 'topCenter', 'bottomRight'], notificationTopInset: 'size',
  notificationIndicator: ['badge', 'stripe'], notificationActionLayout: ['inline', 'footer'],
  pagination: ['strip', 'buttons'], pickerFooter: ['text', 'soft', 'buttons'],
  indicator: ['flat', 'lens'], selection: ['flat', 'satin'], headerAlign: ['column', 'left'], tabIndicator: ['top', 'bottom'],
  indicatorTone: ['primary', 'accent'], progressLabel: ['inline', 'trailing'],
  radioMark: ['solid', 'ring'],
  calendarMonths: ['independent', 'consecutive'],
  calendarSelection: ['rounded', 'circle'], treeExtent: ['row', 'inset', 'content'],
  treeRowDivider: ['auto', 'none', 'full', 'inset', 'hierarchical'],
  treeGridLines: ['branch', 'guide', 'none'],
  treeLines: ['branch', 'guide', 'none'], treeCheckbox: ['before', 'after'],
  treeIcons: ['glyph', 'file'], treeWeight: [400, 600], treeInset: 'size', treeRadius: 'size',
  slider: ['standard', 'large'], badgeDotSize: 'size', buttonTransition: ['immediate', 'animated'], motion: ['system', 'none'],
}

export function validateComponentPolicy(policy: ComponentPolicy): void {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) throw new TypeError('Invalid component policy')
  for (const [key, value] of Object.entries(policy)) {
    const rule = values[key as keyof ComponentPolicy]
    if (!Object.prototype.hasOwnProperty.call(values, key) || !(rule === 'size'
      ? typeof value === 'number' && Number.isFinite(value) && value >= 0
      : rule.includes(value))) throw new TypeError('Invalid component policy: ' + key)
  }
}

function resolvePolicy(theme: ResolvedTheme) {
  const enhanced = theme.surfaceTreatment === 'polished'
  const hc = theme.contrastMode === 'high'
  const p = theme.components ?? {}
  const control = hc ? 'flat' : p.control ?? (enhanced ? 'satin' : 'standard')
  const selection = hc ? 'flat' : p.selection ?? (enhanced ? 'satin' : 'flat')
  const panel = hc ? 'flat' : p.panel ?? (enhanced ? 'elevated' : 'flat')
  const chrome = hc ? 'flat' : p.chrome ?? (enhanced ? 'glass' : 'flat')
  const indicator = hc ? 'flat' : p.indicator ?? 'lens'
  const metrics = Object.freeze({
    treeCheckbox: p.treeCheckbox ?? 'after',
    treeWeight: p.treeWeight ?? (enhanced ? 600 : 400),
    slider: theme.controlHeight >= 30 ? p.slider ?? (enhanced ? 'large' : 'standard') : 'standard',
    badgeDotSize: p.badgeDotSize ?? (enhanced ? 8 : Math.max(8, theme.framePadding + 4)),
  })
  return Object.freeze({
    controlSurface: Object.freeze({ material: control, highContrast: hc }),
    metrics, control, panel, chrome, selection, indicator,
    indicatorTone: hc ? 'primary' : p.indicatorTone ?? (enhanced ? 'accent' : 'primary'),
    radioMark: hc ? 'ring' : p.radioMark ?? (enhanced ? 'ring' : 'solid'),
    progressLabel: p.progressLabel ?? (enhanced ? 'trailing' : 'inline'),
    popupWidth: p.popupWidth ?? 'adaptive',
    track: hc ? 'flat' : p.track ?? (enhanced ? 'inset' : 'flat'),
    thumb: hc ? 'flat' : p.thumb ?? 'lens',
    stepper: hc ? 'separate' : p.stepper ?? (enhanced ? 'integrated' : 'separate'),
    pagination: p.pagination ?? (enhanced ? 'buttons' : 'strip'),
    notificationPlacement: p.notificationPlacement ?? 'topRight',
    notificationTopInset: p.notificationTopInset ?? 0,
    notificationIndicator: hc ? 'stripe' : p.notificationIndicator ?? 'badge',
    notificationActionLayout: p.notificationActionLayout ?? 'footer',
    pickerFooter: hc ? 'text' : p.pickerFooter ?? (enhanced ? 'soft' : 'text'),
    tabIndicator: p.tabIndicator ?? (enhanced ? 'bottom' : 'top'),
    calendarMonths: p.calendarMonths ?? (enhanced ? 'consecutive' : 'independent'),
    calendarSelection: p.calendarSelection ?? (enhanced ? 'circle' : 'rounded'),
    tree: Object.freeze({
      extent: p.treeExtent ?? (hc ? 'row' : 'content'),
      rowDivider: p.treeRowDivider ?? 'auto',
      lines: p.treeLines ?? (hc ? 'branch' : 'guide'),
      gridLines: p.treeGridLines ?? 'none',
      icons: hc ? 'glyph' : p.treeIcons ?? (enhanced ? 'file' : 'glyph'),
      inset: p.treeInset ?? (enhanced ? 4 : 3),
      radius: p.treeRadius ?? Math.min(theme.frameRounding, enhanced ? 6 : 4),
    }),
    buttonTransition: p.buttonTransition ?? (enhanced ? 'animated' : 'immediate'),
    transitionMs: hc || p.motion === 'none' ? 0 : theme.motion.fastDuration,
    focus: focusStyle(theme).field,
    headerAlign: p.headerAlign ?? (enhanced ? 'column' : 'left'),
  } as const)
}

export type ResolvedComponentPolicy = ReturnType<typeof resolvePolicy>
const cache = new WeakMap<ResolvedTheme, ResolvedComponentPolicy>()
export function deriveComponentPolicy(theme: ResolvedTheme): ResolvedComponentPolicy {
  if (!isCompiledTheme(theme)) return resolvePolicy(theme)
  const cached = cache.get(theme)
  if (cached) return cached
  const resolved = resolvePolicy(theme)
  cache.set(theme, resolved)
  return resolved
}
