import type { Server as HttpServer } from "node:http";
import type { Prisma } from "@prisma/client";
import { Server as IOServer, type Socket } from "socket.io";
import { parseCookie } from "cookie";
import { prisma } from "./lib/prisma.js";
import { COOKIE_NAME, verifyToken } from "./lib/auth.js";
import { joinVoice, leaveVoice, updateVoice, type VoiceChange } from "./voice.js";
import { canAccessChannel, channelRoom, messageInclude } from "./lib/messages.js";
import { MAX_ATTACHMENTS_PER_MESSAGE } from "./routes/attachments.js";

/**
 * Oda (room) düzeni:
 *   user:<userId>     -> o kullanıcının tüm açık sekmeleri/cihazları
 *   server:<serverId> -> o sunucunun tüm üyeleri
 * Bir mesaj "server:<id>" odasına yayınlanır, üyeler hangi kanalda olduklarına göre filtreler.
 */

let io: IOServer | null = null;

// Çevrimiçi durumu: kullanıcı başına açık bağlantı sayısı (iki sekme açıksa 2)
const connections = new Map<string, number>();
export const isOnline = (userId: string) => (connections.get(userId) ?? 0) > 0;

export function getIO() {
  if (!io) throw new Error("Realtime henüz başlatılmadı");
  return io;
}

const MAX_MESSAGE_LENGTH = 2000;
// Basit spam koruması: bağlantı başına 5 saniyede en fazla 8 mesaj
const RATE_WINDOW_MS = 5000;
const RATE_MAX = 8;

type Ack = (res: { ok: true; message?: unknown } | { ok: false; error: string }) => void;

