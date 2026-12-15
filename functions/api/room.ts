/**
 * /api/room — delete one live room and everything bound to it.
 *
 *   DELETE /api/room?code=ABCD   (host token for that room, or LIVE_ADMIN_KEY)
 *
 * Order of deletion follows the foreign keys in supabase/migrations/0001_live.sql (children first, the session last):
 * live_votes → live_reactions → live_responses → live_questions → live_participants → room_learning_links →
 * room_mascots → live_sessions. Shared data is never touched: live_decks, qa_materials, mascot_templates and the
 * Storage objects under templates/ stay.
 *
 * Storage files of the room are listed and removed under the `{code}/` prefix with the service_role key. A Storage
 * failure does not block the database deletion: it is reported in `warnings` (and logged) instead.
 *
 * Response: { ok: true, code, deleted: { <table>: <rows deleted>, ... }, warnings?: string[] }
 */
import { cors, json, liveConfig, preflight, type LiveConfig, type PagesContext } from './_lib/http.js'
import { ADMIN_HEADER, HOST_HEADER } from './_lib/live.js'
import { cleanRoomCode, projectUrl, restHeaders, roomPermission } from './_lib/room.js'

const BUCKET = 'room-mascots'

type Deletion = { table: string; filter: (code: string) => string; optional?: boolean }

/** Child tables, children before parents. The two room_* tables come from 0003/0004 and are optional until applied. */
const CHILD_DELETIONS: Deletion[] = [
  { table: 'live_votes', filter: (code) => `session_code=eq.${code}` },
  { table: 'live_reactions', filter: (code) => `session_code=eq.${code}` },
  { table: 'live_responses', filter: (code) => `session_code=eq.${code}` },
  { table: 'live_questions', filter: (code) => `session_code=eq.${code}` },
  { table: 'live_participants', filter: (code) => `session_code=eq.${code}` },
  { table: 'room_learning_links', filter: (code) => `room_code=eq.${code}`, optional: true },
  { table: 'room_mascots', filter: (code) => `room_code=eq.${code}`, optional: true },
]

function fail(status: number, error: string): Response {
  return cors(json({ error }, status))
}

/** DELETE matching rows and report how many the database returned. Missing optional tables count as 0. */
async function deleteRows(config: LiveConfig, table: string, filter: string, optional = false): Promise<number> {
  const res = await fetch(`${projectUrl(config)}/rest/v1/${table}?${filter}`, {
    method: 'DELETE',
    headers: restHeaders(config, { Prefer: 'return=representation', Accept: 'application/json' }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const missingTable =
      optional &&
      res.status === 404 &&
      (text.includes('42P01') || text.includes('PGRST205') || /does not exist|schema cache/i.test(text))
    if (missingTable) {
      console.error('room delete: optional table missing', table)
      return 0
    }
    throw new Error(`delete ${table} ${res.status}`)
  }
  const rows = (await res.json().catch(() => [])) as unknown
  return Array.isArray(rows) ? rows.length : 0
}

/**
 * Remove every object under `{code}/` in the public bucket. Only the immediate children are expected (that is how
 * /api/mascot writes: {code}/idle-<timestamp>.gif, {code}/tap-<timestamp>.gif). `templates/` never matches the prefix.
 * Always resolves: failures become a warning so the database cleanup still stands.
 */
async function clearRoomStorage(config: LiveConfig, code: string): Promise<string[]> {
  const base = projectUrl(config)
  try {
    const names: string[] = []
    for (let offset = 0; offset < 100_000; offset += 1000) {
      const res = await fetch(`${base}/storage/v1/object/list/${BUCKET}`, {
        method: 'POST',
        headers: restHeaders(config, { 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify({ prefix: `${code}/`, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
      })
      if (!res.ok) throw new Error(`storage list ${res.status}`)
      const rows = (await res.json()) as unknown
      if (!Array.isArray(rows)) throw new Error('storage list shape')
      for (const row of rows) {
        const name = row && typeof row === 'object' ? (row as { name?: unknown }).name : null
        // Immediate files only: a nested folder is not something /api/mascot writes.
        if (typeof name === 'string' && name && !name.includes('/')) names.push(name)
      }
      if (rows.length < 1000) break
    }
    if (names.length) {
      const res = await fetch(`${base}/storage/v1/object/${BUCKET}`, {
        method: 'DELETE',
        headers: restHeaders(config, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prefixes: names.map((name) => `${code}/${name}`) }),
      })
      if (!res.ok) throw new Error(`storage delete ${res.status}`)
    }
    return []
  } catch (e) {
    console.error('room storage cleanup', e)
    return ['storage_cleanup_failed']
  }
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context

  if (request.method === 'OPTIONS') return preflight()

  const config = liveConfig(env)
  if (!config) return fail(503, 'not_configured')
  if (request.method !== 'DELETE') return fail(405, 'method_not_allowed')

  const url = new URL(request.url, 'http://localhost')
  const code = cleanRoomCode(url.searchParams.get('code'))
  if (!code) return fail(400, 'bad_code')

  // Same check as the other room endpoints: admin key, or that room's host token against live_sessions.host_hash.
  let allowed = false
  try {
    allowed = await roomPermission(request, env, config, code)
  } catch (e) {
    console.error('room auth', e)
    return fail(500, 'unavailable')
  }
  if (!allowed) {
    const sentCredentials = request.headers.has(HOST_HEADER) || request.headers.has(ADMIN_HEADER)
    return fail(sentCredentials ? 403 : 401, sentCredentials ? 'forbidden' : 'unauthorized')
  }

  try {
    const deleted: Record<string, number> = {}
    for (const { table, filter, optional } of CHILD_DELETIONS) {
      deleted[table] = await deleteRows(config, table, filter(code), optional)
    }
    // The session goes last; its foreign keys (and the explicit child deletes above) tie the rest to it.
    deleted.live_sessions = await deleteRows(config, 'live_sessions', `code=eq.${code}`)

    // Storage is best-effort and never turns a completed database deletion into an error.
    const warnings = await clearRoomStorage(config, code)
    if (deleted.live_sessions === 0) return fail(404, 'not_found')

    return cors(json({ ok: true, code, deleted, ...(warnings.length ? { warnings } : {}) }, 200))
  } catch (e) {
    console.error('room delete', e)
    return fail(500, 'unavailable')
  }
}
