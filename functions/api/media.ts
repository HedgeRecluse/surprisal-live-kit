/**
 * /api/media — the learning materials shown on the phone's Q&A slide.
 *
 * GET only. Reads public.qa_materials (supabase/migrations/0002_qa_materials.sql) through PostgREST with the
 * service_role key, active rows only, ordered by sort_order then created_at. The response is a plain JSON array:
 *
 *   [{ id, title, type, url, sort_order }]     type: iframe | mp4 | image | pdf | external
 *
 * The list is fetched at request time, so adding a link in the database needs no redeploy. Until SUPABASE_* are set
 * this answers 503 `not_configured`.
 */
import { cors, json, liveConfig, preflight, type PagesContext } from './_lib/http.js'

const FIELDS = 'id,title,type,url,sort_order'

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context

  if (request.method === 'OPTIONS') return preflight()
  if (request.method !== 'GET') return cors(json({ error: 'method_not_allowed' }, 405))

  // Read the bindings per request: on Pages `env` does not exist at module scope.
  const config = liveConfig(env)
  if (!config) return cors(json({ error: 'not_configured' }, 503))

  try {
    const query = `${config.url}/rest/v1/qa_materials?active=eq.true&select=${FIELDS}&order=sort_order.asc,created_at.asc`
    const res = await fetch(query, {
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        Accept: 'application/json',
      },
    })
    if (!res.ok) {
      console.error('media', res.status)
      return cors(json({ error: 'unavailable' }, 500))
    }
    const rows = (await res.json()) as unknown
    return cors(json(Array.isArray(rows) ? rows : [], 200))
  } catch (e) {
    // Network failure or a malformed response: never leak the key, just say the list is unavailable.
    console.error('media', e)
    return cors(json({ error: 'unavailable' }, 500))
  }
}
