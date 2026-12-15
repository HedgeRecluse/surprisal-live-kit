/**
 * Shared bits for the room-scoped endpoints (/api/media, /api/mascot): the 4-letter room code, host/admin auth, and
 * the shape of a learning-link row. Everything here runs per request; nothing is read from the environment at module
 * scope.
 */
import { ADMIN_HEADER, HOST_HEADER, hashToken } from './live.js'
import type { LiveConfig, PagesEnv } from './http.js'

/** The same rule as live_sessions.code in 0001. */
export const ROOM_CODE = /^[A-Z]{4}$/
export function cleanRoomCode(raw: string | null | undefined): string | null {
  const code = (raw ?? '').trim().toUpperCase()
  return ROOM_CODE.test(code) ? code : null
}

export const MATERIAL_TYPES = ['iframe', 'mp4', 'image', 'pdf', 'external'] as const
export type MaterialType = (typeof MATERIAL_TYPES)[number]

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export function cleanUuid(raw: unknown): string | null {
  return typeof raw === 'string' && UUID.test(raw.toLowerCase()) ? raw.toLowerCase() : null
}

/**
 * `image` rows may list several images, separated by `|`. A pipe cannot appear in a URL without being percent-encoded,
 * so this never splits a URL that contains a comma (query strings like `?a=1,2` stay intact).
 * Returns the normalised url string, or null when any part is not an http(s) URL.
 */
export function cleanMaterialUrl(type: MaterialType, raw: string): string | null {
  const parts = type === 'image' ? raw.split('|') : [raw]
  const out: string[] = []
  for (const part of parts) {
    const s = part.trim()
    if (!s || s.length > 2000) return null
    try {
      const url = new URL(s)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    } catch {
      return null
    }
    out.push(s)
  }
  return out.length ? out.join('|') : null
}

export type LinkInput = { title: string; type: MaterialType; url: string; sort_order: number; active: boolean }

/** Validate a full learning-link body (POST and PATCH both send every field). */
export function readMaterialInput(body: unknown): LinkInput | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'bad_body' }
  const b = body as Record<string, unknown>
  const title = typeof b.title === 'string' ? b.title.trim() : ''
  if (!title || title.length > 200) return { error: 'bad_title' }
  const type = (typeof b.type === 'string' ? b.type.trim().toLowerCase() : '') as MaterialType
  if (!MATERIAL_TYPES.includes(type)) return { error: 'bad_type' }
  const raw = typeof b.url === 'string' ? b.url.trim() : ''
  const url = cleanMaterialUrl(type, raw)
  if (!url) return { error: 'bad_url' }
  const order = Number(b.sort_order)
  const sort_order = Number.isFinite(order) ? Math.max(0, Math.min(9999, Math.trunc(order))) : 0
  const active = b.active !== false
  return { title, type, url, sort_order, active }
}

export function inputError(value: LinkInput | { error: string }): value is { error: string } {
  return 'error' in value
}

/** Headers that authenticate a Supabase REST or Storage call with the service_role key. Never logged or returned. */
export function restHeaders(config: LiveConfig, extra: Record<string, string> = {}): Record<string, string> {
  return { apikey: config.key, Authorization: `Bearer ${config.key}`, ...extra }
}

/** The Supabase project URL without a trailing slash (so Storage public URLs never get `//`). */
export function projectUrl(config: LiveConfig): string {
  return config.url.replace(/\/+$/, '')
}

/**
 * True when the request may change this room: an admin key (LIVE_ADMIN_KEY, `x-live-admin-key`) or that room's host
 * token (`x-live-host`, the same hash check live.ts uses). Never accepts a code or a participant id alone.
 */
export async function roomPermission(request: Request, env: PagesEnv, config: LiveConfig, code: string): Promise<boolean> {
  if (env.LIVE_ADMIN_KEY && request.headers.get(ADMIN_HEADER) === env.LIVE_ADMIN_KEY) return true
  const token = request.headers.get(HOST_HEADER)
  if (!token) return false
  const res = await fetch(`${projectUrl(config)}/rest/v1/live_sessions?code=eq.${code}&select=host_hash`, {
    headers: restHeaders(config, { Accept: 'application/json' }),
  })
  if (!res.ok) return false
  const rows = (await res.json().catch(() => [])) as { host_hash?: string }[]
  const hostHash = Array.isArray(rows) ? rows[0]?.host_hash : undefined
  return !!hostHash && (await hashToken(token)) === hostHash
}
