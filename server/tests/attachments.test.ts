import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PNG, startApp, type TestUser } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
let ali: TestUser, ayse: TestUser, yabanci: TestUser;
let ch: string, voice: string;

const upload = (cookie: string, channel: string, bytes: Buffer, type: string, name = "resim.png", extra: Record<string, string> = {}) =>
  fetch(`${app.base}/api/channels/${channel}/attachments`, {
    method: "POST",
    headers: { cookie, "Content-Type": type, "X-Filename": encodeURIComponent(name), ...extra },
    body: new Uint8Array(bytes),
  }).then(async (r) => ({ status: r.status, data: (await r.json().catch(() => ({}))) as any }));
const download = (cookie: string, id: string) => fetch(`${app.base}/api/attachments/${id}`, { headers: { cookie } });

beforeAll(async () => {
  app = await startApp();
  [ali, ayse, yabanci] = await Promise.all([app.register("ali"), app.register("ayse"), app.register("yabanci")]);
  const srv = (await app.api(ali.cookie, "POST", "/servers", { name: "Dosya" })).data.server;
  await app.api(ayse.cookie, "POST", `/invites/${srv.inviteCode}/join`);
  ch = srv.channels.find((c: any) => c.type === "TEXT").id;
  voice = srv.channels.find((c: any) => c.type === "VOICE").id;
});
afterAll(() => app.close());

describe("yükleme güvenliği", () => {
  it("resim yüklenir, Türkçe dosya adı ve boyutlar korunur", async () => {
    const r = await upload(ali.cookie, ch, PNG, "image/png", "tatil fotoğrafı.png", { "X-Width": "800", "X-Height": "600" });
    expect(r.status).toBe(201);
    expect(r.data.attachment).toMatchObject({ filename: "tatil fotoğrafı.png", mimeType: "image/png", width: 800, height: 600 });
  });

  it("içeriği türüyle uyuşmayan dosya (PNG diye gönderilen HTML) reddedilir", async () => {
    expect((await upload(ali.cookie, ch, Buffer.from("<html><script>alert(1)</script>"), "image/png")).status).toBe(415);
  });

  it("izin verilmeyen tür (SVG) reddedilir", async () => {
    expect((await upload(ali.cookie, ch, Buffer.from("<svg/>"), "image/svg+xml")).status).toBe(415);
  });

  it("8 MB'tan büyük dosya anlaşılır hatayla reddedilir", async () => {
    const r = await upload(ali.cookie, ch, Buffer.concat([PNG, Buffer.alloc(8.5 * 1024 * 1024)]), "image/png");
    expect(r.status).toBe(413);
    expect(r.data.error).toMatch(/8 MB/);
  });

  it("üye olmayan yükleyemez; ses kanalına yüklenemez", async () => {
    expect((await upload(yabanci.cookie, ch, PNG, "image/png")).status).toBe(404);
    expect((await upload(ali.cookie, voice, PNG, "image/png")).status).toBe(404);
  });

  it("dosya adındaki tehlikeli karakterler temizlenir", async () => {
    const r = await upload(ali.cookie, ch, Buffer.from("merhaba"), "text/plain", '../../etc/"passwd".txt');
    expect(r.data.attachment.filename).toBe(".._.._etc__passwd_.txt");
  });
});

describe("mesaja ekleme ve indirme", () => {
  it("yazısız, sadece resimli mesaj gönderilir; üyeler indirir, yabancı indiremez", async () => {
    const a = (await upload(ali.cookie, ch, PNG, "image/png")).data.attachment;
    expect((await download(ayse.cookie, a.id)).status).toBe(404); // gönderilmeden önce başkası göremez

    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const got = app.waitFor(sAyse, "message:new");
    const r = await sAli.emitWithAck("message:send", { channelId: ch, content: "", attachmentIds: [a.id] });
    expect(r.ok).toBe(true);
    const msg = await got;
    expect(msg.attachments).toEqual([expect.objectContaining({ id: a.id })]);
    expect(msg.attachments[0]).not.toHaveProperty("data"); // mesajla dosyanın kendisi taşınmaz

    const res = await download(ayse.cookie, a.id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-disposition")).toMatch(/^inline/);
    expect((await download(yabanci.cookie, a.id)).status).toBe(404);
  });

  it("aynı dosya iki kez, başkasının dosyası ya da 5'ten fazla dosya eklenemez", async () => {
    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const a = (await upload(ali.cookie, ch, PNG, "image/png")).data.attachment;
    expect((await sAli.emitWithAck("message:send", { channelId: ch, content: "1", attachmentIds: [a.id] })).ok).toBe(true);
    expect((await sAli.emitWithAck("message:send", { channelId: ch, content: "2", attachmentIds: [a.id] })).ok).toBe(false);

    const b = (await upload(ali.cookie, ch, PNG, "image/png")).data.attachment;
    expect((await sAyse.emitWithAck("message:send", { channelId: ch, content: "x", attachmentIds: [b.id] })).ok).toBe(false);

    const six = [];
    for (let i = 0; i < 6; i++) six.push((await upload(ali.cookie, ch, PNG, "image/png")).data.attachment.id);
    expect((await sAli.emitWithAck("message:send", { channelId: ch, content: "", attachmentIds: six })).ok).toBe(false);
  });

  it("ZIP indirme olarak verilir; mesaj silinince dosyası da silinir", async () => {
    const s = await app.connect(ali.cookie);
    const z = (await upload(ali.cookie, ch, Buffer.from([0x50, 0x4b, 3, 4, 0, 0]), "application/x-zip-compressed", "proje.zip")).data.attachment;
    const m = (await s.emitWithAck("message:send", { channelId: ch, content: "kodlar", attachmentIds: [z.id] })).message;
    const res = await download(ayse.cookie, z.id);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
    await s.emitWithAck("message:delete", { id: m.id });
    expect((await download(ali.cookie, z.id)).status).toBe(404);
  });
});
