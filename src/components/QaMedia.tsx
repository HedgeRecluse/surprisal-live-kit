/**
 * Q&A learning resources: an in-page viewer for the phone during a Q&A slide.
 *
 * The list is build-time configuration, read from `VITE_QA_MEDIA`:
 *
 *   标题|类型|地址;标题|类型|地址
 *
 * Types: image (the address may list several comma-separated URLs), mp4, iframe, pdf. Empty entries and entries
 * that do not parse are skipped, and nothing renders when the variable is unset.
 */
import { useEffect, useState } from 'react'

type MediaKind = 'image' | 'mp4' | 'iframe' | 'pdf'
type MediaItem = { title: string; kind: MediaKind; urls: string[] }

const KINDS: readonly MediaKind[] = ['image', 'mp4', 'iframe', 'pdf']
const KIND_LABEL: Record<MediaKind, string> = { image: '图片', mp4: '视频', iframe: '网页', pdf: 'PDF' }
const KIND_ICON: Record<MediaKind, string> = { image: '🖼️', mp4: '🎬', iframe: '🌐', pdf: '📄' }

/** Keep http(s) addresses only (absolute, or relative to the site); drop javascript:, data: and anything else. */
function safeUrl(raw: string): string | null {
  try {
    const url = new URL(raw, 'https://example.invalid/')
    return url.protocol === 'http:' || url.protocol === 'https:' ? raw : null
  } catch {
    return null
  }
}

/** Split `VITE_QA_MEDIA` into the entries worth showing. Never throws: bad entries are simply ignored. */
export function parseQaMedia(raw: string | undefined): MediaItem[] {
  const items: MediaItem[] = []
  if (!raw) return items
  for (const entry of raw.split(';')) {
    const parts = entry.split('|').map((s) => s.trim())
    if (parts.length !== 3) continue
    const [title, type, address] = parts
    const kind = type.toLowerCase() as MediaKind
    if (!title || !address || !KINDS.includes(kind)) continue
    const urls = (kind === 'image' ? address.split(',') : [address])
      .map((s) => safeUrl(s.trim()))
      .filter((s): s is string => s !== null)
    if (urls.length === 0) continue
    items.push({ title, kind, urls })
  }
  return items
}

/** Build-time configuration: Vite inlines the value, so it is read once. */
const ITEMS = parseQaMedia(import.meta.env.VITE_QA_MEDIA as string | undefined)

export function QaMedia() {
  const [open, setOpen] = useState<number | null>(null)
  const [page, setPage] = useState(0)
  const active = open === null ? null : (ITEMS[open] ?? null)
  const count = active?.urls.length ?? 0

  // While the modal is open: lock the page behind it, close on Escape, and page images with the arrow keys.
  useEffect(() => {
    if (!active) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(null)
      } else if (active.kind === 'image' && count > 1) {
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

  if (ITEMS.length === 0) return null

  const openAt = (i: number) => {
    setPage(0)
    setOpen(i)
  }

  return (
    <>
      <section className="lv-qa-media" aria-label="学习资源">
        <div className="lv-qa-media-heading">学习资源</div>
        <div className="lv-qa-media-list">
          {ITEMS.map((item, i) => (
            <button key={`${i}-${item.title}`} type="button" className="lv-qa-media-btn" onClick={() => openAt(i)}>
              <span className="lv-qa-media-icon" aria-hidden>
                {KIND_ICON[item.kind]}
              </span>
              <span className="lv-qa-media-title">{item.title}</span>
              <span className="lv-qa-media-kind">{KIND_LABEL[item.kind]}</span>
            </button>
          ))}
        </div>
      </section>

      {active && (
        <div className="lv-qa-modal" role="dialog" aria-modal="true" aria-label={active.title}>
          <div className="lv-qa-modal-panel">
            <header className="lv-qa-modal-head">
              <div>
                <div className="lv-qa-modal-kicker">{KIND_LABEL[active.kind]}</div>
                <h2 className="lv-qa-modal-title">{active.title}</h2>
              </div>
              <button type="button" className="lv-qa-modal-close" aria-label="关闭" autoFocus onClick={() => setOpen(null)}>
                ✕
              </button>
            </header>

            <div className="lv-qa-modal-body">
              {active.kind === 'image' && <img className="lv-qa-modal-img" src={active.urls[page] ?? active.urls[0]} alt={active.title} />}
              {active.kind === 'mp4' && (
                <video className="lv-qa-modal-video" src={active.urls[0]} controls playsInline preload="metadata" />
              )}
              {active.kind === 'iframe' && (
                <iframe
                  className="lv-qa-modal-frame"
                  src={active.urls[0]}
                  title={active.title}
                  allowFullScreen
                  allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                />
              )}
              {active.kind === 'pdf' && (
                <div className="lv-qa-pdf">
                  <iframe className="lv-qa-modal-frame lv-qa-pdf-frame" src={active.urls[0]} title={active.title} />
                  <a className="lv-qa-pdf-fallback" href={active.urls[0]} target="_blank" rel="noreferrer noopener">
                    若无法内嵌，点此在新标签页打开 ↗
                  </a>
                </div>
              )}
            </div>

            {active.kind === 'image' && count > 1 && (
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
