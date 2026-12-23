import { createTheme, rgba, type ResolvedTheme } from './theme'
import { densityOverrides } from './theme_foundations'
import { SlateLightTheme } from './default_theme'
import { createSeedTheme } from './theme_seed'

/**
 * PorcelainLightTheme: Modern neutral-porcelain standard flagship theme.
 * Pairs a crisp neutral-zinc canvas (#F5F6F8) with pure porcelain sheets (#FFFFFF),
 * recessed field wells, and a composed cobalt-indigo accent.
 */
export const PorcelainLightTheme: ResolvedTheme = createSeedTheme({
  mode: 'light',
  neutralTone: 'porcelain',
  accentHue: 256,
  accentChroma: 0.148,
  density: 'standard',
  radiusScale: 'standard',
  overrides: {
    surfaceControlHover: rgba(244, 245, 248),
    surfaceControlActive: rgba(235, 237, 242),
  },
})

export const ModernCompactLightTheme: ResolvedTheme = createTheme(SlateLightTheme, {
  ...densityOverrides('compact'),
  scrollbarSize: 10,
  statusBarHeight: 22,

  surfaceCanvas: rgba(243, 246, 250),
  surfaceContent: rgba(255, 255, 255),
  surfaceWindowTitle: rgba(241, 244, 248),
  surfaceWindowTitleActive: rgba(226, 236, 250),
  surfacePanel: rgba(255, 255, 255),
  surfacePopup: rgba(255, 255, 255),
  surfaceControl: rgba(255, 255, 255),
  surfaceControlHover: rgba(244, 247, 251),
  surfaceControlActive: rgba(236, 241, 247),
  surfaceNav: rgba(246, 248, 252),
  surfaceDataHeader: rgba(243, 246, 250),
  surfaceDataBody: rgba(255, 255, 255),

  windowRounding: 8,
  windowBorderSize: 1,
  frameRounding: 5,
  frameBorderSize: 1,

  textPrimary: rgba(24, 32, 44),
  textSecondary: rgba(78, 90, 108),
  textPlaceholder: rgba(98, 110, 130),
  textDisabled: rgba(120, 133, 150),
  textAccent: rgba(29, 95, 191),
  textOnAccent: rgba(255, 255, 255),
  textOnDanger: rgba(255, 255, 255),
  textOnSelection: rgba(24, 32, 44),

  borderWindow: rgba(154, 166, 181),
  borderPanel: rgba(211, 219, 228),
  borderControl: rgba(134, 148, 166),
  borderControlHover: rgba(84, 119, 162),
  borderSubtle: rgba(228, 234, 241),
  borderData: rgba(218, 226, 234),
  borderDataStrong: rgba(173, 187, 201),
  focusBorder: rgba(29, 95, 191),

  accentPrimary: rgba(29, 95, 191),
  accentPrimaryHover: rgba(27, 84, 166),
  accentPrimaryActive: rgba(23, 71, 129),
  accentSuccess: rgba(15, 122, 79),
  accentSuccessHover: rgba(9, 105, 68),
  accentWarning: rgba(180, 83, 9),
  accentWarningHover: rgba(154, 64, 14),
  accentDanger: rgba(185, 28, 28),
  accentDangerHover: rgba(153, 27, 27),
  accentDangerActive: rgba(127, 29, 29),

  statusSuccessBg: rgba(232, 247, 239),
  statusSuccessBorder: rgba(154, 215, 184),
  statusWarningBg: rgba(255, 244, 229),
  statusWarningBorder: rgba(237, 188, 123),
  statusDangerBg: rgba(253, 236, 236),
  statusDangerBorder: rgba(235, 164, 164),

  stateHoverOverlay: rgba(29, 95, 191, 0.06),
  statePressedOverlay: rgba(29, 95, 191, 0.1),
  selectionMuted: rgba(241, 246, 255),
  selectionBg: rgba(226, 237, 255),
  selectionStrong: rgba(200, 220, 255),

  fieldBg: rgba(247, 249, 252),
  fieldFocusBorder: rgba(29, 95, 191),
  fieldSelectionBg: rgba(29, 95, 191, 0.2),

  scrollbarBg: rgba(15, 23, 42, 0.025),
  scrollbarGrab: rgba(196, 207, 220),
  scrollbarGrabHovered: rgba(148, 163, 184),
  scrollbarGrabActive: rgba(100, 116, 139),
  scrollbarRounding: 6,

  loadingMaskBg: rgba(243, 246, 250, 0.78),
  loadingSpinnerColor: rgba(29, 95, 191),
  loadingSpinnerTrackColor: rgba(24, 32, 44, 0.14),
  loadingTextColor: rgba(78, 90, 108),
  loadingSpinnerLineWidth: 3,

  motion: {
    fastDuration: 90,
    normalDuration: 150,
    slowDuration: 220,
  },
  elevation: {
    modalScrim: rgba(15, 23, 42, 0.36),
    drawerScrim: rgba(15, 23, 42, 0.24),
    popupShadowColor: rgba(15, 23, 42, 0.15),
    popupShadowBlur: 20,
    popupShadowOffsetX: 0,
    popupShadowOffsetY: 8,
    windowShadowColor: rgba(15, 23, 42, 0.22),
    windowShadowBlur: 28,
    windowShadowOffsetX: 0,
    windowShadowOffsetY: 11,
    cardShadowColor: rgba(15, 23, 42, 0.06),
    cardShadowBlur: 6,
    cardShadowOffsetX: 0,
    cardShadowOffsetY: 2,
    cardHighlightColor: rgba(255, 255, 255, 0.44),
  },
  editor: {
    selectionBg: rgba(191, 217, 255, 0.92),
    selectionText: rgba(24, 32, 44),
    searchMatchBg: rgba(254, 215, 170, 0.68),
    searchActiveMatchBg: rgba(251, 191, 36, 0.74),
    searchActiveMatchBorder: rgba(180, 83, 9),
  },
  chart: {
    series: [
      rgba(37, 99, 235),
      rgba(15, 122, 79),
      rgba(180, 83, 9),
      rgba(185, 28, 28),
      rgba(124, 58, 237),
      rgba(8, 145, 178),
      rgba(79, 124, 172),
      rgba(217, 119, 6),
    ],
    negative: rgba(185, 28, 28),
    timelineOther: rgba(100, 116, 139),
  },
  syntax: {
    string: rgba(15, 122, 79),
    number: rgba(180, 83, 9),
    boolean: rgba(29, 78, 216),
    function: rgba(109, 40, 217),
    type: rgba(15, 118, 110),
    meta: rgba(78, 90, 108),
  },
})
