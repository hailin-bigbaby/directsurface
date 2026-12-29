# ProgressBar 进度条

> **通用布局能力**：`RenderProgressBarOptions` 继承 `RenderBoxOptions`，可直接配置 `width`、`height`、min/max、`margin` 和槽位对齐，也可在创建后赋值。详见[组件通用布局属性](../common-layout-properties.md)。


`RenderProgressBar` 用于展示确定进度或不确定进行中状态。它适合文件上传、导入导出、后台任务、批处理和加载步骤，不负责启动任务、轮询任务状态或取消任务。

## API 总览

```ts
import {
  RenderProgressBar,
  type Color,
} from 'directsurface'
```

| API | 类型 | 用途 |
| --- | --- | --- |
| `RenderProgressBar` | class | 胶囊形进度条。支持 `0..1` 确定进度、`-1` 不确定动画、自定义颜色和标签。 |
| `Color` | type | 自定义进度颜色。 |

最小装配顺序是：创建 `RenderProgressBar({ value })`，任务进度变化时设置 `value` 或调用 `setValue()`。传入负数会进入 indeterminate 模式。

## 何时使用

使用 ProgressBar：

- 有明确百分比进度，例如上传、下载、批量处理。
- 任务正在运行但没有准确进度，需要不确定动画。
- 需要在页面、状态栏、卡片或 loading 面板中展示进度。

不要使用：

- 只是表达开关状态，使用 Switch 或 Checkbox。
- 需要阻断整个应用，使用 [Loading](../overlay/loading.md)。
- 只提示任务完成结果，使用 [Notification](../overlay/notification.md)。

## 最小示例

```ts
import { RenderProgressBar } from 'directsurface'

const progress = new RenderProgressBar({
  value: 0.35,
  label: '正在导入',
})

progress.setValue(0.8)
```

## 不确定进度

```ts
import { RenderProgressBar } from 'directsurface'

const progress = new RenderProgressBar({
  value: -1,
  label: '正在连接...',
})

progress.stopIndeterminate(1)
```

`value < 0` 会调用 `startIndeterminate()`，显示滑动光条。任务结束后调用 `stopIndeterminate(finalValue)` 或把 `value` 设置为 `0..1`。

初始化与 `value` 赋值使用同一归一化规则：确定进度大于 `1` 时归一化为 `1` 并显示 `100%`；`0..1` 保留实际进度，负数进入不确定模式并以 `-1` 表示。

## 构造参数

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `value` | `number` | `0` | 进度值。`0..1` 为确定进度，负数为不确定进度。 |
| `label` | `string` | `''` | 进度说明。确定进度下留空时自动显示百分比，位置由主题决定。 |
| `color` | `Color` | 主题进度色 | 自定义进度填充色。 |
| `height` | `number` | 主题高度 | 进度条高度。未传时跟随主题。 |

## 属性和方法

| API | 类型 / 返回值 | 说明 |
| --- | --- | --- |
| `value` | `number` | 当前进度。赋负数进入不确定模式；赋 `0..1` 停止不确定动画。 |
| `label` | `string` | 进度说明。确定进度下留空时显示百分比。 |
| `color` | `Color \| undefined` | 自定义进度色。 |
| `height` | `number` | 当前高度。 |
| `setValue(value)` | `void` | 设置进度，等同于给 `value` 赋值。 |
| `startIndeterminate()` | `void` | 启动不确定动画。 |
| `stopIndeterminate(finalValue?)` | `void` | 停止不确定动画，并设置最终进度。 |
| `dispose()` | `void` | 取消动画订阅并释放资源。 |

## 布局和绘制

- 宽度填满父级给定的 `constraints.maxWidth`。
- 当父级未给有限宽度时，默认宽度为 200。
- 高度来自构造参数或主题。
- 确定进度会把 `value` 限制到 `0..1`。
- 没有 `label` 时显示四舍五入百分比。
- 不确定进度由所属运行时的统一动画时钟驱动，按经过时间计算位置，周期为 800ms；移动位置保留子像素精度。隐藏和滚出视口时暂停，卸载时取消订阅。请在不再使用时调用 `dispose()`。

## 相关组件

- [Loading 加载](../overlay/loading.md)
- [StatusBar 状态栏](../navigation/status-bar.md)
- [Notification 通知](../overlay/notification.md)

构造时传入负数即可声明循环动画；挂载到运行时后自动开始，无需再次调用 `startIndeterminate()`。独立低层宿主需要向 `PipelineOwner` 注入动画时钟，详见[运行时与生命周期](../../lifecycle.md)。

## 边框与内容绘制

主题的 `components.progressLabel` 控制文字位置。银白精致和深空石墨默认使用 `trailing`，进度值显示在轨道右侧，百分比变化时轨道宽度保持稳定。宽度不足以同时容纳轨道和文字时优先显示文字。其他预设默认使用 `inline`，文字在轨道内居中，并按填充区域分别处理对比度。

`components.indicatorTone` 可设为 `primary` 或 `accent`。进度条与滑块共用该颜色策略。显式设置的进度条 `color` 优先。文字位置及颜色不改变动画时钟、运动周期或进度值语义。

LoadingModal 和表格进度单元格也使用共用进度绘制逻辑。表格未指定 `progressLabel` 时保持紧凑的右侧文字布局。与 Slider 联动时，可在 Slider 上设置 `valueWidth: 'progress'`，并使用 `formatValue` 输出相同单位。
