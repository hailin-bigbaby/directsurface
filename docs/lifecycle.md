# Runtime and lifecycle

The host page owns the Canvas. `Application.mount('#app').run(window)` creates an `AppHost` that owns the runtime, event routing, overlay services, and the root render tree.

```text
HTMLCanvasElement
  → Application
  → AppHost
  → RenderWindow
  → RenderPage
  → layouts and widgets
```

Keep one active `AppHost` per Canvas. Save the value returned by `run()` and call `dispose()` when the page unmounts, a route replaces the Canvas, or hot reload recreates the app. Dispose the old host before mounting another one on the same Canvas.

Use `beforeunload` only to ask about unsaved changes. A user may cancel the navigation. The runtime retains its render tree on a cached `pagehide` and refreshes layout on the matching `pageshow`. When cleaning up application resources on `pagehide`, check `event.persisted` and keep the listener installed until the final exit. Explicitly dispose the host when removing its canvas within the page.

A `RenderObject` receives constraints during layout, paints with the current theme, participates in hit testing when visible, and releases owned resources on disposal. Use `markNeedsLayout()` for changes that affect size or placement, and `markNeedsPaint()` for visual-only changes. See [layouts](layouts.md) for the parent-child constraint model.

For ordinary page changes, replace or update the page inside the running window; the host does not need to be recreated. The [component showcase](../examples/basic-app/src/main.ts) shows a minimal startup and disposal pattern.

## Resource ownership

`DisposableBag.add(cleanup)` returns a function that runs the cleanup immediately when called. `DisposableBag.register(cleanup)` returns a function that only cancels the registration. Use it when transferring ownership. Both functions are idempotent. Disposing the bag runs the remaining cleanups in reverse order.

Before asking whether to discard edits, capture the document and check it again after each asynchronous step. The optional serializer detects in-place changes. With immutable documents, identity and the readiness check may suffice.

```ts
import { captureDocumentGuard } from 'directsurface'

async function confirmClose(current: () => { text: string }, ready: () => boolean,
  confirm: () => Promise<boolean>, close: () => void) {
  const guard = captureDocumentGuard(current, ready, JSON.stringify)
  if (await confirm() && guard.stillValid()) close()
}
```

## Shared animation time

Each `RuntimeHost` owns an `AnimationClock`. Frame requests are coalesced, pending state changes are committed, and active animations are sampled before layout and paint using the same frame timestamp. Moving progress indicators, loading buttons, and loading overlays calculate position from elapsed time rather than timer callback counts.

`RenderObject` extensions can use the protected `registerAnimation(tick)` method. Attachment owns the subscription; detachment and disposal cancel it. Hidden controls, inactive tabs and content outside the host or supported scroll clips pause their decorative animation time. Visible adorners are not clipped by their parent's content viewport. The document visibility lifecycle pauses and resumes the host clock.

`PopupContext.animationClock` exposes the same clock to popup extensions. Cancel subscriptions when a popup closes. Direct clock subscriptions return an idempotent unsubscribe callback. `subscriberCount` includes paused subscriptions; `hasActiveAnimations` indicates whether another animation frame is needed.

```ts
import { AnimationClock } from 'directsurface'

const clock = new AnimationClock(() => { /* request a frame from your host */ })
const stop = clock.subscribe(elapsedMs => { /* update a visual value */ })
clock.tick(0)
clock.tick(1000 / 120)
stop()
clock.dispose()
```

The standalone clock does not create browser frame callbacks itself. `RuntimeHost.renderFrame(timestamp)` advances the clock; omitting the timestamp paints current state only. Decorative animation time excludes hidden time and must not be used as a business deadline clock. Failed callbacks or activity predicates are removed and surfaced while other subscriptions can continue.

## Dynamic focus and scroll visibility

A registered control revealed inside a popup can request focus immediately. The focus manager checks active popup ancestry and adds the control to that scope synchronously; hidden, removed, or unregistered controls cannot use this path to acquire focus. Modal boundaries remain in effect.

