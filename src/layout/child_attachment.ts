import type { RenderObject } from '../core/render_object'

/** The host validates ownership before adoption and publishes the child after success. */
export function attachLayoutChild(parent: RenderObject, child: RenderObject): void {
  child.parent = parent
  const owner = parent.owner
  if (!owner || child.owner) return
  try {
    child.attach(owner)
  } catch (error) {
    try {
      // A subclass may throw after super.attach() already registered the subtree.
      if (child.owner === owner) child.detach()
    } finally {
      child.parent = undefined
    }
    throw error
  }
}
