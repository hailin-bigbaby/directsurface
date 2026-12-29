# Framework containers and developer tools

These `Render*` exports support layout composition and diagnostics. They are public values, but several are infrastructure rather than standalone input controls.

## Layout helpers

- `RenderClip` clips a child to a bounded paint region.
- `RenderSpacer` reserves a fixed or flexible gap inside layouts such as `RenderStackPanel`.
- `RenderAdaptiveSidebarPanel` arranges a sidebar and main content, with a compact layout when the available width narrows.
- `RenderOverlayHost` places an overlay over a normally laid-out base child.

Start with [layouts](../layouts.md) for the constraint model. The public declarations provide the exact options for each helper.

## Inspecting the running UI

`RenderDevToolsWindow` hosts framework diagnostics. Most applications open it through the `AppHost` UI services rather than constructing it in a page. Layout inspection is represented by `RenderLayoutInspectorPanel` and `RenderLayoutInspectorView`; runtime diagnostics use `RenderRuntimeDiagnosticsPanel` and `RenderRuntimeDiagnosticsView`. `RenderRuntimeDiagnosticsSnapshotViewer` displays a saved diagnostic snapshot. `RenderObjectInspector` expands object values for debugging.

The normal startup path remains `Application.mount(...).run(window)`. Enable layout inspection through the application options when needed, keep the returned host, and release it when the host Canvas is removed. See [runtime and lifecycle](../lifecycle.md).

See [DevTools](../devtools.md) for responsive layouts, selection visibility, context revisions and safe diagnostic snapshots.

## RenderScrollBox

`RenderScrollBox` 是可滚动控件的抽象基类。子类实现 `applyScroll(delta)`，消费已换算的逻辑像素，返回是否处理本次输入。自定义滚动区域可设置 `scrollPolicy` 的 `axisLock` 或 `behavior: 'instant'`。避免在动画帧里重复执行只应发生一次的业务回调。

`RenderSplitter` 可使用 `variant: 'subtle'`。将 `collapsed` 设为 `'first'` 或 `'second'` 折叠指定一侧，设为 `null` 恢复。折叠时隐藏的一侧仍归分隔条管理，不能接收指针或焦点。
