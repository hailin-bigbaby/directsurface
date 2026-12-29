import { fitSingleLineText } from '../rendering/text_painter'
import { paintFieldStatus } from './form_field_shell'
import { paintProgress } from './progress_painter'
import { measureBadgeLayout, paintBadge } from './badge'
import { deriveButtonStyle, deriveSemanticTextStyle, deriveTextInputStyle } from '../theme/component_styles'
import { RenderObject, constrainSize, type BoxConstraints, type LayoutContext, type Offset } from '../core/render_object'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { type FilePickerBridge, resolveFilePicker } from '../runtime/file_picker'
import { DrawList, type DrawLineSegment } from '../rendering/draw_list'
import { TextMeasurer } from '../core/text_measurer'
import { ellipsizeText } from '../core/text_overflow'
import type { PaintContext } from '../rendering/paint_context'
import { RenderButton } from './button'

export type UploadFileStatus = 'ready' | 'uploading' | 'success' | 'error' | 'cancelled'

export interface UploadFileItem<TResult = unknown> {
  readonly id: string
  readonly file: File
  readonly status: UploadFileStatus
  readonly progress: number
  readonly error?: string
  readonly result?: TResult
}

interface MutableUploadFileItem<TResult = unknown> {
  id: string
  file: File
  status: UploadFileStatus
  progress: number
  error?: string
  result?: TResult
}

export interface UploadProgressContext {
  readonly signal: AbortSignal
  reportProgress(progress: number): void
}

export type UploadHandler<TResult = unknown> =
  (file: File, context: UploadProgressContext) => Promise<TResult>

export interface UploadFileRejection {
  readonly file: File
  readonly reason: string
}

export interface RenderUploadOptions<TResult = unknown> extends RenderBoxOptions {
  accept?: string
  multiple?: boolean
  maxFiles?: number
  maxFileSize?: number
  autoUpload?: boolean
  disabled?: boolean
  /** Optional heading beside the file count. */
  listTitle?: string
  selectLabel?: string
  upload?: UploadHandler<TResult>
  filePicker?: FilePickerBridge
  validateFile?: (file: File) => string | null | undefined
  onChange?: (items: readonly UploadFileItem<TResult>[]) => void
  onReject?: (rejections: readonly UploadFileRejection[]) => void
  onError?: (error: unknown) => void
}

interface UploadRowControls {
  // One fitted result per live file. Upload progress changes only the bar.
  fitted?: {
    fontRevision: number
    fontFamily: string
    fontSize: number
    room: number
    nameRoom: number
    name: string
    statusWidth: number
    statusLabel: string
    statusInset: number
    sizeLabel: string
    stacked: boolean
  }
  extension: string
  sizeText: string
  action: RenderButton
  remove: RenderButton
}

let nextUploadItemId = 1

export class RenderUpload<TResult = unknown> extends RenderBox {
  static override debugTypeName = 'RenderUpload'

  accept: string
  multiple: boolean
  maxFiles: number
  maxFileSize?: number
  autoUpload: boolean
  upload?: UploadHandler<TResult>
  validateFile?: RenderUploadOptions<TResult>['validateFile']
  onChange?: RenderUploadOptions<TResult>['onChange']
  onReject?: RenderUploadOptions<TResult>['onReject']
  onError?: RenderUploadOptions<TResult>['onError']

  private readonly _filePicker?: FilePickerBridge
  private readonly _selectButton: RenderButton
  private readonly _items: MutableUploadFileItem<TResult>[] = []
  private readonly _rowControls = new Map<string, UploadRowControls>()
  private readonly _abortControllers = new Map<string, AbortController>()
  private readonly _attempts = new Map<string, number>()
  private _disabled: boolean
  private _disposed = false
  private readonly _rules: DrawLineSegment[] = []
  private readonly _listTitle: string
  private _reserved = 0
  private _titleWidth = 0
  private _stacked = false
  private _rowHeight = 0
  private _rowGap = 4
  private _sectionGap = 6

