import express, { Router } from "express";
import rateLimit from "express-rate-limit";
import { prisma } from "../lib/prisma.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { canAccessChannel } from "../lib/messages.js";

export const attachmentsRouter = Router();
attachmentsRouter.use(requireAuth);

export const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
const ORPHAN_TTL_MS = 60 * 60 * 1000; // mesaja bağlanmayan yükleme 1 saat sonra silinir

// İzin verilen türler ve dosyanın ilk baytlarından tanıma ("sihirli sayı").
// Uzantıya/başlığa güvenmiyoruz: .png diye yüklenen bir HTML dosyası reddedilir.
const startsWith = (buf: Buffer, ...bytes: number[]) => bytes.every((b, i) => buf[i] === b);
const ALLOWED: Record<string, (b: Buffer) => boolean> = {
  "image/png": (b) => startsWith(b, 0x89, 0x50, 0x4e, 0x47),
  "image/jpeg": (b) => startsWith(b, 0xff, 0xd8, 0xff),
  "image/gif": (b) => startsWith(b, 0x47, 0x49, 0x46, 0x38),
  "image/webp": (b) => startsWith(b, 0x52, 0x49, 0x46, 0x46) && b.subarray(8, 12).toString() === "WEBP",
  "application/pdf": (b) => startsWith(b, 0x25, 0x50, 0x44, 0x46),
  "application/zip": (b) => startsWith(b, 0x50, 0x4b),
  "text/plain": (b) => !b.subarray(0, 1024).includes(0), // ikili (binary) içerik olmasın
};
const ALIASES: Record<string, string> = { "application/x-zip-compressed": "application/zip", "image/jpg": "image/jpeg" };
export const isImage = (mime: string) => mime.startsWith("image/");

const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test", // testler çok hızlı istek atar
  message: { error: "Çok fazla dosya yükledin, biraz bekle." },
});

// ---------- POST /api/channels/:id/attachments : dosya yükle (ham gövde, en fazla 8 MB) ----------
attachmentsRouter.post(
  "/channels/:id/attachments",
  uploadLimiter,
  express.raw({ type: () => true, limit: MAX_FILE_BYTES }),
  async (req: AuthedRequest, res) => {
    const channel = await prisma.channel.findUnique({ where: { id: String(req.params.id) } });
    if (!channel || channel.type === "VOICE" || !(await canAccessChannel(req.userId!, channel)))
      return res.status(404).json({ error: "Kanal bulunamadı." });

    const data = req.body as Buffer;
    if (!Buffer.isBuffer(data) || data.length === 0) return res.status(400).json({ error: "Dosya boş." });

    const raw = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    const mimeType = ALIASES[raw] ?? raw;
    const check = ALLOWED[mimeType];
    if (!check) return res.status(415).json({ error: "Bu dosya türü desteklenmiyor. Resim, PDF, TXT veya ZIP gönderebilirsin." });
    if (!check(data)) return res.status(415).json({ error: "Dosyanın içeriği türüyle uyuşmuyor." });

    let filename = "dosya";
    try {
      filename = decodeURIComponent(String(req.headers["x-filename"] ?? "dosya"));
    } catch { /* bozuk ad: varsayılanı kullan */ }
    filename = filename.replace(/[\\/\u0000-\u001f"]/g, "_").slice(0, 120) || "dosya";

    const dim = (h: unknown) => {
      const n = Number(h);
      return Number.isInteger(n) && n > 0 && n < 20000 ? n : null;
    };

    const attachment = await prisma.attachment.create({
      data: {
        channelId: channel.id,
        uploaderId: req.userId!,
        filename,
        mimeType,
        size: data.length,
        width: isImage(mimeType) ? dim(req.headers["x-width"]) : null,
        height: isImage(mimeType) ? dim(req.headers["x-height"]) : null,
        data: new Uint8Array(data),
      },
      select: { id: true, filename: true, mimeType: true, size: true, width: true, height: true },
    });
    res.status(201).json({ attachment });
  },
);

// ---------- GET /api/attachments/:id : dosyayı indir / göster ----------
attachmentsRouter.get("/attachments/:id", async (req: AuthedRequest, res) => {
  const a = await prisma.attachment.findUnique({ where: { id: String(req.params.id) }, include: { channel: true } });
  // Henüz gönderilmemiş yüklemeyi sadece yükleyen görebilir
  const visible = a && (a.messageId ? await canAccessChannel(req.userId!, a.channel) : a.uploaderId === req.userId);
  if (!a || !visible) return res.status(404).json({ error: "Dosya bulunamadı." });

  const inline = isImage(a.mimeType) || a.mimeType === "application/pdf";
  res.set({
    "Content-Type": a.mimeType,
    "Content-Length": String(a.data.length),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
    "Cache-Control": "private, max-age=31536000, immutable", // içerik hiç değişmez
    "X-Content-Type-Options": "nosniff", // tarayıcı türü tahmin etmeye çalışmasın
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
  });
  res.end(Buffer.from(a.data));
});

/** Bir mesaja bağlanmamış eski yüklemeleri sil (saatte bir çalışır) */
export function startOrphanCleanup() {
  const run = () =>
    prisma.attachment
      .deleteMany({ where: { messageId: null, createdAt: { lt: new Date(Date.now() - ORPHAN_TTL_MS) } } })
      .catch((err: unknown) => console.error("Ek temizliği başarısız:", err));
  setInterval(run, ORPHAN_TTL_MS).unref();
}
