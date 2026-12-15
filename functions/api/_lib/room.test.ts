// npm test — the room-scoped validation shared by /api/media and /api/mascot, and the phone's own parsing of it.
import { describe, expect, test, vi } from 'vitest'
import { cleanMaterialUrl, cleanRoomCode, cleanUuid, readMaterialInput, roomPermission } from './room'
import { hashToken } from './live'
import { onRequest as roomDelete } from '../room'
import { parseMascot, parseQaMaterials } from '../../../src/components/QaMedia'

describe('room code and ids', () => {
  test('codes are four letters, upper-cased', () => {
    expect(cleanRoomCode('abcd')).toBe('ABCD')
    expect(cleanRoomCode(' abcd ')).toBe('ABCD')
    expect(cleanRoomCode(' ABC ')).toBeNull()
    expect(cleanRoomCode('ABCDE')).toBeNull()
    expect(cleanRoomCode('')).toBeNull()
  })
  test('ids must be uuids', () => {
    expect(cleanUuid('4f1c2a7e-9b3d-4c6a-8e5f-1a2b3c4d5e01')).toBe('4f1c2a7e-9b3d-4c6a-8e5f-1a2b3c4d5e01')
    expect(cleanUuid('not-a-uuid')).toBeNull()
    expect(cleanUuid(42)).toBeNull()
  })
})

describe('material urls', () => {
  test('only http(s) is kept; javascript: is rejected', () => {
    expect(cleanMaterialUrl('iframe', 'https://player.bilibili.com/player.html?bvid=BV1uP411Z7oy&page=1')).toBe(
      'https://player.bilibili.com/player.html?bvid=BV1uP411Z7oy&page=1',
    )
    expect(cleanMaterialUrl('iframe', 'http://example.com/a')).toBe('http://example.com/a')
    expect(cleanMaterialUrl('iframe', 'javascript:alert(1)')).toBeNull()
    expect(cleanMaterialUrl('external', 'data:text/html,<b>x</b>')).toBeNull()
    expect(cleanMaterialUrl('pdf', '/local.pdf')).toBeNull()
  })
  test('image lists use | so commas inside a URL are never a separator', () => {
    const list = 'https://cdn.example/a.jpg?size=1,2|https://cdn.example/b.jpg'
    expect(cleanMaterialUrl('image', list)).toBe(list)
    expect(cleanMaterialUrl('image', 'https://cdn.example/a.jpg|javascript:alert(1)')).toBeNull()
    expect(cleanMaterialUrl('image', 'https://cdn.example/a.jpg|')).toBeNull()
  })
})

describe('material input', () => {
  test('defaults: sort_order 0, active true', () => {
    expect(readMaterialInput({ title: ' A ', type: 'IFRAME', url: 'https://x.example' })).toEqual({
      title: 'A',
      type: 'iframe',
      url: 'https://x.example',
      sort_order: 0,
      active: true,
    })
  })
  test('says no to unknown types, bad urls, empty titles', () => {
    expect('error' in readMaterialInput({ title: 'A', type: 'gif', url: 'https://x.example' })).toBe(true)
    expect('error' in readMaterialInput({ title: 'A', type: 'iframe', url: 'ftp://x.example' })).toBe(true)
    expect('error' in readMaterialInput({ title: '  ', type: 'iframe', url: 'https://x.example' })).toBe(true)
    expect('error' in readMaterialInput(null)).toBe(true)
  })
})

