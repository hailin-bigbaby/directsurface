# Changelog

## Unreleased

## 0.9.0

- Share header menus, filters and column layouts across DataGrid and TreeGrid. Preserve drafts on failed preset validation and keep the focused tree node in view after sorting.
- Align inline tree editors, selection and composition with the displayed cell, including indented and pinned columns.
- Add success and warning buttons and per-action toolbar variants. Command buttons inherit icons. Changing the command during a press cancels the click.
- Add text alignment to TextBox and NumberInput, and label alignment to FormField. Preserve the caret and composition position on alignment changes.

See the [0.9 upgrade notes](docs/migration-0.9.md) for behavioral changes.

## 0.8.0

- Add a searchable IconPicker, input adornments, interactive cards and recursive navigation menus.
- Support TreeGrid row actions and body states, record-count pagination and independent tree label interactions.
- Cache dropdown measurements, bound popup entrance damage and skip offscreen navigation rows.
- Improve embedded surfaces, selection contrast, avatars, tags, clipped table borders and recovery after failed paints.
- Improve tree shaking for consumers that import a subset of controls.

See the [upgrade guide](docs/migration-0.8.md) for configuration choices.

## 0.7.0

- **Breaking** – Remove the Markdown viewer and related parsing, conversion, heading and anchor APIs. Remove CodeEditor, completion, diagnostics, signature help and semantic hover. PlainTextEditor and document URI navigation remain available.

- Add DataGrid row action groups with split and dropdown buttons, keyboard navigation and automatic overflow. Share cell decoration rendering with TreeGrid.
- Reserve horizontal scrollbar space on demand, handle fractional overflow and keep the focused last row visible. Improve filtering and column boundary painting.
- Add typed component cursors, including stationary updates, drag ownership, text hot regions and popup restoration. Custom subclasses declaring `cursor` may need a rename.
- Improve scaled pointer coordinates, nested wheel scrolling, focus restoration, composition handling, clipping and partial repaints.
- Add Silver and Graphite presets, a searchable property inspector, two-action notifications and collapsible splitters. Refine dock guides and picker layouts.

See the [migration guide](docs/migration-0.7.md) for compatibility notes.

## 0.6.0

- Keep drafts and the window tree alive when navigation is cancelled or the browser caches the page. Refresh layout on restoration.
- Preserve the startup address on cancelled navigation until the first commit. In single-line editors, Shift+Enter no longer accepts suggestions or submits the field.
- **Breaking** – Subclasses overriding `RenderCodeEditor.applyTextEdits()` must return a boolean. The [migration guide](docs/migration-0.6.md) also covers diagnostics, smart Enter and read-only transitions.
- Recover duplicate document query fields on the next committed navigation while preserving unrelated URL parameters and history state.
- Add typed URI routes, optional query-field binding and document parameter updates. The example restores sample tasks and docked workspace tabs from shared links. See [Document links](docs/document-navigation.md).

- Add single-line expressions, strict completion commits and keyboard navigation between the editor and its completion details.
- Cancel late suggestions on blur, Escape or ancestor hiding. Smart Enter now requires a fresh choice after filtering changes the selected item.
- Separate service failures from source diagnostics, navigate reported problems and index semantic highlighting by line.

- Keep composition keystrokes with the IME, discard pending format and rename results on read-only transitions, and validate completion ranges before editing.
- Support per-document tab commands and a quick-access subset for toolbars and overflow menus.
- Reuse the numeric text collator for DataGrid sorting and filter choices.

- Restore dialog cleanup on failed mounting, keep text sessions bound to their original input port, and play popup entrance animations in the browser.
- Honor numeric step bases and optional clearing in PropertyGrid. Keep fold markers in a dedicated lane and align the caret after indentation.
- Add tree connector and row styles, optional selection on context menu, and theme-aware focus and switch feedback. Reserve a separate resize area below popup grids.

- **Breaking** – Input controls use layout height and delegate hints and validation messages to RenderFormField. See the [migration guide](docs/migration-0.6.md).
- Generate light and dark themes from OKLCH seeds, switch density independently, and customize typography and corner radii.
- Keep keyboard focus and commands scoped to the active window, cancel pending gestures during loading, and position menus within the allocated window bounds.
- Improve text measurement, image loading, grid painting, and docking behavior.

## 0.5.1 — 2026-12-15

- Date-time pickers with second precision now show “此刻” (Now). Clicking it confirms the current local date and time immediately. Selecting a calendar day still allows time editing before confirmation.

## 0.5.0 — 2026-12-14

- Date-only fields now confirm a calendar day or Today immediately. Date-time fields keep the popup open for time editing. Explicit confirmation accepts the displayed date even when the field started empty.
- TextArea supports navigation across wrapped lines, directional selection, and deletion across line breaks. Rapid navigation followed by Enter no longer replaces a stale selection.
- TextBox and TextArea share bounded undo and redo for typing, paste, composition and replacement. Focus changes clear stale carets and selection highlights.
- Password sessions block copy and cut, skip component edit history and clear the browser input on release.
- Improve popup and window lifecycles, Dock interactions, grid paste and toolbar behavior. Expose the PreferenceStore type.

## 0.4.0 — 2026-11-21

- Searchable ComboBox, LookupEdit, DropTreeEdit, DropTreeGridEdit, and DropCheckTreeEdit now search directly in the field; candidate popups no longer duplicate the search box.
- Multi-select tree search retains selected values outside the filtered result and preserves the query after each check. Search-time count and idle summary remain separate from editable text.
- Tree and tree-grid candidate navigation can retain native input focus, with IME-safe confirmation and stable-key refresh behavior.
- Add independent LookupEdit text-region click and double-click listeners, excluding clear and dropdown buttons.
- Harden input cancellation, ancestor-hide cleanup, pointer capture retirement, and stale callback isolation. Existing standalone popup and non-searchable modes remain supported.
- Add a window close-button guard and retain readonly-focus and transient-paint recovery protections.
- Fix hidden Prompt initialization when ancestor visibility cleanup traverses child controls.


## 0.3.0 — 2026-11-09

- Add an office procurement example with local SQLite persistence and a separate online demo.

- Button text changes now invalidate layout automatically.
- DockWorkbench can cancel activation before leaving an invalid edit.
- Consumed shortcuts no longer reach a newly opened confirmation dialog.

## 0.2.0 — 2026-10-21

- DataGrid adds vertical row merging, automatic row heights, and wrapped cell text.
- Charts add combo and scatter views, improve text and tooltip geometry, and preserve gaps and linked ranges in line data.
- Inputs add text-area character limits, atomic batch submission, and number-input wheel policies.
- Docking, overlays, DevTools, layout measurement, painting, and Canvas recovery receive interaction and rendering fixes.
- `ChartPoint.y` is now `number | null`; consumers reading chart data should handle missing values.

## 0.1.0 — 2026-09-24

Initial public release of the reusable DirectSurface Canvas GUI framework.

- Public ESM `directsurface` package with TypeScript declarations, MIT license, and third-party notices.
- Rendering runtime, responsive layouts, themes, forms, data controls, charts, overlays, and dockable workspaces.
- Standalone project-delivery and Canvas-workspace demos, including a 10,000-row local grid example.
- Component guides, package checks, external-consumer validation, browser regression, CI, and GitHub Pages demo.

Current boundary: no accessibility support for assistive technologies. The demo uses fictional local data and has no backend or real login.
