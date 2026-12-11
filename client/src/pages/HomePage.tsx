import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import type { Socket } from 'socket.io-client'
import { useAuth } from '../lib/AuthContext'
import { api, ApiError } from '../lib/api'
import { createSocket } from '../lib/socket'
import { useVoice } from '../lib/useVoice'
import { MOBILE_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import type { Channel, ChannelType, DmSummary, Member, Message, ServerDetail, ServerSummary, VoiceUser } from '../lib/types'
import TopBar from '../components/app/TopBar'
import ChannelSidebar from '../components/app/ChannelSidebar'
import ChatArea from '../components/app/ChatArea'
import MemberPanel from '../components/app/MemberPanel'
import DmSidebar from '../components/app/DmSidebar'
import ServerModal from '../components/app/ServerModal'
import InviteModal from '../components/app/InviteModal'
import ChannelModal from '../components/app/ChannelModal'
import '../app.css'

type ChannelCache = { items: Message[]; hasMore: boolean; loaded: boolean }
type ModalState = null | { kind: 'server' } | { kind: 'invite' } | { kind: 'channel'; type: ChannelType }
type SendAck = { ok: true; message: Message } | { ok: false; error: string }

const LAST_SERVER_KEY = 'kivo:lastServer'
const TYPING_TTL_MS = 3500
const TYPING_THROTTLE_MS = 2000

// localStorage bazı tarayıcı ayarlarında hata fırlatabilir, sessizce geç
const storage = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* yok say */ } },
}

