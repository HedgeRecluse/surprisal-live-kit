/**
 * Small helpers for the API route, shared by every Pages Function.
 *
 * Nothing here reads the environment at module scope: on Cloudflare Pages `env` only exists for the duration of a
 * request, so bindings are read in `liveConfig(env)` when a request arrives.
 */

/** The bindings this app expects. Set them in Pages > Settings > Variables and Secrets (or `wrangler pages secret put`). */
export type PagesEnv = {
  SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  LIVE_ADMIN_KEY?: string
}

/** What Pages passes to `onRequest`. Kept local so the build needs no Workers type package. */
export type PagesContext = { request: Request; env: PagesEnv }

/** Sent on every response, including errors, so the app may also be called from another origin. */
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-live-host, x-live-admin-key',
  'Access-Control-Max-Age': '86400',
}

/** The answer to an OPTIONS preflight: status 200, no body, the CORS headers above. */
export function preflight(): Response {
  return new Response(null, { status: 200, headers: CORS_HEADERS })
}

/** Wrap any response so it carries the CORS headers and keeps the status and headers it came with. */
export function cors(res: Response): Response {
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

export function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  })
}

/** The Supabase connection for this request, or null until the two secrets are set. A store is built per request. */
export type LiveConfig = { url: string; key: string; adminKey?: string }
export function liveConfig(env: PagesEnv): LiveConfig | null {
  const url = env.SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return { url, key, adminKey: env.LIVE_ADMIN_KEY }
}

// Per isolate: each instance keeps its own window, so the limit is a brake, not a wall.
const HITS = new Map<string, number[]>()
export function rateLimited(ip: string, max = 5, windowMs = 60_000): boolean {
  const now = Date.now()
  const recent = (HITS.get(ip) ?? []).filter((t) => now - t < windowMs)
  recent.push(now)
  HITS.set(ip, recent)
  return recent.length > max
}

export function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown'
}
