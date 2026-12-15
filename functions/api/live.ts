/**
 * /api/live — Surprisal Live Kit, as a Cloudflare Pages Function. Everything is in functions/api/_lib/live.ts; this
 * file picks the store and supplies the request's environment.
 *
 * GET  ?op=state&code=…           the session as every phone sees it (edge-cached 1 s). With the x-live-host header:
 *                                  the host view (deck, results, reactions, held answers, the lobby), uncached.
 * GET  ?op=results&code=…&slide=… self-paced sessions: one slide's results (edge-cached 1 s).
 * GET  ?op=me&code=…&pid=…        one participant's quiz score, rank and streak.
 * GET  ?op=export&code=…          host only: the deck, every result, participants, reactions, the leaderboard, a CSV.
 * GET  ?op=decks                  admin only: the shared deck library.
 * POST ?op=deck-save { id?, deck, by? } / ?op=deck-delete { id }      admin only.
 * POST ?op=create  { deck }       admin only (x-live-admin-key = LIVE_ADMIN_KEY) → { code, hostToken }.
 * POST ?op=join    { code, pid, name }
 * POST ?op=answer  { code, pid, slide, answer }   one answer per person per slide; a quiz answer is final.
 * POST ?op=ask     { code, pid, text }            Q&A, when the deck has a Q&A slide.
 * POST ?op=vote    { code, pid, question, on }
 * POST ?op=react   { code, pid, emoji }
 * POST ?op=control { code, action: goto|accepting|results|timer|end|reopen, index?, on? }   host only.
 * POST ?op=moderate { code, question | entry, answered?, hidden?, approve? }                 host only.
 *
 * Until supabase/migrations/0001_live.sql is applied (and SUPABASE_* are set in Pages) every call answers 503
 * `not_configured`.
 */
import { cors, json, liveConfig, preflight, type PagesContext } from './_lib/http.js'
import { handleLive, supabaseStore } from './_lib/live.js'

/**
 * Pages Functions entry point. `handleLive` speaks fetch's Request → Response; `env` is read here, per request, which
 * is what makes the Supabase client and LIVE_ADMIN_KEY real on Cloudflare, where `process.env` does not exist.
 */
export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context

  // A function must answer the browser's preflight itself; only static assets are served without it.
  if (request.method === 'OPTIONS') return preflight()

  const config = liveConfig(env)
  if (!config) return cors(json({ error: 'not_configured' }, 503))

  try {
    return cors(await handleLive(request, supabaseStore(config.url, config.key), { adminKey: config.adminKey }))
  } catch (e) {
    // A missing table (the migration not applied) lands here as a PostgREST 404.
    console.error('live', e)
    return cors(json({ error: 'unavailable' }, 503))
  }
}