export default function HomePage() {
  const { user, logout } = useAuth()
  const location = useLocation()
  const [servers, setServers] = useState<ServerSummary[] | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ServerDetail | null>(null)
  const [lastChannel, setLastChannel] = useState<Record<string, string>>({})
  const [cache, setCache] = useState<Record<string, ChannelCache>>({})
  const [typing, setTyping] = useState<Record<string, Record<string, number>>>({}) // kanal -> kullanıcı -> bitiş zamanı
  const [now, setNow] = useState(Date.now())
  const [connected, setConnected] = useState(true)
  const [modal, setModal] = useState<ModalState>(null)
  const [showMembers, setShowMembers] = useState(true)
  // Dar ekranda (telefon/tablet) kanal ve üye listeleri kenardan kayan çekmece olarak açılır
  const isMobile = useMediaQuery(MOBILE_QUERY)
  const [drawer, setDrawer] = useState<null | 'nav' | 'members'>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Özel mesajlar
  const [view, setView] = useState<'server' | 'dms'>('server')
  const [dms, setDms] = useState<DmSummary[] | null>(null)
  const [activeDmId, setActiveDmId] = useState<string | null>(null)
  const [unread, setUnread] = useState<Record<string, number>>({}) // DM id -> okunmamış sayısı
  const socketRef = useRef<Socket | null>(null)
  const lastTypingSent = useRef(0)
  const voice = useVoice(socketRef)
  const voiceResync = useRef(voice.resync)
  voiceResync.current = voice.resync

  // ---------- Mesajı ilgili kanalın listesine ekle (aynı mesaj iki kez gelirse tekrar ekleme) ----------
  const appendMessage = useCallback((m: Message) => {
    setCache((c) => {
      const ch = c[m.channelId]
      if (!ch?.loaded || ch.items.some((x) => x.id === m.id)) return c
      return { ...c, [m.channelId]: { ...ch, items: [...ch.items, m] } }
    })
    // Mesajı gönderen artık "yazıyor" değildir
    setTyping((t) => {
      if (!t[m.channelId]?.[m.author.id]) return t
      const rest = { ...t[m.channelId] }
      delete rest[m.author.id]
      return { ...t, [m.channelId]: rest }
    })
  }, [])

  // ---------- Özel mesaj listesi ----------
  const refreshDms = useCallback(() => {
    api<{ dms: DmSummary[] }>('/dms')
      .then(({ dms }) => setDms(dms))
      .catch(() => setDms((d) => d ?? []))
  }, [])
  useEffect(() => refreshDms(), [refreshDms])

  // Soket dinleyicileri bir kez kurulduğu için güncel görünümü ref'ten okur
  const openDmRef = useRef<string | null>(null)
  openDmRef.current = view === 'dms' ? activeDmId : null
  const meRef = useRef(user?.id)
  meRef.current = user?.id
  const dmIdsRef = useRef<Set<string>>(new Set())
  dmIdsRef.current = new Set(dms?.map((d) => d.id))

  const onDmMessage = useCallback(
    (m: Message) => {
      if (m.channel?.type !== 'DM') return
      // Kontrol durum güncellemesinin DIŞINDA: React güncelleme fonksiyonunu sonradan çalıştırabilir
      if (!dmIdsRef.current.has(m.channelId)) {
        refreshDms() // ilk kez yazan biri: listeyi sunucudan yenile
      }
      setDms((list) => {
        if (!list?.some((d) => d.id === m.channelId)) return list
        const updated = list.map((d) =>
          d.id === m.channelId
            ? {
                ...d,
                lastMessage: { content: m.content, createdAt: m.createdAt, authorId: m.author.id, hasAttachment: !!m.attachments?.length },
                lastActivity: m.createdAt,
              }
            : d,
        )
        return updated.sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)) // en yeni konuşma üste
      })
      if (m.author.id !== meRef.current && openDmRef.current !== m.channelId)
        setUnread((u) => ({ ...u, [m.channelId]: (u[m.channelId] ?? 0) + 1 }))
    },
    [refreshDms],
  )

  // ---------- WebSocket bağlantısı ve canlı olaylar ----------
  useEffect(() => {
    const s = createSocket()
    socketRef.current = s
    let droppedOnce = false

    s.on('connect', () => {
      setConnected(true)
      // Bağlantı koptuysa arada kaçan mesajlar olabilir: önbelleği temizle, açık kanal yeniden yüklensin
      if (droppedOnce) {
        setCache({})
        voiceResync.current() // ses kanalındaysak sunucuya tekrar bildir
      }
    })
    s.on('disconnect', () => {
      droppedOnce = true
      setConnected(false)
    })
    s.on('message:new', (m: Message) => {
      appendMessage(m)
      onDmMessage(m)
    })
    s.on('message:updated', (m: Message) =>
      setCache((c) => {
        const ch = c[m.channelId]
        if (!ch) return c
        return { ...c, [m.channelId]: { ...ch, items: ch.items.map((x) => (x.id === m.id ? m : x)) } }
      }),
    )
    s.on('message:deleted', ({ id, channelId }: { id: string; channelId: string }) =>
      setCache((c) => {
        const ch = c[channelId]
        if (!ch) return c
        return { ...c, [channelId]: { ...ch, items: ch.items.filter((x) => x.id !== id) } }
      }),
    )
    s.on('typing', ({ channelId, userId }: { channelId: string; userId: string }) =>
      setTyping((t) => ({ ...t, [channelId]: { ...t[channelId], [userId]: Date.now() + TYPING_TTL_MS } })),
    )
    s.on('channel:created', (ch: Channel) =>
      setDetail((d) => (d && d.id === ch.serverId && !d.channels.some((x) => x.id === ch.id) ? { ...d, channels: [...d.channels, ch] } : d)),
    )
    s.on('member:joined', ({ serverId, member }: { serverId: string; member: Member }) =>
      setDetail((d) => (d && d.id === serverId && !d.members.some((m) => m.id === member.id) ? { ...d, members: [...d.members, member] } : d)),
    )
    s.on('member:left', ({ serverId, userId }: { serverId: string; userId: string }) =>
      setDetail((d) => (d && d.id === serverId ? { ...d, members: d.members.filter((m) => m.id !== userId) } : d)),
    )
    s.on('voice:state', ({ serverId, channelId, users }: { serverId: string; channelId: string; users: VoiceUser[] }) =>
      setDetail((d) => (d && d.id === serverId ? { ...d, voice: { ...d.voice, [channelId]: users } } : d)),
    )
    s.on('presence', ({ userId, online }: { userId: string; online: boolean }) => {
      setDetail((d) => (d ? { ...d, members: d.members.map((m) => (m.id === userId ? { ...m, online } : m)) } : d))
      setDms((list) => list?.map((d) => (d.user.id === userId ? { ...d, user: { ...d.user, online } } : d)) ?? list)
    })

    // "Yazıyor..." süresi dolanları ekrandan düşürmek için saniyede bir saat güncelle
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(timer)
      s.disconnect()
    }
  }, [appendMessage, onDmMessage])

  // ---------- Sunucu listesini yükle ----------
  useEffect(() => {
    api<{ servers: ServerSummary[] }>('/servers')
      .then(({ servers }) => {
        setServers(servers)
        // Davet sayfasından geldiysek o sunucuyu, yoksa en son açılanı, o da yoksa ilkini aç
        const fromInvite = (location.state as { serverId?: string } | null)?.serverId
        const last = storage.get(LAST_SERVER_KEY)
        const pick = [fromInvite, last].find((id) => id && servers.some((s) => s.id === id)) ?? servers[0]?.id ?? null
        setActiveId(pick)
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Sunucular yüklenemedi.'))
  }, [location.state])

  // ---------- Seçili sunucunun detayını yükle ----------
  useEffect(() => {
    if (!activeId) return setDetail(null)
    storage.set(LAST_SERVER_KEY, activeId)
    let cancelled = false
    setDetail((d) => (d?.id === activeId ? d : null))
    api<{ server: ServerDetail }>(`/servers/${activeId}`)
      .then(({ server }) => !cancelled && setDetail(server))
      .catch((err) => !cancelled && setLoadError(err instanceof ApiError ? err.message : 'Sunucu yüklenemedi.'))
    return () => {
      cancelled = true
    }
  }, [activeId])

  useEffect(() => {
    if (!isMobile) setDrawer(null)
  }, [isMobile])

  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer])

  const textChannels = detail?.channels.filter((c) => c.type === 'TEXT') ?? []
  const activeDm = view === 'dms' ? dms?.find((d) => d.id === activeDmId) ?? null : null
  // DM'yi de sohbet alanına bir "kanal" olarak veriyoruz: mesaj, düzenleme, dosya hepsi aynı kodla çalışır
  const dmChannel: Channel | null = activeDm
    ? { id: activeDm.id, name: activeDm.user.displayName, type: 'DM', serverId: '', position: 0 }
    : null
  const channel =
    view === 'dms'
      ? dmChannel
      : textChannels.find((c) => c.id === lastChannel[detail?.id ?? '']) ?? textChannels[0] ?? null
  const channelId = channel?.id ?? null
  const current = channelId ? cache[channelId] : undefined

  useEffect(() => {
    if (view === 'dms' && activeDmId) setUnread((u) => (u[activeDmId] ? { ...u, [activeDmId]: 0 } : u))
  }, [view, activeDmId])

  const dmUnread = Object.values(unread).reduce((a, b) => a + b, 0)
  useEffect(() => {
    document.title = dmUnread ? `(${dmUnread}) Kivo` : 'Kivo'
  }, [dmUnread])

  // ---------- Kanal açılınca son mesajları yükle ----------
  useEffect(() => {
    if (!channelId || current) return
    setCache((c) => ({ ...c, [channelId]: { items: [], hasMore: false, loaded: false } }))
    api<{ messages: Message[]; hasMore: boolean }>(`/channels/${channelId}/messages`)
      .then(({ messages, hasMore }) =>
        setCache((c) => {
          // Yükleme sırasında WebSocket'ten gelen mesajlar varsa kaybolmasın
          const live = (c[channelId]?.items ?? []).filter((m) => !messages.some((x) => x.id === m.id))
          return { ...c, [channelId]: { items: [...messages, ...live], hasMore, loaded: true } }
        }),
      )
      // Hata olursa boş göster (sonsuz yeniden deneme döngüsüne girmesin)
      .catch(() => setCache((c) => ({ ...c, [channelId]: { items: [], hasMore: false, loaded: true } })))
  }, [channelId, current])

  if (!user) return null

  async function loadOlder() {
    if (!channelId || !current?.items.length) return
    const before = encodeURIComponent(current.items[0].createdAt)
    const { messages, hasMore } = await api<{ messages: Message[]; hasMore: boolean }>(
      `/channels/${channelId}/messages?before=${before}`,
    )
    setCache((c) => ({ ...c, [channelId]: { ...c[channelId], items: [...messages, ...c[channelId].items], hasMore } }))
  }

  async function send(content: string, attachmentIds: string[] = []): Promise<string | null> {
    const s = socketRef.current
    if (!s?.connected || !channelId) return 'Bağlantı yok, yeniden bağlanılıyor…'
    try {
      const res: SendAck = await s.timeout(8000).emitWithAck('message:send', { channelId, content, attachmentIds })
      if (!res.ok) return res.error
      appendMessage(res.message)
      return null
    } catch {
      return 'Mesaj gönderilemedi, tekrar dene.'
    }
  }

  // Düzenle / sil: sonuç WebSocket'ten herkese "message:updated" / "message:deleted" olarak gelir
  async function editMessage(id: string, content: string): Promise<string | null> {
    const s = socketRef.current
    if (!s?.connected) return 'Bağlantı yok, yeniden bağlanılıyor…'
    try {
      const res: { ok: boolean; error?: string } = await s.timeout(8000).emitWithAck('message:edit', { id, content })
      return res.ok ? null : res.error ?? 'Düzenlenemedi.'
    } catch {
      return 'Düzenlenemedi, tekrar dene.'
    }
  }

  async function deleteMessage(id: string): Promise<string | null> {
    const s = socketRef.current
    if (!s?.connected) return 'Bağlantı yok, yeniden bağlanılıyor…'
    try {
      const res: { ok: boolean; error?: string } = await s.timeout(8000).emitWithAck('message:delete', { id })
      return res.ok ? null : res.error ?? 'Silinemedi.'
    } catch {
      return 'Silinemedi, tekrar dene.'
    }
  }

  function notifyTyping() {
    const t = Date.now()
    if (!channelId || t - lastTypingSent.current < TYPING_THROTTLE_MS) return
    lastTypingSent.current = t
    socketRef.current?.emit('typing', { channelId })
  }

  function openDms() {
    setView('dms')
    setActiveDmId((id) => id ?? dms?.[0]?.id ?? null)
    if (isMobile) setDrawer('nav') // telefonda önce konuşma listesini göster
  }

  async function startDm(userId: string) {
    try {
      const { dm } = await api<{ dm: DmSummary }>('/dms', { userId })
      setDms((list) => (list?.some((d) => d.id === dm.id) ? list : [dm, ...(list ?? [])]))
      setView('dms')
      setActiveDmId(dm.id)
      setDrawer(null)
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Mesaj başlatılamadı.')
    }
  }

  function onServerReady(server: ServerDetail) {
    setServers((list) =>
      list?.some((s) => s.id === server.id)
        ? list
        : [...(list ?? []), { id: server.id, name: server.name, role: server.ownerId === user!.id ? 'OWNER' : 'MEMBER' }],
    )
    setDetail(server)
    setActiveId(server.id)
    setModal(null)
  }

  async function leaveServer() {
    if (!detail || !window.confirm(`${detail.name} sunucusundan ayrılmak istediğine emin misin?`)) return
    try {
      await api(`/servers/${detail.id}/leave`, {})
      if (voice.channel?.serverId === detail.id) voice.leave()
      const rest = (servers ?? []).filter((s) => s.id !== detail.id)
      setServers(rest)
      setActiveId(rest[0]?.id ?? null)
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Ayrılırken bir hata oluştu.')
    }
  }

  const typingNames = Object.entries((channelId && typing[channelId]) || {})
    .filter(([uid, until]) => until > now && uid !== user.id)
    .map(([uid]) =>
      activeDm?.user.id === uid ? activeDm.user.displayName : detail?.members.find((m) => m.id === uid)?.displayName ?? 'Biri',
    )

  const modals = (
    <>
      {modal?.kind === 'server' && <ServerModal onClose={() => setModal(null)} onDone={onServerReady} />}
      {modal?.kind === 'invite' && detail && (
        <InviteModal serverName={detail.name} inviteCode={detail.inviteCode} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'channel' && detail && (
        <ChannelModal serverId={detail.id} initialType={modal.type} onClose={() => setModal(null)} />
      )}
    </>
  )

  const topBar = (
    <TopBar
      servers={servers ?? []}
      activeId={activeId}
      onSelect={(id) => {
        setActiveId(id)
        setView('server')
      }}
      onAddServer={() => setModal({ kind: 'server' })}
      dmActive={view === 'dms'}
      dmUnread={dmUnread}
      onOpenDms={openDms}
      user={user}
      onLogout={logout}
    />
  )

  const banner = !connected && <div className="conn-banner">Bağlantı koptu, yeniden bağlanılıyor…</div>

  // ---------- Henüz hiç sunucu yoksa ----------
  if (servers && servers.length === 0 && view !== 'dms') {
    return (
      <div className="app empty">
        {topBar}
        <main className="empty-state">
          <img src="/logo.svg" alt="" width="72" height="72" />
          <h2>Henüz bir sunucun yok</h2>
          <p>Kendi sunucunu oluştur ya da bir arkadaşının davet linkiyle katıl.</p>
          <button className="primary" onClick={() => setModal({ kind: 'server' })}>Sunucu oluştur veya katıl</button>
        </main>
        {modals}
      </div>
    )
  }

  return (
    <div
      className={[
        'app',
        !isMobile && (!showMembers || view === 'dms') && 'no-members',
        drawer === 'nav' && 'nav-open',
        drawer === 'members' && 'members-open',
      ].filter(Boolean).join(' ')}
    >
      {topBar}
      {banner}
      {view === 'dms' ? (
        <DmSidebar
          dms={dms}
          activeId={activeDmId}
          unread={unread}
          meId={user.id}
          onSelect={(id) => {
            setActiveDmId(id)
            setDrawer(null)
          }}
          voice={voice}
        />
      ) : detail ? (
        <ChannelSidebar
          server={detail}
          isOwner={detail.ownerId === user.id}
          activeChannelId={channelId}
          onSelect={(id) => {
            setLastChannel((p) => ({ ...p, [detail.id]: id }))
            setDrawer(null) // telefonda kanal seçince menüyü kapat
          }}
          onInvite={() => setModal({ kind: 'invite' })}
          onAddChannel={(type) => setModal({ kind: 'channel', type })}
          onLeave={leaveServer}
          voice={voice}
        />
      ) : (
        <aside className="sidebar" />
      )}
      {channel ? (
        <ChatArea
          channel={channel}
          messages={current?.items ?? []}
          loading={!current?.loaded}
          hasMore={current?.hasMore ?? false}
          onLoadOlder={loadOlder}
          meId={user.id}
          typingNames={typingNames}
          onTyping={notifyTyping}
          onSend={send}
          onEdit={editMessage}
          onDelete={deleteMessage}
          canModerate={view === 'server' && detail?.ownerId === user.id}
          showMembers={isMobile ? drawer === 'members' : showMembers}
          onToggleMembers={() =>
            isMobile ? setDrawer((d) => (d === 'members' ? null : 'members')) : setShowMembers((s) => !s)
          }
          onOpenNav={() => setDrawer('nav')}
        />
      ) : (
        <main className="chat chat-placeholder">
          {view === 'dms'
            ? dms?.length
              ? 'Soldan bir konuşma seç.'
              : 'Özel mesajlaşmak için bir sunucunun üye listesinden birinin adına tıkla.'
            : loadError ?? 'Yükleniyor…'}
        </main>
      )}
      {view === 'server' && (isMobile || showMembers) && (
        <MemberPanel members={detail?.members ?? []} meId={user.id} onMessage={startDm} />
      )}
      {drawer && <div className="drawer-backdrop" onClick={() => setDrawer(null)} aria-hidden />}
      {modals}
    </div>
  )
}
