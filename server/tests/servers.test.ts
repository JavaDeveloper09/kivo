import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type TestUser } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
let ali: TestUser, ayse: TestUser, yabanci: TestUser;
let server: any;

beforeAll(async () => {
  app = await startApp();
  [ali, ayse, yabanci] = await Promise.all([app.register("ali"), app.register("ayse"), app.register("yabanci")]);
});
afterAll(() => app.close());

describe("sunucular ve davetler", () => {
  it("giriş yapmadan sunuculara erişilemez", async () => {
    expect((await app.api(null, "GET", "/servers")).status).toBe(401);
  });

  it("sunucu varsayılan kanallarla oluşur, kurucu çevrimiçi görünür", async () => {
    await app.connect(ali.cookie);
    const r = await app.api(ali.cookie, "POST", "/servers", { name: "Kod Ekibi" });
    server = r.data.server;
    expect(r.status).toBe(201);
    expect(server.channels.map((c: any) => [c.name, c.type])).toEqual([["genel", "TEXT"], ["Genel Ses", "VOICE"]]);
    expect(server.members).toEqual([expect.objectContaining({ username: "ali", role: "OWNER", online: true })]);
    expect((await app.api(ali.cookie, "POST", "/servers", { name: "a" })).status).toBe(400);
  });

  it("davet linkiyle katılınca diğer üyelere anında bildirilir", async () => {
    const sAli = await app.connect(ali.cookie);
    expect((await app.api(ayse.cookie, "GET", `/servers/${server.id}`)).status).toBe(404); // henüz üye değil

    const preview = await app.api(ayse.cookie, "GET", `/invites/${server.inviteCode}`);
    expect(preview.data).toMatchObject({ server: { name: "Kod Ekibi", memberCount: 1 }, alreadyMember: false });
    expect((await app.api(ayse.cookie, "GET", "/invites/yokboyle")).status).toBe(404);

    const joined = app.waitFor(sAli, "member:joined");
    const r = await app.api(ayse.cookie, "POST", `/invites/${server.inviteCode}/join`);
    expect(r.data.server.members).toHaveLength(2);
    expect((await joined).member.username).toBe("ayse");

    const again = await app.api(ayse.cookie, "POST", `/invites/${server.inviteCode}/join`);
    expect(again.data.server.members).toHaveLength(2); // çift üyelik olmaz
  });

  it("kanalı sadece kurucu ekler; yazı kanalı adları düzenlenir", async () => {
    expect((await app.api(ayse.cookie, "POST", `/servers/${server.id}/channels`, { name: "x" })).status).toBe(403);
    const sAyse = await app.connect(ayse.cookie);
    const created = app.waitFor(sAyse, "channel:created");
    const r = await app.api(ali.cookie, "POST", `/servers/${server.id}/channels`, { name: "Oyun Sohbeti", type: "TEXT" });
    expect(r.data.channel.name).toBe("oyun-sohbeti");
    expect((await created).name).toBe("oyun-sohbeti");
  });
});

describe("anlık mesajlaşma", () => {
  const genel = () => server.channels.find((c: any) => c.type === "TEXT");

  it("mesaj diğer üyeye anında gider, üye olmayana gitmez", async () => {
    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const sYab = await app.connect(yabanci.cookie);
    const got = app.waitFor(sAyse, "message:new");
    const noLeak = app.expectNoEvent(sYab, "message:new");

    const ack = await sAli.emitWithAck("message:send", { channelId: genel().id, content: "  Selam Ayşe!  " });
    expect(ack.ok).toBe(true);
    expect(ack.message.content).toBe("Selam Ayşe!");
    expect((await got).author.username).toBe("ali");
    expect(await noLeak).toBe(true);
  });

  it("boş mesaj, ses kanalına mesaj ve üye olmayanın mesajı reddedilir", async () => {
    const sAli = await app.connect(ali.cookie);
    const sYab = await app.connect(yabanci.cookie);
    const voice = server.channels.find((c: any) => c.type === "VOICE");
    expect((await sAli.emitWithAck("message:send", { channelId: genel().id, content: "   " })).ok).toBe(false);
    expect((await sAli.emitWithAck("message:send", { channelId: voice.id, content: "x" })).ok).toBe(false);
    expect((await sYab.emitWithAck("message:send", { channelId: genel().id, content: "sızdım" })).ok).toBe(false);
  });

  it("'yazıyor' bildirimi diğer üyeye gider", async () => {
    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const typing = app.waitFor(sAyse, "typing");
    sAli.emit("typing", { channelId: genel().id });
    expect(await typing).toEqual({ channelId: genel().id, userId: ali.user.id });
  });

  it("spam koruması: 5 saniyede 8'den fazla mesaj reddedilir", async () => {
    const s = await app.connect(ayse.cookie);
    const results = [];
    for (let i = 1; i <= 9; i++) results.push((await s.emitWithAck("message:send", { channelId: genel().id, content: `mesaj ${i}` })).ok);
    expect(results.slice(0, 8).every(Boolean)).toBe(true);
    expect(results[8]).toBe(false);
  });

  it("geçmiş sıralı gelir, eski mesajlar sayfalanır; üye olmayan okuyamaz", async () => {
    const r = await app.api(ayse.cookie, "GET", `/channels/${genel().id}/messages`);
    expect(r.data.messages[0].content).toBe("Selam Ayşe!");
    expect(r.data.messages.at(-1).content).toBe("mesaj 8");
    expect(r.data.hasMore).toBe(false);
    const before = encodeURIComponent(r.data.messages[3].createdAt);
    const older = await app.api(ayse.cookie, "GET", `/channels/${genel().id}/messages?before=${before}`);
    expect(older.data.messages).toHaveLength(3);
    expect((await app.api(yabanci.cookie, "GET", `/channels/${genel().id}/messages`)).status).toBe(404);
  });
});

describe("çevrimiçi durumu ve ayrılma", () => {
  it("girince çevrimiçi, son bağlantısı kapanınca çevrimdışı bildirilir", async () => {
    const can = await app.register("can");
    await app.api(can.cookie, "POST", `/invites/${server.inviteCode}/join`);
    const sAli = await app.connect(ali.cookie);

    const online = app.waitFor(sAli, "presence", (p: any) => p.userId === can.user.id && p.online);
    const sCan = await app.connect(can.cookie);
    await online;
    const detail = await app.api(ali.cookie, "GET", `/servers/${server.id}`);
    expect(detail.data.server.members.find((m: any) => m.username === "can").online).toBe(true);

    const offline = app.waitFor(sAli, "presence", (p: any) => p.userId === can.user.id && !p.online);
    sCan.disconnect();
    await offline;
  });

  it("kurucu ayrılamaz; üye ayrılınca sunucuyu ve mesajları göremez", async () => {
    expect((await app.api(ali.cookie, "POST", `/servers/${server.id}/leave`)).status).toBe(400);
    expect((await app.api(ayse.cookie, "POST", `/servers/${server.id}/leave`)).status).toBe(200);
    expect((await app.api(ayse.cookie, "GET", "/servers")).data.servers).toHaveLength(0);
    const genel = server.channels.find((c: any) => c.type === "TEXT");
    expect((await app.api(ayse.cookie, "GET", `/channels/${genel.id}/messages`)).status).toBe(404);
  });
});
