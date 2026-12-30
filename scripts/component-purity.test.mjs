// @vitest-environment node
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { build, transform } from 'esbuild'
import { markComponentDefinitions } from './component-purity.mjs'

const compile = source => markComponentDefinitions(source, '/project/src/widgets/widget.ts')
const imports = `import { GET_POPUP_ANCHOR_RECT } from '../core/popup_anchor'
import { RenderBox } from '../layout/render_box'
`

describe('component definition tree shaking', () => {
  it('keeps the symbol, inheritance and module effects while dropping unused classes after both passes', async () => {
    const source = compile(imports + `
      export { GET_POPUP_ANCHOR_RECT }
      globalThis.registered = true
      export class Grid<T> extends RenderBox {
        static debugTypeName = 'Grid';
        [GET_POPUP_ANCHOR_RECT](): number { return this.value + 1 }
      }
      export class Unused {
        [GET_POPUP_ANCHOR_RECT]() { return 'unreachable-marker' }
      }
    `)
    const sdk = await transform(source, { loader: 'ts', format: 'esm', minifySyntax: true, target: 'es2022' })
    const app = await build({
      stdin: { contents: `import { Grid, GET_POPUP_ANCHOR_RECT as key } from 'sdk'
        globalThis.result = [new Grid()[key](), Grid.debugTypeName]` },
      plugins: [{ name: 'fixture', setup(b) {
        b.onResolve({ filter: /^sdk$/ }, () => ({ path: 'sdk', namespace: 'test' }))
        b.onResolve({ filter: /^\.\.\// }, args => ({ path: args.path, namespace: 'base' }))
        b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: sdk.code }))
        b.onLoad({ filter: /.*/, namespace: 'base' }, () => ({ contents: `
          export const GET_POPUP_ANCHOR_RECT = Symbol('anchor')
          export class RenderBox { value = 41 }
        ` }))
      } }],
      bundle: true, minify: true, keepNames: true, write: false, target: 'es2022',
    })
    const code = app.outputFiles[0].text
    expect(code).not.toContain('unreachable-marker')
    const host = {}
    runInNewContext(code, host)
    expect(host).toEqual({ registered: true, result: [42, 'Grid'] })
  })

  it.each([
    'class Widget extends configure() {',
    'const Base = new Proxy(RenderBox, handlers); class Widget extends Base {',
    '@register class Widget {',
    'export default class Widget {',
    'class Widget { static { register() }',
    'class Widget { static binding = register();',
    'class Widget { [key()]() {}',
    'class Widget { @register field = 1;',
    'class Widget { constructor(@inject dep: unknown) {}',
  ])('does not hide class evaluation with %s', declaration => {
    const source = imports + declaration + ' [GET_POPUP_ANCHOR_RECT]() {} }'
    expect(compile(source)).toBe(source)
  })

  it.each([
    'const GET_POPUP_ANCHOR_RECT = { [Symbol.toPrimitive]() { register() } }',
    "import { GET_POPUP_ANCHOR_RECT } from './other'",
    "import { key as GET_POPUP_ANCHOR_RECT } from '../core/popup_anchor'",
  ])('rejects a lookalike key from %s', binding => {
    const source = binding + '\nclass Widget { [GET_POPUP_ANCHOR_RECT]() {} }'
    expect(compile(source)).toBe(source)
  })

  it('recognizes the private Dock symbol only after its declaration', () => {
    const file = 'C:\\repo\\src\\widgets\\dock_workbench.ts'
    const key = "const dockWorkbenchManagerInternal = Symbol('dock')\n"
    const widget = 'class Manager { [dockWorkbenchManagerInternal]() {} }'
    expect(markComponentDefinitions(key + widget, file)).toContain('@__PURE__')
    expect(markComponentDefinitions(widget + '\n' + key, file)).not.toContain('@__PURE__')
    expect(compile(key + widget)).toBe(key + widget)
  })
})
