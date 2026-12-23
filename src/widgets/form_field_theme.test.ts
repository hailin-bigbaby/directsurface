// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { resolvePopupAnchorRect } from '../core/popup_anchor'
import { PopupManager } from '../core/popup_manager'
import { PipelineOwner } from '../core/render_object'
import { HitTestResult } from '../gestures/hit_test'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { createTheme } from '../theme/theme'
import { RenderButton } from './button'
import { RenderButtonEdit } from './button_edit'
import { RenderCommandButton } from './command_button'
import { RenderIconButton } from './icon_button'
import { RenderMaskedTextEdit } from './masked_text_edit'
import { RenderPasswordField } from './password_field'
import { RenderSearchBox } from './search_box'
import { RenderTextArea } from './text_area'
import { RenderCheckedComboBox } from './checked_combo_box'
import { RenderColorPicker } from './color_picker'
import { RenderDatePicker } from './date_picker'
import { RenderDateRangeEdit } from './date_range_edit'
import { RenderDateTimeRangeEdit } from './date_time_range_edit'
import { RenderDropCheckTreeEdit } from './drop_check_tree_edit'
import { RenderDropTreeEdit } from './drop_tree_edit'
import { RenderDropTreeGridEdit } from './drop_tree_grid_edit'
import { RenderComboBox } from './dropdown'
import { RenderFormField } from './form_field'
import { RenderLookupEdit } from './lookup_edit'
import { RenderMultiSelectDropdown } from './multi_select_dropdown'
import { RenderNumberInput } from './number_input'
import { RenderTextBox } from './text_field'
import { RenderTimeEdit } from './time_edit'
import { RenderTimePicker } from './time_picker'
import { RenderTimeRangeEdit } from './time_range_edit'
import { RenderTimeSpanEdit } from './time_span_edit'
import { RenderTokenEdit } from './token_edit'

const constraints = { minWidth: 0, maxWidth: 400, minHeight: 0, maxHeight: 100 }
const compact = createTheme(ImGuiDarkTheme, { controlHeight: 22, fontSize: 13 })
const large = createTheme(ImGuiDarkTheme, { controlHeight: 32, fontSize: 15 })
const helperText = 'Help'

afterEach(() => {
  PopupManager.disposeInstance()
  FocusManager.disposeInstance()
  InputComposer.disposeInstance()
})

describe('form fields inside a locally themed page', () => {
  const triggers = {
    ComboBox: () => new RenderComboBox({ options: [] }),
    MultiSelectDropdown: () => new RenderMultiSelectDropdown({ options: [] }),
    CheckedComboBox: () => new RenderCheckedComboBox({ options: [] }),
    TokenEdit: () => new RenderTokenEdit(),
    ColorPicker: () => new RenderColorPicker({}),
    DatePicker: () => new RenderDatePicker({}),
    TimePicker: () => new RenderTimePicker({}),
    DateRangeEdit: () => new RenderDateRangeEdit({}),
    TimeRangeEdit: () => new RenderTimeRangeEdit({}),
    DateTimeRangeEdit: () => new RenderDateTimeRangeEdit({}),
    DropTreeEdit: () => new RenderDropTreeEdit({ roots: [] }),
    DropCheckTreeEdit: () => new RenderDropCheckTreeEdit({ roots: [] }),
    DropTreeGridEdit: () => new RenderDropTreeGridEdit({
      columns: [{ key: 'name', type: 'text', title: 'Name', width: 100 }],
      roots: [], treeColumnKey: 'name', labelKey: 'name',
    }),
    LookupEdit: () => new RenderLookupEdit({
      columns: [{ key: 'name', title: 'Name' }], rows: [], valueKey: 'name', labelKey: 'name',
    }),
  }

  it.each(Object.entries(triggers))('%s uses the constrained editor as its live anchor', (_, create) => {
    const editor = create()
    const field = new RenderFormField({ child: editor, helperText })
    const owner = new PipelineOwner({}, compact)
    field.attach(owner)
    field.layout(constraints)
    for (const [requested, limit, expected] of [
      [18, undefined, 18], [40, undefined, 40], [32, 24, 24], [32, undefined, 32], [undefined, undefined, 22],
    ] as const) {
      editor.height = requested
      editor.maxHeight = limit
      owner.flushLayout()
      expect(editor.size.height).toBe(expected)
      expect(field.size.height).toBeGreaterThan(expected)
      expect(resolvePopupAnchorRect(editor).h).toBe(expected)
    }
    field.dispose()
  })

  it.each(Object.entries(triggers))('%s anchors to the current body, excluding the helper', (_, create) => {
    const field = create()
    const wrapper = new RenderFormField({ child: field, helperText })
    wrapper.attach(new PipelineOwner({}, ImGuiDarkTheme))
    for (const theme of [compact, large, compact]) {
      wrapper.layout(constraints, false, { theme })
      wrapper.offset = { x: 17, y: 42.5 }
      expect(field.size.height).toBe(theme.controlHeight)
      expect(wrapper.size.height).toBeGreaterThan(theme.controlHeight)
      const path = new HitTestResult()
      wrapper.hitTestPath({ x: 30, y: 42.5 + theme.controlHeight + 8 }, path)
      expect(path.path.some(entry => entry.target === field)).toBe(false)
      expect(resolvePopupAnchorRect(field)).toEqual({
        x: 17, y: 42.5, w: field.size.width, h: theme.controlHeight,
      })
    }
    wrapper.dispose()
  })

  it.each(Object.entries({
    TextBox: () => new RenderTextBox({}),
    NumberInput: () => new RenderNumberInput({}),
    TimeEdit: () => new RenderTimeEdit({}),
    TimeSpanEdit: () => new RenderTimeSpanEdit({}),
  }))('%s only accepts clicks inside the local body', (_, create) => {
    const field = create()
    const wrapper = new RenderFormField({ child: field, helperText })
    wrapper.attach(new PipelineOwner({}, ImGuiDarkTheme))
    for (const [theme, y, focused] of [[compact, 25, false], [large, 30, true]] as const) {
      wrapper.layout(constraints, false, { theme })
      field.measure({ ...constraints, maxWidth: 16 }, { theme: ImGuiDarkTheme })
      const position = { x: 25, y }
      field.onPointerDown({ pointerId: 1, type: 'down', position })
      field.onPointerUp({ pointerId: 1, type: 'up', position })
      expect(field.isFocused).toBe(focused)
    }
    wrapper.dispose()
  })

  it('uses the ColorPicker body for the initial pointer route', () => {
    const field = triggers.ColorPicker()
    const wrapper = new RenderFormField({ child: field, helperText })
    wrapper.attach(new PipelineOwner({}, ImGuiDarkTheme))
    wrapper.layout(constraints, false, { theme: compact })
    expect(field.hitTest({ x: 10, y: 25 })).toBe(false)
    wrapper.layout(constraints, false, { theme: large })
    expect(field.hitTest({ x: 10, y: 30 })).toBe(true)
    wrapper.dispose()
  })
})

