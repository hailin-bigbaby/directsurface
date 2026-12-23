# Document links and navigation

Open the [project delivery example](../examples/basic-app/README.md) and select a sample task. Its URL now contains a `dock` query field. Copy the URL into another tab to open the same task. The Canvas workspace also restores the active document.

| Address relative to the app | Restored view |
| --- | --- |
| `?dock=/tasks/DS-101` | Workbench with the DS-101 editor open |
| `?dock=/workspace/items` | Data explorer |
| `?dock=/workspace/inspector` | Inspector |
| `?dock=/workspace/trend` | Trend chart |

The path after `dock=` is an application URI. The browser may encode its slashes as `%2F`. Reloading restores the target using the sample dataset. Draft text, temporary tasks, search terms, filters and floating panel positions stay out of the URL.

## Define a route

Import the APIs from the package root. A route converts between a typed application location and a local URI. The host decides which documents exist and whether a user may open them.

```ts
import { createUriResolver, defineUriRoute } from 'directsurface'

const taskRoute = defineUriRoute({
  name: 'task',
  pattern: '/tasks/:id',
  decode({ path, query }) {
    if (Object.keys(query).length || !/^DS-\d+$/.test(path.id!)) {
      throw new Error('Invalid task link')
    }
    return { id: path.id! }
  },
  encode(params: { id: string }) {
    return { path: { id: params.id } }
  },
})
const resolver = createUriResolver({ routes: [taskRoute] })
const target = resolver.resolve('/tasks/DS-101')
if (target.status === 'matched') {
  console.log(target.value.params.id)
  console.log(resolver.build(target.value))
}
```

- `parseUri()` accepts a path starting with one slash. Absolute URLs, fragments, dot segments and encoded path separators are rejected. Repeated query values retain their order.
- `resolve()` distinguishes `matched`, `invalid` and `not-found`. A static path such as `/tasks/new` takes precedence over `/tasks/:id`. Ambiguous patterns are rejected when creating the resolver.
- `build()` encodes individual fields, sorts query keys and checks that decoding selects the original route. Supply decoded values. Use `URL.searchParams.set('dock', uri)` to embed a URI with its own query in a browser URL.

## Connect a window

The [runnable binding](../examples/basic-app/src/workspace_navigation.ts) uses `BrowserUriBinding` with `createQueryUriAddress({ key: 'dock' })`. Each window can have one live binding per query key. Create it after the host is ready and call `start()` once. With no field, the binding projects the current view. A malformed or duplicate startup field returns a failed result and preserves the address. The next successful navigation or independent user commit replaces duplicate values with one canonical value. A committed clear removes all values for that key. Until a location or an explicit clear has been committed, cancelling or failing a request preserves the original address, including unknown routes and duplicate fields.

| Host method | Responsibility |
| --- | --- |
| `request(location, context)` | Validate the target, await any confirmation and check `context.isCurrent()` before activating. Return `committed` with the actual location, `cancelled` or `failed`. |
| `readCurrent()` | Return `{ kind: 'location', location }` to publish a target, `{ kind: 'clear' }` to remove the field or `{ kind: 'retain' }` to keep it. |
| `subscribeCommitted(listener)` | Return an unsubscribe function. Pass `context.id` to the listener for a commit caused by a request. Call it without an argument for independent user actions. |

Call `navigate(uri)` for explicit navigation. Identical pending requests share a promise. A newer target cancels older work through `context.signal`. Use `dispose()` to cancel pending work, unsubscribe and release the query key. The host owns its documents.

The query address uses `history.replaceState` and preserves unrelated query fields, the fragment and history state. It does not add history entries, intercept router calls or handle `popstate`. Use a separate address port or your application's router for back and forward navigation.

## Update parameters within a document

A `DocumentNavigationController` owns one document's parameters. Use it when changing a section should preserve the same editor and draft.

```ts
import { DocumentNavigationController } from 'directsurface'

type TaskView = { id: string; section: string }
const navigation = new DocumentNavigationController<TaskView>({
  initialParams: { id: 'DS-101', section: 'summary' },
  normalize(value) {
    if (!value || typeof value !== 'object' ||
        !('id' in value) || typeof value.id !== 'string' ||
        !('section' in value) || typeof value.section !== 'string') {
      throw new Error('Invalid task parameters')
    }
    return { id: value.id, section: value.section }
  },
  sameDocument: (initial, next) => initial.id === next.id,
  equals: (left, right) => left.id === right.id && left.section === right.section,
})
const reader = navigation.reader
const unsubscribe = reader.subscribe(() => console.log(reader.getSnapshot()))
await navigation.requestUpdate({ id: 'DS-101', section: 'activity' })
unsubscribe()
navigation.dispose()
```

Snapshots are immutable copies of plain JSON data. Read the initial snapshot explicitly. An unchanged update does not notify subscribers. Changing the document identity cancels the update. Use `requestUpdate(params, { confirm })` for asynchronous approval or `prepare(params)` followed by a single `commit(beforeCommit)` for synchronous activation. An outdated preparation cannot replace newer state. Pass the reader to child controls using `documentNavigationContextKey` when they only need to observe changes.
