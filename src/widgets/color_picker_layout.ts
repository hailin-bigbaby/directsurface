import type { PopupContext } from '../core/popup_manager'
import type { Offset } from '../core/render_object'
import { deriveColorPickerStyle, derivePopupStyle, deriveTextInputStyle } from '../theme/component_styles'
import { placePicker } from './picker_layout'

/** The same absolute rectangles drive hit testing, drag projection and painting. */
export function colorPickerLayout(context: PopupContext, anchor: Offset & { h: number }, clearable: boolean) {
  const style = deriveColorPickerStyle(context.theme)
  const popupStyle = derivePopupStyle(context.theme)
  const inputStyle = deriveTextInputStyle(context.theme)
  const maxW = Math.max(1, context.viewport.width - 8)
  const maxH = Math.max(1, context.viewport.height - 8)
  const pad = Math.min(style.padding, Math.floor(maxW / 8), Math.floor(maxH / 18))
  const gap = Math.min(style.itemSpacing, Math.floor(maxH / 38))
  const footerH = style.buttonHeight + gap * 2
  const barSpace = 2 * (style.barHeight + gap)
  const fullWidth = style.popupWidth - 2 * style.padding
  const normalH = pad * 2 + style.svSize + barSpace + style.previewHeight + inputStyle.height + 3 * gap + footerH
  const sideW = Math.max(inputStyle.fontSize * 11, style.previewWidth * 2)
  // If a stacked palette would collapse the SV area, allow a narrower colour
  // plane beside the detail column. Leave the HEX editor and footer usable.
  const minPlane = style.fontSize * 5
  const split = normalH > maxH && maxW >= sideW + 4 * pad +
    (normalH - maxH > style.svSize - style.fontSize * 2 ? minPlane : fullWidth)
  const popW = Math.min(maxW, fullWidth + 2 * pad + (split ? sideW + 2 * pad : 0))
  const svSize = Math.max(1, popW - 2 * pad - (split ? sideW + 2 * pad : 0))
  const space = maxH - 2 * pad - footerH - gap
  const previewRows = split ? 2 : 1
  const detailBudget = space - inputStyle.height - (split ? 0 : barSpace + gap + style.fontSize * 2)
  const previewHeight = Math.max(1, Math.min(style.previewHeight, Math.floor(detailBudget / previewRows) - gap))
  const detailH = previewRows * (previewHeight + gap) + inputStyle.height
  const svHeight = Math.max(1, Math.min(style.svSize, space - barSpace - (split ? 0 : detailH + gap)))
  const bodyH = split ? Math.max(detailH, svHeight + barSpace) : svHeight + barSpace + gap + detailH
  const popH = bodyH + 2 * pad + footerH + gap
  const { panelX: popX, panelY: popY } = placePicker(context, anchor, popW, popH)
  const svX = popX + pad, svY = popY + pad
  const hueY = svY + svHeight + gap
  const alphaY = hueY + style.barHeight + gap
  const detailX = split ? svX + svSize + 2 * pad : svX
  const detailW = split ? sideW : svSize
  const previewY = split ? svY + (bodyH - detailH) / 2 : alphaY + style.barHeight + gap
  const hexY = previewY + previewRows * (previewHeight + gap)
  const labelW = detailW >= inputStyle.fontSize * 10.5 ? Math.ceil(style.fontSize * 2.5) : 0
  const hex = { x: detailX + labelW, y: hexY, w: detailW - labelW, h: inputStyle.height }
  const btnY = svY + bodyH + gap
  const count = clearable ? 3 : 2
  const buttonW = Math.max(0, Math.min(style.fontSize * 4.5,
    (popW - 2 * pad - (count - 1) * gap) / count))
  const button = (index: number) => ({
    x: popX + popW - pad - buttonW - index * (buttonW + gap), y: btnY, w: buttonW, h: footerH,
  })
  const buttons = { ok: button(0), cancel: button(1), clear: clearable ? button(2) : undefined }
  return { style, popupStyle, inputStyle, split, pad, gap, svX, svY, svSize, svHeight,
    hueY, alphaY, detailX, detailW, previewHeight, previewY, hexY, hex, btnY, buttons, popH, popW, popX, popY }
}
