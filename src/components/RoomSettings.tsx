/**
 * Room settings in the host console: learning links and the floating mascot, both bound to the current room code.
 *
 * Everything is loaded for `hosting.code` every time the panel mounts (so reopening or refreshing the console shows
 * that room's current configuration), and every write sends the host token in `x-live-host`. Nothing here reads or
 * writes another room's data, and no configuration is copied automatically to a new room.
 */
import { useCallback, useEffect, useState } from 'react'
import { forgetHosting, type Hosting } from '../lib/hostStore'
import {
  applyMascotTemplate,
  clearRoomMascot,
  deleteRoom,
  deleteRoomMedia,
  getRoomMascot,
  listMascotTemplates,
  listRoomMedia,
  roomErrorText,
  saveMascotTemplate,
  saveRoomMedia,
  uploadRoomMascot,
  type LinkDraft,
  type MascotConfig,
  type MascotTemplate,
  type MediaType,
  type RoomLink,
} from '../lib/roomMedia'

const TYPES: readonly MediaType[] = ['iframe', 'mp4', 'image', 'pdf', 'external']
const TYPE_LABEL: Record<MediaType, string> = { image: '图片', mp4: '视频', iframe: '网页', pdf: 'PDF', external: '外链' }
const EMPTY_DRAFT: LinkDraft = { title: '', type: 'iframe', url: '', sort_order: 0, active: true }
const ALLOWED_IMAGE = ['image/gif', 'image/webp', 'image/png']
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

export function RoomSettings({ hosting }: { hosting: Hosting }) {
  const [tab, setTab] = useState<'links' | 'mascot'>('links')
  return (
    <section className="lv-console-section lv-room-settings">
      <div className="lv-eyebrow">
        Room settings · <b className="lv-mono">{hosting.code}</b>
      </div>
      <p className="lv-muted lv-room-hint">
        这些设置只属于当前房间 <b className="lv-mono">{hosting.code}</b>。保存后观众端刷新即可看到；不会复制到其他房间。
      </p>
      <div className="lv-room-tabs">
        <button type="button" className={`lv-btn is-small${tab === 'links' ? ' is-on' : ''}`} onClick={() => setTab('links')}>
          学习资料
        </button>
        <button type="button" className={`lv-btn is-small${tab === 'mascot' ? ' is-on' : ''}`} onClick={() => setTab('mascot')}>
          悬浮球外观
        </button>
      </div>
      {tab === 'links' ? <LinksPanel hosting={hosting} /> : <MascotPanel hosting={hosting} />}
      <DangerZone hosting={hosting} />
    </section>
  )
}

// ---------------------------------------------------------------- learning links

