import ts from 'typescript'
import { posix } from 'node:path'

// Only these framework imports have been audited. An arbitrary superclass
// may be a Proxy, and coercing an arbitrary computed key can execute code.
const bases = new Map([
  ['RenderBox', 'layout/render_box'],
  ['RenderScrollBox', 'layout/render_scroll_box'],
  ['RenderStackPanel', 'layout/render_flex'],
  ['FocusableControl', 'widgets/focusable_control'],
  ['RenderPlainTextEditor', 'widgets/plain_text_editor'],
])

function knownImports(tree, file) {
  const symbols = new Set()
  const classes = new Set()
  for (const node of tree.statements) {
    if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly) continue
    const names = node.importClause?.namedBindings
    if (!names || !ts.isNamedImports(names)) continue
    const path = posix.join(posix.dirname(file), node.moduleSpecifier.text)
    for (const spec of names.elements) {
      if (spec.isTypeOnly || spec.propertyName) continue
      const name = spec.name.text
      if (name === 'GET_POPUP_ANCHOR_RECT' && path.endsWith('/src/core/popup_anchor')) symbols.add(name)
      if (bases.has(name) && path.endsWith('/src/' + bases.get(name))) classes.add(name)
    }
  }
  return { symbols, classes }
}

function declaresDockKey(node) {
  if (!ts.isVariableStatement(node) || !(node.declarationList.flags & ts.NodeFlags.Const)) return false
  const [decl] = node.declarationList.declarations
  const call = decl.initializer
  return decl.name.text === 'dockWorkbenchManagerInternal' && call && ts.isCallExpression(call) &&
    ts.isIdentifier(call.expression) && call.expression.text === 'Symbol' &&
    call.arguments.length === 1 && ts.isStringLiteral(call.arguments[0])
}

// esbuild conservatively keeps a whole class for a computed method key, even
// when the key is one of our constant symbols. Only mark the class definition,
// never its constructor calls, its imports, or the rest of its module.
function canDefer(node, { symbols, classes }) {
  if (!ts.isClassDeclaration(node) || !node.name ||
      node.modifiers?.some(m => m.kind !== ts.SyntaxKind.ExportKeyword)) return false
  for (const clause of node.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue
    const base = clause.types[0].expression
    if (!ts.isIdentifier(base) || !classes.has(base.text)) return false
  }
  let symbol = false
  for (const member of node.members) {
    if (ts.isClassStaticBlockDeclaration(member) || ts.getDecorators(member)?.length) return false
    if (member.parameters?.some(param => ts.getDecorators(param)?.length)) return false
    if (member.name && ts.isComputedPropertyName(member.name)) {
      const key = member.name.expression
      if (!ts.isIdentifier(key) || !symbols.has(key.text)) return false
      symbol = true
    }
    if (member.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword) &&
        member.initializer && !ts.isLiteralExpression(member.initializer)) return false
  }
  return symbol
}

export function markComponentDefinitions(source, file) {
  if (!/\[(GET_POPUP_ANCHOR_RECT|dockWorkbenchManagerInternal)\]/.test(source)) return source
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest)
  if (tree.parseDiagnostics.length) return source
  const path = file.replaceAll('\\', '/')
  const bindings = knownImports(tree, path)
  const parts = []
  let offset = 0
  for (const node of tree.statements) {
    if (path.endsWith('/src/widgets/dock_workbench.ts') && declaresDockKey(node)) {
      bindings.symbols.add('dockWorkbenchManagerInternal')
    }
    if (!canDefer(node, bindings)) continue
    const start = node.getChildren(tree).find(t => t.kind === ts.SyntaxKind.ClassKeyword).getStart(tree)
    parts.push(source.slice(offset, start), 'const ', node.name.text,
      ' = /* @__PURE__ */ (() => { ', source.slice(start, node.end), ' return ', node.name.text, ' })();')
    offset = node.end
  }
  return offset ? parts.join('') + source.slice(offset) : source
}
