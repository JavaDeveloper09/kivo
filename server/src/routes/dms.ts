import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { isOnline } from "../realtime.js";

export const dmsRouter = Router();
dmsRouter.use(requireAuth);

const userSelect = { id: true, username: true, displayName: true } as const;
type DmChannel = {
  id: string;
  dmUserA: { id: string; username: string; displayName: string } | null;
  dmUserB: { id: string; username: string; displayName: string } | null;
  createdAt: Date;
  messages: { content: string; createdAt: Date; authorId: string; _count: { attachments: number } }[];
};

/** DM kanalını listede gösterilecek hale getir: karşıdaki kişi + son mesaj */
function summary(ch: DmChannel, me: string) {
  const other = ch.dmUserA?.id === me ? ch.dmUserB! : ch.dmUserA!;
  const last = ch.messages[0];
  return {
    id: ch.id,
    user: { ...other, online: isOnline(other.id) },
    lastMessage: last
      ? { content: last.content, createdAt: last.createdAt, authorId: last.authorId, hasAttachment: last._count.attachments > 0 }
      : null,
    lastActivity: (last?.createdAt ?? ch.createdAt).toISOString(),
  };
}

const dmInclude = {
  dmUserA: { select: userSelect },
  dmUserB: { select: userSelect },
  messages: {
    orderBy: { createdAt: "desc" as const },
    take: 1,
    select: { content: true, createdAt: true, authorId: true, _count: { select: { attachments: true } } },
  },
};

// ---------- GET /api/dms : özel mesajlarım (en son konuşulan üstte) ----------
dmsRouter.get("/dms", async (req: AuthedRequest, res) => {
  const me = req.userId!;
  const channels = await prisma.channel.findMany({
    where: { type: "DM", OR: [{ dmUserAId: me }, { dmUserBId: me }] },
    include: dmInclude,
  });
  const dms = channels.map((c: DmChannel) => summary(c, me)).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
  res.json({ dms });
});

// ---------- POST /api/dms : biriyle DM başlat (varsa olanı döner) ----------
dmsRouter.post("/dms", async (req: AuthedRequest, res) => {
  const parsed = z.object({ userId: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Kişi seçilmedi." });
  const me = req.userId!;
  const other = parsed.data.userId;
  if (other === me) return res.status(400).json({ error: "Kendine mesaj atamazsın." });

  // Spam olmasın: sadece ortak bir sunucusu olan kişiye yazılabilir
  const shared = await prisma.member.findFirst({
    where: { userId: me, server: { members: { some: { userId: other } } } },
    select: { id: true },
  });
  if (!shared) return res.status(403).json({ error: "Sadece ortak bir sunucuda olduğun kişilere mesaj atabilirsin." });

  // Aynı iki kişi için tek kanal: id'leri sıralayıp benzersiz anahtar olarak kullan
  const [a, b] = [me, other].sort();
  const channel = await prisma.channel.upsert({
    where: { dmUserAId_dmUserBId: { dmUserAId: a, dmUserBId: b } },
    update: {},
    create: { type: "DM", name: "dm", dmUserAId: a, dmUserBId: b },
    include: dmInclude,
  });
  res.json({ dm: summary(channel, me) });
});
