/**
 * /api/mascot — the floating learning mascot of one live room (4-letter code).
 *
 *   GET    /api/mascot?code=ABCD                 { room_code, idle_url, tap_url } or {} when unset
 *   GET    /api/mascot?templates=1               the reusable mascot templates
 *   POST   /api/mascot?code=ABCD                 multipart upload, fields `idle` and/or `tap` (host/admin)
 *   POST   /api/mascot?code=ABCD&template=save   JSON { name }: copy this room's GIFs into mascot_templates
 *   POST   /api/mascot?code=ABCD&template=apply  JSON { id }: copy a template's GIFs into this room
 *   DELETE /api/mascot?code=ABCD                 clear this room's mascot (host/admin)
 *
 * Images go to the public `room-mascots` Storage bucket under <room_code>/idle-<timestamp>.<ext> and are served by
 * public URL. Only image/gif, image/webp and image/png are accepted (svg is refused), each under 5MB, and the bytes
 * are sniffed so a file's declared type cannot lie. Writes use the service_role key and are never echoed or logged.
 */
import { cors, json, liveConfig, preflight, type LiveConfig, type PagesContext } from './_lib/http.js'
import { cleanRoomCode, cleanUuid, projectUrl, restHeaders, roomPermission } from './_lib/room.js'

const BUCKET = 'room-mascots'
const MAX_BYTES = 5 * 1024 * 1024
const MIME_EXT: Record<string, string> = { 'image/gif': 'gif', 'image/webp': 'webp', 'image/png': 'png' }

type MascotRow = { room_code?: string; idle_url?: string | null; tap_url?: string | null }
type TemplateRow = { id: string; name: string; idle_url?: string | null; tap_url?: string | null; created_at?: string }

class MediaError extends Error {
  code: string
  status: number
  constructor(code: string, status: number) {
    super(code)
    this.code = code
    this.status = status
  }
}

function fail(status: number, error: string): Response {
  return cors(json({ error }, status))
}

function publicPrefix(config: LiveConfig): string {
  return `${projectUrl(config)}/storage/v1/object/public/${BUCKET}/`
}

/** The real type of the bytes, so a renamed file cannot pass as an image. */
function sniff(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf.slice(0, 12))
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  return null
}