export function initRealtime(httpServer: HttpServer, clientOrigin: string | undefined) {
  io = new IOServer(httpServer, {
    cors: { origin: clientOrigin, credentials: true },
  });

  // Bağlantı kurulmadan önce cookie'deki JWT ile kimlik doğrula
  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? "");
    const userId = verifyToken(cookies[COOKIE_NAME]);
    if (!userId) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  });

  io.on("connection", async (socket: Socket) => {
    const userId: string = socket.data.userId;
    const sentAt: number[] = [];
    // Basit spam koruması: son RATE_WINDOW_MS içinde RATE_MAX'tan fazla mesaj/düzenleme yok
    const rateLimited = () => {
      const now = Date.now();
      while (sentAt.length && now - sentAt[0] > RATE_WINDOW_MS) sentAt.shift();
      if (sentAt.length >= RATE_MAX) return true;
      sentAt.push(now);
      return false;
    };

    socket.join(`user:${userId}`);
    const count = (connections.get(userId) ?? 0) + 1;
    connections.set(userId, count);

    // ÖNEMLİ: Olay dinleyicileri aşağıda HEMEN (beklemeden) kuruluyor. Sunucu odalarına katılma
    // veritabanı sorgusu gerektirdiği için arka planda yapılıyor. Önce bekleyip sonra dinleyici
    // kursaydık, bağlanır bağlanmaz gönderilen mesajlar o arada kaybolurdu (testler bunu yakaladı).
    // Oda bilgisine ihtiyaç duyan işlemler (ses kanalı) önce "ready"yi bekler.
    const ready = (async () => {
      const memberships = await prisma.member.findMany({ where: { userId }, select: { serverId: true } });
      const serverIds = memberships.map((m: { serverId: string }) => m.serverId);
      serverIds.forEach((id: string) => socket.join(`server:${id}`));
      // İlk bağlantıysa üyelere "çevrimiçi oldu" de
      if (count === 1 && socket.connected) broadcastPresence(userId, true, serverIds);
    })().catch((err) => console.error("Odalara katılırken hata:", err));

    // ---------- Mesaj gönder ----------
    socket.on(
      "message:send",
      async (payload: { channelId?: string; content?: string; attachmentIds?: unknown }, ack?: Ack) => {
        const reply: Ack = typeof ack === "function" ? ack : () => {};
        try {
          const content = String(payload?.content ?? "").trim();
          const attachmentIds = Array.isArray(payload?.attachmentIds)
            ? [...new Set(payload.attachmentIds.map(String))]
            : [];
          if (!content && attachmentIds.length === 0) return reply({ ok: false, error: "Boş mesaj gönderilemez." });
          if (content.length > MAX_MESSAGE_LENGTH)
            return reply({ ok: false, error: `Mesaj en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.` });
          if (attachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE)
            return reply({ ok: false, error: `Bir mesajda en fazla ${MAX_ATTACHMENTS_PER_MESSAGE} dosya olabilir.` });
          if (rateLimited()) return reply({ ok: false, error: "Çok hızlı yazıyorsun, biraz yavaşla." });

          const channel = await prisma.channel.findUnique({ where: { id: String(payload?.channelId ?? "") } });
          if (!channel || channel.type === "VOICE") return reply({ ok: false, error: "Kanal bulunamadı." });
          // Üyelik kontrolü: sadece kanalı görebilenler yazabilir
          if (!(await canAccessChannel(userId, channel))) return reply({ ok: false, error: "Bu kanala yazamazsın." });

          // Ekler: bu kişinin bu kanala yüklediği ve henüz bir mesaja bağlanmamış dosyalar olmalı
          if (attachmentIds.length) {
            const usable = await prisma.attachment.count({
              where: { id: { in: attachmentIds }, uploaderId: userId, channelId: channel.id, messageId: null },
            });
            if (usable !== attachmentIds.length)
              return reply({ ok: false, error: "Dosyalardan biri bulunamadı, tekrar yükle." });
          }

          const message = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const created = await tx.message.create({ data: { content, channelId: channel.id, authorId: userId } });
            if (attachmentIds.length)
              await tx.attachment.updateMany({
                where: { id: { in: attachmentIds }, uploaderId: userId, messageId: null },
                data: { messageId: created.id },
              });
            return tx.message.findUnique({ where: { id: created.id }, include: messageInclude });
          });

          // Gönderen dahil kanalı görebilen herkese yayınla
          io!.to(channelRoom(channel)).emit("message:new", message);
          reply({ ok: true, message });
        } catch (err) {
          console.error(err);
          reply({ ok: false, error: "Mesaj gönderilemedi." });
        }
      },
    );

    // ---------- Mesaj düzenle (sadece yazan kişi) ----------
    socket.on("message:edit", async (payload: { id?: string; content?: string }, ack?: Ack) => {
      const reply: Ack = typeof ack === "function" ? ack : () => {};
      try {
        const content = String(payload?.content ?? "").trim();
        if (content.length > MAX_MESSAGE_LENGTH)
          return reply({ ok: false, error: `Mesaj en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.` });
        if (rateLimited()) return reply({ ok: false, error: "Çok hızlı işlem yapıyorsun, biraz yavaşla." });

        const msg = await prisma.message.findUnique({ where: { id: String(payload?.id ?? "") }, include: { channel: true } });
        if (!msg) return reply({ ok: false, error: "Mesaj bulunamadı." });
        if (msg.authorId !== userId) return reply({ ok: false, error: "Sadece kendi mesajını düzenleyebilirsin." });
        if (!content && (await prisma.attachment.count({ where: { messageId: msg.id } })) === 0)
          return reply({ ok: false, error: "Mesaj boş olamaz. Silmek için sil butonunu kullan." });

        const message = await prisma.message.update({
          where: { id: msg.id },
          data: { content, editedAt: new Date() },
          include: messageInclude,
        });
        io!.to(channelRoom(msg.channel)).emit("message:updated", message);
        reply({ ok: true, message });
      } catch (err) {
        console.error(err);
        reply({ ok: false, error: "Mesaj düzenlenemedi." });
      }
    });

    // ---------- Mesaj sil (yazan kişi ya da sunucu kurucusu) ----------
    socket.on("message:delete", async (payload: { id?: string }, ack?: Ack) => {
      const reply: Ack = typeof ack === "function" ? ack : () => {};
      try {
        const msg = await prisma.message.findUnique({ where: { id: String(payload?.id ?? "") }, include: { channel: true } });
        if (!msg) return reply({ ok: false, error: "Mesaj bulunamadı." });

        let allowed = msg.authorId === userId;
        if (!allowed && msg.channel.serverId) {
          const member = await prisma.member.findUnique({
            where: { userId_serverId: { userId, serverId: msg.channel.serverId } },
          });
          allowed = member?.role === "OWNER"; // kurucu sunucusunu temiz tutabilsin
        }
        if (!allowed) return reply({ ok: false, error: "Bu mesajı silme yetkin yok." });

        await prisma.message.delete({ where: { id: msg.id } });
        io!.to(channelRoom(msg.channel)).emit("message:deleted", { id: msg.id, channelId: msg.channelId });
        reply({ ok: true });
      } catch (err) {
        console.error(err);
        reply({ ok: false, error: "Mesaj silinemedi." });
      }
    });

    // ---------- "Yazıyor..." ----------
    socket.on("typing", async (payload: { channelId?: string }) => {
      const channel = await prisma.channel.findUnique({ where: { id: String(payload?.channelId ?? "") } });
      if (!channel || !(await canAccessChannel(userId, channel))) return;
      socket.to(channelRoom(channel)).emit("typing", { channelId: channel.id, userId });
    });

    // ---------- Ses kanalı durumu ----------
    // Ses LiveKit üzerinden akar; burada sadece "kim hangi ses kanalında" bilgisini tutuyoruz.
    socket.on("voice:join", async (payload: { channelId?: string; muted?: boolean; deafened?: boolean }, ack?: Ack) => {
      const reply: Ack = typeof ack === "function" ? ack : () => {};
      await ready; // aşağıdaki üyelik kontrolü odalara katılmış olmayı gerektiriyor
      const channel = await prisma.channel.findUnique({ where: { id: String(payload?.channelId ?? "") } });
      if (!channel || channel.type !== "VOICE" || !channel.serverId) return reply({ ok: false, error: "Ses kanalı bulunamadı." });
      if (!socket.rooms.has(`server:${channel.serverId}`)) return reply({ ok: false, error: "Bu sunucunun üyesi değilsin." });
      joinVoice({
        userId,
        channelId: channel.id,
        serverId: channel.serverId,
        socketId: socket.id,
        muted: !!payload?.muted,
        deafened: !!payload?.deafened,
      }).forEach(broadcastVoice);
      reply({ ok: true });
    });

    socket.on("voice:leave", () => {
      const change = leaveVoice(userId, socket.id);
      if (change) broadcastVoice(change);
    });

    socket.on("voice:update", (payload: { muted?: boolean; deafened?: boolean }) => {
      const change = updateVoice(userId, socket.id, payload ?? {});
      if (change) broadcastVoice(change);
    });

    socket.on("disconnect", async () => {
      // Bu bağlantıdan ses kanalına girildiyse çıkar
      const voiceChange = leaveVoice(userId, socket.id);
      if (voiceChange) broadcastVoice(voiceChange);

      const left = (connections.get(userId) ?? 1) - 1;
      if (left > 0) return connections.set(userId, left);
      connections.delete(userId);
      // Bağlantı sırasında yeni sunuculara katılmış olabilir, güncel listeyi al
      const current = await prisma.member.findMany({ where: { userId }, select: { serverId: true } });
      broadcastPresence(userId, false, current.map((m: { serverId: string }) => m.serverId));
    });
  });

  return io;
}

export function broadcastVoice(change: VoiceChange) {
  io?.to(`server:${change.serverId}`).emit("voice:state", change);
}

function broadcastPresence(userId: string, online: boolean, serverIds: string[]) {
  if (!io || serverIds.length === 0) return;
  io.to(serverIds.map((id) => `server:${id}`)).emit("presence", { userId, online });
}
