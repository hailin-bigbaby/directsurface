import { describe, expect, it } from 'vitest'
import { AppContextRegistry, createAppContextKey } from '../core/app_context'
import { PipelineOwner, type BoxConstraints, type LayoutContext, type Offset, type RenderObject } from '../core/render_object'
import type { PaintContext } from '../rendering/paint_context'
import { RenderBox } from './render_box'
import { RenderAppContextScope } from './render_app_context_scope'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 100,
  minHeight: 0,
  maxHeight: 100,
}

class ProbeBox extends RenderBox {
  performLayout(input: BoxConstraints, _context: LayoutContext): void {
    this.size = { width: input.maxWidth, height: input.maxHeight }
  }

  performPaint(_context: PaintContext, _offset: Offset): void {}

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}

describe('RenderAppContextScope', () => {
  it('detaches replaced content without disposing it', () => {
    const old = new ProbeBox()
    const next = new ProbeBox()
    const owner = new PipelineOwner()
    const scope = new RenderAppContextScope({ child: old })
    scope.attach(owner)
    scope.setChild(next)
    expect(old.parent).toBeUndefined()
    expect(old.owner).toBeUndefined()
    expect(next.owner).toBe(owner)
    scope.setChild(old)
    expect(old.owner).toBe(owner)
    expect(next.owner).toBeUndefined()
    scope.dispose()
    next.dispose()
  })

  it('resolves root app context from the pipeline owner', () => {
    const key = createAppContextKey<string>('tenant')
    const context = new AppContextRegistry()
    context.set(key, 'root')
    const owner = new PipelineOwner({ appContext: context })
    const probe = new ProbeBox()

    probe.attach(owner)

    expect(probe.getAppContext(key)).toBe('root')
  })

  it('uses the nearest scope before falling back to root context', () => {
    const key = createAppContextKey<string>('tenant')
    const rootContext = new AppContextRegistry()
    rootContext.set(key, 'root')
    const owner = new PipelineOwner({ appContext: rootContext })
    const probe = new ProbeBox()
    const inner = new RenderAppContextScope({
      values: [[key, 'inner']],
      child: probe,
    })
    const outer = new RenderAppContextScope({
      values: [[key, 'outer']],
      child: inner,
    })

    outer.attach(owner)
    outer.layout(constraints)

    expect(probe.getAppContext(key)).toBe('inner')
    expect(outer.getAppContext(key)).toBe('outer')
  })

  it('does not let a derived inner registry bypass outer render scopes', () => {
    const key = createAppContextKey<string>('tenant')
    const rootContext = new AppContextRegistry()
    rootContext.set(key, 'root')
    const owner = new PipelineOwner({ appContext: rootContext })
    const probe = new ProbeBox()
    const inner = new RenderAppContextScope({
      context: rootContext.derive(),
      child: probe,
    })
    const outer = new RenderAppContextScope({
      values: [[key, 'outer']],
      child: inner,
    })

    outer.attach(owner)
    outer.layout(constraints)

    expect(probe.getAppContext(key)).toBe('outer')
  })

  it('falls back to the root registry parent chain after render scopes miss', () => {
    const key = createAppContextKey<string>('tenant')
    const parentContext = new AppContextRegistry()
    parentContext.set(key, 'parent-root')
    const owner = new PipelineOwner({ appContext: parentContext.derive() })
    const probe = new ProbeBox()

    probe.attach(owner)

    expect(probe.getAppContext(key)).toBe('parent-root')
  })

  it('requires context values and reports a stable missing-key error', () => {
    const key = createAppContextKey<string>('tenant')
    const missingKey = createAppContextKey<string>('missing')
    const rootContext = new AppContextRegistry()
    rootContext.set(key, 'root')
    const owner = new PipelineOwner({ appContext: rootContext })
    const probe = new ProbeBox()

    probe.attach(owner)

    expect(probe.requireAppContext(key)).toBe('root')
    expect(() => probe.requireAppContext(missingKey)).toThrow('App context value "missing" was not found.')
    expect(() => probe.requireAppContext('missing-string')).toThrow('App context value "missing-string" was not found.')
  })

  it('treats undefined own values as present for requireAppContext', () => {
    const key = createAppContextKey<undefined>('optional')
    const context = new AppContextRegistry()
    context.set(key, undefined)
    const owner = new PipelineOwner({ appContext: context })
    const probe = new ProbeBox()

    probe.attach(owner)

    expect(probe.getAppContext(key)).toBeUndefined()
    expect(probe.requireAppContext(key)).toBeUndefined()
  })

  it('keeps local scope disposal separate from the root context', () => {
    const key = createAppContextKey<string>('tenant')
    const rootContext = new AppContextRegistry()
    rootContext.set(key, 'root')
    const scope = new RenderAppContextScope({
      values: [[key, 'local']],
      child: new ProbeBox(),
    })

    scope.dispose()

    expect(scope.appContext.disposed).toBe(true)
    expect(rootContext.disposed).toBe(false)
    expect(rootContext.get(key)).toBe('root')
  })
})
