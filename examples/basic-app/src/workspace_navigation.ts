import {
  BrowserUriBinding, createQueryUriAddress, createUriResolver, defineUriRoute,
  type UriLocation, type UriParts,
} from 'directsurface'

export type WorkspaceLink = UriLocation<'task' | 'panel', string>

function documentId({ path, query }: UriParts): string {
  if (Object.keys(query).length) throw new Error('Unexpected document parameters')
  return path.id!
}

const resolver = createUriResolver({ routes: [
  defineUriRoute({
    name: 'task', pattern: '/tasks/:id', decode: documentId,
    encode: (id: string) => ({ path: { id } }),
  }),
  defineUriRoute({
    name: 'panel', pattern: '/workspace/:id', decode: documentId,
    encode: (id: string) => ({ path: { id } }),
  }),
] })

export function workspaceNavigation(restore: (link: WorkspaceLink) => boolean) {
  let current: WorkspaceLink | null | undefined
  let notify: ((origin?: symbol) => void) | undefined
  let origin: symbol | undefined
  const binding = new BrowserUriBinding<WorkspaceLink>({
    resolver,
    address: createQueryUriAddress({ key: 'dock' }),
    host: {
      readCurrent: () => current ? { kind: 'location', location: current } : { kind: 'clear' },
      subscribeCommitted(listener) {
        notify = listener
        return () => { notify = undefined }
      },
      async request(location, context) {
        // The view may notify synchronously while restoring the address.
        origin = context.id
        try {
          if (!restore(location)) return { status: 'cancelled', reason: 'unknown-document' }
          current = location
          return { status: 'committed', location }
        } finally {
          origin = undefined
        }
      },
    },
  })
  return {
    start: () => binding.start(),
    dispose: () => binding.dispose(),
    show(link: WorkspaceLink | null) {
      if (current !== undefined && current?.name === link?.name && current?.params === link?.params) return
      current = link
      notify?.(origin)
    },
  }
}
