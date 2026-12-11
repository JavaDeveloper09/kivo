import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type TestUser } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
let kurucu: TestUser, uye: TestUser, uye2: TestUser;
let channelId: string;

beforeAll(async () => {
  app = await startApp();
  [kurucu, uye, uye2] = await Promise.all([app.register("kurucu"), app.register("uye"), app.register("uye2")]);
  const srv = (await app.api(kurucu.cookie, "POST", "/servers", { name: "Test" })).data.server;
  for (const u of [uye, uye2]) await app.api(u.cookie, "POST", `/invites/${srv.inviteCode}/join`);
  channelId = srv.channels.find((c: any) => c.type === "TEXT").id;
});
afterAll(() => app.close());

describe("mesaj düzenleme", () => {
  it("kendi mesajını düzenler; herkese anında yansır ve 'düzenlendi' işaretlenir", async () => {
    const sUye = await app.connect(uye.cookie);
    const sUye2 = await app.connect(uye2.cookie);
    const msg = (await sUye.emitWithAck("message:send", { channelId, content: "ilk hali" })).message;

    const updated = app.waitFor(sUye2, "message:updated");
    const r = await sUye.emitWithAck("message:edit", { id: msg.id, content: "  düzenlenmiş hali  " });
    expect(r.ok).toBe(true);
    expect(r.message.content).toBe("düzenlenmiş hali");
    expect(r.message.editedAt).toBeTruthy();
    expect((await updated).content).toBe("düzenlenmiş hali");

    const hist = await app.api(uye2.cookie, "GET", `/channels/${channelId}/messages`);
    expect(hist.data.messages[0]).toMatchObject({ content: "düzenlenmiş hali", editedAt: expect.any(String) });
  });

  it("başkasının mesajı düzenlenemez (kurucu bile), boş içerik kabul edilmez", async () => {
    const sUye = await app.connect(uye.cookie);
    const sKurucu = await app.connect(kurucu.cookie);
    const msg = (await sUye.emitWithAck("message:send", { channelId, content: "benim" })).message;
    expect((await sKurucu.emitWithAck("message:edit", { id: msg.id, content: "hack" })).ok).toBe(false);
    expect((await sUye.emitWithAck("message:edit", { id: msg.id, content: "   " })).ok).toBe(false);
  });
});

describe("mesaj silme", () => {
  it("başka üye silemez; kurucu herkesin mesajını silebilir ve herkese bildirilir", async () => {
    const sUye = await app.connect(uye.cookie);
    const sUye2 = await app.connect(uye2.cookie);
    const sKurucu = await app.connect(kurucu.cookie);
    const msg = (await sUye.emitWithAck("message:send", { channelId, content: "spam" })).message;

    expect((await sUye2.emitWithAck("message:delete", { id: msg.id })).ok).toBe(false);
    const deleted = app.waitFor(sUye2, "message:deleted");
    expect((await sKurucu.emitWithAck("message:delete", { id: msg.id })).ok).toBe(true);
    expect(await deleted).toEqual({ id: msg.id, channelId });
  });

  it("kendi mesajını silebilir; silinenler geçmişten de gider", async () => {
    const s = await app.connect(uye2.cookie);
    const msg = (await s.emitWithAck("message:send", { channelId, content: "kaybolacak" })).message;
    expect((await s.emitWithAck("message:delete", { id: msg.id })).ok).toBe(true);
    const hist = await app.api(uye.cookie, "GET", `/channels/${channelId}/messages`);
    expect(hist.data.messages.map((m: any) => m.content)).not.toContain("kaybolacak");
    expect((await s.emitWithAck("message:delete", { id: "yok" })).error).toBe("Mesaj bulunamadı.");
  });
});
