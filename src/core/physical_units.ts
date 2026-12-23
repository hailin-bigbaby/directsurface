export const CSS_PX_PER_INCH = 96
export const MM_PER_INCH = 25.4
export const PT_PER_INCH = 72

export const CSS_PX_PER_PT = CSS_PX_PER_INCH / PT_PER_INCH
export const CSS_PX_PER_MM = CSS_PX_PER_INCH / MM_PER_INCH
export const PT_PER_MM = PT_PER_INCH / MM_PER_INCH

export function mmToPixels(valueMm: number, dpi: number): number {
  return valueMm * dpi / MM_PER_INCH
}

export function mmToPt(valueMm: number): number {
  return valueMm * PT_PER_INCH / MM_PER_INCH
}

export function ptToMm(valuePt: number): number {
  return valuePt * MM_PER_INCH / PT_PER_INCH
}

export function mmToCssPx(valueMm: number): number {
  return mmToPixels(valueMm, CSS_PX_PER_INCH)
}

export function cssPxToMm(valuePx: number): number {
  return valuePx * MM_PER_INCH / CSS_PX_PER_INCH
}

export function ptToCssPx(valuePt: number): number {
  return valuePt * CSS_PX_PER_INCH / PT_PER_INCH
}

export function cssPxToPt(valuePx: number): number {
  return valuePx * PT_PER_INCH / CSS_PX_PER_INCH
}