describe('control height options', () => {
  const sizing = { height: 18, margin: { vertical: 2 } }
  it.each(Object.entries({
    TextBox: () => new RenderTextBox(sizing),
    PasswordField: () => new RenderPasswordField({ ...sizing, value: '' }),
    SearchBox: () => new RenderSearchBox({ ...sizing, value: '' }),
    ButtonEdit: () => new RenderButtonEdit({ ...sizing, buttons: [] }),
    MaskedTextEdit: () => new RenderMaskedTextEdit({ ...sizing, mask: '000' }),
    TokenEdit: () => new RenderTokenEdit(sizing),
    TextArea: () => new RenderTextArea({ ...sizing, showCount: true }),
    NumberInput: () => new RenderNumberInput(sizing),
    DatePicker: () => new RenderDatePicker(sizing),
    ColorPicker: () => new RenderColorPicker(sizing),
    DropTreeEdit: () => new RenderDropTreeEdit({ ...sizing, roots: [] }),
    DropCheckTreeEdit: () => new RenderDropCheckTreeEdit({ ...sizing, roots: [] }),
    DropTreeGridEdit: () => new RenderDropTreeGridEdit({
      ...sizing, columns: [{ key: 'name', type: 'text', title: 'Name', width: 100 }],
      roots: [], treeColumnKey: 'name', labelKey: 'name',
    }),
    LookupEdit: () => new RenderLookupEdit({
      ...sizing, columns: [{ key: 'name', title: 'Name' }], rows: [], valueKey: 'name', labelKey: 'name',
    }),
    Button: () => new RenderButton({ ...sizing, label: 'Save' }),
    CommandButton: () => new RenderCommandButton({ ...sizing, commandId: 'save' }),
    IconButton: () => new RenderIconButton({ ...sizing, size: 26, icon: 'close' }),
  }))('%s accepts constructor and runtime height without duplicating margins', (_, create) => {
    const control = create()
    control.layout(constraints, false, { theme: compact })
    expect(control.size.height).toBe(18)
    expect(control.outerSize.height).toBe(22)
    control.height = 40
    control.layout(constraints, false, { theme: large })
    expect(control.size.height).toBe(40)
    expect(control.outerSize.height).toBe(44)
    if (control instanceof RenderIconButton) expect(control.size.width).toBe(26)
    control.dispose()
  })

  it('keeps the override across a theme switch until cleared', () => {
    const input = new RenderTextBox({ height: 40 })
    for (const theme of [compact, large]) {
      input.layout(constraints, false, { theme })
      expect(input.size.height).toBe(40)
    }
    input.height = undefined
    input.layout(constraints, false, { theme: large })
    expect(input.size.height).toBe(32)
    input.dispose()
  })
})
