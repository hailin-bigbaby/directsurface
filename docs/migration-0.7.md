# DirectSurface 0.7 migration guide

Install with `npm install directsurface@0.7.0`. Continue importing from the package root. This guide covers upgrades from 0.6.0.

## Removed document APIs

**Breaking change.** The open-source package no longer ships the Markdown viewer, its parser, block and inline types, text conversion, heading, search or anchor helpers. Remove imports of `RenderMarkdownViewer`, `parseMarkdown`, `parseInlines` and related symbols before upgrading. For a plain read-only surface use `new RenderPlainTextEditor({ value, readonly: true })`. Applications requiring formatted documents must supply their own renderer. Application URI routes and browser history binding are unchanged.

**The code editor has also been removed.** Replace basic text editing with `RenderPlainTextEditor`. Code completion, diagnostics, signature help and semantic hover require a separate editor. Plain text input, undo, search and application URI navigation remain available.

开源版已移除 Markdown 阅读器、解析器、标题和锚点工具，以及代码编辑器和语言服务接口。基础文本编辑请使用 `RenderPlainTextEditor`，业务文档 URI 导航保持可用。需要继续使用旧接口的项目可暂时固定在 0.6.0。

## DataGrid row actions

Keep related commands in one column. Use `action` for a single command or `actions` for a group. A nonempty group takes precedence. Give each action and each sibling menu item a stable, unique key.

```ts
import { RenderDataGrid, type GridColumnDef } from 'directsurface'

type Project = { id: string; name: string; locked: boolean }
export function projects(rows: Project[], open: (p: Project) => void, edit: (p: Project) => void) {
  const commands: GridColumnDef<Project> = {
    key: 'ops', type: 'text', title: 'Actions', pinned: 'right', width: 160,
    actions: [
      { key: 'open', label: 'Open', invoke: open },
      { key: 'edit', kind: 'split', label: 'Edit', primaryDisabled: p => p.locked,
        invoke: edit, items: [{ key: 'inspect', label: 'Inspect', invoke: open }] },
    ],
  }
  return new RenderDataGrid<Project>({
    rows, rowKey: 'id',
    columns: [{ key: 'name', title: 'Project', type: 'text', width: 200 }, commands],
  })
}
```

Narrow columns move trailing actions into an overflow menu. Use `actionOverflow: 'clip'` to retain their positions. The primary and menu portions of a split button have independent disabled states. Recheck authorization in the handler. A danger style only changes presentation.

Use Enter or Space to enter a group, arrows to navigate, Alt + Down to open a menu and Escape to exit. A single action executes directly. See the [DataGrid guide](components/data/data-grid.md) and the Projects table under Data & charts in the [example](../examples/basic-app/src/main.ts).

DataGrid and TreeGrid support read-mode cell decorations. Return `content` from `resolveCellStyle` for a badge, chip, progress bar, icon, symbol or row selection marker. Keep display and copy values meaningful. Row action groups are specific to DataGrid.

## Sizing and interaction

- DataGrid, TreeGrid and Table reclaim the lower gutter when horizontal scrolling is unnecessary by default. Check layouts that assume a fixed last visible row. Test pinned columns and fractional viewport widths.
- `RenderObject.cursor` is a new typed accessor. Rename any conflicting member in custom subclasses, for example to `caretPoint`. See [pointer routing](event-routing.md).
- Wheel routing preserves fractional deltas and supports nested scrolling. A focused text editor under the pointer may consume wheel input even at its edge. Check custom wheel handlers and avoid forwarding the same delta twice.
- Recheck popups and dock guides when using CSS-scaled canvases. Convert only once between client coordinates and logical canvas coordinates.

## Appearance

Existing presets remain available. Try [SilverLightTheme and GraphiteDarkTheme](themes.md) before changing a production default. Check text measurements, focus indicators, row heights, grid borders and popup placement with your own fonts. No font download is required to start.

## 中文升级要点

- 操作列优先使用非空的 `actions`。窄列默认收纳操作，固定到右侧时请给表格中间区域留出可用宽度。
- 滚动条改为按需占用底部空间，回归检查末行焦点、冻结列和缩放。单元格的显示装饰与原始数据分开。
- 自定义控件如已声明同名 `cursor` 成员，请先改名。编辑区、弹窗和拖动热区使用各自的指针反馈。
- [属性检查器](components/data/property-grid.md)提供搜索和排序。[通知](components/overlay/notification.md)支持辅助操作与合并。旧项目升级时请复核样式、布局与键盘行为。
