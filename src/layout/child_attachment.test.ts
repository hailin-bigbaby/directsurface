import { expect, it } from 'vitest'
import { PipelineOwner } from '../core/render_object'
import { RenderText } from '../widgets/basic'
import { attachLayoutChild } from './child_attachment'

it('rolls back parent and owner if a child fails after attaching', () => {
  class Child extends RenderText {
    override attach(owner: PipelineOwner): void {
      super.attach(owner)
      throw new Error('attach failed')
    }
  }
  const parent = new RenderText('parent'), child = new Child('child')
  parent.attach(new PipelineOwner())
  expect(() => attachLayoutChild(parent, child)).toThrow('attach failed')
  expect(child.parent).toBeUndefined()
  expect(child.owner).toBeUndefined()
  parent.dispose()
  child.dispose()
})
