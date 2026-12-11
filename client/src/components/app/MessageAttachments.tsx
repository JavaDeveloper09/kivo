import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment } from '../../lib/types'
import { attachmentUrl, formatSize, isImageType } from '../../lib/upload'

const MAX_W = 360
const MAX_H = 300

/** Resmi oranını bozmadan MAX_W x MAX_H kutusuna sığdır (yer önceden ayrılsın, sayfa zıplamasın) */
function fitSize(a: Attachment) {
  if (!a.width || !a.height) return undefined
  const scale = Math.min(1, MAX_W / a.width, MAX_H / a.height)
  return { width: Math.round(a.width * scale), aspectRatio: `${a.width} / ${a.height}` }
}

/** Mesajın altındaki resimler ve dosya kartları */
export default function MessageAttachments({ items }: { items: Attachment[] }) {
  const [zoom, setZoom] = useState<Attachment | null>(null)
  if (!items.length) return null

  return (
    <div className="attachments">
      {items.map((a) =>
        isImageType(a.mimeType) ? (
          <button key={a.id} className="att-image" onClick={() => setZoom(a)} aria-label={`${a.filename} resmini büyüt`}>
            <img src={attachmentUrl(a.id)} alt={a.filename} loading="lazy" style={fitSize(a)} />
          </button>
        ) : (
          <a key={a.id} className="att-file" href={attachmentUrl(a.id)} target="_blank" rel="noopener" download={a.mimeType !== 'application/pdf' ? a.filename : undefined}>
            <span className="att-icon" aria-hidden>{a.mimeType === 'application/pdf' ? 'PDF' : a.mimeType === 'text/plain' ? 'TXT' : 'ZIP'}</span>
            <span className="att-meta">
              <strong>{a.filename}</strong>
              <span>{formatSize(a.size)}</span>
            </span>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
              <path fill="currentColor" d="M5 20h14v-2H5v2Zm7-3 5-5h-3V4h-4v8H7l5 5Z" />
            </svg>
          </a>
        ),
      )}
      {zoom && <Lightbox item={zoom} onClose={() => setZoom(null)} />}
    </div>
  )
}

function Lightbox({ item, onClose }: { item: Attachment; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Portal: pencere mesajın içinde değil, sayfanın en üst katmanında açılsın (tam ekran)
  return createPortal(
    <div className="lightbox" onClick={onClose} role="dialog" aria-modal="true" aria-label={item.filename}>
      <img src={attachmentUrl(item.id)} alt={item.filename} onClick={(e) => e.stopPropagation()} />
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <span>{item.filename} · {formatSize(item.size)}</span>
        <a href={attachmentUrl(item.id)} target="_blank" rel="noopener">Orijinali aç</a>
        <button onClick={onClose} aria-label="Kapat">✕</button>
      </div>
    </div>,
    document.body,
  )
}
