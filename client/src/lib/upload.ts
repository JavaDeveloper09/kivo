import type { Attachment } from './types'

export const MAX_FILE_BYTES = 8 * 1024 * 1024
export const MAX_FILES = 5
const MAX_IMAGE_SIDE = 1920 // daha büyük resimler bu boyuta küçültülür
const COMPRESS_OVER_BYTES = 1.5 * 1024 * 1024

// Sunucunun kabul ettiği türler (uzantıdan tür tahmini: Windows bazen türü boş bırakıyor)
const ALLOWED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'application/zip', 'application/x-zip-compressed', 'text/plain']
const BY_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain' }

export type Prepared = { blob: Blob; type: string; name: string; width?: number; height?: number }

export const isImageType = (t: string) => t.startsWith('image/')

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
}

/**
 * Yüklemeden önce hazırla: türü doğrula, büyük resimleri tarayıcıda küçült.
 * (Sunucuya ve veritabanına daha az veri gider; telefonla çekilen 5 MB'lık fotoğraf ~300 KB'a iner.)
 */
export async function prepareFile(file: File): Promise<Prepared> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  const type = ALLOWED.includes(file.type) ? file.type : BY_EXT[ext]
  if (!type) throw new Error(`${file.name}: bu tür desteklenmiyor (resim, PDF, TXT, ZIP gönderebilirsin).`)

  if (!isImageType(type)) {
    if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: en fazla 8 MB olabilir.`)
    return { blob: file, type, name: file.name }
  }

  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }) // telefon fotoğrafı yan dönmesin
  } catch {
    throw new Error(`${file.name}: resim okunamadı.`)
  }
  const { width, height } = bmp
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height))

  // GIF'ler (animasyon bozulmasın) ve zaten küçük resimler olduğu gibi gider
  if (type === 'image/gif' || (scale === 1 && file.size <= COMPRESS_OVER_BYTES)) {
    bmp.close()
    if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: en fazla 8 MB olabilir.`)
    return { blob: file, type, name: file.name, width, height }
  }

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()

  // WebP en küçüğü; desteklemeyen tarayıcı (eski Safari) PNG döndürür, o zaman JPEG kullan
  let blob = await canvasToBlob(canvas, 'image/webp', 0.85)
  if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', 0.85)
  if (!blob) throw new Error(`${file.name}: resim küçültülemedi.`)
  if (blob.size >= file.size && file.size <= MAX_FILE_BYTES) return { blob: file, type, name: file.name, width, height }
  if (blob.size > MAX_FILE_BYTES) throw new Error(`${file.name}: çok büyük.`)

  const newExt = blob.type === 'image/webp' ? 'webp' : 'jpg'
  const name = file.name.replace(/\.[^.]+$/, '') + '.' + newExt
  return { blob, type: blob.type, name, width: canvas.width, height: canvas.height }
}

/** Dosyayı yükle; ilerlemeyi (0-1) bildirir. fetch ilerleme veremediği için XMLHttpRequest. */
export function uploadAttachment(channelId: string, p: Prepared, onProgress: (ratio: number) => void) {
  return new Promise<Attachment>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/channels/${channelId}/attachments`)
    xhr.withCredentials = true
    xhr.setRequestHeader('Content-Type', p.type)
    xhr.setRequestHeader('X-Filename', encodeURIComponent(p.name))
    if (p.width && p.height) {
      xhr.setRequestHeader('X-Width', String(p.width))
      xhr.setRequestHeader('X-Height', String(p.height))
    }
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => {
      let data: { attachment?: Attachment; error?: string } = {}
      try {
        data = JSON.parse(xhr.responseText)
      } catch { /* boş cevap */ }
      if (xhr.status === 201 && data.attachment) resolve(data.attachment)
      else reject(new Error(data.error ?? 'Yükleme başarısız.'))
    }
    xhr.onerror = () => reject(new Error('Bağlantı hatası, tekrar dene.'))
    xhr.send(p.blob)
  })
}

export const attachmentUrl = (id: string) => `/api/attachments/${id}`
