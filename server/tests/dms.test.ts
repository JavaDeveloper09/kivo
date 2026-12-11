import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PNG, startApp, type TestUser } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
let ali: TestUser, ayse: TestUser, merakli: TestUser, yabanci: TestUser;
let dmId: string;

beforeAll(async () => {
  app = await startApp();
  [ali, ayse, merakli, yabanci] = await Promise.all(["ali", "ayse", "merakli", "yabanci"].map((u) => app.register(u)));
  const srv = (await app.api(ali.cookie, "POST", "/servers", { name: "Ortak" })).data.server;
  for (const u of [ayse, merakli]) await app.api(u.cookie, "POST", `/invites/${srv.inviteCode}/join`);
});
afterAll(() => app.close());

describe("DM başlatma", () => {
  it("ortak sunucu yoksa DM açılamaz, kendine DM açılamaz", async () => {
    expect((await app.api(yabanci.cookie, "POST", "/dms", { userId: ali.user.id })).status).toBe(403);
    expect((await app.api(ali.cookie, "POST", "/dms", { userId: ali.user.id })).status).toBe(400);
  });

  it("aynı iki kişi için her iki taraftan da tek bir DM kanalı olur", async () => {
    const r = await app.api(ali.cookie, "POST", "/dms", { userId: ayse.user.id });
    expect(r.status).toBe(200);
    expect(r.data.dm).toMatchObject({ user: { username: "ayse" }, lastMessage: null });
    dmId = r.data.dm.id;
    expect((await app.api(ali.cookie, "POST", "/dms", { userId: ayse.user.id })).data.dm.id).toBe(dmId);
    expect((await app.api(ayse.cookie, "POST", "/dms", { userId: ali.user.id })).data.dm.id).toBe(dmId);
  });
});

describe("DM gizliliği", () => {
  it("mesaj ve 'yazıyor' sadece karşı tarafa gider, aynı sunucudaki üçüncü kişiye gitmez", async () => {
    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const sMer = await app.connect(merakli.cookie);

    const typing = app.waitFor(sAyse, "typing");
    const noTyping = app.expectNoEvent(sMer, "typing");
    sAli.emit("typing", { channelId: dmId });
    expect((await typing).channelId).toBe(dmId);
    expect(await noTyping).toBe(true);

    const got = app.waitFor(sAyse, "message:new");
    const noMsg = app.expectNoEvent(sMer, "message:new");
    expect((await sAli.emitWithAck("message:send", { channelId: dmId, content: "Bu özel bir mesaj" })).ok).toBe(true);
    expect((await got).content).toBe("Bu özel bir mesaj");
    expect(await noMsg).toBe(true);
  });

  it("üçüncü kişi DM geçmişini okuyamaz, DM'ye yazamaz", async () => {
    const sMer = await app.connect(merakli.cookie);
    expect((await app.api(merakli.cookie, "GET", `/channels/${dmId}/messages`)).status).toBe(404);
    expect((await sMer.emitWithAck("message:send", { channelId: dmId, content: "sızdım" })).ok).toBe(false);
  });

  it("DM'deki resmi sadece iki taraf indirebilir", async () => {
    const up = await fetch(`${app.base}/api/channels/${dmId}/attachments`, {
      method: "POST",
      headers: { cookie: ayse.cookie, "Content-Type": "image/png" },
      body: new Uint8Array(PNG),
    }).then((r) => r.json() as Promise<any>);
    const sAyse = await app.connect(ayse.cookie);
    expect((await sAyse.emitWithAck("message:send", { channelId: dmId, content: "", attachmentIds: [up.attachment.id] })).ok).toBe(true);
    const dl = (cookie: string) => fetch(`${app.base}/api/attachments/${up.attachment.id}`, { headers: { cookie } }).then((r) => r.status);
    expect(await dl(ali.cookie)).toBe(200);
    expect(await dl(merakli.cookie)).toBe(404);
  });

  it("DM'de sadece yazan kendi mesajını silebilir/düzenleyebilir", async () => {
    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const m = (await sAli.emitWithAck("message:send", { channelId: dmId, content: "Selam" })).message;
    expect((await sAyse.emitWithAck("message:delete", { id: m.id })).ok).toBe(false);
    expect((await sAli.emitWithAck("message:edit", { id: m.id, content: "Selam (düzeltme)" })).ok).toBe(true);
  });
});

describe("DM listesi", () => {
  it("son mesaj, çevrimiçi bilgisi ve en son konuşulan üstte", async () => {
    await app.connect(ali.cookie);
    const r = await app.api(ayse.cookie, "GET", "/dms");
    expect(r.data.dms).toHaveLength(1);
    expect(r.data.dms[0]).toMatchObject({ user: { username: "ali", online: true } });
    expect((await app.api(merakli.cookie, "GET", "/dms")).data.dms).toHaveLength(0);

    const dm2 = (await app.api(ali.cookie, "POST", "/dms", { userId: merakli.user.id })).data.dm;
    const s = await app.connect(ali.cookie);
    await s.emitWithAck("message:send", { channelId: dm2.id, content: "en yeni" });
    const list = await app.api(ali.cookie, "GET", "/dms");
    expect(list.data.dms.map((d: any) => d.id)).toEqual([dm2.id, dmId]);
    expect(list.data.dms[0].lastMessage.content).toBe("en yeni");
  });
});
