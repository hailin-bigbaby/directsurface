# IconPicker 图标选择器

使用内置图标库为菜单、工具栏和表单选择图标。触发区回显图标和名称。

```ts
import { RenderIconPicker, type IconPickerOptions } from 'directsurface'

const options: IconPickerOptions = {
  value: 'person',
  columns: 8,
  iconSize: 18,
  clearable: true,
  onChange: value => console.log(value ?? '已清空'),
}
const picker = new RenderIconPicker(options)
```

| 配置 | 行为 |
| --- | --- |
| `value` | `IconName \| null`，默认空。外部赋值不触发回调。 |
| `placeholder` | 未选择时显示的文字，默认“选择图标”。 |
| `columns` | 每行最多几个图标，默认 8，范围 1–24。弹层较窄时减少列数。 |
| `iconSize` | 网格图标的逻辑像素尺寸，默认 18，范围 8–64。 |
| `clearable` | 默认开启，点击清空按钮或在触发区按 Delete 清空。 |
| `disabled`、`readonly` | 默认关闭，任意一项开启时禁止打开和修改。 |
| `onChange` | 仅在用户确认新值或清空时接收一次最终值。 |

点击或在聚焦时按 Enter、空格、下方向键展开。搜索框按图标名或中文分类过滤，忽略大小写。滚轮浏览，悬停时底部显示名称。当前值高亮，方向键移动活动框，Enter 确认并关闭，Esc 取消。无结果时回车不会覆盖原值。

可用 `open()`、`close()` 控制弹层，读取 `isOpen` 判断显示状态。外部持有的独立控件移除后应调用 `dispose()` 释放弹层与输入资源。
