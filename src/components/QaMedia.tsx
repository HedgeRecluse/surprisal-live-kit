/**
 * Q&A learning materials, fetched at runtime from /api/media (public.qa_materials; see
 * supabase/migrations/0002_qa_materials.sql). Because the list is read per page load, adding or removing a material
 * in the database needs no redeploy.
 *
 * The component renders nothing while loading, when the list is empty, or when the request fails: a missing or
 * broken materials endpoint must never get in the way of the questions themselves.
 */
import { useEffect, useState } from 'react'

type MediaType = 'iframe' | 'mp4' | 'image' | 'pdf' | 'external'
type MediaItem = { id: string; title: string; type: MediaType; urls: string[]; sortOrder: number }

const TYPES: readonly MediaType[] = ['iframe', 'mp4', 'image', 'pdf', 'external']
const TYPE_LABEL: Record<MediaType, string> = { image: '图片', mp4: '视频', iframe: '网页', pdf: 'PDF', external: '外链' }
const TYPE_ICON: Record<MediaType, string> = { image: '🖼️', mp4: '🎬', iframe: '🌐', pdf: '📄', external: '🔗' }

/** Keep http(s) addresses only (absolute, or relative to the site); drop javascript:, data: and anything else. */
function safeUrl(raw: string): string | null {
  try {
    const url = new URL(raw, 'https://example.invalid/')
    return url.protocol === 'http:' || url.protocol === 'https:' ? raw : null
  } catch {
    return null
  }
}

/**
 * Turn whatever /api/media returned into the rows worth showing. Never throws: rows that do not match the shape are
 * skipped, and an unexpected response is an empty list. `url` may be a comma-separated list for `image` rows.
 */
export function parseQaMaterials(data: unknown): MediaItem[] {
  if (!Array.isArray(data)) return []
  const items: MediaItem[] = []
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    if (typeof row.title !== 'string' || typeof row.type !== 'string' || typeof row.url !== 'string') continue
    const title = row.title.trim()
    const type = row.type.trim().toLowerCase()
    if (!title || !TYPES.includes(type as MediaType)) continue
    const urls = (type === 'image' ? row.url.split(',') : [row.url])
      .map((s) => safeUrl(s.trim()))
      .filter((s): s is string => s !== null)
    if (urls.length === 0) continue
    const sortOrder = Number(row.sort_order)
    items.push({
      id: typeof row.id === 'string' && row.id ? row.id : `${title}-${items.length}`,
      title,
      type: type as MediaType,
      urls,
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
    })
  }
  return items.sort((a, b) => a.sortOrder - b.sortOrder)
}

export function QaMedia() {
  const [items, setItems] = useState<MediaItem[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const active = openId === null ? null : (items.find((it) => it.id === openId) ?? null)
  const count = active?.urls.length ?? 0

  // Load once, when the Q&A slide mounts. A failed request (offline, 503, a stale deployment) leaves the list empty.
  useEffect(() => {
    let alive = true
    fetch('/api/media', { headers: { Accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`media ${res.status}`))))
      .then((data) => {
        if (alive) setItems(parseQaMaterials(data))
      })
      .catch(() => {
        if (alive) setItems([])
      })
    return () => {
      alive = false
    }
  }, [])

  // While a modal is open: lock the page behind it, close on Escape, and page images with the arrow keys.
  useEffect(() => {
    if (!active) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenId(null)
      } else if (active.type === 'image' && count > 1) {
        if (e.key === 'ArrowLeft') setPage((p) => Math.max(0, p - 1))
        if (e.key === 'ArrowRight') setPage((p) => Math.min(count - 1, p + 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = before
      window.removeEventListener('keydown', onKey)
    }
  }, [active, count])

  if (items.length === 0) return null

  const openItem = (item: MediaItem) => {
    // External links open in a new tab straight from the button; everything else uses the in-page modal.
    if (item.type === 'external') {
      window.open(item.urls[0], '_blank', 'noopener,noreferrer')
      return
    }
    setPage(0)
    setOpenId(item.id)
  }

  return (
    <>
      <section className="lv-qa-media" aria-label="学习资源">
        <div className="lv-qa-media-heading">学习资源</div>
        <div className="lv-qa-media-list">
          {items.map((item) => (
            <button key={item.id} type="button" className="lv-qa-media-btn" onClick={() => openItem(item)}>
              <span className="lv-qa-media-icon" aria-hidden>
                {TYPE_ICON[item.type]}
              </span>
              <span className="lv-qa-media-title">{item.title}</span>
              <span className="lv-qa-media-kind">{TYPE_LABEL[item.type]}</span>
            </button>
          ))}
        </div>
      </section>

      {active && (
        <div className="lv-qa-modal" role="dialog" aria-modal="true" aria-label={active.title}>
          <div className="lv-qa-modal-panel">
            <header className="lv-qa-modal-head">
              <div>
                <div className="lv-qa-modal-kicker">{TYPE_LABEL[active.type]}</div>
                <h2 className="lv-qa-modal-title">{active.title}</h2>
              </div>
              <button type="button" className="lv-qa-modal-close" aria-label="关闭" autoFocus onClick={() => setOpenId(null)}>
                ✕
              </button>
            </header>

            <div className="lv-qa-modal-body">
              {active.type === 'image' && <img className="lv-qa-modal-img" src={active.urls[page] ?? active.urls[0]} alt={active.title} />}
              {active.type === 'mp4' && <video className="lv-qa-modal-video" src={active.urls[0]} controls playsInline />}
              {active.type === 'iframe' && (
                <div className="lv-qa-embed">
                  <iframe
                    className="lv-qa-modal-frame"
                    src={active.urls[0]}
                    title={active.title}
                    allowFullScreen
                    allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                  <a className="lv-qa-embed-fallback" href={active.urls[0]} target="_blank" rel="noopener noreferrer">
                    若无法加载，点此在新标签页打开 ↗
                  </a>
                </div>
              )}
              {active.type === 'pdf' && (
                <div className="lv-qa-embed">
                  <iframe className="lv-qa-modal-frame lv-qa-pdf-frame" src={active.urls[0]} title={active.title} />
                  <a className="lv-qa-embed-fallback" href={active.urls[0]} target="_blank" rel="noopener noreferrer">
                    若无法加载，点此在新标签页打开 ↗
                  </a>
                </div>
              )}
            </div>

            {active.type === 'image' && count > 1 && (
              <footer className="lv-qa-modal-nav">
                <button
                  type="button"
                  className="lv-qa-navbtn"
                  disabled={page <= 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  ← 上一张
                </button>
                <span className="lv-qa-pagenum" aria-live="polite">
                  {page + 1} / {count}
                </span>
                <button
                  type="button"
                  className="lv-qa-navbtn"
                  disabled={page >= count - 1}
                  onClick={() => setPage((p) => Math.min(count - 1, p + 1))}
                >
                  下一张 →
                </button>
              </footer>
            )}
          </div>
        </div>
      )}
    </>
  )
}
