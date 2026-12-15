/**
 * The room's floating learning mascot. Once the visitor has joined a room, Room() mounts this component ONCE in its
 * outer, stable container (never inside a slide or a keyed node), so changing slides does not remount it, restart its
 * GIFs, close its panel or lose its state.
 *
 * It loads the room's learning links (`/api/media?code=…`) and mascot config (`/api/mascot?code=…`) when the room
 * code changes, and only then. The bubble, the links panel and the full-screen viewer live in React state here; the
 * viewer conditionally mounts its video/iframe, so closing it really stops playback. Every request failure degrades
 * quietly and never blocks the questions, polls or word clouds.
 */
import { createPortal } from 'react-dom'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { GifCanvas } from './GifCanvas'
import { loadGif, type DecodedGif } from '../lib/gif'
import { finishTap, initialMascotAnim, triggerTap, type MascotAnim } from '../lib/mascotAnim'

type MediaType = 'iframe' | 'mp4' | 'image' | 'pdf' | 'external'
type Material = { id: string; title: string; type: MediaType; urls: string[]; sortOrder: number }
type Mascot = { idle_url: string | null; tap_url: string | null }

const TYPES: readonly MediaType[] = ['iframe', 'mp4', 'image', 'pdf', 'external']
const TYPE_LABEL: Record<MediaType, string> = { image: '图片', mp4: '视频', iframe: '网页', pdf: 'PDF', external: '外链' }
const TYPE_ICON: Record<MediaType, string> = { image: '🖼️', mp4: '🎬', iframe: '🌐', pdf: '📄', external: '🔗' }
const DEFAULT_IDLE = '/mascot/idle.gif'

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
 * Turn /api/media rows into the materials worth showing. Never throws. `image` rows may hold several images separated
 * by `|` (never by a comma, so URL query strings that contain commas stay whole).
 */
export function parseQaMaterials(data: unknown): Material[] {
  if (!Array.isArray(data)) return []
  const items: Material[] = []
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    if (typeof row.title !== 'string' || typeof row.type !== 'string' || typeof row.url !== 'string') continue
    const title = row.title.trim()
    const type = row.type.trim().toLowerCase()
    if (!title || !TYPES.includes(type as MediaType)) continue
    const urls = (type === 'image' ? row.url.split('|') : [row.url])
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

/** `/api/mascot` row → safe URLs. A missing or broken response becomes "no custom mascot". */
export function parseMascot(data: unknown): Mascot {
  if (!data || typeof data !== 'object') return { idle_url: null, tap_url: null }
  const raw = data as Record<string, unknown>
  const idle = typeof raw.idle_url === 'string' ? safeUrl(raw.idle_url.trim()) : null
  const tap = typeof raw.tap_url === 'string' ? safeUrl(raw.tap_url.trim()) : null
  return { idle_url: idle, tap_url: tap }
}

const isTextField = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
}

type GifState = { gif: DecodedGif | null; status: 'idle' | 'loading' | 'ready' | 'failed' }

/** Fetch + decode one GIF for the current room. Changing `url` (a new room or a new upload) reloads it. */
function useDecodedGif(url: string | null): GifState {
  const [state, setState] = useState<GifState>({ gif: null, status: 'idle' })
  useEffect(() => {
    if (!url) {
      setState({ gif: null, status: 'idle' })
      return
    }
    let alive = true
    const controller = new AbortController()
    setState({ gif: null, status: 'loading' })
    loadGif(url, controller.signal).then(
      (gif) => {
        if (alive) setState({ gif, status: 'ready' })
      },
      () => {
        if (alive) setState({ gif: null, status: 'failed' })
      },
    )
    return () => {
      alive = false
      controller.abort()
    }
  }, [url])
  return state
}

