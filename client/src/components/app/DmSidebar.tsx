import type { DmSummary } from '../../lib/types'
import type { VoiceApi } from '../../lib/useVoice'
import Avatar from './Avatar'
import VoicePanel from './VoicePanel'

type Props = {
  dms: DmSummary[] | null
  activeId: string | null
  unread: Record<string, number>
  meId: string
  onSelect: (id: string) => void
  voice: VoiceApi
}

function preview(dm: DmSummary, meId: string) {
  const m = dm.lastMessage
  if (!m) return 'Henüz mesaj yok'
  const text = m.content || (m.hasAttachment ? '📎 Dosya' : '')
  return (m.authorId === meId ? 'Sen: ' : '') + text
}

function shortDate(iso: string) {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })
}

export default function DmSidebar({ dms, activeId, unread, meId, onSelect, voice }: Props) {
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <h2>Özel Mesajlar</h2>
      </div>

      {dms === null ? (
        <p className="dm-empty">Yükleniyor…</p>
      ) : dms.length === 0 ? (
        <p className="dm-empty">
          Henüz özel mesajın yok. Bir sunucunun üye listesinden birinin adına tıklayarak mesaj gönderebilirsin.
        </p>
      ) : (
        <ul className="dm-list">
          {dms.map((dm) => {
            const count = unread[dm.id] ?? 0
            return (
              <li key={dm.id}>
                <button className={dm.id === activeId ? 'dm-item active' : count ? 'dm-item unread' : 'dm-item'} onClick={() => onSelect(dm.id)}>
                  <Avatar name={dm.user.displayName} size={36} online={dm.user.online} />
                  <span className="dm-text">
                    <span className="dm-top">
                      <strong>{dm.user.displayName}</strong>
                      {dm.lastMessage && <time>{shortDate(dm.lastActivity)}</time>}
                    </span>
                    <span className="dm-preview">{preview(dm, meId)}</span>
                  </span>
                  {count > 0 && <span className="badge" aria-label={`${count} okunmamış mesaj`}>{count > 9 ? '9+' : count}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <VoicePanel voice={voice} />
      <div className="sidebar-hint">
        <span aria-hidden>↖</span>
        İletişim detayları için sol üstteki logoya tıklayınız.
      </div>
    </aside>
  )
}