Focusing a control asks ancestor scroll containers to reveal it. Wheel scrolling remains independent of focus. Carets and other independently replayed transient drawing inherit ancestor content clips, retaining the container's adorner exception, so offscreen editors do not draw over nearby controls.

## Focus visibility

Actual focus and its navigation outline are separate. Pointer presses hide navigation focus rings without clearing focus or selection. Keyboard navigation reveals them again, including when focus remains on the same control. Pointer movement and scrolling do not hide a keyboard focus ring.

`FocusManager` records input before pointer routing and popup interception. Tab, arrows, Home/End, PageUp/PageDown, Enter, Space and Escape select keyboard visibility. Modifier-only keys, ordinary Ctrl/Meta/Alt shortcuts and input composition do not change the policy; navigation combinations such as Ctrl+Tab still count as keyboard navigation.

Programmatic focus and popup focus restoration inherit the latest input modality; the initial default is keyboard visibility. Text fields and editors retain their editing border, caret and selection after pointer focus. Selected items and active editing cells keep their own state indicators.

`FocusManager.instance.inputModality` returns `keyboard` or `pointer`. `FocusManager.keyboardFocusVisible` is a read-only drawing policy and does not instantiate a manager. Custom navigation outlines should follow that policy while preserving actual focus. Built-in focusable controls also expose `isFocusVisible`. Standard pointer dispatch already calls `notifyPointerInput()`; custom adapters can call it before dispatching pointer-down events. Keyboard events continue through `handleKeyDownEvent()`.


## Invalidation during painting

A paint pass consumes the requests that were present when it began. Calling `markNeedsPaint()` or `markNeedsTransientPaint()` from a paint callback preserves the new request for the next frame, including when it targets the same node and rectangle. Popup-owned render trees follow the same rule. Normal invalidations are still coalesced into a single pending frame; once the requested work finishes, the runtime returns to idle.

Layer painters can also invalidate their own layer or a layer already painted earlier in the pass. `RuntimeHost` schedules the remaining dirty work after the pass, instead of clearing it at frame completion. Direct `PipelineOwner` flushes retain newly queued damage; popup transient replay uses a participant snapshot so newly added nodes wait until the next pass and detached nodes are skipped.

If a runtime or popup painter throws, the error propagates and pending damage is retained for recovery. The failure itself does not start an automatic retry loop: after resolving the cause, request another paint to resume. A failed queued transient flush restores its consumed damage without restoring detached participants. Disposing a node or unregistering a layer removes its pending work.

Prefer updating state before painting. If a custom painter intentionally requests another frame, give that update a stopping condition; requesting paint on every paint callback creates continuous rendering.


## Partial repainting

LayerManager unions the damage reported by every participating painter. Painters without a `shouldPaint` predicate provide persistent content whenever that layer needs repainting; a predicate returning `false` still excludes its painter. An explicit damage rectangle remains partial unless another requested painter reports a larger region.

Clearing, repaint clipping and screen composition use the same viewport-clamped physical-pixel extent, including at fractional DPR. Each painter runs inside its own `save()` / `restore()` scope, with restoration in `finally`, so changes to transforms or clips do not leak into the next painter or a recovery pass. Empty offscreen damage is consumed without drawing. Painters must balance any additional save/restore scopes they create themselves.

Runtime and popup transient painting replays retained visible participants when a region is damaged. This restores unchanged content that overlaps the cleared region; partial layer clips prevent opacity from accumulating outside it. Nodes under hidden ancestors are skipped. Requests raised during replay still remain queued for the next frame.

RenderBox includes a margin for standard strokes and antialiasing in `paintBounds`, without enlarging layout or hit-test size. Custom effects extending farther must report their complete painted extent; moving content must invalidate both its old and new extents. After a painter throws, consumed damage and new damage remain available for the next explicit invalidation, while the Canvas state is restored. This does not change DrawList's primitive coordinate-snapping rules.


## Drawing indicators