export function QaMedia({ code }: { code: string }) {
  const [items, setItems] = useState<Material[]>([])
  const [mascot, setMascot] = useState<Mascot>({ idle_url: null, tap_url: null })
  const [panelOpen, setPanelOpen] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [typing, setTyping] = useState(false)
  const [mascotLoaded, setMascotLoaded] = useState(false)
  const [anim, setAnim] = useState<MascotAnim>(initialMascotAnim)
  const [pos, setPos] = useState<{ right: number; bottom: number } | null>(null)
  const ballRef = useRef<HTMLButtonElement>(null)
  const drag = useRef<{ x: number; y: number; right: number; bottom: number; size: number; moved: boolean; id: number } | null>(null)
  const suppressClick = useRef(false)

  // The ONLY data effect: re-run when the room code changes, never on slide/index/poll changes.
  useEffect(() => {
    let alive = true
    setItems([])
    setMascot({ idle_url: null, tap_url: null })
    setPanelOpen(false)
    setOpenId(null)
    setPage(0)
    setMascotLoaded(false)
    setAnim(initialMascotAnim)
    setPos(null)

    fetch(`/api/media?code=${encodeURIComponent(code)}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`media ${res.status}`))))
      .then((data) => {
        if (alive) setItems(parseQaMaterials(data))
      })
      .catch(() => {
        if (alive) setItems([])
      })

    fetch(`/api/mascot?code=${encodeURIComponent(code)}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`mascot ${res.status}`))))
      .then((data) => {
        if (alive) {
          setMascot(parseMascot(data))
          setMascotLoaded(true)
        }
      })
      .catch(() => {
        if (alive) {
          setMascot({ idle_url: null, tap_url: null })
          setMascotLoaded(true)
        }
      })

    return () => {
      alive = false
    }
  }, [code])

  // Keep the bubble out of the way of the phone keyboard: hide it while a text field has focus.
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      if (isTextField(e.target)) setTyping(true)
    }
    const onBlur = () => {
      window.setTimeout(() => setTyping(isTextField(document.activeElement)), 0)
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onBlur)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onBlur)
    }
  }, [])

  // After the mascot config has settled, preload/parse the GIFs. Until then the ball is an empty transparent fixed
  // size placeholder: no default-GIF request, no flash, no unmount. URLs only change when the room (or an upload) does.
  const idleUrl = mascotLoaded ? (mascot.idle_url || DEFAULT_IDLE) : null
  const tapUrl = mascotLoaded ? mascot.tap_url : null
  const idleGif = useDecodedGif(idleUrl)
  const tapGif = useDecodedGif(tapUrl)
  const tapReady = tapGif.status === 'ready' && !!tapGif.gif
  const tapPlaying = anim.mode === 'tap' && tapReady

  const active = openId === null ? null : (items.find((it) => it.id === openId) ?? null)
  const count = active?.urls.length ?? 0

  // While the panel or the viewer is open: lock the page behind it and allow Escape / arrow keys.
  useEffect(() => {
    if (!panelOpen && !active) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      const item = openId === null ? null : (items.find((it) => it.id === openId) ?? null)
      if (e.key === 'Escape') {
        if (item) setOpenId(null)
        else setPanelOpen(false)
        return
      }
      if (item?.type === 'image' && item.urls.length > 1) {
        if (e.key === 'ArrowLeft') setPage((p) => Math.max(0, p - 1))
        if (e.key === 'ArrowRight') setPage((p) => Math.min(item.urls.length - 1, p + 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = before
      window.removeEventListener('keydown', onKey)
    }
  }, [panelOpen, active, openId, items])

  if (typeof document === 'undefined') return null

  const bump = () => {
    const el = ballRef.current
    if (!el) return
    el.classList.remove('is-bump')
    void el.offsetWidth
    el.classList.add('is-bump')
  }

  // Drag the bubble out of the way of a button. The position lives in this component, so it survives slide changes.
  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      right: window.innerWidth - rect.right,
      bottom: window.innerHeight - rect.bottom,
      size: rect.width,
      moved: false,
      id: e.pointerId,
    }
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      /* older browsers: dragging still works without capture */
    }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 8) return
    d.moved = true
    const maxRight = Math.max(4, window.innerWidth - d.size - 4)
    const maxBottom = Math.max(4, window.innerHeight - d.size - 4)
    setPos({
      right: Math.min(maxRight, Math.max(4, d.right - dx)),
      bottom: Math.min(maxBottom, Math.max(4, d.bottom - dy)),
    })
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    if (d.moved) suppressClick.current = true
    drag.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    // A click follows pointerup immediately; clear the suppression for the next real tap.
    window.setTimeout(() => {
      suppressClick.current = false
    }, 0)
  }

  const onBall = () => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    bump()
    // Tap GIF: the state machine bumps the token, so an active tap restarts from frame 0; on completion it returns to
    // idle on its own, even while the panel stays open.
    setAnim((s) => triggerTap(s, tapReady))
    setPanelOpen((p) => !p)
  }

  const openItem = (item: Material) => {
    if (item.type === 'external') {
      window.open(item.urls[0], '_blank', 'noopener,noreferrer')
      return
    }
    setPage(0)
    setOpenId(item.id)
  }

  return createPortal(
    <>
      {panelOpen && <div className="lv-mascot-backdrop" onClick={() => setPanelOpen(false)} />}
      {panelOpen && (
        <section className="lv-mascot-panel" role="dialog" aria-label="学习资料">
          <header className="lv-mascot-panel-head">
            <div>
              <div className="lv-eyebrow">学习资料</div>
              <div className="lv-mascot-panel-room lv-mono">{code}</div>
            </div>
            <button type="button" className="lv-mascot-close" aria-label="关闭学习资料面板" onClick={() => setPanelOpen(false)}>
              ✕
            </button>
          </header>
          <div className="lv-mascot-panel-body">
            {items.length === 0 ? (
              <p className="lv-muted">暂无资料。</p>
            ) : (
              <ul className="lv-mascot-list">
                {items.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="lv-mascot-item" onClick={() => openItem(item)}>
                      <span className="lv-mascot-item-icon" aria-hidden>
                        {TYPE_ICON[item.type]}
                      </span>
                      <span className="lv-mascot-item-title">{item.title}</span>
                      <span className="lv-mascot-item-kind">{TYPE_LABEL[item.type]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <div className={`lv-mascot${typing ? ' is-typing' : ''}`} style={pos ?? undefined}>
        <button
          ref={ballRef}
          type="button"
          className={`lv-mascot-ball${idleGif.status === 'failed' ? ' is-fallback' : ''}`}
          aria-label="学习资料"
          aria-expanded={panelOpen}
          onClick={onBall}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {idleGif.status === 'failed' && (
            <span className={`lv-mascot-fallback${tapPlaying ? ' is-hidden' : ''}`} aria-hidden>
              📚
            </span>
          )}
          {/* Both canvases stay mounted; while a GIF is loading this is a transparent placeholder of the same size. */}
          <GifCanvas
            gif={idleGif.gif}
            active={idleGif.status === 'ready'}
            loop
            token={0}
            className={`lv-mascot-canvas${tapPlaying ? ' is-hidden' : ''}`}
          />
          <GifCanvas
            gif={tapGif.gif}
            active={anim.mode === 'tap'}
            loop={false}
            token={anim.tapToken}
            onDone={() => setAnim(finishTap)}
            className={`lv-mascot-canvas lv-mascot-tap${anim.mode === 'tap' ? '' : ' is-hidden'}`}
          />
        </button>
      </div>

      {active && (
        <div className="lv-mascot-viewer" role="dialog" aria-modal="true" aria-label={active.title}>
          <div className="lv-mascot-viewer-panel">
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
              {active.type === 'mp4' && <video className="lv-qa-modal-video" src={active.urls[0]} controls playsInline preload="metadata" />}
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
    </>,
    document.body,
  )
}
