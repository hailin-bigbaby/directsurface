/** Application-relative URI data. Query values retain repetition and ordering. */
export interface UriParts {
  readonly path: Readonly<Record<string, string>>
  readonly query: Readonly<Record<string, readonly string[]>>
}
export interface UriEncodedParts {
  path: Record<string, string>
  query?: Record<string, string | readonly string[]>
}
export interface UriLocation<N extends string = string, P = unknown> {
  readonly name: N
  readonly params: P
}
export type UriResult<T> =
  | { status: 'matched'; value: T }
  | { status: 'invalid' | 'not-found'; error: unknown }

export function parseUri(uri: string): UriResult<{ segments: readonly string[]; query: UriParts['query'] }> {
  try {
    if (!uri.startsWith('/') || uri.startsWith('//') || /[#\\\s]/u.test(uri)) throw new Error('Expected an application-relative URI without fragment')
    const [pathname, ...queries] = uri.split('?')
    if (queries.length > 1) throw new Error('Encode question marks in query values')
    const path = pathname!.replace(/\/$/, '')
    if (path.includes('//')) throw new Error('Empty path segment')
    const segments = path ? path.slice(1).split('/').map(value => decodeURIComponent(value)) : []
    if (segments.some(value => !value || value === '.' || value === '..' || /[\/\\\u0000-\u001f\u007f]/u.test(value))) throw new Error('Invalid path segment')
    const query: Record<string, string[]> = Object.create(null)
    if (queries[0]) for (const pair of queries[0].split('&')) {
      const index = pair.indexOf('=')
      const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '))
      const key = decode(index < 0 ? pair : pair.slice(0, index))
      const value = decode(index < 0 ? '' : pair.slice(index + 1))
      if (!key || /[\u0000-\u001f\u007f]/u.test(key + value)) throw new Error('Invalid query field')
      ;(query[key] ??= []).push(value)
    }
    for (const values of Object.values(query)) Object.freeze(values)
    return { status: 'matched', value: { segments: Object.freeze(segments), query: Object.freeze(query) } }
  } catch (error) { return { status: 'invalid', error } }
}

// Codec functions remain typed at definition/use sites; the registry erases only
// their parameter type, never bypassing runtime decode validation.
export interface UriRoute<N extends string, P> {
  readonly name: N
  readonly pattern: string
  decode(parts: UriParts): P
  encode(params: P): UriEncodedParts
}
export function defineUriRoute<const N extends string, P>(route: UriRoute<N, P>): UriRoute<N, P> {
  return Object.freeze({ ...route })
}
type AnyRoute = UriRoute<string, any>
type LocationOf<R> = R extends UriRoute<infer N, infer P> ? UriLocation<N, P> : never

export function createUriResolver<const R extends readonly AnyRoute[]>(options: { routes: R }) {
  const names = new Set<string>()
  const compiled = options.routes.map(route => {
    if (!route.name || names.has(route.name)) throw new Error('Duplicate or empty URI route name')
    names.add(route.name)
    const parts = parseUri(route.pattern)
    if (parts.status !== 'matched' || route.pattern.includes('?')) throw new Error('Invalid URI pattern')
    const segments = parts.value.segments
    const keys = new Set<string>()
    for (const segment of segments) {
      if (segment.startsWith(':')) {
        const key = segment.slice(1)
        if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) || keys.has(key)) throw new Error('Invalid or duplicate path parameter')
        keys.add(key)
      } else if (/[:*]/.test(segment)) throw new Error('Unsupported URI pattern')
    }
    return { route: { ...route }, segments, keys }
  })
  // A single route must dominate every overlapping route by static segments.
  // Cross-specific patterns (/a/:x and /:y/b) are rejected rather than ordered.
  for (let i = 0; i < compiled.length; i++) for (let j = i + 1; j < compiled.length; j++) {
    const a = compiled[i]!.segments, b = compiled[j]!.segments
    if (a.length !== b.length) continue
    let overlap = true, aWins = false, bWins = false
    a.forEach((part, k) => {
      const other = b[k]!
      if (!part.startsWith(':') && !other.startsWith(':') && part !== other) overlap = false
      if (!part.startsWith(':') && other.startsWith(':')) aWins = true
      if (part.startsWith(':') && !other.startsWith(':')) bWins = true
    })
    if (overlap && aWins === bWins) throw new Error('Ambiguous URI patterns')
  }
  compiled.sort((a, b) => b.segments.filter(s => !s.startsWith(':')).length - a.segments.filter(s => !s.startsWith(':')).length)
  function resolve(uri: string): UriResult<LocationOf<R[number]>> {
    const parsed = parseUri(uri)
    if (parsed.status !== 'matched') return parsed
    for (const { route, segments } of compiled) {
      if (segments.length !== parsed.value.segments.length) continue
      const path: Record<string, string> = Object.create(null)
      if (!segments.every((segment, i) => {
        const value = parsed.value.segments[i]!
        if (!segment.startsWith(':')) return segment === value
        path[segment.slice(1)] = value
        return true
      })) continue
      try {
        return { status: 'matched', value: { name: route.name, params: route.decode({ path: Object.freeze(path), query: parsed.value.query }) } as LocationOf<R[number]> }
      } catch (error) { return { status: 'invalid', error } }
    }
    return { status: 'not-found', error: new Error('Unknown URI route') }
  }
  function build(location: LocationOf<R[number]>): UriResult<string> {
    try {
      const entry = compiled.find(item => item.route.name === location.name)
      if (!entry) return { status: 'not-found', error: new Error('Unknown URI route') }
      const encoded = entry.route.encode(location.params)
      if (Object.keys(encoded.path).length !== entry.keys.size || Object.keys(encoded.path).some(key => !entry.keys.has(key))) throw new Error('Unexpected path parameters')
      const path = '/' + entry.segments.map(segment => {
        const value = segment.startsWith(':') ? encoded.path[segment.slice(1)] : segment
        if (typeof value !== 'string' || !value) throw new Error('Missing path parameter')
        return encodeURIComponent(value)
      }).join('/')
      const fields: string[] = []
      for (const key of Object.keys(encoded.query ?? {}).sort()) {
        const raw = encoded.query![key]!
        for (const value of typeof raw === 'string' ? [raw] : raw) {
          if (typeof value !== 'string') throw new Error('Query values must be strings')
          fields.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        }
      }
      const uri = path + (fields.length ? '?' + fields.join('&') : '')
      const decoded = resolve(uri)
      if (decoded.status !== 'matched' || decoded.value.name !== location.name) throw new Error('Encoded URI does not resolve to its route')
      return { status: 'matched', value: uri }
    } catch (error) { return { status: 'invalid', error } }
  }
  return Object.freeze({ resolve, build })
}
