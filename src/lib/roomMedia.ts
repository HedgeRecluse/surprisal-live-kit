/** The host's client for the room-scoped endpoints: /api/media (learning links) and /api/mascot (floating mascot). */

export type MediaType = 'iframe' | 'mp4' | 'image' | 'pdf' | 'external'

export type RoomLink = {
  id: string
  title: string
  type: MediaType
  url: string
  sort_order: number
  active: boolean
  created_at?: string
}

export type LinkDraft = { id?: string; title: string; type: MediaType; url: string; sort_order: number; active: boolean }

export type MascotConfig = { room_code?: string; idle_url?: string | null; tap_url?: string | null }
export type MascotTemplate = { id: string; name: string; idle_url?: string | null; tap_url?: string | null }
export type DeleteRoomResult = { ok: true; code: string; deleted: Record<string, number>; warnings?: string[] }

export class RoomApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

/** Human-readable text for the errors the room endpoints return. */
export function roomErrorText(e: unknown): string {
  if (!(e instanceof RoomApiError)) return '请求失败，请稍后重试。'
  switch (e.code) {
    case 'unauthorized':
      return '没有主持人凭据：无法删除这个房间。'
    case 'forbidden':
      return '没有权限：这个房间的主持人凭据无效。'
    case 'not_found':
      return '房间已不存在。'
    case 'not_configured':
      return '服务端还没有配置 Supabase。'
    case 'bad_url':
      return '地址必须是 http/https 链接。'
    case 'bad_type':
      return '只支持 GIF / WebP / PNG（不接受 SVG）。'
    case 'too_large':
      return '文件必须小于 5MB（建议小于 2MB）。'
    case 'no_file':
    case 'no_mascot':
      return '请先选择要上传的文件（或当前房间还没有悬浮球）。'
    case 'media_missing':
      return '模板对应的图片文件已不存在，请重新保存模板。'
    case 'bad_code':
      return '房间代码无效。'
    default:
      return `请求失败（${e.status} ${e.code}）。`
  }
}

function hostHeaders(token: string, jsonContent = true): Record<string, string> {
  return { 'x-live-host': token, ...(jsonContent ? { 'Content-Type': 'application/json' } : {}) }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const data = (await res.json().catch(() => null)) as unknown
  if (!res.ok) {
    const error = data && typeof data === 'object' ? (data as { error?: unknown }).error : null
    throw new RoomApiError(res.status, typeof error === 'string' ? error : 'request_failed')
  }
  return data as T
}

const q = (code: string) => `?code=${encodeURIComponent(code)}`

// ---------------------------------------------------------------- learning links

export function listRoomMedia(code: string): Promise<RoomLink[]> {
  return request<RoomLink[]>(`/api/media${q(code)}`, { cache: 'no-store' })
}

export function saveRoomMedia(code: string, token: string, draft: LinkDraft): Promise<RoomLink> {
  return request<RoomLink>(`/api/media${q(code)}`, {
    method: draft.id ? 'PATCH' : 'POST',
    headers: hostHeaders(token),
    body: JSON.stringify(draft),
  })
}

export function deleteRoomMedia(code: string, token: string, id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(`/api/media${q(code)}&id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: hostHeaders(token, false),
  })
}

// ---------------------------------------------------------------- mascot

export function getRoomMascot(code: string): Promise<MascotConfig> {
  return request<MascotConfig>(`/api/mascot${q(code)}`, { cache: 'no-store' })
}

export function uploadRoomMascot(code: string, token: string, files: { idle?: File; tap?: File }): Promise<MascotConfig> {
  const form = new FormData()
  if (files.idle) form.append('idle', files.idle)
  if (files.tap) form.append('tap', files.tap)
  return request<MascotConfig>(`/api/mascot${q(code)}`, { method: 'POST', headers: hostHeaders(token, false), body: form })
}

export function clearRoomMascot(code: string, token: string): Promise<MascotConfig> {
  return request<MascotConfig>(`/api/mascot${q(code)}`, { method: 'DELETE', headers: hostHeaders(token, false) })
}

export function listMascotTemplates(): Promise<MascotTemplate[]> {
  return request<MascotTemplate[]>('/api/mascot?templates=1', { cache: 'no-store' })
}

export function saveMascotTemplate(code: string, token: string, name: string): Promise<MascotTemplate> {
  return request<MascotTemplate>(`/api/mascot${q(code)}&template=save`, {
    method: 'POST',
    headers: hostHeaders(token),
    body: JSON.stringify({ name }),
  })
}

export function applyMascotTemplate(code: string, token: string, id: string): Promise<MascotConfig> {
  return request<MascotConfig>(`/api/mascot${q(code)}&template=apply`, {
    method: 'POST',
    headers: hostHeaders(token),
    body: JSON.stringify({ id }),
  })
}

// ---------------------------------------------------------------- room

/** Delete this room and all its data (voting, word clouds, Q&A, learning links, mascot files). Host/admin only. */
export function deleteRoom(code: string, token: string): Promise<DeleteRoomResult> {
  return request<DeleteRoomResult>(`/api/room${q(code)}`, { method: 'DELETE', headers: hostHeaders(token, false) })
}
