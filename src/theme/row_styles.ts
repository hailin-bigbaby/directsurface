import { lerpColor as blendColor, resolveThemeSyntax, rgba, type Color, type ResolvedTheme } from './theme'
import { compositeColor } from './color_contrast'
import { deriveSemanticTextStyle, resolveSelectionText, type InteractionBgTokens, type InteractionTextTokens } from './interaction_style'
import { memoizeThemeRecipe } from './recipe_cache'

export interface TreeStyleTokens {
  indentWidth: number
  checkSize: number
  checkGap: number
  rowHeight: number
  /** @deprecated Use rowHeight for all tree rows. */
  pickerRowHeight: number
  pickerNavigationBg: Color
  panelBg: Color
  panelBorder: Color
  rowBg: InteractionBgTokens
  rowBorder: InteractionBgTokens
  labelText: InteractionTextTokens
  labelTokenText: Record<TreeLabelTokenKind, Color>
  iconText: InteractionTextTokens
  arrowText: InteractionTextTokens
  rowDivider: Color
  levelLine: Color
  branchWidth: number
  borderRadius: number
  fontSize: number
  paddingH: number
  fontFamily: string
}

export type TreeLabelTokenKind =
  | 'text'
  | 'name'
  | 'punctuation'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'undefined'
  | 'function'
  | 'type'
  | 'meta'
  | 'error'

function computeTreeStyle(theme: ResolvedTheme): TreeStyleTokens {
  const syntax = resolveThemeSyntax(theme)
  const selectedRowBg = theme.selectionStrong
  const selectedRowText = resolveSelectionText(theme, selectedRowBg)
  const levelLine = blendColor(theme.textSecondary, theme.surfaceDataBody, 0.35)
  const hoveredRowBg = compositeColor(theme.stateHoverOverlay, theme.surfaceDataBody)
  return {
    indentWidth: Math.max(theme.fontSize + 4, Math.round(theme.controlHeight / 2) + 2),
    checkSize: Math.min(theme.fontSize + 4, Math.round(theme.controlHeight / 2)),
    checkGap: Math.min(6, Math.max(4, Math.round(theme.framePadding * 0.75))),
    rowHeight: theme.dataRowHeight,
    pickerRowHeight: theme.dataRowHeight,
    pickerNavigationBg: theme.selectionBg,
    panelBg: theme.surfaceDataBody,
    panelBorder: theme.borderPanel,
    rowBg: {
      normalBg: rgba(0, 0, 0, 0),
      hoveredBg: hoveredRowBg,
      selectedBg: selectedRowBg,
      selectedHoveredBg: compositeColor(theme.stateHoverOverlay, selectedRowBg),
      selectedPressedBg: compositeColor(theme.statePressedOverlay, selectedRowBg),
    },
    rowBorder: {
      normalBg: rgba(0, 0, 0, 0),
      focusedBg: theme.focusBorder,
    },
    labelText: {
      text: theme.textPrimary,
      hoveredText: theme.textPrimary,
      selectedText: selectedRowText,
    },
    labelTokenText: {
      text: theme.textPrimary,
      name: theme.textAccent,
      punctuation: theme.textSecondary,
      string: syntax.string,
      number: syntax.number,
      boolean: syntax.boolean,
      null: theme.textSecondary,
      undefined: theme.textSecondary,
      function: syntax.function,
      type: syntax.type,
      meta: syntax.meta,
      error: deriveSemanticTextStyle(theme).danger,
    },
    iconText: {
      text: theme.textPrimary,
      hoveredText: theme.textPrimary,
      selectedText: selectedRowText,
    },
    arrowText: {
      text: theme.textSecondary,
      disabledText: theme.textDisabled,
      hoveredText: theme.textPrimary,
      selectedText: selectedRowText,
    },
    rowDivider: { ...theme.borderData, a: theme.borderData.a * (theme.contrastMode === 'high' ? 1 : 0.9) },
    branchWidth: theme.contrastMode === 'high' ? 1.5 : 1,
    levelLine: theme.contrastMode === 'high' ? theme.textSecondary : { ...levelLine, a: 0.72 },
    borderRadius: theme.frameRounding,
    fontSize: theme.fontSize,
    paddingH: theme.framePadding,
    fontFamily: theme.fontFamily,
  }
}

export interface ListViewStyleTokens {
  panelBg: Color
  panelBorder: Color
  borderRadius: number
  rowBg: InteractionBgTokens
  rowBorder: InteractionBgTokens
  labelText: InteractionTextTokens
  trailingText: InteractionTextTokens
  iconText: InteractionTextTokens
  fontSize: number
  fontFamily: string
  rowHeight: number
  paddingH: number
}

function computeListViewStyle(theme: ResolvedTheme): ListViewStyleTokens {
  const hoveredRowBg = compositeColor(theme.stateHoverOverlay, theme.surfacePanel)
  const selectedText = resolveSelectionText(theme, theme.selectionBg)
  return {
    panelBg: theme.surfacePanel,
    panelBorder: theme.borderPanel,
    borderRadius: theme.frameRounding,
    rowBg: {
      normalBg: theme.surfacePanel,
      hoveredBg: hoveredRowBg,
      selectedBg: theme.selectionBg,
      selectedHoveredBg: compositeColor(theme.stateHoverOverlay, theme.selectionBg),
      selectedPressedBg: compositeColor(theme.statePressedOverlay, theme.selectionBg),
      disabledBg: blendColor(theme.surfacePanel, theme.surfaceContent, 0.58),
    },
    rowBorder: {
      normalBg: theme.borderSubtle,
      focusedBg: theme.focusBorder,
    },
    labelText: {
      text: theme.textPrimary,
      hoveredText: theme.textPrimary,
      selectedText,
      disabledText: theme.textDisabled,
    },
    trailingText: {
      text: theme.textSecondary,
      hoveredText: theme.textSecondary,
      selectedText,
      disabledText: theme.textDisabled,
    },
    iconText: {
      text: theme.textSecondary,
      hoveredText: theme.textPrimary,
      selectedText,
      disabledText: theme.textDisabled,
    },
    fontSize: theme.fontSize,
    fontFamily: theme.fontFamily,
    rowHeight: theme.dataRowHeight,
    paddingH: theme.framePadding + 2,
  }
}


export const deriveTreeStyle = memoizeThemeRecipe(computeTreeStyle)
export const deriveListViewStyle = memoizeThemeRecipe(computeListViewStyle)