Use `drawList.chevron(x, y, direction, color)` on a `DrawList` for sort indicators, expanders and steppers. Directions are `'up'`, `'down'` and `'right'`. The optional arguments are half-width, tip offset, back offset and line width. Drawing restores the previous Canvas state even if a stroke throws.

## Browser service lifecycle

The browser input controller uses a session port with explicit session identity and revisions. Ended or stale sessions do not overwrite a newer session. The browser adapter preserves the original keyboard and clipboard events, including `DataTransfer`, cancellation and propagation; TextBox readonly behavior and editable defaults stay unchanged. This service abstraction does not add a desktop-native runtime to the browser package.

`ClipboardController` accepts an optional object with `readText()` and `writeText(text)` methods, while its default behavior continues to use the browser clipboard. `dispose()` prevents further reads/writes and ignores pending results that complete afterward. Dispose controllers owned by your application when their scope ends; do not dispose the framework's shared singleton as a per-control cleanup action.

The visible performance panel repaints the union of its previous and current bounds when updated, moved, minimized or hidden. Hidden idle panels produce no further panel damage. This optimization preserves the same display and interaction behavior.

## 输入会话与窗口边界

`InputComposer` 的 `onSessionEnd` 在会话失去所有权后通知调用方；`ownsSession(token)` 可检查令牌是否仍有效。原生输入消费者可使用 `onBeforeInput`、`onNativeInput` 和 `onNativeCompositionEnd`；原生回调与对应的简化回调不会重复触发。`isolateNativeEvents` 会在释放时更换原生输入载体，隔离排队中的旧事件。只读输入仍在聚焦之前设置只读状态。 `InputComposer.activeComposing` 可在不创建输入载体的情况下查询当前组字状态；`InputSession.onCompositionInput(event)` 可选择接收组字期间载体的 `input` 事件，用于预览。未配置时保持原有行为；这些事件不会同时触发普通 `onInput` / `onNativeInput`，预览也不代表提交。

按内容高度布局的窗口在居中之前完成测量；宿主缩小时会修正越出可见范围的模态窗口位置。事件监听的传播边界和清理规则见 [Event routing](event-routing.md)。

## Browser file service

Import `applicationFiles` and the `ApplicationFilePort`, `SaveFileOptions`, and `SaveFileResult` types from `directsurface`. `applicationFiles()` returns the shared browser service for `pickFiles`, `readDataUrl`, and `saveBytes`.

`saveBytes(bytes, { name, type, signal })` starts a browser download and returns `status: 'download-started'`; this is not confirmation that an operating-system save completed. An already-aborted signal rejects before creating a download. `readDataUrl(file)` reads the supplied File bytes as a data URI.

For a single read, use `withPickedFile`. Dismissing the picker with no selection returns `undefined`. An aborted signal rejects. The helper closes picked files that support `close()` when the read finishes or fails. For a longer upload, call `pickFiles()` and keep ownership until the task completes.

```ts
import { applicationFiles, withPickedFile } from 'directsurface'

const text = await withPickedFile(applicationFiles(), { accept: '.json' }, file => file.text())
```

## Scoped browser services

Register services on an `AppContextRegistry` with `applicationFilesContextKey`, `filePickerContextKey`, `imageLoaderContextKey` or `textInputPortContextKey`. For example, after `context.set(applicationFilesContextKey, files)`, call `applicationFiles(widget)` to look up the service in the widget's context. Calling `applicationFiles()` without a widget always selects the shared browser service.

## Ancestor visibility and owned input sessions

自定义组件可以覆盖 `protected onVisibilityChanged(visible: boolean)` 处理自身 `visible` 变化。祖先设为 `visible = false` 时，会准备当时后代的隐藏清理，不修改后代的 `visible`，也不会调用后代的 `onVisibilityChanged(false)`。

