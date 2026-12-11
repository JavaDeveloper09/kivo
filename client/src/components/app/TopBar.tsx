import { useState } from 'react'
import type { ServerSummary } from '../../lib/types'
import type { User } from '../../lib/api'
import Avatar from './Avatar'
import ContactModal from './ContactModal'

type Props = {
  servers: ServerSummary[]
  activeId: string | null
  onSelect: (id: string) => void
  onAddServer: () => void
  dmActive: boolean
  dmUnread: number
  onOpenDms: () => void
  user: User
  onLogout: () => void
}

export default function TopBar({ servers, activeId, onSelect, onAddServer, dmActive, dmUnread, onOpenDms, user, onLogout }: Props) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)

  return (
    <header className="topbar">
      <button className="brand" onClick={() => setContactOpen(true)} title="İletişim">
        <img className="brand-logo" src="/logo.svg" alt="" />
        <span className="brand-name">Kivo</span>
      </button>
      {contactOpen && <ContactModal onClose={() => setContactOpen(false)} />}

      <nav className="server-tabs" aria-label="Sunucular">
        <button
          className={dmActive ? 'server-tab dm-tab active' : 'server-tab dm-tab'}
          onClick={onOpenDms}
          title="Özel mesajlar"
          aria-label={dmUnread ? `Özel mesajlar, ${dmUnread} okunmamış` : 'Özel mesajlar'}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
            <path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2Z" />
          </svg>
          <span className="dm-tab-label">Mesajlar</span>
          {dmUnread > 0 && <span className="badge">{dmUnread > 9 ? '9+' : dmUnread}</span>}
        </button>
        <span className="tab-sep" aria-hidden />
        {servers.map((s) => (
          <button
            key={s.id}
            className={!dmActive && s.id === activeId ? 'server-tab active' : 'server-tab'}
            onClick={() => onSelect(s.id)}
          >
            {s.name}
          </button>
        ))}
        <button className="server-tab add" title="Sunucu oluştur veya katıl" aria-label="Sunucu ekle" onClick={onAddServer}>+</button>
      </nav>

      <div className="user-menu">
        <button className="user-button" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen}>
          <Avatar name={user.displayName} size={30} online />
          <span className="user-name">{user.displayName}</span>
        </button>
        {menuOpen && (
          <div className="dropdown" role="menu">
            <div className="dropdown-head">
              <strong>{user.displayName}</strong>
              <span>@{user.username}</span>
            </div>
            <button className="dropdown-item" disabled>Profil ayarları (yakında)</button>
            <button className="dropdown-item danger" onClick={onLogout}>Çıkış yap</button>
          </div>
        )}
      </div>
    </header>
  )
}
