import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Attachment, Channel, Message } from '../../lib/types'
import { MAX_FILES, formatSize, isImageType, prepareFile, uploadAttachment } from '../../lib/upload'
import MessageItem from './MessageItem'

type Props = {
  channel: Channel
  messages: Message[]
  loading: boolean
  hasMore: boolean
  onLoadOlder: () => Promise<void>
  meId: string
  typingNames: string[]
  onTyping: () => void
  onSend: (content: string, attachmentIds: string[]) => Promise<string | null> // hata mesajı ya da null
  onEdit: (id: string, content: string) => Promise<string | null>
  onDelete: (id: string) => Promise<string | null>
  canModerate: boolean // sunucu kurucusu: başkalarının mesajını da silebilir
  showMembers: boolean
  onToggleMembers: () => void
  onOpenNav: () => void // telefonda kanal menüsünü açar
}

const GROUP_WINDOW_MS = 5 * 60_000 // aynı kişinin 5 dk içindeki mesajları tek blok

// Gönderilmeyi bekleyen dosya: seçildiği an yüklenmeye başlar, Gönder'e basınca mesaja bağlanır
type Pending = {
  key: string
  name: string
  size: number
  preview?: string // resimler için küçük önizleme adresi
  progress: number
  attachment?: Attachment
  error?: string
}

function typingText(names: string[]) {
  if (names.length === 1) return `${names[0]} yazıyor…`
  if (names.length === 2) return `${names[0]} ve ${names[1]} yazıyor…`
  return 'Birkaç kişi yazıyor…'
}

