# Upgrading to 0.9

Install `directsurface@0.9.0`. Keep imports on the package root.

## Grid headers

[TreeGrid](components/data/tree-grid.md) now shares [DataGrid](components/data/data-grid.md) header commands. Right-click a column or use Shift+F10. Set `filterable: true` on each searchable column and `autoFitColumns: true` to offer best fit. The hierarchy column stays visible. On a narrow viewport, pins can temporarily scroll to keep the central region usable. Saved settings survive resizing.

Use stable keys when restoring state. Numeric indices refer to visible columns. Filtering preserves matching ancestor paths. Refresh data after mutating row objects externally. Changing data closes stale filter popups. When passing a page of records, filtering and sorting operate on that page. Apply server filters before pagination for dataset-wide results.

## Commands

[CommandButton](components/command/command-button.md) now inherits a valid command icon and may grow wider. Set `icon: null` for a text-only button. A local icon overrides the command. Keyboard activation in [CommandToolbar](components/command/command-toolbar.md) reports `keyboard`. Check interceptors that previously assumed `click`. Add `success` and `warning` to exhaustive mappings over `ButtonVariant`.

## Forms

Use the exported `FormFieldTextAlign` type with `left`, `center` or `right`. [TextBox](components/input/text-box.md) defaults to left alignment and [NumberInput](components/input/number-input.md) to right alignment. Set `labelAlign` independently on [FormField](components/input/form-panel.md). Check custom input widths, prefixes, suffixes and composition on narrow screens.