function LinksPanel({ hosting }: { hosting: Hosting }) {
  const { code, token } = hosting
  const [links, setLinks] = useState<RoomLink[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [notice, setNotice] = useState('')
  const [draft, setDraft] = useState<LinkDraft>(EMPTY_DRAFT)

  const refresh = useCallback(() => {
    setLoading(true)
    listRoomMedia(code)
      .then((rows) => {
        setLinks(rows)
        setErr('')
      })
      .catch((e) => setErr(roomErrorText(e)))
      .finally(() => setLoading(false))
  }, [code])

  useEffect(() => {
    refresh()
  }, [refresh])

  const save = () => {
    if (!draft.title.trim()) {
      setErr('请填写标题。')
      return
    }
    if (!draft.url.trim()) {
      setErr('请填写地址。')
      return
    }
    setBusy(true)
    setErr('')
    setNotice('')
    saveRoomMedia(code, token, { ...draft, title: draft.title.trim(), url: draft.url.trim() })
      .then(() => {
        setDraft(EMPTY_DRAFT)
        setNotice(draft.id ? '已更新。' : '已添加。')
        refresh()
      })
      .catch((e) => setErr(roomErrorText(e)))
      .finally(() => setBusy(false))
  }

  const toggle = (link: RoomLink) => {
    setBusy(true)
    setErr('')
    setNotice('')
    saveRoomMedia(code, token, { ...link, active: !link.active })
      .then(() => refresh(), (e) => setErr(roomErrorText(e)))
      .finally(() => setBusy(false))
  }

  const remove = (link: RoomLink) => {
    if (!window.confirm(`删除资料「${link.title}」？`)) return
    setBusy(true)
    setErr('')
    setNotice('')
    deleteRoomMedia(code, token, link.id)
      .then(() => {
        if (draft.id === link.id) setDraft(EMPTY_DRAFT)
        setNotice('已删除。')
        refresh()
      }, (e) => setErr(roomErrorText(e)))
      .finally(() => setBusy(false))
  }

  return (
    <div className="lv-room-panel">
      {err && (
        <div className="lv-error" role="alert">
          {err}
        </div>
      )}
      {notice && <div className="lv-room-notice">{notice}</div>}

      {loading ? (
        <p className="lv-muted">加载中…</p>
      ) : links.length === 0 ? (
        <p className="lv-muted">这个房间还没有学习资料。</p>
      ) : (
        <ul className="lv-room-list">
          {links.map((link) => (
            <li key={link.id} className="lv-room-item">
              <div className="lv-room-item-main">
                <div className="lv-room-item-title">{link.title}</div>
                <div className="lv-room-item-meta">
                  {TYPE_LABEL[link.type]} · 排序 {link.sort_order}
                  {link.active ? '' : ' · 已停用'}
                </div>
                <div className="lv-room-item-url">{link.url}</div>
              </div>
              <div className="lv-room-item-actions">
                <button
                  type="button"
                  className="lv-btn is-small"
                  onClick={() =>
                    setDraft({ id: link.id, title: link.title, type: link.type, url: link.url, sort_order: link.sort_order, active: link.active })
                  }
                >
                  编辑
                </button>
                <button type="button" className="lv-btn is-small" onClick={() => toggle(link)} disabled={busy}>
                  {link.active ? '停用' : '启用'}
                </button>
                <button type="button" className="lv-btn is-small is-quiet" onClick={() => remove(link)} disabled={busy}>
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form
        className="lv-room-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="lv-row lv-room-form-head">
          <div className="lv-eyebrow is-plain">{draft.id ? '编辑资料' : '新增资料'}</div>
          {draft.id && (
            <button type="button" className="lv-btn is-small is-quiet" onClick={() => setDraft(EMPTY_DRAFT)}>
              取消编辑
            </button>
          )}
        </div>
        <label className="lv-field">
          <span>标题</span>
          <input className="lv-input" value={draft.title} maxLength={200} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <div className="lv-room-form-row">
          <label className="lv-field">
            <span>类型</span>
            <select className="lv-input" value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value as MediaType })}>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]} ({t})
                </option>
              ))}
            </select>
          </label>
          <label className="lv-field">
            <span>排序（小的在前）</span>
            <input
              className="lv-input"
              type="number"
              min={0}
              max={9999}
              value={draft.sort_order}
              onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) || 0 })}
            />
          </label>
        </div>
        <label className="lv-field">
          <span>地址（仅 http/https）</span>
          <input
            className="lv-input"
            value={draft.url}
            placeholder="https://…"
            onChange={(e) => setDraft({ ...draft, url: e.target.value })}
          />
        </label>
        {draft.type === 'image' && (
          <p className="lv-room-hint lv-muted">多张图片用竖线 <code>|</code> 分隔；每段 URL 仍可正常包含逗号。</p>
        )}
        <label className="lv-room-check">
          <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
          启用（观众端可见）
        </label>
        <button className="lv-btn is-primary" type="submit" disabled={busy}>
          {busy ? '保存中…' : draft.id ? '保存修改' : '添加资料'}
        </button>
      </form>
    </div>
  )
}

// ---------------------------------------------------------------- mascot

function Preview({ label, url }: { label: string; url?: string | null }) {
  return (
    <figure className="lv-room-preview">
      <div className="lv-room-preview-frame">{url ? <img src={url} alt={label} /> : <span className="lv-muted">未设置</span>}</div>
      <figcaption>{label}</figcaption>
    </figure>
  )
}

