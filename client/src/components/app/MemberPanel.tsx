import type { Member } from '../../lib/types'
import Avatar from './Avatar'

type Props = { members: Member[]; meId: string; onMessage: (userId: string) => void }

export default function MemberPanel({ members, meId, onMessage }: Props) {
  const online = members.filter((m) => m.online)
  const offline = members.filter((m) => !m.online)

  // Başkasına tıklayınca özel mesaj açılır
  const row = (m: Member) => {
    const content = (
      <>
        <Avatar name={m.displayName} size={32} online={m.online} />
        <span className="member-info">
          <span className="member-name">{m.displayName}{m.id === meId && <span className="me-tag"> (sen)</span>}</span>
          {m.role === 'OWNER' && <span className="role-badge">Kurucu</span>}
        </span>
      </>
    )
    return m.id === meId ? (
      <div key={m.id} className={m.online ? 'member' : 'member offline'}>{content}</div>
    ) : (
      <button
        key={m.id}
        className={m.online ? 'member clickable' : 'member clickable offline'}
        onClick={() => onMessage(m.id)}
        title={`${m.displayName} kullanıcısına özel mesaj gönder`}
      >
        {content}
        <svg className="member-dm" viewBox="0 0 24 24" width="16" height="16" aria-hidden>
          <path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2Z" />
        </svg>
      </button>
    )
  }

  return (
    <aside className="members">
      <div className="group-title"><span>Çevrimiçi — {online.length}</span></div>
      {online.map(row)}
      {offline.length > 0 && (
        <>
          <div className="group-title"><span>Çevrimdışı — {offline.length}</span></div>
          {offline.map(row)}
        </>
      )}
    </aside>
  )
}
