import type { NavigationMenuEntry, NavigationMenuGroup, NavigationMenuItem } from './navigation_menu'
import type { ContextMenuItem } from './menu_popup'

export interface NavigationMenuNode extends NavigationMenuItem {
  children?: readonly NavigationMenuNode[]
  collapsed?: boolean
}

interface BranchInfo {
  node: NavigationMenuNode
  parent?: string
  depth: number
  group?: NavigationMenuGroup
  disabled: boolean
  reserveIcon: boolean
}

/** Index once per replacement. Searching never writes the user's expansion set. */
export class NavigationTree {
  readonly index = new Map<string, BranchInfo>()
  readonly expanded = new Set<string>()
  private readonly manual = new Set<string>()
  readonly roots: readonly NavigationMenuNode[]

  constructor(nodes: readonly NavigationMenuNode[], readonly accordion: boolean, previous?: NavigationTree) {
    const copy = (node: NavigationMenuNode, depth: number, reserveIcon: boolean, parent?: string, blocked = false): NavigationMenuNode => {
      if (!node.key || this.index.has(node.key)) throw new Error('Navigation keys must be nonempty and unique: ' + node.key)
      const stored = { ...node }
      const disabled = blocked || !!node.disabled || !!node.loading
      const info: BranchInfo = { node: stored, depth, parent, disabled, reserveIcon }
      this.index.set(node.key, info)
      if (node.children?.length) {
        const icons = node.children.some(child => !!child.icon)
        const children = node.children.map(child => copy(child, depth + 1, icons, node.key, disabled))
        stored.children = children
        info.group = { key: node.key, title: node.title, icon: node.icon, children }
      }
      return stored
    }
    const icons = nodes.some(node => !!node.icon)
    this.roots = nodes.map(node => copy(node, 0, icons))
    const openParents = new Set<string | undefined>()
    for (const [key, { group, node, parent }] of this.index) {
      if (!group || (accordion && openParents.has(parent))) continue
      if (previous?.index.get(key)?.group ? previous.manual.has(key) : node.collapsed === false) {
        this.expanded.add(key)
        this.manual.add(key)
        openParents.add(parent)
      }
    }
  }

  siblings(key: string): readonly NavigationMenuNode[] {
    const parent = this.index.get(key)?.parent
    return parent ? this.index.get(parent)!.node.children! : this.roots
  }

  setExpanded(key: string, expand: boolean): string[] {
    const changed = this.apply(this.expanded, key, expand)
    this.apply(this.manual, key, expand)
    return changed
  }

  private apply(state: Set<string>, key: string, expand: boolean): string[] {
    if (!this.index.get(key)?.group || state.has(key) === expand) return []
    const changed: string[] = []
    if (expand) {
      if (this.accordion) {
        for (const other of this.siblings(key)) if (state.delete(other.key)) changed.push(other.key)
      }
      state.add(key)
    } else state.delete(key)
    return [...changed, key]
  }

  ancestors(key: string): string[] {
    const path: string[] = []
    let parent = this.index.get(key)?.parent
    while (parent) {
      path.push(parent)
      parent = this.index.get(parent)?.parent
    }
    return path.reverse()
  }

  reveal(key: string): boolean {
    const next = new Set(this.manual)
    for (const parent of this.ancestors(key)) this.apply(next, parent, true)
    if (next.size === this.expanded.size && [...next].every(id => this.expanded.has(id))) return false
    this.expanded.clear()
    for (const id of next) this.expanded.add(id)
    return true
  }

  entries(rail: boolean, search: string): NavigationMenuEntry[] {
    const result: NavigationMenuEntry[] = []
    const query = rail ? '' : search.trim().toLocaleLowerCase()
    const matches = new Set<string>()
    if (query) {
      for (const [key, { node, parent }] of this.index) {
        if ((parent && matches.has(parent)) || node.title.toLocaleLowerCase().includes(query) ||
            key.toLocaleLowerCase().includes(query)) matches.add(key)
      }
      for (const [key, { parent }] of [...this.index].reverse()) {
        if (parent && matches.has(key)) matches.add(parent)
      }
    }
    const append = (node: NavigationMenuNode) => {
      if (query && !matches.has(node.key)) return
      const { parent, group, depth } = this.index.get(node.key)!
      if (group) {
        result.push({ kind: 'group', group, depth })
        if (!rail && (query || this.expanded.has(node.key))) node.children!.forEach(append)
      } else result.push({ kind: 'item', groupKey: parent ?? '', item: node, depth })
    }
    this.roots.forEach(append)
    return result
  }

  popupItems(key: string, selected: string): ContextMenuItem[] {
    return (this.index.get(key)?.node.children ?? []).map(node => ({
      key: node.key, label: node.title, icon: node.icon, disabled: this.index.get(node.key)!.disabled,
      checked: node.key === selected, explicitKeyboardOpen: true,
      items: node.children?.length ? this.popupItems(node.key, selected) : undefined,
    }))
  }
}