持有导航或输入会话的组件可覆盖 `protected captureAncestorHiddenCleanup(): () => void`：在此同步使旧交互失效、记录旧资源，返回一个只释放这些旧资源的函数。准备阶段发生在 blur 等外部回调之前，不应调用业务回调；返回的清理函数在现有焦点和 popup 清理之后执行。这样，blur 回调重新显示容器时不会复活旧导航，而回调中明确建立的新导航或捕获不会被旧清理误删。捕获资源应核对交互代次，避免释放已被新会话接替的捕获。

默认实现返回 `() => this.onAncestorHidden()`，简单组件仍可覆盖 `protected onAncestorHidden()` 接收延迟通知。准备和清理会在某个回调抛错、重新显示或重挂节点后继续处理其他后代；有重入风险的组件应使用前述捕获接口，避免延迟通知读取并清理新的可变会话。

## Window close-button guard

`RenderWindowOptions.canCloseFromButton?: () => boolean` can reject a close-button request by returning `false`. The guard applies only to `close('button')`; explicit API closes retain their existing behavior. This is useful for prompting before leaving an unfinished edit.

## Clipboard port bindings

`ClipboardController.bindPort(port)` temporarily selects a text clipboard port and returns an idempotent cancellation function. The newest live binding takes precedence; removing an older binding does not remove a newer binding, even when both use the same port object. Removing the final binding restores the constructor port or browser clipboard fallback. `setWriter()` remains an explicit write override. Dispose the controller to clear bindings and reject late results. This generic port does not provide operating-system clipboard access beyond the browser implementation.

## Owned windows and deferred close

`RenderWindow.isOwnedBy(owner)` checks the transitive ownership chain; a window does not own itself. Assigning a different `title` requests repaint automatically.

For main and owned windows managed by `RuntimeHost`, returning exactly `false` synchronously from `onClose` defers the default close/disposal. Existing callbacks returning `undefined` retain default closing behavior. An asynchronous confirmation should return `false` immediately, then call `close()` again after updating the confirmation state, or explicitly dispose the window when appropriate. Returning a Promise does not defer close. This does not change `showModalWindow()` result handling via `closeWithResult()`.

While a modal window is active, `uiServices.showWindow(auxiliary, { source: modal })` can open an auxiliary browser window owned by that modal. The auxiliary window participates in the same modal focus boundary; unrelated windows remain blocked. Closing it restores focus to its invoking modal/auxiliary owner. For nested `showModalWindow()` calls, pass the invoking window or one of its children as `source` to restore the intended owner after the inner modal closes.

Custom `AppModalWindowHost` implementations receive `setModalWindows(windows, sourceWindow?, focusWindow?)`: `sourceWindow` identifies the originating window of the outermost modal workflow, and `focusWindow` optionally selects an auxiliary window within the current modal ownership branch. Implementations accepting only the original window list remain compatible. The browser `RuntimeHost` uses the same optional focus target.

## Browser image selection and replacement

`RenderUpload` uses the browser file picker by default; its existing `filePicker` option can supply a per-component implementation. Temporary file inputs are removed when selection completes, is cancelled, or the picker request is aborted.

`RenderImagePreview` cancels its previous image subscription when the source changes or the preview is disposed. A late result cannot replace the current image. Encoded image data is decoded using temporary Blob URLs, which are revoked on completion or cancellation. Borrowed external image sources remain owned by their caller; releasing one preview does not close the shared external source.

When an application converts a selected `File` asynchronously before assigning `preview.source`, it should also check that its selected file and page are still current. The preview guards its own loading session, not asynchronous work started by application callbacks.

## Application preferences

`PreferenceStore` is a type exported from the package root. It describes asynchronous string-key/string-value storage; a missing key returns `null`. The interface provides no storage implementation or global binding. Applications choose their keys and supply an implementation, for example browser `localStorage`:

```ts
import type { PreferenceStore } from 'directsurface'

const preferences: PreferenceStore = {
  async get(key) { return localStorage.getItem(key) },
  async set(key, value) { localStorage.setItem(key, value) },
  async remove(key) { localStorage.removeItem(key) },
}
```

Storage access failures reject the returned Promise. Application code owns serialization, user/account key namespaces, and restoration of layout or other preferences.