  constructor(options: RenderUploadOptions<TResult> = {}) {
    super(options)
    this._listTitle = options.listTitle ?? ''
    this.accept = options.accept ?? ''
    this.multiple = options.multiple ?? false
    this.maxFiles = normalizePositiveInteger(options.maxFiles, this.multiple ? Number.POSITIVE_INFINITY : 1)
    this.maxFileSize = normalizeOptionalPositiveNumber(options.maxFileSize)
    this.autoUpload = options.autoUpload ?? true
    this.upload = options.upload
    this.validateFile = options.validateFile
    this.onChange = options.onChange
    this.onReject = options.onReject
    this.onError = options.onError
    this._filePicker = options.filePicker
    this._disabled = options.disabled ?? false
    this._selectButton = new RenderButton({
      label: options.selectLabel ?? '选择文件',
      disabled: this._disabled,
      onClick: () => { this._selectFilesFromButton() },
    })
    this._selectButton.parent = this
  }

  get items(): readonly UploadFileItem<TResult>[] {
    return this._snapshotItems(this._items)
  }

  get disabled(): boolean {
    return this._disabled
  }

  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    this._selectButton.disabled = value
    for (const controls of this._rowControls.values()) {
      controls.action.disabled = value
      controls.remove.disabled = value
    }
    this.markNeedsPaint()
  }

  async selectFiles(): Promise<readonly UploadFileItem<TResult>[]> {
    if (this.disabled || this._disposed) return []
    const files = await (this._filePicker ?? resolveFilePicker(this)).pickFiles({
      accept: this.accept || undefined,
      multiple: this.multiple,
    })
    return this.addFiles(files)
  }

  addFiles(files: readonly File[]): readonly UploadFileItem<TResult>[] {
    if (this.disabled || this._disposed || files.length === 0) return []
    const validateFile = this.validateFile
    const preflight: Array<{ file: File; reason: string | null }> = []

    for (const file of files) {
      const reason = this._validateFile(file, validateFile)
      if (this._disposed || this.disabled) return []
      preflight.push({ file, reason })
    }

    if (this._disposed || this.disabled) return []
    for (const entry of preflight) {
      if (entry.reason) continue
      entry.reason = this._validateBuiltInFile(entry.file)
    }

    const maxFiles = normalizePositiveInteger(
      this.maxFiles,
      this.multiple ? Number.POSITIVE_INFINITY : 1,
    )
    const remaining = Math.max(0, maxFiles - this._items.length)
    const acceptedFiles: File[] = []
    const rejected: UploadFileRejection[] = []
    for (const entry of preflight) {
      if (entry.reason) {
        rejected.push({ file: entry.file, reason: entry.reason })
      } else if (acceptedFiles.length < remaining) {
        acceptedFiles.push(entry.file)
      } else {
        rejected.push({
          file: entry.file,
          reason: `最多只能选择 ${maxFiles} 个文件`,
        })
      }
    }

    const accepted: MutableUploadFileItem<TResult>[] = []
    for (const file of acceptedFiles) {
      const item: MutableUploadFileItem<TResult> = {
        id: `upload-${nextUploadItemId++}`,
        file,
        status: 'ready',
        progress: 0,
      }
      this._items.push(item)
      this._createRowControls(item)
      accepted.push(item)
    }

    if (rejected.length > 0) this.onReject?.(rejected)
    if (accepted.length > 0) {
      this._notifyChange(true)
      if (this.autoUpload && this.upload) {
        for (const item of accepted) void this.start(item.id)
      }
    }
    return this._snapshotItems(accepted)
  }

  async start(id?: string): Promise<void> {
    if (this.disabled || this._disposed || !this.upload) return
    const canStart = (item: MutableUploadFileItem<TResult>) =>
      item.status === 'ready' || item.status === 'error' || item.status === 'cancelled'
    const items = id
      ? this._items.filter(item => item.id === id && canStart(item))
      : this._items.filter(canStart)
    await Promise.all(items.map(item => this._uploadItem(item)))
  }

  retry(id: string): Promise<void> {
    const item = this._findItem(id)
    if (!item || (item.status !== 'error' && item.status !== 'cancelled')) return Promise.resolve()
    return this.start(id)
  }

  cancel(id: string): boolean {
    if (this._disposed) return false
    const item = this._findItem(id)
    const controller = this._abortControllers.get(id)
    if (!item || !controller || item.status !== 'uploading') return false
    controller.abort()
    this._abortControllers.delete(id)
    this._attempts.set(id, (this._attempts.get(id) ?? 0) + 1)
    item.status = 'cancelled'
    item.error = undefined
    this._syncRowControls(item)
    this._notifyChange()
    return true
  }

  remove(id: string): boolean {
    if (this._disposed) return false
    const index = this._items.findIndex(item => item.id === id)
    if (index < 0) return false
    this._abortControllers.get(id)?.abort()
    this._abortControllers.delete(id)
    this._attempts.delete(id)
    this._items.splice(index, 1)
    this._disposeRowControls(id)
    this._notifyChange(true)
    return true
  }

  clear(): void {
    if (this._disposed || this._items.length === 0) return
    for (const item of this._items) {
      this._abortControllers.get(item.id)?.abort()
      this._abortControllers.delete(item.id)
      this._attempts.delete(item.id)
      this._disposeRowControls(item.id)
    }
    this._items.length = 0
    this._notifyChange(true)
  }

  debugState(): Array<{
    id: string
    name: string
    status: UploadFileStatus
    progress: number
    error?: string
  }> {
    return this._items.map(item => ({
      id: item.id,
      name: item.file.name,
      status: item.status,
      progress: item.progress,
      error: item.error,
    }))
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    this.visitManagedChildren(visitor, () => {
      visitor(this._selectButton)
      for (const controls of this._rowControls.values()) {
        visitor(controls.action)
        visitor(controls.remove)
      }
    })
  }

  override visitContentChildren(visitor: (child: RenderObject) => void): void {
    visitor(this._selectButton)
    for (const controls of this._rowControls.values()) {
      visitor(controls.action)
      visitor(controls.remove)
    }
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const buttonHeight = context.theme.controlHeight
    const gap = Math.max(3, context.theme.itemSpacing)
    const sectionGap = Math.max(4, context.theme.itemSpacing)
    const width = constrainSize(constraints, { width: constraints.maxWidth === Infinity ? 420 : constraints.maxWidth, height: 0 }).width
    const font = context.theme.fontSize
    const buttonStyle = deriveButtonStyle(context.theme, 'text')
    const buttonWidth = (label: string) => Math.ceil(TextMeasurer.measureWidth(label, buttonStyle.fontSize,
      buttonStyle.fontFamily, buttonStyle.fontWeight) + buttonStyle.paddingH * 2)
    const removeWidth = Math.min(width, buttonWidth('×'))
    const actionWidth = Math.min(Math.max(0, width - removeWidth - gap),
      Math.max(buttonWidth('上传'), buttonWidth('取消'), buttonWidth('重试')))
    const reserved = removeWidth + (this.upload ? actionWidth + gap : 0)
    const stacked = width - reserved < font * 22
    const rowHeight = buttonHeight + (stacked ? Math.ceil(font * 1.6) : gap)
    this._selectButton.layout({
      minWidth: 0,
      maxWidth: Math.max(0, width),
      minHeight: 0,
      maxHeight: buttonHeight,
    }, true, context)
    if (context.pass === 'measure') {
      const count = this._items.length
      const listHeight = count ? sectionGap + count * rowHeight + (count - 1) * gap : 0
      this.size = constrainSize(constraints, { width, height: this._selectButton.outerSize.height + listHeight })
      return
    }
    this._rowHeight = rowHeight
    this._rowGap = gap
    this._sectionGap = sectionGap
    this._stacked = stacked
    this._rules.length = 0
    this._titleWidth = this._listTitle ? TextMeasurer.measureWidth(this._listTitle, font, context.theme.fontFamily, 600) : 0
    this._reserved = reserved
    this._selectButton.positionInSlot({
      x: this._listTitle ? width - this._selectButton.outerSize.width : 0,
      y: 0,
      width: this._selectButton.outerSize.width,
      height: this._selectButton.outerSize.height,
    }, 'start', 'start')

    let y = this._selectButton.outerSize.height + (this._items.length > 0 ? this._sectionGap : 0)
    for (const item of this._items) {
      const controls = this._rowControls.get(item.id)
      if (!controls) continue
      if (this._rules.length < this._items.length - 1 && width > 2 * gap) {
        const line = y + rowHeight + gap / 2
        this._rules.push({ x1: gap, y1: line, x2: width - gap, y2: line })
      }
      this._syncRowControls(item)
      const top = y + (rowHeight - buttonHeight) * (stacked ? 1 : .5)
      this._layoutButton(controls.remove, width - removeWidth, top, removeWidth, buttonHeight, context)
      if (controls.action.visible) {
        this._layoutButton(controls.action, Math.max(0, width - removeWidth - this._rowGap - actionWidth),
          top, actionWidth, buttonHeight, context)
      }
      y += this._rowHeight + this._rowGap
    }
    if (this._items.length > 0) y -= this._rowGap
    this.size = constrainSize(constraints, { width, height: y })
  }

  private _layoutButton(button: RenderButton, x: number, y: number, width: number, height: number, context: LayoutContext): void {
    button.layout({ minWidth: width, maxWidth: width, minHeight: height, maxHeight: height }, true, context)
    button.positionInSlot({ x, y, width, height }, 'stretch', 'stretch')
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const dl = new DrawList(context)
    const fontSize = context.theme.fontSize
    const fontFamily = context.theme.fontFamily
    const buttonHeight = this._selectButton.outerSize.height
    let y = offset.y + buttonHeight + (this._items.length > 0 ? this._sectionGap : 0)

    const pad = Math.min(8, this.size.width / 4)
    const titleWidth = this._titleWidth
    const available = this.size.width - this._selectButton.outerSize.width - this._rowGap
    const center = offset.y + buttonHeight / 2
    if (titleWidth && titleWidth <= available) {
      dl.fillText(this._listTitle, offset.x, center, context.theme.textPrimary, fontSize, fontFamily, 'left', 'middle', 600)
    }
    if (this._items.length) {
      const badge = measureBadgeLayout(context.theme, this._items.length, { compact: true })
      const x = (this._listTitle ? titleWidth : this._selectButton.outerSize.width) + this._rowGap
      if (x + badge.width <= (this._listTitle ? available : this.size.width)) {
        paintBadge(context, { value: this._items.length, compact: true,
          rect: { x: offset.x + x, y: center - badge.height / 2, ...badge } })
      }
      const h = this.size.height - buttonHeight - this._sectionGap
      if (h > 0 && this.size.width > 0) {
        dl.fillAndStrokeRect(offset.x, y, this.size.width, h, context.theme.surfaceContent,
          context.theme.borderControl, 1, deriveTextInputStyle(context.theme).borderRadius)
      }
    }
    if (this._rules.length) {
      context.ctx.save()
      try {
        context.ctx.translate(offset.x, offset.y)
        dl.strokeSegments(this._rules, context.theme.borderSubtle)
      } finally { context.ctx.restore() }
    }
    const icon = this.size.width >= fontSize * 15 ? fontSize * 3 : 0
    const nameX = offset.x + pad + (icon ? icon + this._rowGap : 0)
    const end = offset.x + this.size.width
    const statusFont = Math.max(11, fontSize - 1)
    const colors = deriveSemanticTextStyle(context.theme)
    for (const item of this._items) {
      const controls = this._rowControls.get(item.id)
      if (!controls) continue
      const bottom = y + this._rowHeight
      const mid = y + this._rowHeight / 2
      const nameY = this._stacked ? y + Math.ceil(fontSize * 1.6) / 2 : mid
      const statusY = this._stacked ? offset.y + controls.remove.offset.y + controls.remove.size.height / 2 : mid
      const right = end - this._reserved - this._rowGap
      if (icon) {
        const ext = controls.extension
        const ink = ext === 'PDF' ? colors.danger : ext === 'XLSX' || ext === 'XLS' ? colors.success : colors.accent
        const x = offset.x + pad
        const top = nameY - fontSize * .72
        dl.fillRect(x, top, icon, fontSize * 1.44, context.theme.surfaceDataHeader, context.theme.frameRounding / 2)
        dl.line(x + icon - fontSize * .42, top + 1, x + icon - 1, top + fontSize * .42, ink)
        dl.fillText(ext, x + icon / 2, nameY, ink, fontSize * .74, fontFamily, 'center', 'middle', 600)
      }
      const room = Math.max(0, right - offset.x - pad)
      const nameRoom = (this._stacked ? end : right) - pad - nameX
      let fitted = controls.fitted
      if (!fitted || fitted.room !== room || fitted.nameRoom !== nameRoom || fitted.stacked !== this._stacked ||
          fitted.fontFamily !== fontFamily || fitted.fontSize !== fontSize || fitted.fontRevision !== TextMeasurer.revision) {
        const label = this._statusText(item)
        const iconWidth = item.status === 'success' || item.status === 'error' ? fontSize : 0
        const statusWidth = this._stacked ? room : Math.min(room, fontSize * 11)
        const statusInset = iconWidth && statusWidth > iconWidth + statusFont * 3 ? iconWidth + 4 : 0
        const space = this._stacked ? nameRoom : nameRoom - statusWidth
        let sizeWidth = space >= fontSize * 16
          ? TextMeasurer.measureWidth(controls.sizeText, statusFont, fontFamily) + fontSize : 0
        // Keep a complete file name in preference to optional size metadata.
        const measure = (text: string) => TextMeasurer.measureWidth(text, fontSize, fontFamily)
        const fullWidth = measure(item.file.name)
        if (sizeWidth && fullWidth <= space && fullWidth > space - sizeWidth) sizeWidth = 0
        const nameWidth = Math.max(0, space - sizeWidth)
        fitted = controls.fitted = {
          fontRevision: TextMeasurer.revision, fontSize, fontFamily, room, nameRoom, stacked: this._stacked,
          sizeLabel: sizeWidth ? controls.sizeText : '',
          name: fullWidth <= nameWidth ? item.file.name : fitUploadName(item.file.name, nameWidth, measure),
          statusWidth, statusInset,
          statusLabel: fitSingleLineText(label, statusWidth - statusInset, statusFont, fontFamily).text,
        }
      }
      const { name, statusWidth, statusInset, statusLabel } = fitted
      const statusX = this._stacked ? offset.x + pad : right - statusWidth
      if (fitted.sizeLabel) dl.fillText(fitted.sizeLabel, (this._stacked ? end : statusX) - pad, nameY,
        context.theme.textSecondary, statusFont, fontFamily, 'right', 'middle')
      if (name) dl.fillText(name, nameX, nameY, context.theme.textPrimary, fontSize, fontFamily, 'left', 'middle')
      const color = item.status === 'success' ? colors.success : item.status === 'error' ? colors.danger
        : item.status === 'uploading' ? colors.accent : context.theme.textSecondary
      if (item.status === 'uploading' && statusWidth > 0) {
        paintProgress(context, dl, { x: statusX, y: statusY - statusFont * .7, width: statusWidth, height: statusFont * 1.4 },
          item.progress, { cell: { text: color, disabled: this.disabled } })
      } else {
        if (statusInset) paintFieldStatus(dl, item.status === 'success' ? 'success' : 'error',
          statusX, statusY - fontSize / 2, fontSize, color)
        if (statusLabel) dl.fillText(statusLabel, statusX + statusInset, statusY, color, statusFont, fontFamily, 'left', 'middle')
      }
      y = bottom + this._rowGap
    }
    super.performPaint(context, offset)
  }

  override dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._rules.length = 0
    for (const controller of this._abortControllers.values()) controller.abort()
    this._abortControllers.clear()
    for (const id of [...this._rowControls.keys()]) this._disposeRowControls(id)
    this._items.length = 0
    this._attempts.clear()
    this.upload = undefined
    this.validateFile = undefined
    this.onChange = undefined
    this.onReject = undefined
    this.onError = undefined
    super.dispose()
  }

  private _validateFile(
    file: File,
    validateFile: RenderUploadOptions<TResult>['validateFile'],
  ): string | null {
    const builtInReason = this._validateBuiltInFile(file)
    if (builtInReason) return builtInReason
    return validateFile?.(file)?.trim() || null
  }

  private _validateBuiltInFile(file: File): string | null {
    if (this.maxFileSize !== undefined && file.size > this.maxFileSize) {
      return `文件大小不能超过 ${formatFileSize(this.maxFileSize)}`
    }
    if (this.accept && !fileMatchesAccept(file, this.accept)) {
      return `不支持 ${file.name} 的文件类型`
    }
    return null
  }

  private async _uploadItem(item: MutableUploadFileItem<TResult>): Promise<void> {
    const upload = this.upload
    if (!upload || item.status === 'uploading' || !this._items.includes(item)) return
    const attempt = (this._attempts.get(item.id) ?? 0) + 1
    this._attempts.set(item.id, attempt)
    const controller = new AbortController()
    this._abortControllers.set(item.id, controller)
    item.status = 'uploading'
    item.progress = 0
    item.error = undefined
    item.result = undefined
    try {
      this._syncRowControls(item)
      this._notifyChange()
      if (!this._isCurrentAttempt(item, attempt) || controller.signal.aborted) return
      const result = await upload(item.file, {
        signal: controller.signal,
        reportProgress: value => {
          if (!this._isCurrentAttempt(item, attempt) || controller.signal.aborted) return
          item.progress = clampProgress(value)
          this._notifyChange()
        },
      })
      if (!this._isCurrentAttempt(item, attempt) || controller.signal.aborted) return
      item.status = 'success'
      item.progress = 1
      item.result = result
    } catch (error) {
      if (!this._isCurrentAttempt(item, attempt)) return
      if (controller.signal.aborted) {
        item.status = 'cancelled'
        item.error = undefined
      } else {
        item.status = 'error'
        item.error = error instanceof Error ? error.message : String(error)
      }
    } finally {
      if (this._isCurrentAttempt(item, attempt)) {
        this._abortControllers.delete(item.id)
        this._syncRowControls(item)
        this._notifyChange()
      }
    }
  }

  private _isCurrentAttempt(item: MutableUploadFileItem<TResult>, attempt: number): boolean {
    return !this._disposed && this._items.includes(item) && this._attempts.get(item.id) === attempt
  }

  private _findItem(id: string): MutableUploadFileItem<TResult> | undefined {
    return this._items.find(item => item.id === id)
  }

  private _createRowControls(item: MutableUploadFileItem<TResult>): void {
    const action = new RenderButton({
      variant: 'text',
      label: '上传',
      onClick: () => this._runRowAction(item.id),
      disabled: this.disabled,
    })
    const remove = new RenderButton({
      variant: 'text',
      label: '×',
      tooltip: '移除 ' + item.file.name,
      onClick: () => { this.remove(item.id) },
      disabled: this.disabled,
    })
    action.parent = this
    remove.parent = this
    const extension = /\.([a-z0-9]{1,4})$/i.exec(item.file.name)?.[1]?.toUpperCase() ?? 'FILE'
    this._rowControls.set(item.id, { action, remove, extension, sizeText: formatFileSize(item.file.size) })
    if (this.owner) {
      action.attach(this.owner)
      remove.attach(this.owner)
    }
    this._syncRowControls(item)
  }

  private _disposeRowControls(id: string): void {
    const controls = this._rowControls.get(id)
    if (!controls) return
    this._rowControls.delete(id)
    controls.action.dispose()
    controls.remove.dispose()
  }

  private _runRowAction(id: string): void {
    const item = this._findItem(id)
    if (!item) return
    if (item.status === 'uploading') {
      this.cancel(id)
      return
    }
    void this.start(id)
  }

  private _syncRowControls(item: MutableUploadFileItem<TResult>): void {
    const controls = this._rowControls.get(item.id)
    if (!controls) return
    controls.fitted = undefined
    const nextLabel = item.status === 'uploading'
      ? '取消'
      : item.status === 'error' || item.status === 'cancelled'
        ? '重试'
        : '上传'
    const nextVisible = !!this.upload && item.status !== 'success'
    if (controls.action.label !== nextLabel) {
      controls.action.label = nextLabel
      controls.action.markNeedsLayout()
    }
    controls.action.tooltip = item.error ?? ''
    controls.action.visible = nextVisible
    controls.action.disabled = this.disabled
    controls.remove.disabled = this.disabled
  }

  private _statusText(item: MutableUploadFileItem<TResult>): string {
    switch (item.status) {
      case 'ready': return '等待上传'
      case 'uploading': return ''
      case 'success': return '已完成'
      case 'cancelled': return '已取消'
      case 'error': return '上传失败'
    }
  }

  private _notifyChange(layout = false): void {
    if (layout) this.markNeedsLayout()
    this.markNeedsPaint()
    this.onChange?.(this.items)
  }

  private _snapshotItems(
    items: readonly MutableUploadFileItem<TResult>[],
  ): readonly UploadFileItem<TResult>[] {
    return items.map(item => ({
      id: item.id,
      file: item.file,
      status: item.status,
      progress: item.progress,
      error: item.error,
      result: item.result,
    }))
  }

  private _selectFilesFromButton(): void {
    void this.selectFiles().catch(error => {
      if (!this._disposed) this.onError?.(error)
    })
  }
}

function normalizePositiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback
  if (!Number.isFinite(value)) return value > 0 ? Number.POSITIVE_INFINITY : 1
  return Math.max(1, Math.floor(value))
}

function normalizeOptionalPositiveNumber(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined
  return Math.max(0, value)
}

function clampProgress(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
}

function fitUploadName(name: string, width: number, measure: (text: string) => number): string {
  if (width <= 0) return ''
  const dot = name.lastIndexOf('.')
  if (dot > 0) {
    const extension = name.slice(dot)
    // Measure the final glyph and extension together, including kerning at the join.
    const stem = name.slice(0, dot)
    const display = (text: string) => (text === stem ? text : text.replace(/\.\.\.$/, '…')) + extension
    const fitted = ellipsizeText(stem, width, text => measure(display(text)))
    if (fitted && fitted !== '...') return display(fitted)
  }
  return ellipsizeText(name, width, measure)
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const unitIndex = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** unitIndex
  const digits = value >= 10 || unitIndex === 0 ? 0 : 1
  return `${value.toFixed(digits)} ${units[unitIndex]}`
}

export function fileMatchesAccept(file: File, accept: string): boolean {
  const fileName = file.name.toLowerCase()
  const fileType = file.type.toLowerCase()
  const rules = accept.split(',').map(rule => rule.trim().toLowerCase()).filter(Boolean)
  if (rules.length === 0) return true
  return rules.some(rule => {
    if (rule.startsWith('.')) return fileName.endsWith(rule)
    if (rule.endsWith('/*')) return fileType.startsWith(rule.slice(0, -1))
    return fileType === rule
  })
}