function MascotPanel({ hosting }: { hosting: Hosting }) {
  const { code, token } = hosting
  const [cfg, setCfg] = useState<MascotConfig>({})
  const [templates, setTemplates] = useState<MascotTemplate[]>([])
  const [idleFile, setIdleFile] = useState<File | null>(null)
  const [tapFile, setTapFile] = useState<File | null>(null)
  const [idlePreview, setIdlePreview] = useState('')
  const [tapPreview, setTapPreview] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [templateName, setTemplateName] = useState('')
  const [round, setRound] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let alive = true
    getRoomMascot(code).then(
      (next) => alive && setCfg(next),
      (e) => alive && setErr(roomErrorText(e)),
    )
    listMascotTemplates().then(
      (rows) => alive && setTemplates(rows),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [code])

  useEffect(() => {
    if (!idleFile) {
      setIdlePreview('')
      return
    }
    const url = URL.createObjectURL(idleFile)
    setIdlePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [idleFile])

  useEffect(() => {
    if (!tapFile) {
      setTapPreview('')
      return
    }
    const url = URL.createObjectURL(tapFile)
    setTapPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [tapFile])

  const pick = (kind: 'idle' | 'tap', file: File | null) => {
    setErr('')
    setNotice('')
    if (!file) {
      if (kind === 'idle') setIdleFile(null)
      else setTapFile(null)
      return
    }
    if (!ALLOWED_IMAGE.includes(file.type)) {
      setErr('只支持 GIF / WebP / PNG 图片（不接受 SVG）。')
      return
    }
    if (file.size >= MAX_IMAGE_BYTES) {
      setErr('文件必须小于 5MB，建议小于 2MB。')
      return
    }
    if (kind === 'idle') setIdleFile(file)
    else setTapFile(file)
  }

  const save = () => {
    if (!idleFile && !tapFile) {
      setErr('请先选择待机 GIF 或点击 GIF。')
      return
    }
    setBusy(true)
    setErr('')
    setNotice('')
    uploadRoomMascot(code, token, { idle: idleFile ?? undefined, tap: tapFile ?? undefined })
      .then((next) => {
        setCfg(next)
        setIdleFile(null)
        setTapFile(null)
        setRound((r) => r + 1)
        setNotice('悬浮球已更新。')
      })
      .catch((e) => setErr(roomErrorText(e)))
      .finally(() => setBusy(false))
  }

  const clear = () => {
    if (!window.confirm('清除这个房间的悬浮球配置？')) return
    setBusy(true)
    setErr('')
    setNotice('')
    clearRoomMascot(code, token)
      .then((next) => {
        setCfg(next)
        setNotice('已清除，观众端恢复默认。')
      })
      .catch((e) => setErr(roomErrorText(e)))
      .finally(() => setBusy(false))
  }

  const saveTemplate = () => {
    if (!templateName.trim()) {
      setErr('请填写模板名称。')
      return
    }
    setBusy(true)
    setErr('')
    setNotice('')
    saveMascotTemplate(code, token, templateName.trim())
      .then(() => {
        setTemplateName('')
        setNotice('已保存为模板。')
        listMascotTemplates().then(setTemplates, () => {})
      })
      .catch((e) => setErr(roomErrorText(e)))
      .finally(() => setBusy(false))
  }

  const applyTemplate = () => {
    if (!templateId) {
      setErr('请选择一个模板。')
      return
    }
    setBusy(true)
    setErr('')
    setNotice('')
    applyMascotTemplate(code, token, templateId)
      .then((next) => {
        setCfg(next)
        setNotice('模板已应用到当前房间。')
      })
      .catch((e) => setErr(roomErrorText(e)))
      .finally(() => setBusy(false))
  }

  return (
    <div className="lv-room-panel">
      {err && (
        <div className="lv-error" role="alert">
          {err}
        </div>
      )}
      {notice && <div className="lv-room-notice">{notice}</div>}

      <div className="lv-room-mascot-previews">
        <Preview label="当前待机 (idle)" url={cfg.idle_url} />
        <Preview label="当前点击 (tap)" url={cfg.tap_url} />
      </div>

      <label className="lv-field">
        <span>待机 GIF（idle，≤5MB，建议 ≤2MB，画布约 160px）</span>
        <input
          key={`idle-${round}`}
          className="lv-input"
          type="file"
          accept="image/gif,image/webp,image/png"
          onChange={(e) => pick('idle', e.target.files?.[0] ?? null)}
        />
      </label>
      {idlePreview && (
        <div className="lv-room-local-preview">
          <Preview label="本地预览 · 待机" url={idlePreview} />
        </div>
      )}
      <label className="lv-field">
        <span>点击交互 GIF（tap，≤5MB，建议 ≤2MB）</span>
        <input
          key={`tap-${round}`}
          className="lv-input"
          type="file"
          accept="image/gif,image/webp,image/png"
          onChange={(e) => pick('tap', e.target.files?.[0] ?? null)}
        />
      </label>
      {tapPreview && (
        <div className="lv-room-local-preview">
          <Preview label="本地预览 · 点击" url={tapPreview} />
        </div>
      )}

      <div className="lv-row lv-room-form-head">
        <button type="button" className="lv-btn is-primary is-small" onClick={save} disabled={busy}>
          保存上传
        </button>
        <button type="button" className="lv-btn is-small" onClick={clear} disabled={busy}>
          清除悬浮球
        </button>
      </div>

      <div className="lv-room-template">
        <div className="lv-eyebrow is-plain">模板</div>
        <div className="lv-row">
          <input
            className="lv-input"
            value={templateName}
            maxLength={80}
            placeholder="模板名称"
            onChange={(e) => setTemplateName(e.target.value)}
          />
          <button type="button" className="lv-btn is-small" onClick={saveTemplate} disabled={busy}>
            保存为模板
          </button>
        </div>
        <div className="lv-row">
          <select className="lv-input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">选择模板…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button type="button" className="lv-btn is-small" onClick={applyTemplate} disabled={busy || !templateId}>
            应用到当前房间
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- danger zone

function DangerZone({ hosting }: { hosting: Hosting }) {
  const { code, token } = hosting
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(false)
  const matched = typed.trim().toUpperCase() === code

  const destroy = () => {
    if (!matched || busy) return
    setBusy(true)
    setErr('')
    deleteRoom(code, token)
      .then(() => {
        // Drop only this room's host token; other rooms' tokens and settings stay.
        forgetHosting(code)
        setDone(true)
        // Leave the console for the Host home: the room no longer exists.
        window.setTimeout(() => window.location.assign('/live/host'), 900)
      })
      .catch((e) => {
        setErr(roomErrorText(e))
        setBusy(false)
      })
  }

  return (
    <div className="lv-room-danger">
      <div className="lv-eyebrow">危险操作</div>
      <p className="lv-room-hint">删除后，该房间的投票、词云、问答、学习资料与悬浮球 GIF 都将清除且不可恢复；其他房间不受影响。</p>
      {done ? (
        <div className="lv-room-notice" role="status">
          已删除，正在返回 Host 首页…
        </div>
      ) : !open ? (
        <button type="button" className="lv-btn is-small lv-btn-danger" onClick={() => setOpen(true)} disabled={busy}>
          删除当前房间 · Delete room · {code}
        </button>
      ) : (
        <div className="lv-room-danger-confirm">
          <label className="lv-field">
            <span>
              输入房间码 <b className="lv-mono">{code}</b> 以确认
            </span>
            <input
              className="lv-input"
              value={typed}
              placeholder={code}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, code.length))}
            />
          </label>
          {err && (
            <div className="lv-error" role="alert">
              {err}
            </div>
          )}
          <div className="lv-row">
            <button type="button" className="lv-btn is-small lv-btn-danger" onClick={destroy} disabled={busy || !matched}>
              {busy ? '删除中…' : '确认删除'}
            </button>
            <button
              type="button"
              className="lv-btn is-small is-quiet"
              onClick={() => {
                setOpen(false)
                setTyped('')
                setErr('')
              }}
              disabled={busy}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
