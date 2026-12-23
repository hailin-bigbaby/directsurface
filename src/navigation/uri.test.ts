import { describe, expect, it } from 'vitest'
import { createUriResolver, defineUriRoute, parseUri } from './uri'

const route = defineUriRoute({
  name: 'record', pattern: '/records/:id',
  decode({ path, query }) {
    if (Object.keys(query).some(key => key !== 'tag')) throw new Error('Unknown query')
    return { id: path.id!, tags: [...(query.tag ?? [])] }
  },
  encode(params: { id: string; tags: string[] }) { return { path: { id: params.id }, query: { tag: params.tags } } },
})
const resolver = createUriResolver({ routes: [route] })
describe('application URI resolver', () => {
  it('round trips unicode, percent signs and repeated queries without object key collisions', () => {
    const location = { name: 'record' as const, params: { id: '记录 % A', tags: ['x y', '+', '%'] } }
    const built = resolver.build(location)
    expect(built.status).toBe('matched')
    if (built.status === 'matched') expect(resolver.resolve(built.value)).toEqual({ status: 'matched', value: location })
    const parsed = parseUri('/?__proto__=safe&constructor=value')
    expect(parsed.status).toBe('matched')
    if (parsed.status === 'matched') expect(parsed.value.query.__proto__).toEqual(['safe'])
  })
  it('rejects malformed/local escape inputs and distinguishes unknown routes from bad parameters', () => {
    for (const uri of ['https://example.com/', '//host/a', '/a//b', '/a#b', '/%ZZ', '/?a=%ZZ', '/a/%2F', '/a/%2e%2e', '/a\\b']) expect(parseUri(uri).status).toBe('invalid')
    expect(resolver.resolve('/missing').status).toBe('not-found')
    expect(resolver.resolve('/records/A?unknown=1').status).toBe('invalid')
    expect(resolver.resolve('/records/A/').status).toBe('matched')
    expect(resolver.build({ name: 'record', params: { id: '', tags: [] } }).status).toBe('invalid')
  })
  it('prefers static routes and rejects overlapping cross-specific patterns', () => {
    const staticRoute = defineUriRoute({ name: 'new', pattern: '/records/new', decode: () => null, encode: () => ({ path: {} }) })
    const r = createUriResolver({ routes: [route, staticRoute] })
    expect(r.resolve('/records/new')).toEqual({ status: 'matched', value: { name: 'new', params: null } })
    expect(r.build({ name: 'record', params: { id: 'new', tags: [] } }).status).toBe('invalid')
    expect(() => createUriResolver({ routes: [route, route] })).toThrow()
    const make = (name: string, pattern: string) => defineUriRoute({ name, pattern, decode: () => null, encode: () => ({ path: {} }) })
    expect(() => createUriResolver({ routes: [make('a', '/a/:x'), make('b', '/:y/b')] })).toThrow('Ambiguous')
    expect(() => createUriResolver({ routes: [make('a', '/:id/:id')] })).toThrow()
  })
  it('validates build output through the decoder and sorts query fields', () => {
    const r = createUriResolver({ routes: [defineUriRoute({
      name: 'query', pattern: '/query',
      decode: ({ query }) => { if (query.a?.[0] !== 'ok') throw new Error('bad'); return null },
      encode: () => ({ path: {}, query: { z: ['2', '1'], a: 'ok' } }),
    })] })
    expect(r.build({ name: 'query', params: null })).toEqual({ status: 'matched', value: '/query?a=ok&z=2&z=1' })
    if (false) {
      // @ts-expect-error route names are retained by the registry
      resolver.build({ name: 'missing', params: { id: 'a', tags: [] } })
      // @ts-expect-error route parameter types are retained
      resolver.build({ name: 'record', params: { id: 1 } })
    }
  })
})
