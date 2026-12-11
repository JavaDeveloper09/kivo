import { prisma } from "./prisma.js";

/** Mesajla birlikte dönecek alanlar: yazar + eklerin bilgisi (dosyanın kendisi değil) */
export const messageInclude = {
  author: { select: { id: true, username: true, displayName: true } },
  channel: { select: { type: true } }, // istemci yeni bir DM'den gelen mesajı tanısın
  attachments: {
    select: { id: true, filename: true, mimeType: true, size: true, width: true, height: true },
    orderBy: { createdAt: "asc" as const },
  },
};

type ChannelLike = { type: string; serverId: string | null; dmUserAId?: string | null; dmUserBId?: string | null };

/** Kullanıcı bu kanalı görebilir mi? Sunucu kanalı: sunucunun üyesi olmalı. DM: iki kişiden biri olmalı. */
export async function canAccessChannel(userId: string, channel: ChannelLike) {
  if (channel.type === "DM") return channel.dmUserAId === userId || channel.dmUserBId === userId;
  if (!channel.serverId) return false;
  const member = await prisma.member.findUnique({
    where: { userId_serverId: { userId, serverId: channel.serverId } },
  });
  return !!member;
}

/** Bir kanalın olaylarının yayınlanacağı oda(lar): sunucu kanalı -> sunucunun odası, DM -> iki kişinin kendi odaları */
export function channelRoom(channel: ChannelLike): string | string[] {
  if (channel.type === "DM") return [`user:${channel.dmUserAId}`, `user:${channel.dmUserBId}`];
  return `server:${channel.serverId}`;
}
