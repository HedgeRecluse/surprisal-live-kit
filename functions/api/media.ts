/**
 * /api/media — the learning materials shown on the phone, bound to one live room (4-letter code).
 *
 *   GET    /api/media?code=ABCD            active materials of that room, sorted; `[]` when none (never a global list)
 *   POST   /api/media?code=ABCD            create one (host/admin); body { title, type, url, sort_order, active }
 *   PATCH  /api/media?code=ABCD            update one (host/admin); body { id, title, type, url, sort_order, active }
 *   DELETE /api/media?code=ABCD&id=<uuid>  remove one (host/admin)
 *
 * Rows live in public.room_learning_links (supabase/migrations/0003_room_learning_links.sql), read and written with
 * the service_role key through PostgREST. The old global public.qa_materials is never consulted here.
 */
import { cors, json, liveConfig, preflight, type PagesContext } from './_lib/http.js'
import {
  cleanRoomCode,
  cleanUuid,
  inputError,
  readMaterialInput,
  restHeaders,
  roomPermission,
  projectUrl,
} from './_lib/room.js'

const FIELDS = 'id,title,type,url,sort_order,active,created_at'

function fail(status: number, error: string): Response {
  return cors(json({ error }, status))
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context

  if (request.method === 'OPTIONS') return preflight()

  const config = liveConfig(env)
  if (!config) return fail(503, 'not_configured')

  const url = new URL(request.url, 'http://localhost')
  const code = cleanRoomCode(url.searchParams.get('code'))
  const base = projectUrl(config)

  // ---------------------------------------------------------------- read
  if (request.method === 'GET') {
    if (!code) return cors(json([], 200))
    try {
      const res = await fetch(
        `${base}/rest/v1/room_learning_links?room_code=eq.${code}&active=eq.true&select=${FIELDS}&order=sort_order.asc,created_at.asc`,
        { headers: restHeaders(config, { Accept: 'application/json' }) },
      )
      if (!res.ok) {
        console.error('media', res.status)
        return fail(500, 'unavailable')
      }
      const rows = (await res.json().catch(() => [])) as unknown
      return cors(json(Array.isArray(rows) ? rows : [], 200))
    } catch (e) {
      console.error('media', e)
      return fail(500, 'unavailable')
    }
  }

  // ---------------------------------------------------------------- write
  if (request.method !== 'POST' && request.method !== 'PATCH' && request.method !== 'DELETE') {
    return fail(405, 'method_not_allowed')
  }
  if (!code) return fail(400, 'bad_code')

  let allowed = false
  try {
    allowed = await roomPermission(request, env, config, code)
  } catch (e) {
    console.error('media auth', e)
    return fail(500, 'unavailable')
  }
  if (!allowed) return fail(403, 'forbidden')

  try {
    if (request.method === 'DELETE') {
      const id = cleanUuid(url.searchParams.get('id'))
      if (!id) return fail(400, 'bad_id')
      const res = await fetch(`${base}/rest/v1/room_learning_links?id=eq.${id}&room_code=eq.${code}`, {
        method: 'DELETE',
        headers: restHeaders(config, { Prefer: 'return=representation', Accept: 'application/json' }),
      })
      if (!res.ok) {
        console.error('media delete', res.status)
        return fail(500, 'unavailable')
      }
      const rows = (await res.json().catch(() => [])) as unknown
      if (!Array.isArray(rows) || rows.length === 0) return fail(404, 'not_found')
      return cors(json({ ok: true, id }, 200))
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return fail(400, 'bad_body')
    }
    const input = readMaterialInput(body)
    if (inputError(input)) return fail(400, input.error)

    if (request.method === 'POST') {
      const res = await fetch(`${base}/rest/v1/room_learning_links`, {
        method: 'POST',
        headers: restHeaders(config, { 'Content-Type': 'application/json', Prefer: 'return=representation', Accept: 'application/json' }),
        body: JSON.stringify({ room_code: code, ...input }),
      })
      if (!res.ok) {
        console.error('media insert', res.status)
        return fail(500, 'unavailable')
      }
      const rows = (await res.json().catch(() => [])) as unknown
      return cors(json(Array.isArray(rows) && rows[0] ? rows[0] : input, 201))
    }

    // PATCH
    const id = cleanUuid((body as Record<string, unknown> | null)?.id)
    if (!id) return fail(400, 'bad_id')
    const res = await fetch(`${base}/rest/v1/room_learning_links?id=eq.${id}&room_code=eq.${code}`, {
      method: 'PATCH',
      headers: restHeaders(config, { 'Content-Type': 'application/json', Prefer: 'return=representation', Accept: 'application/json' }),
      body: JSON.stringify(input),
    })
    if (!res.ok) {
      console.error('media patch', res.status)
      return fail(500, 'unavailable')
    }
    const rows = (await res.json().catch(() => [])) as unknown
    if (!Array.isArray(rows) || rows.length === 0) return fail(404, 'not_found')
    return cors(json(rows[0], 200))
  } catch (e) {
    // Network failure or a malformed response: never leak the key, just say the list is unavailable.
    console.error('media', e)
    return fail(500, 'unavailable')
  }
}
