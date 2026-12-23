import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkDocumentationText } from './documentation_text.mjs'

test('reports damaged words with their Markdown file and line number', () => {
  for (const text of ['Priority度', 'Priority亮', '优先级Priority于', '行Priority', '宽Priority', '开Alpha', '表AlphaPriority度', '箭Alpha', 'Device吸', '测试和Catalog', '选择Team']) {
    assert.throws(() => checkDocumentationText('guide.md', '# Title\n' + text), /guide\.md:2:/)
  }
})

test('allows normal text, identifiers and sample values', () => {
  checkDocumentationText('guide.md', '表头高度、箭头和高亮。PriorityBeta、TeamAlpha、DeviceAlpha、CatalogRow、getPriority()')
})
