// npm test — the room-scoped validation shared by /api/media and /api/mascot, and the phone's own parsing of it.
import { describe, expect, test, vi } from 'vitest'
import { cleanMaterialUrl, cleanRoomCode, cleanUuid, readMaterialInput, roomPermission } from './room'
import { hashToken } from './live'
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