describe('write permission for a room', () => {
  test('only the admin key or that room’s host token may write', async () => {
    const config = { url: 'https://proj.supabase.co', key: 'service-key' }
    const env = { SUPABASE_URL: config.url, SUPABASE_SERVICE_ROLE_KEY: config.key, LIVE_ADMIN_KEY: 'admin-key' }
    const token = 'host-token'
    const hash = await hashToken(token)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([{ host_hash: hash }]), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const req = (headers: Record<string, string>) => new Request('https://x.test/api/media?code=ABCD', { headers })
      expect(await roomPermission(req({ 'x-live-admin-key': 'admin-key' }), env, config, 'ABCD')).toBe(true)
      expect(await roomPermission(req({ 'x-live-host': token }), env, config, 'ABCD')).toBe(true)
      expect(await roomPermission(req({ 'x-live-host': 'wrong-token' }), env, config, 'ABCD')).toBe(false)
      expect(await roomPermission(req({}), env, config, 'ABCD')).toBe(false)
      expect(await roomPermission(req({ 'x-live-host': token }), { ...env, LIVE_ADMIN_KEY: undefined }, config, 'ABCD')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('the phone parses server rows defensively', () => {
  const rows = [
    { id: 'a', title: 'One', type: 'iframe', url: 'https://player.bilibili.com/player.html?bvid=1', sort_order: 20 },
    { id: 'b', title: 'Pics', type: 'image', url: 'https://cdn.example/a.jpg?x=1,2|https://cdn.example/b.jpg', sort_order: 10 },
    { id: 'c', title: 'Bad', type: 'image', url: 'javascript:alert(1)', sort_order: 0 },
    { id: 'd', title: 'Unknown', type: 'ppt', url: 'https://x.example', sort_order: 0 },
    { ID: 'e', title: 'Missing url', type: 'iframe', sort_order: 0 },
    null,
  ]
  const items = parseQaMaterials(rows)
  test('keeps valid rows, sorted, and splits images on |', () => {
    expect(items.map((x) => x.id)).toEqual(['b', 'a'])
    expect(items[0].urls).toEqual(['https://cdn.example/a.jpg?x=1,2', 'https://cdn.example/b.jpg'])
  })
  test('bad rows and non-array payloads never throw', () => {
    expect(items).toHaveLength(2)
    expect(parseQaMaterials('nope')).toEqual([])
    expect(parseQaMaterials(null)).toEqual([])
  })
  test('mascot config drops non-http urls', () => {
    expect(parseMascot({ idle_url: 'https://x/idle.gif', tap_url: 'javascript:alert(1)' })).toEqual({
      idle_url: 'https://x/idle.gif',
      tap_url: null,
    })
    expect(parseMascot({})).toEqual({ idle_url: null, tap_url: null })
    expect(parseMascot('nope')).toEqual({ idle_url: null, tap_url: null })
  })
})

describe('DELETE /api/room', () => {
  const ROOM_ENV = {
    SUPABASE_URL: 'https://proj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    LIVE_ADMIN_KEY: 'admin-key',
  }

  /** Fake Supabase REST + Storage for the delete flow, recording every call. */
  function mockRoom(hostHash: string, opts: { storageFails?: boolean; noSession?: boolean } = {}) {
    const calls: { method: string; url: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        const method = (init?.method ?? 'GET').toUpperCase()
        calls.push({ method, url })
        if (method === 'GET' && url.includes('/rest/v1/live_sessions?code=eq.ABCD&select=host_hash')) {
          return new Response(JSON.stringify([{ host_hash: hostHash }]), { status: 200 })
        }
        if (url.includes('/storage/v1/object/list/room-mascots')) {
          return opts.storageFails ? new Response('nope', { status: 500 }) : new Response(JSON.stringify([{ name: 'idle-1.gif' }]), { status: 200 })
        }
        if (method === 'DELETE' && url.includes('/storage/v1/object/room-mascots')) {
          return opts.storageFails ? new Response('nope', { status: 500 }) : new Response(JSON.stringify([]), { status: 200 })
        }
        if (method === 'DELETE' && url.includes('/rest/v1/live_sessions?code=eq.ABCD')) {
          return new Response(JSON.stringify(opts.noSession ? [] : [{ code: 'ABCD' }]), { status: 200 })
        }
        if (method === 'DELETE' && url.includes('/rest/v1/')) {
          return new Response(JSON.stringify([]), { status: 200 })
        }
        return new Response(JSON.stringify({}), { status: 404 })
      }),
    )
    return calls
  }

  const req = (headers: Record<string, string> = {}, code = 'ABCD') =>
    roomDelete({ request: new Request(`https://x.test/api/room?code=${code}`, { method: 'DELETE', headers }), env: ROOM_ENV })

  test('anonymous and wrong-token requests are rejected and delete nothing', async () => {
    const token = 'host-token'
    const calls = mockRoom(await hashToken(token))
    try {
      expect((await req()).status).toBe(401)
      expect((await req({ 'x-live-host': 'wrong-token' })).status).toBe(403)
      expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('the room host token can delete: children first, the session last, then the room storage prefix', async () => {
    const token = 'host-token'
    const calls = mockRoom(await hashToken(token))
    try {
      const res = await req({ 'x-live-host': token })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; code: string; deleted: Record<string, number>; warnings?: string[] }
      expect(body.ok).toBe(true)
      expect(body.code).toBe('ABCD')
      expect(body.deleted.live_sessions).toBe(1)

      const order = calls
        .filter((c) => c.method === 'DELETE' && c.url.includes('/rest/v1/'))
        .map((c) => /\/rest\/v1\/([a-z_]+)/.exec(c.url)?.[1])
      expect(order).toEqual([
        'live_votes',
        'live_reactions',
        'live_responses',
        'live_questions',
        'live_participants',
        'room_learning_links',
        'room_mascots',
        'live_sessions',
      ])
      // Only the room's own prefix is listed and removed; templates/ is never touched.
      const list = calls.find((c) => c.url.includes('/storage/v1/object/list/room-mascots'))
      expect(list).toBeTruthy()
      expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/storage/v1/object/room-mascots'))).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('the admin key can delete, and a lower-case code is normalised to the room code', async () => {
    mockRoom('irrelevant')
    try {
      const res = await req({ 'x-live-admin-key': 'admin-key' }, 'abcd')
      expect(res.status).toBe(200)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('a Storage failure does not block the database delete; it is reported as a warning', async () => {
    const calls = mockRoom('irrelevant', { storageFails: true })
    try {
      const res = await req({ 'x-live-admin-key': 'admin-key' })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; warnings?: string[] }
      expect(body.ok).toBe(true)
      expect(body.warnings).toContain('storage_cleanup_failed')
      expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/rest/v1/live_sessions'))).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('a room that no longer exists answers 404', async () => {
    mockRoom('irrelevant', { noSession: true })
    try {
      const res = await req({ 'x-live-admin-key': 'admin-key' })
      expect(res.status).toBe(404)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('the code is validated before any lookup (bad code → 400)', async () => {
    mockRoom('irrelevant')
    try {
      const res = await roomDelete({
        request: new Request('https://x.test/api/room?code=ZZZZZ', { method: 'DELETE', headers: { 'x-live-admin-key': 'admin-key' } }),
        env: ROOM_ENV,
      })
      expect(res.status).toBe(400)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
