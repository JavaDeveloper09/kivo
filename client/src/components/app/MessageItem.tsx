import { useEffect, useRef, useState } from 'react'
import type { Message } from '../../lib/types'
import Avatar from './Avatar'
import MessageAttachments from './MessageAttachments'

type Props = {
  message: Message
  grouped: boolean // aynı kişinin önceki mesajına eklenmiş (avatar/isim gösterme)
  isMine: boolean
  canDelete: boolean
  editing: boolean
  onStartEdit: () => void
  onCancelEdit: () => void
  onSaveEdit: (content: string) => Promise<string | null>
  onDelete: () => Promise<string | null>
}

function formatTime(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date(today.getTime() - 86_400_000)
  const time = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return `Bugün ${time}`
  if (d.toDateString() === yesterday.toDateString()) return `Dün ${time}`
  return `${d.toLocaleDateString('tr-TR')} ${time}`
}

const shortTime = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })

export default function MessageItem(props: Props) {
  const { message: m, grouped, isMine, canDelete, editing, onStartEdit, onCancelEdit, onSaveEdit, onDelete } = props
  const [draft, setDraft] = useState(m.content)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const editRef = useRef<HTMLTextAreaElement>(null)

  // Düzenleme açılınca kutuya odaklan ve imleci sona koy
  useEffect(() => {
    if (!editing) return
    setDraft(m.content)
    setError(null)
    const el = editRef.current
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
  }, [editing, m.content])

  async function save() {
    const text = draft.trim()
    if (text === m.content) return onCancelEdit()
    setBusy(true)
    const err = await onSaveEdit(text)
    setBusy(false)
    if (err) setError(err)
  }

  async function remove() {
    setBusy(true)
    const err = await onDelete()
    setBusy(false)
    if (err) {
      setError(err)
      setConfirmDelete(false)
    }
  }

  const body = editing ? (
    <div className="edit-box">
      <textarea
        ref={editRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancelEdit()
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            save()
          }
        }}
        maxLength={2000}
        rows={Math.min(8, draft.split('\n').length + 1)}
        aria-label="Mesajı düzenle"
        disabled={busy}
      />
      <div className="edit-hint">
        Esc ile <button type="button" onClick={onCancelEdit}>vazgeç</button> · Enter ile{' '}
        <button type="button" onClick={save} disabled={busy}>kaydet</button>
      </div>
      <MessageAttachments items={m.attachments ?? []} />
    </div>
  ) : (
    <>
      {(m.content || m.editedAt) && (
        <p>
          {m.content}
          {m.editedAt && (
            <span className="edited" title={`Düzenlendi: ${formatTime(m.editedAt)}`}> (düzenlendi)</span>
          )}
        </p>
      )}
      <MessageAttachments items={m.attachments ?? []} />
    </>
  )

  const actions = !editing && (isMine || canDelete) && (
    <div className="msg-actions">
      {confirmDelete ? (
        <>
          <span>Silinsin mi?</span>
          <button className="danger" onClick={remove} disabled={busy}>Sil</button>
          <button onClick={() => setConfirmDelete(false)}>Vazgeç</button>
        </>
      ) : (
        <>
          {isMine && (
            <button onClick={onStartEdit} title="Düzenle" aria-label="Mesajı düzenle">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                <path fill="currentColor" d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25ZM20.7 7.04a1 1 0 0 0 0-1.41l-2.33-2.34a1 1 0 0 0-1.42 0l-1.83 1.84 3.75 3.75 1.83-1.84Z" />
              </svg>
            </button>
          )}
          {canDelete && (
            <button className="danger" onClick={() => setConfirmDelete(true)} title="Sil" aria-label="Mesajı sil">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                <path fill="currentColor" d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12ZM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4Z" />
              </svg>
            </button>
          )}
        </>
      )}
    </div>
  )

  const errorLine = error && <div className="msg-error" role="alert">{error}</div>

  // tabIndex: telefonda mesaja dokununca işlem butonları görünsün (hover yok)
  return grouped ? (
    <div className={editing ? 'message cont editing' : 'message cont'} tabIndex={0}>
      <span className="hover-time">{shortTime(m.createdAt)}</span>
      {body}
      {errorLine}
      {actions}
    </div>
  ) : (
    <div className={editing ? 'message editing' : 'message'} tabIndex={0}>
      <Avatar name={m.author.displayName} size={40} />
      <div className="message-body">
        <div className="message-meta">
          <span className={isMine ? 'author me' : 'author'}>{m.author.displayName}</span>
          <time dateTime={m.createdAt}>{formatTime(m.createdAt)}</time>
        </div>
        {body}
        {errorLine}
      </div>
      {actions}
    </div>
  )
}