function extOf(url: string): string | null {
  const m = /\.(gif|webp|png)(?:[?#]|$)/i.exec(url)
  return m ? m[1].toLowerCase() : null
}

// ---------------------------------------------------------------- Supabase REST

async function readMascot(config: LiveConfig, code: string): Promise<MascotRow | null> {
  const res = await fetch(`${projectUrl(config)}/rest/v1/room_mascots?room_code=eq.${code}&select=room_code,idle_url,tap_url`, {
    headers: restHeaders(config, { Accept: 'application/json' }),
  })
  if (!res.ok) throw new MediaError('unavailable', 500)
  const rows = (await res.json().catch(() => [])) as MascotRow[]
  return Array.isArray(rows) ? (rows[0] ?? null) : null
}

async function writeMascot(config: LiveConfig, code: string, idle: string | null, tap: string | null): Promise<MascotRow> {
  const res = await fetch(`${projectUrl(config)}/rest/v1/room_mascots?on_conflict=room_code`, {
    method: 'POST',
    headers: restHeaders(config, {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
      Accept: 'application/json',
    }),
    body: JSON.stringify({ room_code: code, idle_url: idle, tap_url: tap, updated_at: new Date().toISOString() }),
  })
  if (!res.ok) throw new MediaError('unavailable', 500)
  const rows = (await res.json().catch(() => [])) as MascotRow[]
  return rows[0] ?? { room_code: code, idle_url: idle, tap_url: tap }
}

// ---------------------------------------------------------------- Storage

async function uploadObject(config: LiveConfig, path: string, data: ArrayBuffer, contentType: string): Promise<string> {
  const res = await fetch(`${projectUrl(config)}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: restHeaders(config, { 'Content-Type': contentType }),
    body: data,
  })
  if (!res.ok) throw new MediaError('upload_failed', 500)
  return `${publicPrefix(config)}${path}`
}

/** Best-effort removal of one object. Only objects inside this bucket are touched, and failures are ignored. */
async function deleteObject(config: LiveConfig, url: string | null | undefined): Promise<void> {
  if (!url) return
  const prefix = publicPrefix(config)
  if (!url.startsWith(prefix)) return
  const path = url.slice(prefix.length)
  if (!path || path.includes('..')) return
  try {
    await fetch(`${projectUrl(config)}/storage/v1/object/${BUCKET}`, {
      method: 'DELETE',
      headers: restHeaders(config, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: [path] }),
    })
  } catch {
    /* best effort: an orphan file is better than a failed save */
  }
}

/** Copy one object inside the bucket (room → template, or template → room). Fails when the source is gone. */
async function copyObject(config: LiveConfig, sourceUrl: string, destWithoutExt: string): Promise<string> {
  if (!sourceUrl.startsWith(publicPrefix(config))) throw new MediaError('media_missing', 409)
  const res = await fetch(sourceUrl, { cache: 'no-store' })
  if (!res.ok) throw new MediaError('media_missing', 409)
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const ext = MIME_EXT[type] ?? extOf(sourceUrl)
  if (!ext) throw new MediaError('media_missing', 409)
  const data = await res.arrayBuffer()
  if (!data.byteLength) throw new MediaError('media_missing', 409)
  if (data.byteLength >= MAX_BYTES) throw new MediaError('too_large', 413)
  return uploadObject(config, `${destWithoutExt}.${ext}`, data, MIME_EXT[type] ? type : `image/${ext === 'jpg' ? 'jpeg' : ext}`)
}

// ---------------------------------------------------------------- templates

async function listTemplates(config: LiveConfig): Promise<TemplateRow[]> {
  const res = await fetch(`${projectUrl(config)}/rest/v1/mascot_templates?select=id,name,idle_url,tap_url&order=created_at.desc`, {
    headers: restHeaders(config, { Accept: 'application/json' }),
  })
  if (!res.ok) throw new MediaError('unavailable', 500)
  const rows = (await res.json().catch(() => [])) as TemplateRow[]
  return Array.isArray(rows) ? rows : []
}

async function saveTemplate(config: LiveConfig, code: string, body: unknown): Promise<Response> {
  const name = typeof (body as Record<string, unknown> | null)?.name === 'string' ? ((body as Record<string, unknown>).name as string).trim() : ''
  if (!name || name.length > 80) throw new MediaError('bad_name', 400)
  const current = await readMascot(config, code)
  if (!current || (!current.idle_url && !current.tap_url)) throw new MediaError('no_mascot', 400)

  const id = crypto.randomUUID()
  const ts = Date.now()
  let idle: string | null = null
  let tap: string | null = null
  try {
    if (current.idle_url) idle = await copyObject(config, current.idle_url, `templates/${id}/idle-${ts}`)
    if (current.tap_url) tap = await copyObject(config, current.tap_url, `templates/${id}/tap-${ts}`)
    const res = await fetch(`${projectUrl(config)}/rest/v1/mascot_templates`, {
      method: 'POST',
      headers: restHeaders(config, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        Accept: 'application/json',
      }),
      body: JSON.stringify({ id, name, idle_url: idle, tap_url: tap }),
    })
    if (!res.ok) throw new MediaError('unavailable', 500)
    const rows = (await res.json().catch(() => [])) as TemplateRow[]
    return cors(json(rows[0] ?? { id, name, idle_url: idle, tap_url: tap }, 201))
  } catch (e) {
    // Do not leave copied files behind when the template row could not be saved.
    await deleteObject(config, idle)
    await deleteObject(config, tap)
    throw e
  }
}

async function applyTemplate(config: LiveConfig, code: string, body: unknown): Promise<Response> {
  const id = cleanUuid((body as Record<string, unknown> | null)?.id)
  if (!id) throw new MediaError('bad_id', 400)
  const res = await fetch(`${projectUrl(config)}/rest/v1/mascot_templates?id=eq.${id}&select=id,name,idle_url,tap_url`, {
    headers: restHeaders(config, { Accept: 'application/json' }),
  })
  if (!res.ok) throw new MediaError('unavailable', 500)
  const rows = (await res.json().catch(() => [])) as TemplateRow[]
  const template = rows[0]
  if (!template) throw new MediaError('not_found', 404)
  if (!template.idle_url && !template.tap_url) throw new MediaError('media_missing', 409)

  const current = await readMascot(config, code)
  const ts = Date.now()
  let idle: string | null = null
  let tap: string | null = null
  try {
    if (template.idle_url) idle = await copyObject(config, template.idle_url, `${code}/idle-${ts}`)
    if (template.tap_url) tap = await copyObject(config, template.tap_url, `${code}/tap-${ts}`)
    const saved = await writeMascot(config, code, idle, tap)
    // The room now points at the copies: drop the files it used before (never the template's own files).
    await deleteObject(config, current?.idle_url)
    await deleteObject(config, current?.tap_url)
    return cors(json({ room_code: saved.room_code ?? code, idle_url: saved.idle_url ?? idle, tap_url: saved.tap_url ?? tap }, 200))
  } catch (e) {
    await deleteObject(config, idle)
    await deleteObject(config, tap)
    throw e
  }
}

// ---------------------------------------------------------------- endpoint

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context

  if (request.method === 'OPTIONS') return preflight()

  const config = liveConfig(env)
  if (!config) return fail(503, 'not_configured')

  const url = new URL(request.url, 'http://localhost')
  const code = cleanRoomCode(url.searchParams.get('code'))

  try {
    // ---------------------------------------------------------------- read
    if (request.method === 'GET') {
      if (url.searchParams.get('templates') === '1') {
        const templates = await listTemplates(config)
        return cors(json(templates, 200))
      }
      if (!code) return cors(json({}, 200))
      const row = await readMascot(config, code)
      return cors(json(row ? { room_code: row.room_code, idle_url: row.idle_url ?? null, tap_url: row.tap_url ?? null } : {}, 200))
    }

    if (request.method !== 'POST' && request.method !== 'DELETE') return fail(405, 'method_not_allowed')
    if (!code) return fail(400, 'bad_code')

    let allowed = false
    try {
      allowed = await roomPermission(request, env, config, code)
    } catch (e) {
      console.error('mascot auth', e)
      return fail(500, 'unavailable')
    }
    if (!allowed) return fail(403, 'forbidden')

    // ---------------------------------------------------------------- delete (clear room config)
    if (request.method === 'DELETE') {
      const current = await readMascot(config, code)
      if (current) {
        await deleteObject(config, current.idle_url)
        await deleteObject(config, current.tap_url)
        const res = await fetch(`${projectUrl(config)}/rest/v1/room_mascots?room_code=eq.${code}`, {
          method: 'DELETE',
          headers: restHeaders(config, { Prefer: 'return=minimal' }),
        })
        if (!res.ok) throw new MediaError('unavailable', 500)
      }
      return cors(json({ room_code: code, idle_url: null, tap_url: null }, 200))
    }

    // ---------------------------------------------------------------- template save / apply
    const template = url.searchParams.get('template')
    if (template === 'save' || template === 'apply') {
      let body: unknown
      try {
        body = await request.json()
      } catch {
        return fail(400, 'bad_body')
      }
      return template === 'save' ? await saveTemplate(config, code, body) : await applyTemplate(config, code, body)
    }

    // ---------------------------------------------------------------- upload (multipart)
    const current = await readMascot(config, code)
    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return fail(400, 'bad_form')
    }

    let idle: string | undefined
    let tap: string | undefined
    try {
      for (const kind of ['idle', 'tap'] as const) {
        const value = form.get(kind)
        if (value === null || value === '') continue
        if (typeof value === 'string') throw new MediaError('bad_file', 400)
        const file = value as File
        if (file.size === 0) continue
        if (file.size >= MAX_BYTES) throw new MediaError('too_large', 413)
        const mime = (file.type || '').toLowerCase()
        if (!MIME_EXT[mime]) throw new MediaError('bad_type', 415)
        const data = await file.arrayBuffer()
        if (data.byteLength >= MAX_BYTES) throw new MediaError('too_large', 413)
        if (sniff(data) !== mime) throw new MediaError('bad_type', 415)
        const stored = await uploadObject(config, `${code}/${kind}-${Date.now()}.${MIME_EXT[mime]}`, data, mime)
        if (kind === 'idle') idle = stored
        else tap = stored
      }
      if (idle === undefined && tap === undefined) throw new MediaError('no_file', 400)

      const saved = await writeMascot(config, code, idle ?? current?.idle_url ?? null, tap ?? current?.tap_url ?? null)
      // Only now that the row points at the new files, remove the ones they replaced.
      if (idle !== undefined) await deleteObject(config, current?.idle_url)
      if (tap !== undefined) await deleteObject(config, current?.tap_url)
      return cors(json({ room_code: saved.room_code ?? code, idle_url: saved.idle_url ?? idle ?? null, tap_url: saved.tap_url ?? tap ?? null }, 200))
    } catch (e) {
      // A failed upload or database write leaves no half-saved files behind.
      if (idle !== undefined) await deleteObject(config, idle)
      if (tap !== undefined) await deleteObject(config, tap)
      throw e
    }
  } catch (e) {
    if (e instanceof MediaError) return fail(e.status, e.code)
    // Network failure or a malformed response: never leak the key.
    console.error('mascot', e)
    return fail(500, 'unavailable')
  }
}