export default function ChatArea(props: Props) {
  const { channel, messages, loading, hasMore, onLoadOlder, meId, typingNames, onTyping, onSend, showMembers, onToggleMembers, onOpenNav, onEdit, onDelete, canModerate } = props
  const [editingId, setEditingId] = useState<string | null>(null)
  const isDm = channel.type === 'DM'
  const prefix = isDm ? '@' : '#'
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const keepOffset = useRef<number | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<Pending[]>([])
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)

  // Kanal değişince en alta in, kutuyu temizle
  useEffect(() => {
    stickToBottom.current = true
    setEditingId(null)
    setPending((list) => {
      list.forEach((p) => p.preview && URL.revokeObjectURL(p.preview))
      return []
    })
    setDraft('')
    setSendError(null)
    inputRef.current?.focus()
  }, [channel.id])

  // Yeni mesaj gelince: kullanıcı zaten alttaysa aşağı kaydır, yukarıda eski mesajları okuyorsa dokunma.
  // Eski mesajlar yüklenince de okunan yerin kaymaması için kaydırma konumunu koru.
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    if (keepOffset.current !== null) {
      el.scrollTop = el.scrollHeight - keepOffset.current
      keepOffset.current = null
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages, channel.id, typingNames.length])

  function onScroll() {
    const el = listRef.current!
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  async function loadOlder() {
    const el = listRef.current!
    keepOffset.current = el.scrollHeight - el.scrollTop
    setLoadingOlder(true)
    await onLoadOlder()
    setLoadingOlder(false)
  }

  // ---------- Dosya ekleme ----------
  const update = (key: string, patch: Partial<Pending>) =>
    setPending((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)))

  function addFiles(files: File[]) {
    if (!files.length) return
    setSendError(null)
    const room = MAX_FILES - pending.length
    if (room <= 0) return setSendError(`Bir mesajda en fazla ${MAX_FILES} dosya olabilir.`)
    if (files.length > room) setSendError(`Bir mesajda en fazla ${MAX_FILES} dosya olabilir, ilk ${room} tanesi eklendi.`)

    for (const file of files.slice(0, room)) {
      const key = crypto.randomUUID()
      const preview = isImageType(file.type) ? URL.createObjectURL(file) : undefined
      setPending((list) => [...list, { key, name: file.name, size: file.size, preview, progress: 0 }])
      prepareFile(file)
        .then((prepared) => {
          update(key, { name: prepared.name, size: prepared.blob.size })
          return uploadAttachment(channel.id, prepared, (ratio) => update(key, { progress: ratio }))
        })
        .then((attachment) => update(key, { attachment, progress: 1 }))
        .catch((err: Error) => update(key, { error: err.message }))
    }
    inputRef.current?.focus()
  }

  function removePending(key: string) {
    setPending((list) => {
      const item = list.find((p) => p.key === key)
      if (item?.preview) URL.revokeObjectURL(item.preview)
      return list.filter((p) => p.key !== key)
    })
  }

  const uploading = pending.some((p) => !p.attachment && !p.error)
  const ready = pending.filter((p) => p.attachment)
  const canSend = !sending && !uploading && (draft.trim().length > 0 || ready.length > 0)

  async function send() {
    const text = draft.trim()
    if (!canSend) return
    setSending(true)
    setSendError(null)
    stickToBottom.current = true
    const error = await onSend(text, ready.map((p) => p.attachment!.id))
    setSending(false)
    if (error) setSendError(error)
    else {
      setDraft('')
      pending.forEach((p) => p.preview && URL.revokeObjectURL(p.preview))
      setPending([])
    }
    inputRef.current?.focus()
  }

  return (
    <main
      className={dragging ? 'chat dragging' : 'chat'}
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        dragDepth.current++
        setDragging(true)
      }}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        addFiles(Array.from(e.dataTransfer.files))
      }}
    >
      {dragging && (
        <div className="drop-overlay" aria-hidden>
          <div>Dosyaları bırak, <strong>{prefix}{channel.name}</strong> sohbetine eklensin</div>
        </div>
      )}
      <div className="chat-head">
        <div className="chat-title">
          <button className="icon-btn nav-toggle" onClick={onOpenNav} aria-label="Kanalları göster" title="Kanallar">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
              <path fill="currentColor" d="M3 6h18v2H3V6Zm0 5h18v2H3v-2Zm0 5h18v2H3v-2Z" />
            </svg>
          </button>
          <span className="channel-icon">{prefix}</span>
          <h3>{channel.name}</h3>
        </div>
        {!isDm && <button
          className={showMembers ? 'icon-btn toggled' : 'icon-btn'}
          onClick={onToggleMembers}
          title={showMembers ? 'Üye listesini gizle' : 'Üye listesini göster'}
          aria-label="Üye listesi"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
            <path fill="currentColor" d="M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4Zm8 0c-.3 0-.7 0-1.1.1 1.3.9 2.1 2.1 2.1 3.9v2h7v-2c0-2.7-5.3-4-8-4Z" />
          </svg>
        </button>}
      </div>

      <div className="messages" ref={listRef} onScroll={onScroll}>
        {hasMore ? (
          <div className="load-older">
            <button onClick={loadOlder} disabled={loadingOlder}>
              {loadingOlder ? 'Yükleniyor…' : 'Daha eski mesajları yükle'}
            </button>
          </div>
        ) : (
          !loading && (
            <div className="channel-intro">
              <div className="intro-icon">{prefix}</div>
              {isDm ? (
                <>
                  <h2>{channel.name}</h2>
                  <p>Bu, <strong>{channel.name}</strong> ile özel mesajlaşmanın başlangıcı. Burayı sadece ikiniz görebilirsiniz.</p>
                </>
              ) : (
                <>
                  <h2>#{channel.name} kanalına hoş geldin</h2>
                  <p>Bu kanalın başlangıcı burası. İlk mesajı sen yaz!</p>
                </>
              )}
            </div>
          )
        )}

        {loading && <div className="messages-loading">Mesajlar yükleniyor…</div>}

        {messages.map((m, i) => {
          const prev = messages[i - 1]
          const grouped =
            prev && prev.author.id === m.author.id &&
            new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS

          const isMine = m.author.id === meId
          return (
            <MessageItem
              key={m.id}
              message={m}
              grouped={!!grouped}
              isMine={isMine}
              canDelete={isMine || canModerate}
              editing={editingId === m.id}
              onStartEdit={() => setEditingId(m.id)}
              onCancelEdit={() => {
                setEditingId(null)
                inputRef.current?.focus()
              }}
              onSaveEdit={async (content) => {
                const err = await onEdit(m.id, content)
                if (!err) {
                  setEditingId(null)
                  inputRef.current?.focus()
                }
                return err
              }}
              onDelete={() => onDelete(m.id)}
            />
          )
        })}
      </div>

      <div className="typing-line" aria-live="polite">
        {typingNames.length > 0 && (
          <>
            <span className="typing-dots"><i /><i /><i /></span>
            {typingText(typingNames)}
          </>
        )}
      </div>

      {pending.length > 0 && (
        <div className="pending-files">
          {pending.map((p) => (
            <div key={p.key} className={p.error ? 'pending error' : 'pending'} title={p.error ?? p.name}>
              {p.preview ? <img src={p.preview} alt="" /> : <span className="pending-icon">📄</span>}
              <div className="pending-meta">
                <span className="pending-name">{p.name}</span>
                <span className="pending-sub">
                  {p.error ? p.error : p.attachment ? formatSize(p.size) : `Yükleniyor… %${Math.round(p.progress * 100)}`}
                </span>
                {!p.attachment && !p.error && <span className="pending-bar" style={{ width: `${p.progress * 100}%` }} />}
              </div>
              <button type="button" onClick={() => removePending(p.key)} aria-label={`${p.name} dosyasını kaldır`}>✕</button>
            </div>
          ))}
        </div>
      )}

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <button type="button" className="attach-btn" onClick={() => fileRef.current?.click()} title="Dosya veya resim ekle" aria-label="Dosya ekle">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
            <path fill="currentColor" d="M16.5 6v11.5a4 4 0 0 1-8 0V5a2.5 2.5 0 0 1 5 0v10.5a1 1 0 0 1-2 0V6H10v9.5a2.5 2.5 0 0 0 5 0V5a4 4 0 0 0-8 0v12.5a5.5 5.5 0 0 0 11 0V6h-1.5Z" />
          </svg>
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,.zip"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = '' // aynı dosya tekrar seçilebilsin
          }}
        />
        <textarea
          ref={inputRef}
          onPaste={(e) => {
            // Panodan resim yapıştırma (ekran görüntüsü vb.)
            const files = Array.from(e.clipboardData.files)
            if (files.length) {
              e.preventDefault()
              addFiles(files)
            }
          }}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            if (e.target.value) onTyping()
          }}
          onKeyDown={(e) => {
            // Kutu boşken ↑: son mesajını düzenle
            if (e.key === 'ArrowUp' && !draft) {
              const last = [...messages].reverse().find((m) => m.author.id === meId)
              if (last) {
                e.preventDefault()
                setEditingId(last.id)
              }
              return
            }
            // Enter gönderir, Shift+Enter yeni satır
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          placeholder={isDm ? `@${channel.name} kişisine mesaj yaz` : `#${channel.name} kanalına mesaj yaz`}
          rows={1}
          maxLength={2000}
        />
        <button className="primary send" disabled={!canSend}>{uploading ? 'Yükleniyor…' : 'Gönder'}</button>
      </form>
      {sendError && <div className="send-error" role="alert">{sendError}</div>}
    </main>
  )
}
